// lib/store.js
import fs from 'fs'
import path from 'path'
import zlib from 'zlib'
import { proto } from '@whiskeysockets/baileys'

// Lokasi file utama
const JSON_FILE = path.resolve(process.cwd(), 'messages.json')
const JSONL_FILE = path.resolve(process.cwd(), 'messages.jsonl')
const ARCHIVE_DIR = path.resolve(process.cwd(), 'archives')
const ARCHIVE_RETENTION_DAYS = 30 // default 30 hari

if (!fs.existsSync(ARCHIVE_DIR)) fs.mkdirSync(ARCHIVE_DIR, { recursive: true })

// Muat data dari JSON
let messageStore = []
try {
  if (fs.existsSync(JSON_FILE)) {
    const raw = fs.readFileSync(JSON_FILE, 'utf8')
    if (raw && raw.trim()) messageStore = JSON.parse(raw)
  }
} catch {
  messageStore = []
}

// Index ID unik
const messageIndex = new Set(messageStore.map(m => m.id))

// Helper tulis JSON
function writeJsonSync(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8')
}

// Rebuild JSONL
function recoverJSONL() {
  const lines = messageStore.map(obj => JSON.stringify(obj)).join('\n')
  fs.writeFileSync(JSONL_FILE, lines + (lines ? '\n' : ''), 'utf8')
  console.log(`[STORE] JSONL rebuilt (${messageStore.length} records)`)
}

// Jika JSONL tidak ada → rebuild
if (!fs.existsSync(JSONL_FILE) || fs.statSync(JSONL_FILE).size === 0) {
  recoverJSONL()
}

// Arsip otomatis
function archiveOldMessages() {
  const nowSec = Math.floor(Date.now() / 1000)
  const thresholdSec = ARCHIVE_RETENTION_DAYS * 86400

  const fresh = []
  const old = []

  for (const m of messageStore) {
    if (!m.timestamp) {
      fresh.push(m)
      continue
    }
    if (nowSec - m.timestamp > thresholdSec) old.push(m)
    else fresh.push(m)
  }

  if (old.length > 0) {
    const archiveName = `messages-${new Date().toISOString().slice(0, 7)}.json.gz`
    const archivePath = path.join(ARCHIVE_DIR, archiveName)

    const gzipped = zlib.gzipSync(Buffer.from(JSON.stringify(old, null, 2), 'utf8'))
    fs.writeFileSync(archivePath, gzipped)
    console.log(`[STORE] Archived ${old.length} messages -> ${archivePath}`)

    messageStore = fresh
    writeJsonSync(JSON_FILE, messageStore)
    recoverJSONL()
  }
}

// Canonicalize entry
function canonicalizeEntry(msg) {
  const id = msg?.key?.id || (`${msg?.key?.remoteJid || 'unknown'}_${Date.now()}`)
  const from = msg?.key?.participant || msg?.key?.remoteJid || null
  const to = msg?.key?.remoteJid || null
  const ts = (typeof msg?.messageTimestamp === 'number')
    ? Math.floor(msg.messageTimestamp)
    : Math.floor(Date.now() / 1000)

  let text = null
  try {
    const m = msg.message || {}
    if (m.conversation) text = m.conversation
    else if (m.extendedTextMessage?.text) text = m.extendedTextMessage.text
    else if (m.imageMessage?.caption) text = m.imageMessage.caption
    else if (m.videoMessage?.caption) text = m.videoMessage.caption
    else if (m.documentMessage?.caption) text = m.documentMessage.caption
    else if (m.templateButtonReplyMessage?.selectedId) text = m.templateButtonReplyMessage.selectedId
    else if (m.buttonResponseMessage?.selectedButtonId) text = m.buttonResponseMessage.selectedButtonId
  } catch {
    text = null
  }

  const type = Object.keys(msg.message || {})[0] || 'unknown'

  return {
    id,
    from,
    to,
    timestamp: ts,
    text,
    type,
    rawMeta: { key: msg.key || null }
  }
}

// Simpan pesan
export function saveMessage(msg) {
  try {
    if (!msg?.key) return
    const entry = canonicalizeEntry(msg)
    if (!entry.id || messageIndex.has(entry.id)) return

    messageStore.push(entry)
    messageIndex.add(entry.id)

    writeJsonSync(JSON_FILE, messageStore)
    fs.appendFileSync(JSONL_FILE, JSON.stringify(entry) + '\n', 'utf8')

    archiveOldMessages()
  } catch (e) {
    console.error('[STORE] saveMessage error:', e)
  }
}

// Untuk Baileys
export async function getMessage(key) {
  const id = key?.id || (typeof key === 'string' ? key : null)
  if (!id) return undefined
  const found = messageStore.find(m => m.id === id)
  return found ? { conversation: found.text || '' } : undefined
}

export function shouldSyncHistoryMessage(msg) {
  if (!msg) return false
  if (msg.syncType && msg.syncType === proto.HistorySync.HistorySyncType.INITIAL_BOOTSTRAP) return true
  if (typeof msg.chunkOrder === 'number' && msg.chunkOrder > 0) return true
  if (msg.fullHistorySyncOnDemandRequestMetadata) return true
  return false
}
