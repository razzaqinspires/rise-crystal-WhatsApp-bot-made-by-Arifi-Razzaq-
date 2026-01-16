// plugins/tools/inspector.js
import util from 'util';
import fs from 'fs/promises';
import path from 'path';

export default {
    name: 'inspector',
    aliases: ['inspect', 'probe'],
    category: 'tools',
    description: 'Melakukan inspeksi mendalam terhadap modul JavaScript secara dinamis.',
    permission: { apply: ['owner'], do: { text: { prompt: "Akses ditolak. Alat diagnostik ini hanya untuk Sistem Penasihat." }}},
    
    async execute(sock, s) {
        if (!s.text) {
            return s.reply(
                "*INSPECTOR PROTOCOL*\n\n" +
                "Alat ini melakukan inspeksi modul JavaScript secara dinamis.\n\n" +
                "*Sintaks:*\n" +
                "`.inspector [impor] | [nama_modul]`\n\n" +
                "*Contoh:*\n" +
                "1. Modul Bawaan:\n   `.inspector fs | fs`\n" +
                "2. Destructuring Modul Eksternal:\n   `.inspector (proto, jidNormalizedUser) | @whiskeysockets/baileys`\n" +
                "3. Seluruh Modul (Wildcard):\n   `.inspector * as baileys | @whiskeysockets/baileys`"
            );
        }

        const parts = s.text.split('|').map(p => p.trim());
        if (parts.length !== 2) {
            return s.reply("Format perintah tidak valid. Gunakan sintaks: `.inspector [impor] | [nama_modul]`");
        }

        const [importString, moduleName] = parts;
        const tempDir = path.resolve(process.cwd(), 'tmp');

        await s.react('⏳');

        try {
            await fs.mkdir(tempDir, { recursive: true });
            const module = await import(moduleName);
            let targetToInspect;
            let inspectionTargetName = moduleName.replace(/[^a-zA-Z0-9]/g, '_');

            if (importString.startsWith('* as')) {
                targetToInspect = module;
                inspectionTargetName = importString.split('as')[1].trim();
            } else if (importString.startsWith('(') && importString.endsWith(')')) {
                const imports = importString.slice(1, -1).split(',').map(i => i.trim());
                targetToInspect = {};
                for (const imp of imports) {
                    if (imp in module) {
                        targetToInspect[imp] = module[imp];
                    }
                }
                inspectionTargetName = imports.join('_');
            } else {
                targetToInspect = module.default || module;
                inspectionTargetName = importString;
            }

            if (!targetToInspect || Object.keys(targetToInspect).length === 0) {
                 await s.react('⚠️');
                return s.reply(`Tidak dapat menemukan impor yang diminta dari modul '${moduleName}'.`);
            }

            const inspectionResult = util.inspect(targetToInspect, {
                showHidden: false,
                depth: 5,
                colors: false
            });

            const fileName = `inspection_${inspectionTargetName}_${Date.now()}.txt`;
            const filePath = path.join(tempDir, fileName);
            await fs.writeFile(filePath, inspectionResult, 'utf8');

            await sock.sendMessage(s.from, {
                document: { url: filePath },
                mimetype: 'text/plain',
                fileName: fileName,
                caption: `*INSPECTION REPORT*\n\n*Target:* \`${s.text}\`\n\nHasil inspeksi terlampir.`
            }, { quoted: s });
            
            await s.react('✅');
            await fs.unlink(filePath); // Hapus file sementara setelah dikirim

        } catch (error) {
            await s.react('❌');
            await s.reply(`*INSPECTION FAILED*\n\nTerjadi kesalahan saat mencoba menginspeksi modul '${moduleName}':\n\n\`\`\`${error.message}\`\`\``);
            console.error('[INSPECTOR] Error:', error);
        }
    }
};