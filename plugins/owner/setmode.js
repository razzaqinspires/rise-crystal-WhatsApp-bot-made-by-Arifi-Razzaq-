import config from '../../config.js';

export default {
    name: 'setmode',
    aliases: ['botmode'],
    category: 'owner',
    description: `Mengatur mode operasional bot. Mode: 'public' atau 'self'.`,
    args: ['<public|self>'],
    permission: { apply: ['owner'] },

    async execute(sock, s, db) {
        const mode = s.args[0]?.toLowerCase();
        if (!['public', 'self'].includes(mode)) {
            return s.reply(`Mode tidak valid. Gunakan 'public' atau 'self'. Mode saat ini: ${db.data.system.mode || config.botMode}`);
        }
        db.data.system.mode = mode;
        await s.reply(`Mode operasional bot telah diatur ke: *${mode.toUpperCase()}*`);
    }
};