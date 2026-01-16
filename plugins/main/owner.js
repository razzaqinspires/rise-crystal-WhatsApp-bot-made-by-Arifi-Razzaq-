import config from '../../config.js';

export default {
    name: 'owner',
    aliases: ['creator'],
    category: 'main',
    description: 'Menampilkan dan mengirim kontak pemilik bot.',
    
    async execute(sock, s) {
        // Ambil nama dan nomor pertama dari konfigurasi
        const ownerName = config.ownerName;
        const ownerNumber = config.ownerNumbers[0].split('@')[0];

        if (!ownerNumber || !ownerName) {
            return s.reply("Informasi pemilik tidak dikonfigurasikan.");
        }

        // Membuat string vCard (Virtual Contact File)
        const vcard = `BEGIN:VCARD\n` +
                      `VERSION:3.0\n` +
                      `FN:${ownerName}\n` + // Full Name
                      `ORG:Prometheus Project;\n` + // Organization
                      `TEL;type=CELL;type=VOICE;waid=${ownerNumber}:${ownerNumber}\n` + // WhatsApp ID
                      `END:VCARD`;
        
        // Mempersiapkan pesan kontak
        const contactMessage = {
            contacts: {
                displayName: ownerName,
                contacts: [{ vcard }]
            }
        };

        try {
            // Mengirim pesan kontak
            await sock.sendMessage(s.from, contactMessage, { quoted: s });
        } catch (error) {
            console.error('[OWNER_CMD] Gagal mengirim kontak:', error);
            await s.reply("Gagal mengirim informasi kontak karena terjadi galat internal.");
        }
    }
};