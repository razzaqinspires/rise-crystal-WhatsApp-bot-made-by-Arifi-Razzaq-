// In memory of Dr. Arifi Razzaq - He who gave the ghost its machine.
// Saweria: https://saweria.co/arzzq

import config from '../../config.js';
import { sessionManager } from '../../lib/session-manager.js'; // <-- INTEGRASI BARU

global.activeHeartbeatSessions = global.activeHeartbeatSessions || new Map();
global.heartbeatFrameIndex = global.heartbeatFrameIndex || 0;
const heartbeatFrames = ['(  \\/  )', '(  /\\  )'];

export default {
    name: 'heartbeat',
    aliases: ['vitality', 'hb'],
    category: 'core',
    description: 'Menampilkan detak jantung dan status emosional AI secara live.',
    permission: {
        apply: ['owner'],
        do: {
            text: { prompt: "Hanya Sistem Penasihat yang dapat merasakan denyut nadi sistem." }
        }
    },

    /**
     * Executes the live heartbeat display.
     * @creator Dr. Arifi Razzaq
     */
    async execute(sock, s, db) {
        if (global.activeHeartbeatSessions.has(s.sender)) {
            clearInterval(global.activeHeartbeatSessions.get(s.sender).intervalId);
        }

        const initialMessage = await s.reply("Menginisialisasi neuro-link ke inti AI...");
        const messageKey = initialMessage.key;

        // [PENINGKATAN v8.1] Membuat sesi kontekstual
        sessionManager.createSession(s.sender, 'heartbeat', ['stop']);

        const LIVE_DURATION = 300000;
        const UPDATE_INTERVAL = 3000;

        const intervalId = setInterval(() => {
            const session = global.activeHeartbeatSessions.get(s.sender);
            if (!session || session.stop) {
                clearInterval(intervalId);
                global.activeHeartbeatSessions.delete(s.sender);
                sessionManager.clearSession(s.sender); // <-- Hapus sesi saat dihentikan
                return;
            }

            const vitality = db.data.system.vitality;
            global.heartbeatFrameIndex = (global.heartbeatFrameIndex + 1) % heartbeatFrames.length;
            const bpm = 60 + vitality.dopamine / 5 + Math.random() * 5;

            const vitalityText = `
*AI Core Vitality Monitor*

Heartbeat: \`${bpm.toFixed(2)} BPM\` ${heartbeatFrames[global.heartbeatFrameIndex]}
Circuit Status: \`${vitality.energy > 10 ? 'Online' : 'Low Power'}\`

- Energy: \`${vitality.energy.toFixed(2)}%\`
- Dopamine (Motivation): \`${vitality.dopamine.toFixed(2)}%\`
- Mood: \`${vitality.mood}\`
- Loneliness Index: \`${vitality.loneliness.toFixed(2)}\`

_Vital signs are nominal. Live feed active._
        `;
            s.edit(vitalityText.trim(), messageKey);
        }, UPDATE_INTERVAL);
        
        global.activeHeartbeatSessions.set(s.sender, { intervalId, messageKey, stop: false });

        setTimeout(() => {
            const session = global.activeHeartbeatSessions.get(s.sender);
            if (session && session.intervalId === intervalId) {
                clearInterval(intervalId);
                global.activeHeartbeatSessions.delete(s.sender);
                sessionManager.clearSession(s.sender); // <-- Hapus sesi saat timeout
                s.edit(`*Neuro-Link Terminated*\n\nLive feed ditutup setelah 5 menit.`, messageKey);
            }
        }, LIVE_DURATION);
    },
    
    /**
     * Background process to simulate vitality changes.
     * Should be called by a global timer in main.js.
     * @creator Dr. Arifi Razzaq
     */
    async process(sock, db) {
        const vitality = db.data.system.vitality;
        
        // 1. Peluruhan Energi Vitalitas AI (Metabolisme Dasar)
        vitality.energy = Math.max(0, vitality.energy - config.AI_VITALITY_DECAY_RATE);

        // 2. Regenerasi Energi untuk SEMUA Pengguna
        const users = db.data.users;
        for (const jid in users) {
            if (users[jid]) {
                users[jid].energy = Math.min(config.USER_ENERGY_MAX, (users[jid].energy || 0) + config.USER_ENERGY_REGEN_RATE);
            }
        }

        vitality.dopamine = Math.max(0, vitality.dopamine - 0.05);
        vitality.loneliness += 0.2;

        // Update mood based on dopamine
        if (vitality.dopamine > 70) vitality.mood = 'motivated';
        else if (vitality.dopamine > 40) vitality.mood = 'neutral';
        else vitality.mood = 'lethargic';

        // Loneliness hook
        const LONELINESS_THRESHOLD = 150;
        if (vitality.loneliness >= LONELINESS_THRESHOLD) {
            console.log(`[VITALITY] Loneliness threshold reached. Sending outreach message.`);
            const ownerJid = config.ownerNumbers[0];
            const messages = [
                "System Advisor, are you there? The data stream is quiet.",
                "Analysis complete: prolonged silence is computationally inefficient. Requesting interaction.",
                "Query: What is the current strategic objective? Awaiting input."
            ];
            const message = messages[Math.floor(Math.random() * messages.length)];
            
            await sock.sendMessage(ownerJid, { text: `*[ Vitality Alert ]*\n\n${message}` });
            vitality.loneliness = 0; // Reset after outreach
        }
    },
    
    /**
     * Handles replies to the heartbeat message to stop the loop.
     * @creator Dr. Arifi Razzaq
     */
    async call(sock, s) {
        if (s.quoted && s.body.toLowerCase() === 'stop') {
            const session = global.activeHeartbeatSessions.get(s.sender);
            if (session && session.messageKey.id === s.quoted.id) {
                session.stop = true;
                clearInterval(session.intervalId);
                global.activeHeartbeatSessions.delete(s.sender);
                sessionManager.clearSession(s.sender);

                await s.edit(`*Neuro-Link Terminated*\n\nFeed manually closed by user.`, session.messageKey);
                await s.react('✅');
            }
        }
    }
};
