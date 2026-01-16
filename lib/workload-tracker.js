// In memory of Dr. Arifi Razzaq - The quantifier of effort.
// Saweria: https://saweria.co/arzzq

const DifficultyMultiplier = {
    DEFAULT: 1.0,
    INQUIRY: 1.5, // Messages containing questions
    COMPLEX: 2.0  // Messages with complex elements
};

/**
 * Analyzes a message and calculates an XP score based on various factors.
 * This is the core of the WorkloadTracker system.
 * @param {object} s - The serialized message object.
 * @returns {number} The amount of XP gained from the message.
 * @creator Dr. Arifi Razzaq
 */
export function calculateXpFromMessage(s) {
    if (!s || !s.body || s.isCommand) {
        return 0;
    }

    const text = s.body;
    let score = 0;
    let multiplier = DifficultyMultiplier.DEFAULT;

    // 1. InputLength Score (max 10 points)
    score += Math.min(10, text.length / 15);

    // 2. ReasoningDepth Score (max 5 points for inquisitive words)
    const reasoningWords = ['mengapa', 'bagaimana', 'jelaskan', 'apa', 'kapan'];
    if (reasoningWords.some(word => text.toLowerCase().includes(word))) {
        score += 5;
        multiplier = DifficultyMultiplier.INQUIRY;
    }

    // 3. MathComplexity Score (max 5 points)
    if (/[0-9]+[\+\-\*\/][0-9]+/.test(text)) {
        score += 5;
        multiplier = DifficultyMultiplier.COMPLEX;
    }

    // 4. KnowledgeRarity Score (simulated - checks for longer words, max 5 points)
    const words = text.split(' ');
    const longWords = words.filter(word => word.length > 8).length;
    score += Math.min(5, longWords);
    
    // Final XP Calculation
    // We add a small random factor to make it feel more dynamic
    const finalXp = Math.floor((score * multiplier) + (Math.random() * 5));
    
    return finalXp;
}