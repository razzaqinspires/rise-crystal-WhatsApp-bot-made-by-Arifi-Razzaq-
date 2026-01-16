// plugins/ai/ai_public.js
// Command publik untuk menggunakan CRYSTAL AI (powered by model ORION-1)

import { getGroqResponse } from '../../lib/groq-provider.js'
import fs from 'fs'
import path from 'path'

const MESSAGES_JSONL = path.resolve(process.cwd(), 'messages.jsonl')

function loadLastN(filePath, n = 5) {
  if (!fs.existsSync(filePath)) return []
  const lines = fs.readFileSync(filePath, 'utf8').trim().split('\n').filter(Boolean)
  return lines.slice(-n).map(l => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
}

export default {
  name: 'crystal',
  aliases: ['nova','ai','ask'],
  category: 'ai',
  description: 'Gunakan kecerdasan buatan CRYSTAL (model ORION-1) untuk menjawab pertanyaan.',
  hidden: false,
  permission: {
    apply: [] // publik
  },

  async execute(sock, s, db) {
    const promptText = s.args.join(' ')
    if (!promptText) {
      return s.reply('❌ Harap tuliskan pertanyaan, contoh:\n.crystal apa itu black hole?')
    }

    const history = loadLastN(MESSAGES_JSONL, 5).map(h => ({ role: 'user', content: h.text || '' }))

    const modelName = db?.data?.system?.crystalModel || 'orion-1'

const systemPrompt = `You are CRYSTAL, a friendly and knowledgeable AI assistant.
Your underlying model is ${modelName.toUpperCase()}, an experimental LLM built by the developers of this bot.
Always answer clearly, helpfully, and in Indonesian unless user requests otherwise.`

    const resp = await getGroqResponse(promptText, {}, history, systemPrompt)

    if (!resp) return s.reply('⚠️ CRYSTAL gagal merespons, coba lagi nanti.')

    return s.reply(`✨ *CRYSTAL (${modelName.toUpperCase()})*:\n${resp}`)
  }
}