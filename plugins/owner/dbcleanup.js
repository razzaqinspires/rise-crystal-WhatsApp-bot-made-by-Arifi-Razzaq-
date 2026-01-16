// plugins/owner/dbcleanup.js
import eventBus from '../../lib/events.js';

/**
 * [HELPER] Mendeteksi JID @s.whatsapp.net yang korup.
 * JID korup adalah JID yang servernya @s.whatsapp.net tetapi user part-nya
 * memiliki panjang seperti LID (> 15 digit), yang tidak normal untuk nomor telepon.
 * @param {string} key - Kunci JID dari objek database.
 * @returns {boolean} - True jika JID dianggap korup.
 */
function isCorruptPnJid(key) {
    if (typeof key !== 'string' || !key.endsWith('@s.whatsapp.net')) {
        return false;
    }
    const userPart = key.split('@')[0];
    // Nomor telepon standar (termasuk kode negara) jarang melebihi 15 digit.
    // LID biasanya jauh lebih panjang.
    return userPart.length > 15 && /^\d+$/.test(userPart);
}

export default {
    name: 'dbcleanup',
    aliases: ['cleandb', 'dbpurge'],
    category: 'owner',
    description: 'Melakukan pemindaian dan pembersihan database tingkat lanjut.',
    args: ['<--scan-all | --purge-lid | --purge-corrupt-pn | --purge-invalid> [--dry-run]'],
    permission: { apply: ['owner'] },

    async execute(sock, s, db) {
        const command = s.args[0];
        const isDryRun = s.args.includes('--dry-run');
        const users = db.data.users;
        const initialCount = Object.keys(users).length;

        let report = `*DATABASE INTEGRITY & PURIFICATION PROTOCOL*\n\n`;
        report += `📈 *Entri Awal:* ${initialCount}\n`;
        report += `⏱️ *Timestamp:* ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}\n`;
        report += isDryRun ? `\n*Mode Simulasi (Dry Run) Aktif - Tidak ada data yang akan diubah.*\n` : '';

        switch (command) {
            case '--scan-all': {
                let lidCount = 0, invalidCount = 0, corruptPnCount = 0;
                let examples = { lid: [], invalid: [], corruptPn: [] };

                for (const key in users) {
                    if (key.endsWith('@lid')) {
                        lidCount++;
                        if (examples.lid.length < 3) examples.lid.push(`\`${key}\``);
                    } else if (isCorruptPnJid(key)) {
                        corruptPnCount++;
                        if (examples.corruptPn.length < 3) examples.corruptPn.push(`\`${key}\``);
                    } else if (!key || !key.includes('@')) {
                        invalidCount++;
                        if (examples.invalid.length < 3) examples.invalid.push(`\`${key || 'NULL_KEY'}\``);
                    }
                }
                
                report += `\n*🔍 Mode Pemindaian (Non-Destruktif):*\n\n`;
                report += `*1. Entri @lid Terdeteksi:* ${lidCount}\n`;
                if (lidCount > 0) report += `   └─ Contoh: ${examples.lid.join(', ')}\n`;
                
                report += `*2. Entri @s.whatsapp.net Korup:* ${corruptPnCount}\n`;
                if (corruptPnCount > 0) report += `   └─ Contoh: ${examples.corruptPn.join(', ')}\n`;
                
                report += `*3. Entri Kunci Tidak Valid:* ${invalidCount}\n`;
                if (invalidCount > 0) report += `   └─ Contoh: ${examples.invalid.join(', ')}\n\n`;
                
                report += `Gunakan '--purge-...' untuk membersihkan entri ini.`;
                break;
            }

            case '--purge-lid':
            case '--purge-corrupt-pn':
            case '--purge-invalid': {
                let purgedCount = 0;
                let criteria;
                let modeName;

                if (command === '--purge-lid') {
                    criteria = (key) => key.endsWith('@lid');
                    modeName = 'Pembersihan @lid';
                } else if (command === '--purge-corrupt-pn') {
                    criteria = (key) => isCorruptPnJid(key);
                    modeName = 'Pembersihan Pn Korup';
                } else { // --purge-invalid
                    criteria = (key) => !key || !key.includes('@');
                    modeName = 'Pembersihan Entri Invalid';
                }

                if (!isDryRun) {
                    for (const key in users) {
                        if (criteria(key)) {
                            delete users[key];
                            purgedCount++;
                        }
                    }
                } else {
                    for (const key in users) {
                        if (criteria(key)) {
                            purgedCount++;
                        }
                    }
                }
                
                const finalCount = initialCount - (isDryRun ? 0 : purgedCount);
                report += `\n*🗑️ Mode ${modeName}:*\n\n`;
                report += `• Entri yang diproses: ${initialCount}\n`;
                report += `• Entri yang ${isDryRun ? 'akan' : 'telah'} dihapus: ${purgedCount}\n`;
                report += `• Total entri akhir: ${finalCount}\n`;
                report += `• Perubahan: -${isDryRun ? 0 : purgedCount} entri (${((purgedCount / initialCount) * 100 || 0).toFixed(2)}%)\n\n`;

                if (!isDryRun && purgedCount > 0) {
                    report += `Database telah dimurnikan. Memulai penyimpanan asinkron...`;
                    eventBus.emit('db:save');
                } else if (isDryRun) {
                    report += `Untuk mengeksekusi, jalankan perintah lagi tanpa flag '--dry-run'.`;
                } else {
                    report += `Tidak ada entri yang cocok untuk dibersihkan.`;
                }
                break;
            }

            default: {
                report = `*Bantuan Protokol Pemurnian Database*\n\nArgumen tidak valid. Gunakan salah satu dari:\n\n`;
                report += `*1. Pemindaian:*\n`;
                report += `\`\`\`.dbcleanup --scan-all\`\`\`\n_Melihat semua jenis entri usang tanpa menghapus._\n\n`;
                report += `*2. Pembersihan:*\n`;
                report += `\`\`\`.dbcleanup --purge-lid\`\`\`\n_Menghapus semua entri pengguna @lid._\n\n`;
                report += `\`\`\`.dbcleanup --purge-corrupt-pn\`\`\`\n_Menghapus JID @s.whatsapp.net dengan user-part tidak normal._\n\n`;
                report += `\`\`\`.dbcleanup --purge-invalid\`\`\`\n_Menghapus entri dengan kunci kosong atau tidak valid._\n\n`;
                report += `*Flag Tambahan:*\n`;
                report += `\`\`\`--dry-run\`\`\`\n_Tambahkan ke perintah pembersihan untuk melihat apa yang akan dihapus tanpa benar-benar menghapusnya._`;
                break;
            }
        }
        await s.reply(report.trim());
    }
};