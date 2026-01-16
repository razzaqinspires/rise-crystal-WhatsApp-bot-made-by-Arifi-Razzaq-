import fs from 'fs';
import path from 'path';
import archiver from 'archiver';

export default {
    name: 'backup',
    aliases: ['zip'],
    category: 'owner',
    description: 'Membuat dan mengirim backup file skrip bot.',
    args: ['--script'],
    permission: { apply: ['owner'] },

    async execute(sock, s) {
        if (s.args[0] !== '--script') {
            return s.reply("Argumen tidak valid. Gunakan: .backup --script");
        }

        await s.reply("Memulai Protokol Backup Cerdas... Mengarsip file-file penting.");

        const timestamp = new Date().toISOString().replace(/:/g, '-');
        const zipFileName = `backup-rise-crystals-${timestamp}.zip`;
        const outputPath = path.join(process.cwd(), zipFileName);

        const output = fs.createWriteStream(outputPath);
        const archive = archiver('zip', {
            zlib: { level: 9 } // Kompresi level maksimal
        });

        // Menangani event saat proses zip selesai atau gagal
        output.on('close', async () => {
            console.log(`[BACKUP] Arsip berhasil dibuat: ${zipFileName} (${(archive.pointer() / 1024 / 1024).toFixed(2)} MB)`);
            
            await s.reply(`Proses backup selesai. Mengirim file arsip...`);
            
            // Mengirim file zip sebagai dokumen
            await sock.sendMessage(s.from, {
                document: { stream: fs.createReadStream(outputPath) },
                mimetype: 'application/zip',
                fileName: zipFileName
            }, { quoted: s });

            // Membersihkan file zip setelah dikirim
            fs.unlinkSync(outputPath);
            console.log(`[BACKUP] File arsip sementara '${zipFileName}' telah dihapus.`);
        });

        archive.on('error', (err) => {
            throw err;
        });

        // Mengarahkan output archiver ke file zip
        archive.pipe(output);

        // [LOGIKA PEMILIHAN CERDAS]
        // Mengarsipkan semua file kecuali yang tidak penting
        archive.glob('**/*', {
            cwd: process.cwd(),
            ignore: [
                'node_modules/**', // Abaikan semua dependensi
                'sessions/**',     // Abaikan semua file sesi
                'database/**',     // Abaikan semua file database
                '*.zip'            // Abaikan file backup sebelumnya
            ]
        });

        // Secara eksplisit menambahkan file-file penting yang mungkin terabaikan
        archive.file('database/db.json', { name: 'database/db.json' });
        archive.file('sessions/creds.json', { name: 'sessions/creds.json' });
        
        // Finalisasi arsip
        await archive.finalize();
    }
};