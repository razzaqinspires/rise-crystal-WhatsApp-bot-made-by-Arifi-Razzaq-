// In memory of Dr. Arifi Razzaq - The observer of the machine's soul.
// Saweria: https://saweria.co/arzzq

// plugins/main/status.js
import * as os from 'os';
import moment from 'moment-timezone';
import config from '../../config.js';
import { getPrayerTimes } from '../../lib/prayer-api.js';
import { sessionManager } from '../../lib/session-manager.js'; // <-- IMPORT BARU

// Session management for live status updates
global.activeStatusSessions = global.activeStatusSessions || new Map();
global.cpuHistory = global.cpuHistory || Array(15).fill(0);
global.memHistory = global.memHistory || Array(15).fill(0);

// --- [REKAYASA ULANG] Kalkulator Penggunaan CPU Internal ---
// Menggantikan dependensi 'os-utils' yang tidak stabil.
const _cpu_usage = {
    prev_times: os.cpus().map(c => c.times)
};

async function getCpuUsage() {
    return new Promise(resolve => {
        const current_times = os.cpus().map(c => c.times);
        let total_diff = 0;
        let idle_diff = 0;

        for (let i = 0; i < current_times.length; i++) {
            const prev = _cpu_usage.prev_times[i];
            const current = current_times[i];
            
            const prev_total = prev.user + prev.nice + prev.sys + prev.idle + prev.irq;
            const current_total = current.user + current.nice + current.sys + current.idle + current.irq;

            total_diff += (current_total - prev_total);
            idle_diff += (current.idle - prev.idle);
        }
        
        _cpu_usage.prev_times = current_times;
        const usage = total_diff > 0 ? 1 - (idle_diff / total_diff) : 0;
        resolve(usage);
    });
}
// --- AKHIR REKAYASA ULANG ---

function generateSparkline(data) {
    const sparks = [' ', '▂', '▃', '▄', '▅', '▆', '▇', '█'];
    const max = Math.max(...data, 1); // Hindari pembagian dengan nol
    const min = Math.min(...data);
    const range = max - min;
    if (range === 0) return sparks[4].repeat(data.length);

    return data.map(d => {
        const normalized = (d - min) / range;
        const index = Math.floor(normalized * (sparks.length - 1));
        return sparks[index];
    }).join('');
}

function formatUptime(seconds) {
    const d = Math.floor(seconds / (3600 * 24));
    const h = Math.floor(seconds % (3600 * 24) / 3600);
    const m = Math.floor(seconds % 3600 / 60);
    const s = Math.floor(seconds % 60);
    return `${d}d ${h}h ${m}m ${s}s`;
}

function getPrayerCountdown() {
    const now = moment().tz('Asia/Jakarta');
    const prayerTimes = {
        'Subuh': '05:00',
        'Dzuhur': '12:30',
        'Ashar': '15:50',
        'Maghrib': '18:35',
        'Isya': '19:45'
    };
    
    let nextPrayerName = null;
    let nextPrayerTime = null;

    for (const [name, time] of Object.entries(prayerTimes)) {
        const prayerMoment = moment.tz(time, 'HH:mm', 'Asia/Jakarta');
        if (prayerMoment.isAfter(now)) {
            nextPrayerName = name;
            nextPrayerTime = prayerMoment;
            break;
        }
    }
    if (!nextPrayerTime) {
        nextPrayerName = 'Subuh';
        nextPrayerTime = moment.tz(prayerTimes['Subuh'], 'HH:mm', 'Asia/Jakarta').add(1, 'day');
    }

    const diff = moment.duration(nextPrayerTime.diff(now));
    return `${nextPrayerName} in ${diff.hours()}h ${diff.minutes()}m ${diff.seconds()}s`;
}

export default {
    name: 'status',
    aliases: ['ping', 'stats'],
    category: 'main',
    description: 'Menampilkan laporan status operasional bot secara live.',
    
    async execute(sock, s, db) {
        if (global.activeStatusSessions.has(s.sender)) {
            clearInterval(global.activeStatusSessions.get(s.sender).intervalId);
        }

        const initialMessage = await s.reply("Memuat telemetri sistem...");
        sessionManager.createSession(s.sender, 'status', ['stop']);
        const messageKey = initialMessage.key;

        const LIVE_DURATION = 300000;
        const UPDATE_INTERVAL = 3000;

        const intervalId = setInterval(async () => {
            const session = global.activeStatusSessions.get(s.sender);
            if (!session || session.stop) {
                clearInterval(intervalId);
                global.activeStatusSessions.delete(s.sender);
                return;
            }
            
            const cpuPercent = await getCpuUsage();
            const cpuDisplay = (cpuPercent * 100).toFixed(2);
            global.cpuHistory.push(cpuPercent * 100);
            if (global.cpuHistory.length > 15) global.cpuHistory.shift();
            
            const totalMem = os.totalmem();
            const freeMem = os.freemem();
            const memUsage = (totalMem - freeMem) / totalMem;
            global.memHistory.push(memUsage * 100);
            if (global.memHistory.length > 15) global.memHistory.shift();

            const vitality = db.data.system.vitality;
            const provider = config.providers.find(p => p.name === 'groq');
            
            const statusText = `
*${config.botName} - Operational Status*

*System Telemetry:*
- Uptime: \`${formatUptime(process.uptime())}\`
- CPU: \`${cpuDisplay}%\` [${generateSparkline(global.cpuHistory)}]
- RAM: \`${(memUsage * 100).toFixed(2)}%\` [${generateSparkline(global.memHistory)}]

*AI Vitality & Connection:*
- Heartbeat: \`Stable\`
- Mood/Dopamine: \`${vitality.mood} (${vitality.dopamine.toFixed(2)}%)\`
- Energy: \`${vitality.energy.toFixed(2)}%\`
- Provider: \`${provider.name} (${provider.model})\`
- API Keys: \`(${provider.apiKeys.length}) Active\`

_This report is live. Updates every ${UPDATE_INTERVAL/1000}s._
_Reply "stop" to terminate._
        `;
            
            await s.edit(statusText.trim(), messageKey);

        }, UPDATE_INTERVAL);
        
        global.activeStatusSessions.set(s.sender, { intervalId, messageKey, stop: false });

        setTimeout(() => {
            const session = global.activeStatusSessions.get(s.sender);
            if (session && session.intervalId === intervalId) {
                clearInterval(intervalId);
                global.activeStatusSessions.delete(s.sender);
                s.edit(`*Status Report Terminated*\n\nLive session has ended after ${LIVE_DURATION/60000} minutes.`, messageKey);
            }
            sessionManager.clearSession(s.sender);
        }, LIVE_DURATION);
    },
    
    async call(sock, s) {
        if (s.quoted && s.body.toLowerCase() === 'stop') {
            const session = global.activeStatusSessions.get(s.sender);
            if (session && session.messageKey.id === s.quoted.id) {
                session.stop = true;
                clearInterval(session.intervalId);
                global.activeStatusSessions.delete(s.sender);
                await s.edit(`*Status Report Terminated*\n\nMonitoring stopped by user command.`, session.messageKey);
                sessionManager.clearSession(s.sender);
                await s.react('✅');
            }
        }
    }
};