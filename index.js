// index.js - Master Controller & Real-time Listener
import cluster from 'cluster';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import readline from 'readline';
import {
  makeWASocket,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  DisconnectReason,
  Browsers
} from '@whiskeysockets/baileys';
import pino from 'pino';
import { color } from './src/lib/colors.js'; // Path disesuaikan ke /src

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const workerPath = path.join(__dirname, 'src', 'main.js');
const configPath = path.join(__dirname, 'src', 'config.js');

// --- HANYA PROSES MASTER YANG MENJALANKAN INI ---
if (cluster.isPrimary) {
    console.log(`${color.bold}${color.cyan}[MASTER] Master PID: ${process.pid}${color.reset}`);

    let worker = cluster.fork();

    cluster.on('exit', (deadWorker, code, signal) => {
        console.error(`${color.red}[MASTER] Worker ${deadWorker.process.pid} mati (code: ${code}, signal: ${signal})${color.reset}`);
        if (code !== 0 && signal !== 'SIGINT') { // Jangan restart jika shutdown normal
            console.log(`${color.yellow}[MASTER] Restart worker baru dalam 5 detik...${color.reset}`);
            setTimeout(() => { worker = cluster.fork(); }, 5000);
        }
    });

    // --- KONEKSI BAİLEYS DI-MANAGE OLEH MASTER UNTUK KECEPATAN MAKSIMAL ---
    async function connectAndListen() {
        const { state, saveCreds } = await useMultiFileAuthState('./sessions');
        const { version } = await fetchLatestBaileysVersion();
        const logger = pino({ level: 'silent' });

        const sock = makeWASocket({
            version,
            logger,
            auth: state,
            printQRInTerminal: true,
            browser: Browsers.ubuntu('Edge'),
            syncFullHistory: false // Master tidak perlu sinkronisasi penuh
        });

        sock.ev.on('creds.update', saveCreds);

        sock.ev.on('connection.update', (update) => {
            const { connection, lastDisconnect, qr } = update;
            if (connection === 'open') {
                console.log(`${color.green}[MASTER-LISTENER] Koneksi WhatsApp terbuka. Siap memancarkan event...${color.reset}`);
                // Kirim referensi soket ke worker yang baru dibuat
                worker.send({ type: 'socket_instance', sock });
            } else if (connection === 'close') {
                const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
                console.log(`${color.red}[MASTER-LISTENER] Koneksi terputus. Reconnect: ${shouldReconnect}${color.reset}`);
                if (shouldReconnect) setTimeout(connectAndListen, 5000);
            }
        });

        // --- INTI DARI PENINGKATAN KECEPATAN ---
        // Master menangkap event dan langsung memancarkannya ke worker.
        sock.ev.on('messages.upsert', m => {
            // Mengirim data mentah ke worker untuk diproses.
            // Ini meminimalkan pekerjaan di master.
            if (worker.isConnected()) {
                worker.send({ type: 'messages.upsert', data: m });
            }
        });
        
        // Memantau worker jika perlu mengirim ulang instance sock
        cluster.on('fork', (newWorker) => {
            worker = newWorker;
            if (sock.user) { // Jika koneksi sudah ada, kirim instance sock
                 setTimeout(() => worker.send({ type: 'socket_instance', sock }), 2000);
            }
        });
    }

    connectAndListen().catch(err => console.error("[MASTER-FATAL] Gagal terhubung:", err));

} else {
    // --- HANYA PROSES WORKER YANG MENJALANKAN INI ---
    import(workerPath);
}