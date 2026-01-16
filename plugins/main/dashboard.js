import config from '../../config.js';
import { sessionManager } from '../../lib/session-manager.js';

// State dipindahkan ke lingkup global untuk persistensi antar hot-reload
global.activeDashboardSessions = global.activeDashboardSessions || new Map();

/**
 * Generates a sparkline chart from an array of numbers.
 */
function generateSparkline(data) {
    if (!data || data.length === 0) return 'No data';
    const sparks = [' ', '▂', '▃', '▄', '▅', '▆', '▇', '█'];
    const max = Math.max(...data);
    const min = Math.min(...data);
    const range = max - min;
    if (range === 0) return sparks[4].repeat(data.length);
    return data.map(d => {
        const normalized = (d - min) / range;
        const index = Math.floor(normalized * (sparks.length - 1));
        return sparks[index];
    }).join('');
}

/**
 * Formats uptime from seconds to a readable string.
 */
function formatUptime(seconds) {
    const d = Math.floor(seconds / (3600 * 24));
    const h = Math.floor(seconds % (3600 * 24) / 3600);
    const m = Math.floor(seconds % 3600 / 60);
    const s = Math.floor(seconds % 60);
    return `${d}d ${h}h ${m}m ${s}s`;
}

export default {
    name: 'dashboard',
    aliases: ['dash', 'sysinfo'],
    category: 'main',
    description: 'Menampilkan dasbor tingkat tinggi dari metrik sistem secara live.',
    permission: {
        apply: ['owner'],
        do: { text: { prompt: "Akses ditolak. Dasbor sistem hanya dapat diakses oleh Sistem Penasihat." } }
    },

    async execute(sock, s, db) {
        if (global.activeDashboardSessions.has(s.from)) {
            clearInterval(global.activeDashboardSessions.get(s.from).intervalId);
        }

        const initialMessage = await s.reply("Memuat Dasbor Sistem Dinamis...");
        const messageKey = initialMessage.key;

        sessionManager.createSession(s.sender, 'dashboard', ['stop']);

        const LIVE_DURATION = 300000; // 5 minutes
        const UPDATE_INTERVAL = 5000; // 5 seconds (lebih jarang dari status)

        const intervalId = setInterval(() => {
            const session = global.activeDashboardSessions.get(s.from);
            if (!session || session.stop) {
                clearInterval(intervalId);
                global.activeDashboardSessions.delete(s.from);
                sessionManager.clearSession(s.sender);
                return;
            }

            // --- DATA GATHERING ---
            const totalUsers = Object.keys(db.data.users).length;
            const totalGroups = Object.keys(db.data.groups).length;
            const totalCommands = db.data.system.totalCommandsExecuted || 0;
            const provider = config.providers.find(p => p.name === 'groq');
            const messageRateHistory = (db.data.system.processingStats?.latencies || []).slice(-15);

            const dashboardText = `
*RISE CRYSTAL'S - SYSTEM DASHBOARD (LIVE)*

*System Health:*
- Uptime: \`${formatUptime(process.uptime())}\`
- Start Time: \`${new Date(db.data.system.botStartTime).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}\`
- Message Load: [${generateSparkline(messageRateHistory)}]

*Database & Entities:*
- Tracked Users: \`${totalUsers}\`
- Monitored Groups: \`${totalGroups}\`
- Total Commands Executed: \`${totalCommands.toLocaleString()}\`

*Network & AI Provider:*
- Provider: \`${provider.name}\`
- Model: \`${provider.model}\`
- Status: \`● Online\`

_Data diperbarui setiap ${UPDATE_INTERVAL/1000} detik. Balas "stop" untuk menghentikan._
        `;
            
            s.edit(dashboardText.trim(), messageKey);

        }, UPDATE_INTERVAL);

        global.activeDashboardSessions.set(s.from, { intervalId, messageKey, stop: false });

        setTimeout(() => {
            const session = global.activeDashboardSessions.get(s.from);
            if (session && session.intervalId === intervalId) {
                clearInterval(intervalId);
                global.activeDashboardSessions.delete(s.from);
                sessionManager.clearSession(s.sender);
                s.edit("*Dasbor Sistem Dinamis telah ditutup setelah 5 menit.*", messageKey);
            }
        }, LIVE_DURATION);
    },

    async call(sock, s) {
        if (s.quoted && s.body.toLowerCase() === 'stop') {
            const session = global.activeDashboardSessions.get(s.from);
            if (session && session.messageKey.id === s.quoted.id) {
                clearInterval(session.intervalId);
                global.activeDashboardSessions.delete(s.from);
                sessionManager.clearSession(s.sender);
                
                await s.edit(`*Dasbor Sistem Dinamis dihentikan oleh pengguna.*`, session.messageKey);
                await s.react('✅');
            }
        }
    }
};