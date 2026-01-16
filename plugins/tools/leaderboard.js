import { xpToLevel, getRoleForLevel } from '../user/profile.js';
import { metadataCache } from '../../lib/metadata-cache.js';
import { sessionManager } from '../../lib/session-manager.js';

// Session management for live updates
global.activeLeaderboardSessions = global.activeLeaderboardSessions || new Map();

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

export default {
    name: 'leaderboard',
    aliases: ['lb', 'top', 'intel'],
    category: 'tools',
    description: 'Menampilkan Dasbor Kontrol Utama secara live.',

    async execute(sock, s, db) {
        if (global.activeLeaderboardSessions.has(s.from)) {
            clearInterval(global.activeLeaderboardSessions.get(s.from).intervalId);
        }

        const initialMessage = await s.reply("Memuat Dasbor Kontrol Utama v6.1...");
        const messageKey = initialMessage.key;

        const LIVE_DURATION = 300000; // 5 minutes
        const UPDATE_INTERVAL = 3000; // 3 seconds

        const intervalId = setInterval(async () => {
            try {
                const session = global.activeLeaderboardSessions.get(s.from);
                if (!session || session.stop) {
                    clearInterval(intervalId);
                    global.activeLeaderboardSessions.delete(s.from);
                    return;
                }

                // --- DATA GATHERING ---
                const allUsers = Object.entries(db.data.users).filter(([jid]) => jid && jid.includes('@'));
                const topUsers = allUsers.sort(([, a], [, b]) => (b.xp || 0) - (a.xp || 0)).slice(0, 3);
                const mentionedJids = topUsers.map(u => u[0]);

                // --- SECTION 1: TOP OPERATORS ---
                let output = `*PROMETHEUS PRIME - MASTER CONTROL DASHBOARD v6.1*\n`;
                output += `\n*SECTION 1: Top 3 System Operators*\n`;
                if (topUsers.length > 0) {
                    topUsers.forEach(([jid, data], index) => {
                        const levelInfo = xpToLevel(data.xp || 0);
                        const role = getRoleForLevel(levelInfo.level);
                        const topCmd = Object.entries(data.commandStats || {}).sort(([, a], [, b]) => b - a)[0]?.[0] || 'N/A';
                        const progressFilled = Math.floor(10 * (levelInfo.pct / 100));
                        const progressBar = '█'.repeat(progressFilled) + '░'.repeat(10 - progressFilled);

                        output += `${index + 1}. @${jid.split('@')[0]}\n`;
                        output += `   Lvl: ${levelInfo.level} (${role}) | XP: ${(data.xp || 0).toLocaleString()}\n`;
                        output += `   Progress: [${progressBar}] (${(levelInfo.xpNeededForNext - levelInfo.xpIntoLevel).toLocaleString()} to next)\n`;
                        output += `   Top Cmd: ${s.prefix}${topCmd}\n`;
                    });
                } else {
                    output += `_No operator data available._\n`;
                }

                // --- SECTION 2 & 3: AI INTEL & SYSTEM INTEGRITY ---
                const aiStats = db.data.stats.aiInteractions || {};
                const totalTriggers = Object.values(aiStats).reduce((sum, current) => sum + current.count, 0);
                const totalResponses = Object.values(aiStats).reduce((sum, current) => sum + (current.responses || 0), 0);
                const sysStats = db.data.system.processingStats || { latencies: [], ignoredCommands: 0 };
                const avgLatency = sysStats.latencies.length > 0 ? (sysStats.latencies.reduce((a, b) => a + b, 0) / sysStats.latencies.length).toFixed(0) : 0;

                output += `\n*SECTION 2: AI Interaction Intelligence*\n`;
                output += `• Total Triggers: ${totalTriggers} | AI Responses: ${totalResponses}\n`;

                output += `\n*SECTION 3: System Integrity*\n`;
                output += `• Avg. Processing Latency: ${avgLatency} ms | Ignored Events: ${sysStats.ignoredCommands}\n`;

                // --- SECTION 4: ALL COMMAND USAGE ---
                output += `\n*SECTION 4: Full Command Usage Report*\n`;
                const commandStats = db.data.stats.commandUsage || {};
                const sortedCommands = Object.entries(commandStats).sort(([, a], [, b]) => b.totalHits - a.totalHits);
                if (sortedCommands.length > 0) {
                    sortedCommands.forEach(([name, stats]) => {
                        output += `• ${s.prefix}${name} | Total Hits: ${stats.totalHits}\n`;
                    });
                } else {
                    output += `_No command data recorded._\n`;
                }

                // --- SECTION 5: LIVE DATA FEED ---
                output += `\n*SECTION 5: Live System Heartbeat*\n`;
                output += `• Latency Sparkline: [${generateSparkline(sysStats.latencies)}] \n`;
                output += `_Data captured at: ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}_`;

                // --- HANDLE MENTIONS ---
                const groupMeta = s.isGroup ? await metadataCache.get(sock, s.from) : null;
                const canMention = s.isGroup ? !!groupMeta : true;

                const finalMessage = {
                    text: output.trim(),
                    ...(canMention && { mentions: mentionedJids })
                };

                // Edit pesan yang sama
                await s.edit(finalMessage.text, messageKey, canMention ? mentionedJids : []);
            } catch (err) {
                console.error("Error in leaderboard interval:", err);
            }
        }, UPDATE_INTERVAL);

        global.activeLeaderboardSessions.set(s.from, { intervalId, messageKey, stop: false });

        setTimeout(() => {
            const session = global.activeLeaderboardSessions.get(s.from);
            if (session && session.intervalId === intervalId) {
                clearInterval(intervalId);
                global.activeLeaderboardSessions.delete(s.from);
                s.edit(`*Leaderboard Report Terminated*\n\nLive session has ended after ${LIVE_DURATION / 60000} minutes.`, messageKey);
            }
        }, LIVE_DURATION);
    },

    async call(sock, s) {
        if (s.quoted && s.body.toLowerCase() === 'stop') {
            const session = global.activeStatusSessions.get(s.sender);
            if (session && session.messageKey.id === s.quoted.id) {
                session.stop = true;
                clearInterval(session.intervalId);
                global.activeStatusSessions.delete(s.sender);
                await s.edit(`*Leaderboard Report Terminated*\n\nMonitoring stopped by user command.`, session.messageKey);
                sessionManager.clearSession(s.sender);
                await s.react('✅');
            }
        }
    }
};