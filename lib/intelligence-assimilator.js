// lib/intelligence-assimilator.js
import config from '../config.js';
import { getGroqResponse } from './groq-provider.js';
import fs from 'fs/promises';

// --- Parameter Matriks Kognitif ---
const WEIGHTS = {
    messageCount: 0.8,    // Pesan baru sangat meningkatkan tekanan
    timeElapsed: 0.00001, // Tekanan meningkat perlahan seiring waktu
    agentActivity: 1.5    // Aktivitas agen mengurangi tekanan secara signifikan
};
const PRESSURE_THRESHOLD = 100; // Ambang batas untuk memicu asimilasi
let lastAssimilationTime = {};  // Per-grup

/**
 * Menghitung tekanan kognitif untuk sebuah grup.
 * @returns {number} Skor tekanan.
 */
function calculateCognitivePressure(groupId, db) {
    const archive = db.data.conversationArchive[groupId] || [];
    const now = Date.now();
    
    if (!lastAssimilationTime[groupId]) lastAssimilationTime[groupId] = now;
    
    const messageCount = archive.length;
    const timeSinceLast = now - lastAssimilationTime[groupId];
    // Placeholder untuk aktivitas agen, bisa diintegrasikan lebih dalam nanti
    const agentActivity = db.data.system.totalCommandsExecuted - (db.data.system.lastAssimilationCommandCount || 0);

    const pressure = (WEIGHTS.messageCount * messageCount) + 
                     (WEIGHTS.timeElapsed * timeSinceLast) - 
                     (WEIGHTS.agentActivity * agentActivity);
    
    return pressure;
}


/**
 * Memproses batch percakapan, mengubahnya menjadi pengetahuan, dan menyimpannya.
 */
async function processConversationBatch(groupId, db) {
    console.log(`[ASSIMILATOR] Memulai proses asimilasi untuk grup ${groupId}...`);
    const archive = db.data.conversationArchive[groupId] || [];
    if (archive.length === 0) return;

    // 1. Pra-pemrosesan oleh mesin internal
    const structuredData = archive.map(msg => `[${new Date(msg.timestamp).toLocaleTimeString()}] ${msg.sender.split('@')[0]}: ${msg.text}`).join('\n');
    
    // 2. Penyempurnaan oleh Groq
    const prompt = `Anda adalah AI Analis Data. Konversikan log percakapan mentah ini menjadi format Q&A dan poin-poin pengetahuan yang ringkas, non-redundan, dan netral untuk tujuan training LLM. Abaikan obrolan ringan. Fokus pada pertanyaan, jawaban, dan pernyataan faktual.\n\nLOG:\n${structuredData}`;
    const refinedKnowledge = await getGroqResponse(prompt, null, [], prompt);

    if (refinedKnowledge) {
        // 3. Simpan ke JSONL (otak LLM)
        const knowledgeEntry = JSON.stringify({
            sourceGroup: groupId,
            processedAt: Date.now(),
            knowledge: refinedKnowledge
        }) + '\n';
        
        await fs.appendFile(config.jsonlPath, knowledgeEntry);
        console.log(`[ASSIMILATOR] Pengetahuan baru telah diasimilasi ke ${config.jsonlPath}`);
    }

    // 4. Reset arsip percakapan dan metrik
    db.data.conversationArchive[groupId] = [];
    lastAssimilationTime[groupId] = Date.now();
    db.data.system.lastAssimilationCommandCount = db.data.system.totalCommandsExecuted;
}


/**
 * Fungsi utama yang dipanggil setelah setiap pesan untuk memeriksa tekanan.
 */
export function checkCognitivePressure(groupId, db) {
    const pressure = calculateCognitivePressure(groupId, db);
    // console.log(`[COGNITIVE-PULSE] Grup: ${groupId} | Tekanan: ${pressure.toFixed(2)} / ${PRESSURE_THRESHOLD}`);
    
    if (pressure > PRESSURE_THRESHOLD) {
        processConversationBatch(groupId, db).catch(e => console.error(`[ASSIMILATOR] Gagal memproses batch:`, e));
    }
}