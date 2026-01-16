// In memory of Dr. Arifi Razzaq - The architect of real-world senses.
// Saweria: https://saweria.co/arzzq

import './lib/prototypes.js';

// main.js
import cluster from 'cluster'
import os from 'os'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import readline from 'readline'
import {
  makeWASocket,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  DisconnectReason,
  Browsers,
  jidDecode
} from '@whiskeysockets/baileys'
import pino from 'pino'

import { color } from './lib/colors.js'
import config from './config.js'
import mainHandler from './handler.js'
import db from './lib/database.js'
import { plugins, loadPlugins, watchPlugins } from './lib/plugin-loader.js'
import { initializeScheduler } from './lib/scheduler.js'
import { initializeGroupStateManager } from './lib/group-state-manager.js'
import { serialize } from './lib/serializer.js'
import { saveMessage, getMessage, shouldSyncHistoryMessage } from './lib/store.js'

// -------------------------------
// Variabel global
// -------------------------------
let printQRInTerminal = false
let isUptimePaused = false

let lastProcessedTs = fs.existsSync('./database/lastTs.json') ? JSON.parse(fs.readFileSync('./database/lastTs.json')).ts : Date.now();

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// -------------------------------
// Logger helper
// -------------------------------
function makeLogger(level = 'info') {
  return pino({ level })
}

// ================================================================================= //
//                                  PROSES MASTER
// ================================================================================= //
if (cluster.isPrimary) {
  console.log(`${color.bold}${color.cyan}[MASTER] Master PID: ${process.pid}${color.reset}`)

  let worker = cluster.fork()

  const configPath = path.join(__dirname, 'config.js')
  fs.watchFile(configPath, () => {
    console.log(`${color.yellow}[MASTER] config.js berubah → restart worker...${color.reset}`)
    worker.kill()
  })

  cluster.on('exit', (deadWorker, code, signal) => {
    console.error(`${color.red}[MASTER] Worker ${deadWorker.process.pid} mati (code: ${code}, signal: ${signal})${color.reset}`)
    console.log(`${color.yellow}[MASTER] Restart worker baru dalam 5 detik...${color.reset}`)
    setTimeout(() => { worker = cluster.fork() }, 5000)
  })

  cluster.on('message', (workerRef, message) => {
    if (message?.type === 'restart') {
      console.log(`${color.yellow}[MASTER] Worker minta restart...${color.reset}`)
      workerRef.kill()
    }
    if (message?.type === 'pause_uptime') isUptimePaused = true
    if (message?.type === 'resume_uptime') isUptimePaused = false
  })

  // pretty uptime printing
  let lastWorkerLogTime = Date.now()
  const originalLog = console.log
  const originalError = console.error

  console.log = (...args) => {
    readline.clearLine(process.stdout, 0)
    process.stdout.write('\r')
    originalLog.apply(console, args)
    lastWorkerLogTime = Date.now()
  }
  console.error = (...args) => {
    readline.clearLine(process.stdout, 0)
    process.stdout.write('\r')
    originalError.apply(console, args)
    lastWorkerLogTime = Date.now()
  }

  setInterval(() => {
    if (!isUptimePaused) {
      const uptime = process.uptime()
      const uptimeString = `${color.green}[MASTER] Uptime: ${Math.floor(uptime / 3600)}h ${Math.floor((uptime % 3600) / 60)}m ${Math.floor(uptime % 60)}s${color.reset}`
      if (Date.now() - lastWorkerLogTime > 2000) {
        readline.clearLine(process.stdout, 0)
        process.stdout.write('\r' + uptimeString)
      }
    }
  }, 1000)

// ================================================================================= //
//                                  PROSES WORKER
// ================================================================================= //
} else {
  let sock = null

  const silentLogger = makeLogger('silent')
  const activeLogger = makeLogger(process.env.LOG_LEVEL || 'info')

  const messageCache = new Set()
  const workerStartTime = Date.now()

  async function connectToWhatsApp() {
    console.log(`${color.bold}${color.yellow}[WORKER] Worker PID: ${process.pid} start.${color.reset}`)
    await db.init()

    const { state: auth, saveCreds } = await useMultiFileAuthState(config.sessionPath || 'auth')
    const { version } = await fetchLatestBaileysVersion()

    const baseOptions = {
      version,
      logger: silentLogger,
      auth,
      printQRInTerminal,
      getMessage,
      shouldSyncHistoryMessage
    }

    const PairMounting = {
      ...baseOptions,
      browser: Browsers.ubuntu('Edge'),
      connectTimeoutMs: 60 * 1000,
      patchMessageBeforeSending: (msg) => msg,
      syncFullHistory: false
    }

    sock = makeWASocket(PairMounting)

    sock.ev.on('creds.update', saveCreds)

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update
      if (printQRInTerminal && qr) console.log("Scan QR Code:", qr)

      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode
        if (statusCode !== DisconnectReason.loggedOut && statusCode !== DisconnectReason.connectionClosed) {
          console.error(`${color.red}[WORKER] Koneksi terputus, exit biar master restart...${color.reset}`)
          process.exit(1)
        } else {
          console.log(`${color.green}[WORKER] Koneksi close bersih, reconnect...${color.reset}`)
          setTimeout(connectToWhatsApp, 2000)
        }
      } else if (connection === 'open') {
        console.log(`${color.green}${color.bold}[WORKER] Koneksi WhatsApp terbuka${color.reset}`)
        
        // --- INTEGRASI BARU ---
        try {
          initializeScheduler(sock, db)
          console.log('[MASTER-CONTROL] Manajer Status Grup telah diinisialisasi dan aktif.');
        } catch (e) {
            console.error(`${color.red}[FATAL] Gagal menginisialisasi Manajer Status Grup:`, e, color.reset);
        }
        // --- END INTEGRASI ---

        try {
          await loadPlugins()
          watchPlugins()
        } catch (e) {
          console.warn(`${color.yellow}[WORKER] scheduler warning:`, e, color.reset)
        }
      }
    })

    initializeGroupStateManager(sock, db);

sock.ev.on('messages.upsert', async (m) => {
  try {
    const handleMsg = async (msg, s) => {
      // --- DECODE SENDER ---
      s.sender = senderJid;
      
      // --- FILTER PARTICIPANTS GROUP ---
      let participants = [];
      if (isGroup && msg.message?.groupMessage?.participants) {
        participants = msg.message.groupMessage.participants
          .map(jid => jidDecode(jid))
          .filter(d => d?.server === 's.whatsapp.net') // hanya peserta WA asli
          .map(d => `${d.user}@s.whatsapp.net`);
      }

      // --- MASUKKAN SENDER (jika private atau belum ada di participants) ---
      if (!participants.includes(senderJid)) {
        participants.push(senderJid);
      }

      // --- LOOP PARTICIPANTS DAN SIMPAN PESAN ---
      for (const jid of participants) {
        try {
          saveMessage(msg);

          const groupId = isGroup ? msg.key.remoteJid : jid;
          if (!db.data.conversationArchive[groupId]) {
            db.data.conversationArchive[groupId] = [];
          }

          db.data.conversationArchive[groupId].push({
            sender: jid,
            text: s.text || s.body,
            timestamp: msgTimestamp
          });

          await mainHandler(sock, s, plugins, activeLogger, { q, messageCache, jid, msg, workerStartTime });
        } catch (err) {
          console.error('Error handling participant jid:', jid, err);
        }
      }
    };

    if (Array.isArray(m.messages)) {
      for (const msg of m.messages) {
        try {
          if (m.type === 'notify') {
            if (!msg || !msg.key || !msg.message) continue;
            if ((msg.messageTimestamp*1000) <= lastProcessedTs) continue;

            const messageId = msg.key.id;
            if (!messageId) continue;
            if (messageCache.has(messageId)) continue;
            messageCache.add(messageId);
            setTimeout(() => {
              messageCache.delete(messageId);
            }, 60 * 1000);

            // --- Ambil semua participant jika group ---
            let s = await serialize(sock, msg, db);
            if (!s) continue;

            await handleMsg(msg, s);
            lastProcessedTs = msg.messageTimestamp*1000;
            fs.writeFileSync('./database/lastTs.json', JSON.stringify({ ts: lastProcessedTs }));
          }
        } catch (err) {
          console.error(err);
        }
      }
    }
  } catch (err) {
    console.error(err);
  }
});
  }

  // graceful shutdown
  async function gracefulShutdown(reason, error) {
    console.error(`${color.bold}${color.red}[WORKER] Shutdown karena ${reason}${color.reset}`)
    if (error) console.error(error)
    try {
      if (db) {
        console.log(`${color.yellow}[SHUTDOWN] Simpan DB...${color.reset}`)
        await db._save()
        console.log(`${color.green}[SHUTDOWN] DB tersimpan.${color.reset}`)
      }
    } catch (e) {
      console.warn(`${color.yellow}[SHUTDOWN] DB save error:`, e, color.reset)
    }

    try {
      if (sock) {
        console.log(`${color.yellow}[SHUTDOWN] Tutup socket...${color.reset}`)
        await sock.end(undefined)
        console.log(`${color.green}[SHUTDOWN] Socket closed.${color.reset}`)
      }
    } catch (e) {
      console.warn(`${color.yellow}[SHUTDOWN] Socket close error:`, e, color.reset)
    }
    process.exit(1)
  }

  process.on('uncaughtException', (err) => gracefulShutdown('Uncaught Exception', err))
  process.on('unhandledRejection', (reason) => gracefulShutdown('Unhandled Rejection', reason))
  process.on('SIGINT', () => gracefulShutdown('SIGINT'))

  connectToWhatsApp()
}
