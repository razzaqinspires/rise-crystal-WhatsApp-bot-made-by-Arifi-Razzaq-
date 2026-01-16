// plugins/group/antilink.js
import eventBus from '../../lib/events.js';

/**
 * [HELPER] Menginisialisasi data antilink untuk sebuah grup jika belum ada.
 */
function initializeAntilinkData(groupData) {
    if (!groupData.antilink) {
        groupData.antilink = {
            enabled: false,
            whitelist: ['instagram.com', 'youtube.com', 'youtu.be', 'tiktok.com'], // Default whitelist
            maxWarnings: 3,
            warnings: {}
        };
    }
}

export default {
    name: 'antilink',
    aliases: ['linkguard'],
    category: 'group',
    description: 'Mengelola protokol keamanan anti-tautan di grup.',
    args: ['<on|off|whitelist|maxwarn> [opsi]'],
    permission: {
        apply: ['admin', 'owner'], // Cukup admin
        do: { text: { prompt: "Akses ditolak. Hanya administrator grup yang dapat mengubah konfigurasi keamanan." } }
    },

    async execute(sock, s, db) {
        if (!s.is.group) return s.reply("Perintah ini hanya dapat dieksekusi di dalam grup.");

        const groupData = db.data.groups[s.from] || {};
        initializeAntilinkData(groupData);

        const subCommand = s.args[0]?.toLowerCase();
        const option = s.args[1]?.toLowerCase();

        switch (subCommand) {
            case 'on':
                groupData.antilink.enabled = true;
                await s.reply(`✅ Protokol Anti-Link telah diatur ke: *AKTIF*`);
                break;
            case 'off':
                groupData.antilink.enabled = false;
                await s.reply(`🅾️ Protokol Anti-Link telah diatur ke: *NONAKTIF*`);
                break;
            case 'whitelist':
                handleWhitelist(s, groupData.antilink, option, s.args[2]);
                break;
            case 'maxwarn':
                handleMaxWarn(s, groupData.antilink, option);
                break;
            default:
                let status = `*Status Protokol Anti-Link*\n\n`;
                status += `• Status: *${groupData.antilink.enabled ? 'AKTIF' : 'NONAKTIF'}*\n`;
                status += `• Maks Peringatan: *${groupData.antilink.maxWarnings}*\n`;
                status += `• Whitelist: \`${groupData.antilink.whitelist.join(', ')}\`\n\n`;
                status += `Gunakan \`.antilink on|off\` untuk mengubah status.`;
                return s.reply(status);
        }
        
        db.data.groups[s.from] = groupData;
        eventBus.emit('db:save');
    },

    async call(sock, s, db) {
        // Jalankan hanya di grup & jika ada pesan teks
        if (!s.is.group || !s.body) return;

        const groupData = db.data.groups[s.from];
        if (!groupData?.antilink?.enabled) return;
        
        // [PERBAIKAN] Menggunakan struktur 's.is' yang superior
        if (s.is.admin || s.is.owner) return;

        const linkRegex = /https?:\/\/[^\s]+/g;
        const linksFound = s.body.match(linkRegex);

        if (linksFound) {
            const isWhitelisted = linksFound.every(link => 
                groupData.antilink.whitelist.some(domain => new URL(link).hostname.includes(domain))
            );

            if (isWhitelisted) return; // Semua link di whitelist, abaikan

            if (!s.is.botAdmin) {
                return console.log(`[ANTILINK] Tautan terdeteksi di ${s.from} tetapi saya bukan admin.`);
            }

            const warnings = groupData.antilink.warnings || {};
            const userWarningCount = (warnings[s.sender] || 0) + 1;
            const maxWarnings = groupData.antilink.maxWarnings || 3;

            // Hapus pesan pelanggaran
            await sock.sendMessage(s.from, { delete: s.key });
            
            if (userWarningCount < maxWarnings) {
                warnings[s.sender] = userWarningCount;
                const warningMessage = `⚠️ *[ PERINGATAN ANTI-LINK ]* ⚠️\n\nPengguna: @${s.sender.split('@')[0]}\nPeringatan: *${userWarningCount}/${maxWarnings}*\n\nAlasan: Tautan yang tidak di-whitelist tidak diizinkan. Pelanggaran berulang akan mengakibatkan pengeluaran.`;
                await sock.sendMessage(s.from, { text: warningMessage, mentions: [s.sender] });
            } else {
                const removalMessage = `⛔ *[ PROTOKOL ELIMINASI ]* ⛔\n\nPengguna: @${s.sender.split('@')[0]}\nPeringatan: *${userWarningCount}/${maxWarnings}*\n\nStatus: Toleransi terlampaui. Protokol pengeluaran dieksekusi.`;
                await sock.sendMessage(s.from, { text: removalMessage, mentions: [s.sender] });
                
                await sock.groupParticipantsUpdate(s.from, [s.sender], 'remove');
                delete warnings[s.sender]; // Reset peringatan setelah dikeluarkan
            }
            
            groupData.antilink.warnings = warnings;
            db.data.groups[s.from] = groupData;
            eventBus.emit('db:save');
        }
    }
};

// --- HELPER UNTUK SUB-PERINTAH ---

function handleWhitelist(s, antilinkData, action, domain) {
    if (!action) return s.reply(`Gunakan: \`.antilink whitelist <add|remove|list> [domain]\``);

    switch (action) {
        case 'add':
            if (!domain) return s.reply(`Masukkan domain yang akan ditambahkan. Contoh: \`google.com\``);
            if (!antilinkData.whitelist.includes(domain)) {
                antilinkData.whitelist.push(domain);
                s.reply(`✅ Domain \`${domain}\` telah ditambahkan ke whitelist.`);
            } else {
                s.reply(`⚠️ Domain \`${domain}\` sudah ada di whitelist.`);
            }
            break;
        case 'remove':
            if (!domain) return s.reply(`Masukkan domain yang akan dihapus.`);
            const index = antilinkData.whitelist.indexOf(domain);
            if (index > -1) {
                antilinkData.whitelist.splice(index, 1);
                s.reply(`🗑️ Domain \`${domain}\` telah dihapus dari whitelist.`);
            } else {
                s.reply(`❌ Domain \`${domain}\` tidak ditemukan di whitelist.`);
            }
            break;
        case 'list':
            const list = antilinkData.whitelist.join('\n- ');
            s.reply(`*Daftar Whitelist Anti-Link:*\n\n- ${list || 'Kosong'}`);
            break;
        default:
            s.reply(`Aksi tidak valid. Gunakan: \`add\`, \`remove\`, atau \`list\`.`);
    }
}

function handleMaxWarn(s, antilinkData, count) {
    const newMax = parseInt(count);
    if (isNaN(newMax) || newMax < 1 || newMax > 10) {
        return s.reply(`Jumlah peringatan tidak valid. Masukkan angka antara 1 dan 10.`);
    }
    antilinkData.maxWarnings = newMax;
    s.reply(`✅ Jumlah maksimal peringatan telah diatur ke: *${newMax}*`);
}