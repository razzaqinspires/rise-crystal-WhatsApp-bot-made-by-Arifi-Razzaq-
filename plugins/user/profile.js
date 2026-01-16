// In memory of Dr. Arifi Razzaq - The architect of evolution.
// Saweria: https://saweria.co/arzzq

/**
 * [HELPER] Calculates the total XP required for a given level.
 */
export function xpForLevel(level) {
    if (level <= 0) return 0;
    const XP_BASE = 150;
    const XP_CURVE = 1.5;
    return Math.floor(XP_BASE * (level ** XP_CURVE));
}

/**
 * [HELPER] Determines a user's level and progression details.
 */
export function xpToLevel(totalXp) {
    let level = 0;
    while (totalXp >= xpForLevel(level + 1)) {
        level++;
    }
    const xpForCurrentLevel = xpForLevel(level);
    const xpForNextLevel = xpForLevel(level + 1);
    const xpIntoLevel = totalXp - xpForCurrentLevel;
    const xpNeededForNext = xpForNextLevel - xpForCurrentLevel;
    const pct = Math.min(100, Math.max(0, (xpIntoLevel / xpNeededForNext) * 100));
    return { level, xpForNext: xpForNextLevel, xpIntoLevel, xpNeededForNext, pct };
}

/**
 * [HELPER] Assigns a role to a user based on their level.
 */
export function getRoleForLevel(level) {
    if (level >= 100) return "Transcendent";
    if (level >= 75) return "Prime";
    if (level >= 50) return "Archon";
    if (level >= 30) return "Elite";
    if (level >= 20) return "Veteran";
    if (level >= 10) return "Adept";
    if (level >= 5) return "Apprentice";
    return "Novice";
}

/**
 * [HELPER BARU] Menentukan rank berdasarkan total XP.
 */
function getRankForXp(xp) {
    if (xp >= 50000) return "S-Class";
    if (xp >= 25000) return "A-Class";
    if (xp >= 10000) return "B-Class";
    if (xp >= 5000) return "C-Class";
    if (xp >= 1000) return "D-Class";
    return "E-Class";
}

/**
 * [HELPER BARU] Menghitung level yang dibutuhkan untuk role berikutnya.
 */
function levelsToNextRole(level) {
    const roles = { 0: "Novice", 5: "Apprentice", 10: "Adept", 20: "Veteran", 30: "Elite", 50: "Archon", 75: "Prime", 100: "Transcendent" };
    const nextRoleLevel = Object.keys(roles).map(Number).find(lvl => lvl > level);
    return nextRoleLevel ? `${nextRoleLevel - level} level(s) to ${roles[nextRoleLevel]}` : "Max Role Reached";
}

export default {
    name: 'profile',
    aliases: ['me', 'p'],
    category: 'user',
    description: 'Menampilkan dasbor profil pengguna yang komprehensif.',
    
    async execute(sock, s, db) {
        const target = s.mentionedJid?.[0] || s.sender;
        const userData = db.data.users[target];

        if (!userData) return s.reply("Data pengguna tidak ditemukan.");

        // Inisialisasi data jika tidak ada untuk mencegah error
        const xp = userData.xp || 0;
        const balance = userData.balance || 0;
        const points = userData.points || 0;
        const inventory = userData.inventory || { tokens: {}, plugins: [] };
        const pendingHistory = userData.chargeHistory?.pending || {};
        const energy = userData.energy || 0; 

        const levelInfo = xpToLevel(xp);
        const role = getRoleForLevel(levelInfo.level);
        const rank = getRankForXp(xp);
        
        const progressBarLength = 10;
        const progressFilled = Math.floor(progressBarLength * (levelInfo.pct / 100));
        const progressBar = '█'.repeat(progressFilled) + '░'.repeat(progressBarLength - progressFilled);
        
        let output = `*PROMETHEUS PRIME - USER INTELLIGENCE DOSSIER*\n\n`;
        
        // --- SEKSI IDENTITAS & PROGRESI ---
        output += `*👤 Operator:* @${target.split('@')[0]}\n`;
        output += `*🎖️ Pangkat:* ${rank}\n`;
        output += `*⚡ Energy:* ${energy} / 100\n`;
        output += `*✨ Peran:* ${role} (${levelsToNextRole(levelInfo.level)})\n\n`;
        
        output += `*🌟 Level: ${levelInfo.level}*\n`;
        output += `\`[${progressBar}]\`\n`;
        output += `*📈 XP:* ${xp.toLocaleString()} / ${levelInfo.xpForNext.toLocaleString()}\n`;
        output += `   (Butuh ${ (levelInfo.xpForNext - xp).toLocaleString() } XP lagi)\n\n`;

        // --- SEKSI ASET & EKONOMI ---
        output += `*💼 Aset Digital:*\n`;
        output += `• *Poin:* ${points.toLocaleString()} (Didapat dari interaksi)\n`;
        output += `• *Balance:* ${balance.toLocaleString()} (Gunakan .convert untuk menukar poin)\n\n`;

        // --- SEKSI INVENTARIS ---
        output += `*🗃️ Inventaris:*\n`;
        const ownedPlugins = inventory.plugins.length > 0 ? inventory.plugins.join(', ').replace(/plugin_/g, '') : "Kosong";
        const ownedTokens = Object.entries(inventory.tokens).map(([key, val]) => `${key.replace(/_/g, ' ')}: ${val}`).join('\n') || "Kosong";
        output += `• *Plugins:* ${ownedPlugins}\n`;
        output += `• *Tokens:* \n${ownedTokens}\n\n`;

        // --- SEKSI RIWAYAT TERTUNDA ---
        const pendingKeys = Object.keys(pendingHistory);
        if (pendingKeys.length > 0) {
            output += `*⏳ Riwayat Pengisian Tertunda:*\n`;
            output += `_Anda memiliki ${pendingKeys.length} riwayat yang belum disimpan permanen._\n`;
            
            const latestPendingId = pendingKeys[0]; // Hanya tampilkan yang terbaru untuk keringkasan
            const latestPending = pendingHistory[latestPendingId];
            output += `• ID: \`${latestPendingId}\` (${new Date(latestPending.date).toLocaleDateString('id-ID')})\n`;
            output += `• Energi didapat: ${latestPending.energyGained.toFixed(2)}\n`;
            output += `_Gunakan "confirm db ${latestPendingId}" untuk menyimpan._\n`;
        }

        await s.reply(output.trim(), { mentions: [target] });
    }
};
