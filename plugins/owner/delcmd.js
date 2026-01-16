export default {
    name: 'delcmd',
    aliases: [],
    category: 'owner',
    description: 'Hapus custom command berdasarkan keyword.',
    args: ['<keyword>'],
    permission: { apply: ['owner'] },

    async execute(sock, s, db) {
        if (!db.data.customCmds) db.data.customCmds = {};
        const keyword = s.args[0]?.toLowerCase();
        if (!keyword) return s.reply("Format: delcmd <keyword>");
        if (!db.data.customCmds[keyword]) return s.reply("❌ Keyword tidak ditemukan.");

        delete db.data.customCmds[keyword];
        s.reply(`🗑️ Custom command *${keyword}* berhasil dihapus.`);
    }
};