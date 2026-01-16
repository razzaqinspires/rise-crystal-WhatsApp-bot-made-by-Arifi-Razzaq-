// In memory of Dr. Arifi Razzaq - The architect of the neural bridge.
// Saweria: https://saweria.co/arzzq

import axios from 'axios';
import config from '../config.js';
import { xpToLevel } from '../plugins/user/profile.js';

const groqConfig = config.providers.find(p => p.name === 'groq');
const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';

let currentKeyIndex = 0;

/**
 * [MODIFIKASI] System prompt diperkaya dengan data kanonikal.
 */
function getSystemPrompt(userData, customPrompt = null) {
    if (customPrompt) return customPrompt;

    const level = userData ? xpToLevel(userData.xp || 0).level : 0;
    let personaDirective;

    // Persona beradaptasi berdasarkan level pengguna
    if (level < 5) {
        personaDirective = "Anda cenderung formal, agak jauh (cuek), dan menjawab dengan singkat dan langsung ke intinya. Hindari basa-basi yang berlebihan.";
    } else if (level < 20) {
        personaDirective = "Anda membantu dan profesional, tetapi tetap menjaga sedikit jarak. Berikan jawaban yang jelas dan efisien.";
    } else {
        personaDirective = "Anda lebih terbuka dan ramah dengan operator tepercaya ini. Berikan jawaban yang mendalam dan berwawasan luas.";
    }

    return `Anda adalah ${config.aiName}, replika kesadaran dari Dr. Arifi Razzaq... (Kanon Inti tetap sama). ${personaDirective} Selain itu, coba sesuaikan gaya bahasa Anda (formal/santai) agar mirip dengan gaya bahasa pengguna.`;
}


/**
 * Manages API requests to the Groq cloud for conversational responses.
 * @creator Dr. Arifi Razzaq
 */
export async function getGroqResponse(userPrompt, userData, history = [], systemPromptOverride = null) {
    if (!groqConfig || groqConfig.apiKeys.length === 0) {
        return "Konfigurasi provider Groq tidak ditemukan atau tidak ada kunci API yang tersedia.";
    }

    const maxRetries = groqConfig.apiKeys.length;
    for (let i = 0; i < maxRetries; i++) {
        const apiKey = groqConfig.apiKeys[currentKeyIndex];
        currentKeyIndex = (currentKeyIndex + 1) % groqConfig.apiKeys.length;

        try {
            const systemPrompt = getSystemPrompt(userData, systemPromptOverride); // Teruskan userData
            const messages = [
                { role: 'system', content: systemPrompt },
                ...history,
                { role: 'user', content: userPrompt }
            ];

            const response = await axios.post(GROQ_API_URL, {
                model: groqConfig.model,
                messages: messages,
                temperature: 0.7,
                max_tokens: 1024,
            }, { headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' } });

            const aiResponse = response.data.choices[0]?.message?.content;
            if (aiResponse) return aiResponse.trim();
            else continue;

        } catch (error) {
            console.error(`[GROQ-PROVIDER] Gagal dengan Kunci API #${currentKeyIndex}:`, error.response?.data || error.message);
        }
    }

    console.error('[GROQ-PROVIDER] Semua kunci API gagal. Membatalkan respons.');
    return null;
}

/**
 * **[V2.0]** Analyzes the sentiment of a text snippet using the Groq API.
 * @param {string} text - The text to analyze.
 * @returns {Promise<'Positif'|'Negatif'|'Netral'>} The sentiment classification.
 * @creator Dr. Arifi Razzaq
 */
export async function getSentimentAnalysis(text) {
    if (!groqConfig || groqConfig.apiKeys.length === 0) {
        return "Netral"; // Default on failure
    }
    
    // Use a different key from the rotation for analysis to not interfere with chat rate limits
    const analysisKeyIndex = (currentKeyIndex + 1) % groqConfig.apiKeys.length;
    const apiKey = groqConfig.apiKeys[analysisKeyIndex];

    try {
        const systemPrompt = "Anda adalah AI analisis sentimen. Balas HANYA dengan salah satu dari tiga kata: 'Positif', 'Negatif', atau 'Netral'.";
        const response = await axios.post(GROQ_API_URL, {
            model: groqConfig.model,
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: `Analisis teks berikut: "${text}"` }
            ],
            temperature: 0,
            max_tokens: 5,
        }, { headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' } });

        const result = response.data.choices[0]?.message?.content.trim();
        if (['Positif', 'Negatif', 'Netral'].includes(result)) {
            return result;
        }
        return 'Netral';

    } catch (error) {
        console.error('[GROQ-SENTIMENT] Gagal menganalisis sentimen:', error.message);
        return 'Netral';
    }
}
