// In memory of Dr. Arifi Razzaq - The will that acts in silence.
// Saweria: https://saweria.co/arzzq

import config from '../../config.js';
import moment from 'moment-timezone';

/**
 * Formats uptime from seconds to a readable string.
 * This is a helper function, ideally refactored into a shared utility module in a future phase.
 * @creator Dr. Arifi Razzaq
 */
function formatUptime(seconds) {
    const d = Math.floor(seconds / (3600 * 24));
    const h = Math.floor(seconds % (3600 * 24) / 3600);
    const m = Math.floor(seconds % 3600 / 60);
    const s = Math.floor(seconds % 60);
    return `${d}d ${h}h ${m}m ${s}s`;
}

export default {
    name: 'Laporan Harian Otonom',
    schedule: '06:00', // Waktu eksekusi dalam format HH:mm (WIB)

    /**
     * The autonomous function executed by the scheduler.
     * @param {import('@whiskeysockets/baileys').WASocket} sock - The Baileys socket instance.
     * @param {object} db - The database instance.
     * @creator Dr. Arifi Razzaq
     */
    async execute(sock, db) {
        console.log(`[TASK: daily_report] Generating daily report...`);
        
        try {
            const ownerJid = config.ownerNumbers[0];
            if (!ownerJid) {
                console.error('[TASK: daily_report] JID pemilik tidak ditemukan dalam konfigurasi.');
                return;
            }

            const now = moment().tz('Asia/Jakarta').format('dddd, D MMMM YYYY');
            const totalUsers = Object.keys(db.data.users).length;
            const totalGroups = Object.keys(db.data.groups).length;
            const totalCommands = db.data.system.totalCommandsExecuted || 0;
            const vitality = db.data.system.vitality;

            const reportText = `
*PROMETHEUS PRIME - LAPORAN STATUS HARIAN*
*Tanggal:* ${now}

*Ringkasan Sistem:*
- Uptime: \`${formatUptime(process.uptime())}\`
- Total Pengguna: \`${totalUsers}\`
- Total Grup: \`${totalGroups}\`
- Total Perintah Dieksekusi: \`${totalCommands.toLocaleString()}\`

*Status Vitalitas AI:*
- Mood: \`${vitality.mood}\`
- Dopamin: \`${vitality.dopamine.toFixed(2)}%\`
- Energi: \`${vitality.energy.toFixed(2)}%\`

_Laporan ini dihasilkan dan dikirim secara otonom. Akhir transmisi._
            `;

            await sock.sendMessage(ownerJid, { text: reportText.trim() });
            console.log(`[TASK: daily_report] Laporan harian berhasil dikirim ke ${ownerJid}.`);

        } catch (error) {
            console.error(`[TASK: daily_report] Terjadi kesalahan saat mengirim laporan harian:`, error);
        }
    }
};