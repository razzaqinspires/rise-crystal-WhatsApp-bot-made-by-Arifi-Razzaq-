import { sessionManager } from '../../lib/session-manager.js';
import config from '../../config.js';

global.chargerSessions = global.chargerSessions || new Map();

export default {
    name: 'charger',
    aliases: ['charge'],
    category: 'utility',
    description: 'Memulai sesi pengisian energi pengguna.',
    args: ['[--fast]'],
    
    async execute(sock, s, db) {
        if (global.chargerSessions.has(s.sender)) {
            return s.reply("Anda sudah dalam sesi pengisian. Balas 'stop' pada pesan pengisian untuk menghentikan.");
        }

        const userData = db.data.users[s.sender];
        if (userData.energy >= config.USER_ENERGY_MAX) {
            return s.reply("Energi Anda sudah penuh.");
        }

        const isFast = s.args.includes('--fast');
        if (isFast) {
            const tokenName = 'fastcharge_token';
            if ((userData.inventory?.tokens?.[tokenName] || 0) < 1) {
                return s.reply(`Anda tidak memiliki ${tokenName}. Beli di .store`);
            }
            userData.inventory.tokens[tokenName]--; // Kurangi token
        }

        const initialMessage = await s.reply(`🔌 Sesi pengisian dimulai... Mode: ${isFast ? 'Fast Charge' : 'Slow Charge'}`);
        const messageKey = initialMessage.key;
        
        sessionManager.createSession(s.sender, 'charger', ['stop']);
        
        const sessionData = {
            messageKey,
            startTime: Date.now(),
            initialEnergy: userData.energy,
            energyGained: 0,
            energySpentDuringCharge: 0,
            isFast,
            activityLog: [],
            stopReason: 'Sesi aktif',
            intervalId: null,
            timeoutId: null
        };
        global.chargerSessions.set(s.sender, sessionData);

        const chargeInterval = setInterval(() => {
            const currentSession = global.chargerSessions.get(s.sender);
            if (!currentSession) return clearInterval(chargeInterval);

            const chargeRate = currentSession.isFast ? 2.5 : 0.5;
            userData.energy = Math.min(config.USER_ENERGY_MAX, userData.energy + chargeRate);
            currentSession.energyGained += chargeRate;

            // Cek kondisi berhenti
            const autoDisconnect = userData.inventory?.plugins.includes('plugin_autodisconnect');
            if (autoDisconnect && userData.energy >= config.USER_ENERGY_MAX) {
                currentSession.stopReason = 'Energi Penuh (Auto-Disconnect)';
                stopCharging(sock, s, db);
                return;
            }

            // Update live message
            const elapsedTime = ((Date.now() - currentSession.startTime) / 1000).toFixed(0);
            const displayText = `
*⚡ CHARGING SESSION...*
*Mode:* ${currentSession.isFast ? 'Fast Charge' : 'Slow Charge'}
*Energi Saat Ini:* ${userData.energy.toFixed(2)} / ${config.USER_ENERGY_MAX}
*Energi Didapat:* +${currentSession.energyGained.toFixed(2)}
*Waktu Berlalu:* ${elapsedTime} detik

_Balas "stop" untuk menghentikan sesi._
            `;
            s.edit(displayText, currentSession.messageKey);

        }, 2000); // Update setiap 2 detik

        sessionData.intervalId = chargeInterval;
    },

    async call(sock, s, db) {
        if (s.body.toLowerCase() === 'stop') {
            const session = global.chargerSessions.get(s.sender);
            if (session && s.quoted && s.quoted.id === session.messageKey.id) {
                session.stopReason = 'Dihentikan oleh pengguna';
                stopCharging(sock, s, db);
            }
        }
    }
};

/**
 * Helper function to stop the charging session and generate a report.
 */
async function stopCharging(sock, s, db) {
    const session = global.chargerSessions.get(s.sender);
    if (!session) return;

    clearInterval(session.intervalId);
    sessionManager.clearSession(s.sender);
    global.chargerSessions.delete(s.sender);

    const userData = db.data.users[s.sender];
    const chargeId = `chg_${Date.now()}`;
    const duration = ((Date.now() - session.startTime) / 1000).toFixed(0);

    const report = {
        id: chargeId,
        date: session.startTime,
        duration_s: duration,
        stopReason: session.stopReason,
        fastChargeUsed: session.isFast,
        initialEnergy: session.initialEnergy,
        finalEnergy: userData.energy,
        energyGained: session.energyGained,
        energySpent: session.energySpentDuringCharge,
        netEnergyChange: session.energyGained - session.energySpentDuringCharge,
        activityLog: session.activityLog
    };

    // Simpan ke riwayat pending
    if (!userData.chargeHistory) userData.chargeHistory = { pending: {}, confirmed: [] };
    userData.chargeHistory.pending[chargeId] = report;

    const summaryText = `
*🔌 CHARGING SESSION ENDED*
*Alasan:* ${report.stopReason}
*Durasi:* ${duration} detik

*Analisis Energi:*
• Energi Awal: ${report.initialEnergy.toFixed(2)}
• Energi Didapat: *+${report.energyGained.toFixed(2)}*
• Energi Terpakai: *-${report.energySpent.toFixed(2)}*
• Perubahan Bersih: *${report.netEnergyChange.toFixed(2)}*
• Energi Akhir: *${report.finalEnergy.toFixed(2)}*

_Riwayat lengkap sesi ini disimpan sementara dengan ID: \`${chargeId}\`_
_Lihat di \`.profile\` dan konfirmasi dengan membalas pesan ini "confirm db ${chargeId}" untuk menyimpannya permanen._
    `;

    await s.edit(summaryText, session.messageKey);
}