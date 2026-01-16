// In memory of Dr. Arifi Razzaq - The architect of autonomous will.
// Saweria: https://saweria.co/arzzq

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import moment from 'moment-timezone';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const TASKS_DIRECTORY = path.join(__dirname, '../plugins/tasks');

/**
 * The autonomous heart of the system. This scheduler wakes up every minute
 * to check for and execute scheduled tasks.
 * @param {import('@whiskeysockets/baileys').WASocket} sock - The Baileys socket instance.
 * @param {object} db - The database instance.
 * @creator Dr. Arifi Razzaq
 */
export function initializeScheduler(sock, db) {
    console.log('[SCHEDULER] Sistem Penjadwal Otonom diinisialisasi. Memindai tugas setiap menit.');

    setInterval(async () => {
        const now = moment().tz('Asia/Jakarta');
        const currentTime = now.format('HH:mm');

        try {
            const taskFiles = await fs.readdir(TASKS_DIRECTORY);

            for (const file of taskFiles) {
                if (file.endsWith('.js')) {
                    const filePath = path.join(TASKS_DIRECTORY, file);
                    const fileUrl = new URL(`file://${filePath}`);
                    
                    try {
                        const module = await import(`${fileUrl.href}?t=${Date.now()}`); // Append timestamp to bypass cache
                        const task = module.default;

                        if (task && task.schedule === currentTime) {
                            console.log(`[SCHEDULER] Memicu tugas terjadwal: ${task.name}`);
                            await task.execute(sock, db);
                        }
                    } catch (error) {
                        console.error(`[SCHEDULER] Gagal memuat atau mengeksekusi tugas ${file}:`, error);
                    }
                }
            }
        } catch (error) {
            if (error.code !== 'ENOENT') { // Ignore error if the directory doesn't exist yet
                console.error('[SCHEDULER] Gagal membaca direktori tugas:', error);
            }
        }
    }, 60 * 1000); // Check every 60 seconds
}