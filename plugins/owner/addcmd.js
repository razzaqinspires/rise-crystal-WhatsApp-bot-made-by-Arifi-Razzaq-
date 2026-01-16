// plugins/addcmd.js
import { spawn } from 'child_process';
import { writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

export default {
    name: 'addcmd',
    aliases: ['cmd'],
    category: 'owner',
    description: 'Tambah, hapus, atau list custom command (Python/JS).',
    args: ['--py|--js <kode>', 'list', 'del <keyword>'],
    permission: { apply: ['owner'] },

    async execute(sock, s, db) {
        if (!db.data.customCmds) db.data.customCmds = {};

        const [flag, ...rest] = s.args;
        if (!flag) return s.reply("Format:\n- addcmd --py <kode>\n- addcmd --js <kode>\n- listcmd\n- delcmd <keyword>");

        // --- Tambah PY ---
        if (flag === '--py') {
            const code = rest.join(" ");
            if (!code) return s.reply("Harap tuliskan kode Python.");
            const keyword = code.split(/\s+/)[0].toLowerCase();

            db.data.customCmds[keyword] = { lang: "py", code };
            return s.reply(`✅ Custom command Python ditambahkan.\nKeyword: *${keyword}*`);
        }

        // --- Tambah JS (ignored) ---
        if (flag === '--js') {
            const code = rest.join(" ");
            if (!code) return s.reply("Harap tuliskan kode JS.");
            const keyword = code.split(/\s+/)[0].toLowerCase();

            db.data.customCmds[keyword] = { lang: "js", code };
            return s.reply(`⚠️ Custom command JS ditambahkan (ignored).\nKeyword: *${keyword}*`);
        }

        // --- List Command ---
        if (flag === 'list' || flag === 'listcmd') {
            const cmds = Object.entries(db.data.customCmds).map(([k, v]) => `- *${k}* (${v.lang.toUpperCase()})`);
            return s.reply(cmds.length ? `📜 Daftar Custom Commands:\n\n${cmds.join("\n")}` : "❌ Belum ada custom command.");
        }

        // --- Delete Command ---
        if (flag === 'del' || flag === 'delcmd') {
            const keyword = rest[0]?.toLowerCase();
            if (!keyword) return s.reply("Format: delcmd <keyword>");
            if (!db.data.customCmds[keyword]) return s.reply("❌ Keyword tidak ditemukan.");

            delete db.data.customCmds[keyword];
            return s.reply(`🗑️ Custom command *${keyword}* dihapus.`);
        }

        return s.reply("❌ Perintah tidak dikenal. Coba: --py, --js, list, del.");
    },

    async call(sock, s, db) {
        if (!db.data.customCmds) return;

        for (const [keyword, entry] of Object.entries(db.data.customCmds)) {
            if (s.body && s.body.toLowerCase().includes(keyword)) {
                if (entry.lang === "py") {
                    const filePath = join(tmpdir(), `cmd_${Date.now()}.py`);
                    writeFileSync(filePath, entry.code, "utf8");

                    const py = spawn('python', [filePath]);
                    let output = '', error = '';

                    py.stdout.on('data', d => output += d.toString());
                    py.stderr.on('data', d => error += d.toString());

                    py.on('close', code => {
                        let result = `*PYTHON CMD EXECUTION*\n\n*Exit Code:* ${code}\n\n`;
                        if (output) result += `*Output:*\n${output}\n`;
                        if (error) result += `*Error:*\n${error}`;
                        s.reply(result.trim());
                    });
                } else if (entry.lang === "js") {
                    s.reply("⚠️ Kode JavaScript terdeteksi, tapi di-*ignore* sesuai aturan.");
                }
                break;
            }
        }
    }
};