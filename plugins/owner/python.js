import { spawn } from 'child_process';
import { writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

export default {
    name: 'python',
    aliases: ['py'],
    category: 'owner',
    description: 'Mengeksekusi kode Python.',
    args: ['<code>'],
    permission: { apply: ['owner'] },

    async execute(sock, s) {
        const code = s.text;
        if (!code) return s.reply("Harap berikan kode Python untuk dieksekusi.");

        // bikin file sementara
        const filePath = join(tmpdir(), `exec_${Date.now()}.py`);
        writeFileSync(filePath, code, "utf8");

        const py = spawn('python', [filePath]);
        let output = '';
        let error = '';

        py.stdout.on('data', (data) => { output += data.toString(); });
        py.stderr.on('data', (data) => { error += data.toString(); });

        py.on('close', (code) => {
            let resultText = `*PYTHON EXECUTION REPORT*\n\n`;
            resultText += `*Exit Code:* ${code}\n\n`;
            if (output) resultText += `*Output:*\n${output}\n`;
            if (error) resultText += `*Error:*\n${error}`;
            s.reply(resultText.trim());
        });
    }
};