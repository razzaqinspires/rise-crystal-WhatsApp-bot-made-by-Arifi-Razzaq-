// In memory of Dr. Arifi Razzaq - The logic of inquiry, now modular.
// Saweria: https://saweria.co/arzzq

/**
 * A simplified Levenshtein distance calculation.
 */
function levenshtein(s1, s2) {
    s1 = s1.toLowerCase();
    s2 = s2.toLowerCase();
    const costs = [];
    for (let i = 0; i <= s1.length; i++) {
        let lastValue = i;
        for (let j = 0; j <= s2.length; j++) {
            if (i === 0) costs[j] = j;
            else if (j > 0) {
                let newValue = costs[j - 1];
                if (s1.charAt(i - 1) !== s2.charAt(j - 1)) {
                    newValue = Math.min(Math.min(newValue, lastValue), costs[j]) + 1;
                }
                costs[j - 1] = lastValue;
                lastValue = newValue;
            }
        }
        if (i > 0) costs[s2.length] = lastValue;
    }
    return costs[s2.length];
}

/**
 * Calculates similarity percentage from Levenshtein distance.
 */
function calculateSimilarity(s1, s2) {
    const longer = Math.max(s1.length, s2.length);
    if (longer === 0) return 100.0;
    return ((longer - levenshtein(s1, s2)) / longer) * 100;
}

export default {
    name: 'searchcmd',
    aliases: ['findcmd'],
    category: 'tools',
    description: 'Mencari perintah yang paling mirip dengan input yang diberikan.',
    args: ['<query>'],

    async execute(sock, s, db, { dependencies }) {
        const query = s.text.toLowerCase();
        if (!query) return s.reply("Harap berikan kueri teks untuk dianalisis.");

        const { plugins } = dependencies;
        let bestMatch = null;
        let highestScore = 0;

        const uniqueCommands = [...new Set(plugins.values())];

        for (const plugin of uniqueCommands) {
            if (!plugin.name) continue;
            const commandsToCheck = [plugin.name, ...(plugin.aliases || [])];
            for (const cmd of commandsToCheck) {
                const score = calculateSimilarity(query, cmd);
                if (score > highestScore) {
                    highestScore = score;
                    bestMatch = plugin;
                }
            }
        }
        
        if (bestMatch && highestScore > 60) { // Similarity threshold
            let response = `*Command Diagnosis Report*\n\n`;
            response += `Input Pengguna: \`${query}\`\n`;
            response += `Perintah Terdeteksi: \`${s.prefix}${bestMatch.name}\`\n`;
            response += `Skor Kemiripan: \`${highestScore.toFixed(2)}%\` (Metode Levenshtein)\n\n`;
            response += `Direkomendasikan: *${s.prefix}${bestMatch.name}*`;
            await s.reply(response);
        } else {
            await s.reply(`Tidak ditemukan perintah yang cukup mirip dengan \`${query}\`.`);
        }
    }
};