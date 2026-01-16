// plugins/ai/ai_experiment.js
// Eksperimental AI Command – Owner Only
// Menghubungkan bot ke LLM (Groq provider) dengan memori internal
// Hidden dari help publik

import fs from 'fs'
import path from 'path'
import { getGroqResponse } from '../../lib/groq-provider.js'
import config from '../../config.js'
import { sessionManager } from '../../lib/session-manager.js'

const MESSAGES_JSONL = path.resolve(process.cwd(), 'messages.jsonl')
const TRAINING_JSONL = path.resolve(process.cwd(), 'training.jsonl')

function scrubPII(text) {
  if (!text) return text
  let t = text
  t = t.replace(/(?:\+62|62|0)\d{6,15}/g, '[REDACTED_PHONE]')
  t = t.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-z]{2,}/gi, '[REDACTED_EMAIL]')
  return t
}

function appendTrainingExample(obj) {
  fs.appendFileSync(TRAINING_JSONL, JSON.stringify(obj) + '\n', 'utf8')
}

function loadLastN(filePath, n = 10) {
  if (!fs.existsSync(filePath)) return []
  const lines = fs.readFileSync(filePath, 'utf8').trim().split('\n').filter(Boolean)
  return lines.slice(-n).map(l => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
}

export default {
  name: 'ai_experiment',
  aliases: ['aiexp', 'aictrl'],
  category: 'ai',
  hidden: true, // tidak muncul di help publik
  description: 'Kontrol AI eksperimen (owner only).',
  permission: {
    apply: ['owner']
  },

  async execute(sock, s, db) {
    if (!s.isOwner) return

    const sub = (s.args[0] || '').toLowerCase()

    if (!sub || sub === 'help') {
      return s.reply(`🧪 AI Experiment Controls
.aiexp enable / disable
.aiexp reply [teks]         → paksa AI menjawab
.aiexp learn confirm        → tambahkan contoh ke training.jsonl
.aiexp stats                → statistik dataset
.aiexp memory tail [N]      → tampilkan N pesan terakhir`)
    }

    if (sub === 'enable') {
      db.data.system.aiExperiment = true
      await db.write()
      return s.reply('✅ AI Experiment *enabled*')
    }

    if (sub === 'disable') {
      db.data.system.aiExperiment = false
      await db.write()
      return s.reply('⛔ AI Experiment *disabled*')
    }

    if (sub === 'stats') {
      const trainCount = fs.existsSync(TRAINING_JSONL)
        ? fs.readFileSync(TRAINING_JSONL, 'utf8').trim().split('\n').filter(Boolean).length
        : 0
      return s.reply(`📊 Dataset Stats:\n• Training examples: ${trainCount}`)
    }

    if (sub === 'memory' && s.args[1] === 'tail') {
      const n = parseInt(s.args[2] || '10', 10)
      const tail = loadLastN(MESSAGES_JSONL, n)
      if (!tail.length) return s.reply('Memori kosong.')
      const preview = tail.map((t, i) => `${i+1}. ${t.from} → ${t.text || ''}`).join('\n')
      return s.reply(`Last ${tail.length} messages:\n${preview}`)
    }

    if (sub === 'reply') {
      let promptText = s.args.slice(1).join(' ')
      if (!promptText && s.quoted) promptText = s.quoted.text || s.quoted.body || ''
      if (!promptText) return s.reply('❌ Harap beri teks atau quote pesan.')

      const history = loadLastN(MESSAGES_JSONL, 6).map(h => ({ role: 'user', content: scrubPII(h.text) }))
      const resp = await getGroqResponse(promptText, {}, history, 'EXPERIMENTAL OWNER MODE')
      return s.reply(`🧪 AI:\n${resp}`)
    }

    if (sub === 'learn' && s.args[1] === 'confirm') {
      if (!s.quoted) return s.reply('❌ Harap quote respon asisten untuk disimpan.')
      const userText = s.quoted?.contextInfo?.quotedMessage?.conversation || null
      const assistantText = s.quoted.text || s.quoted.body
      if (!userText || !assistantText) return s.reply('❌ Tidak bisa menemukan pasangan user→assistant.')
      appendTrainingExample({
        input: `User: ${scrubPII(userText)}\nAssistant:`,
        output: scrubPII(assistantText),
        meta: { addedBy: s.sender, date: Date.now() }
      })
      return s.reply('✅ Contoh berhasil ditambahkan ke training.jsonl')
    }
    
    if (sub === 'setmodel') {
      const newModel = s.args[1]
      if (!newModel) return s.reply('❌ Harap tuliskan nama model. Contoh:\n.aiexp setmodel orion-2')

      db.data.system.crystalModel = newModel
      await db.write()
      return s.reply(`✅ Model CRYSTAL berhasil diganti menjadi *${newModel}*`)
    }

    if (sub === 'getmodel') {
      const current = db.data.system.crystalModel || 'orion-1'
      return s.reply(`🧪 Model CRYSTAL saat ini: *${current}*`)
    }

    return s.reply('❌ Sub-perintah tidak dikenal. Gunakan `.aiexp help`')
  }
}