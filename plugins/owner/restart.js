export default {
    name: 'restart',
    aliases: ['reboot'],
    category: 'owner',
    description: 'Memulai ulang proses worker bot secara bersih (soft restart).',
    permission: { apply: ['owner'] },

    async execute(sock, s) {
        await s.reply("Menerima perintah restart. Memulai ulang siklus operasional worker...");

        // Mengirim pesan IPC ke proses Master untuk memicu restart
        process.send({ type: 'restart' });
    }
};