// plugins/main/menu.js
import config from '../../config.js';
import { xpToLevel, getRoleForLevel } from '../user/profile.js';

// Helper untuk memformat waktu aktif dari detik ke format yang mudah dibaca
function formatUptime(seconds) {
    const d = Math.floor(seconds / (3600 * 24));
    const h = Math.floor(seconds % (3600 * 24) / 3600);
    const m = Math.floor(seconds % 3600 / 60);
    const s = Math.floor(seconds % 60);
    return `${d}d ${h}h ${m}m ${s}s`;
}

// Helper untuk memberikan ikon pada setiap kategori
function getCategoryIcon(category) {
    const icons = {
        main: '⚙️',
        owner: '👑',
        user: '👤',
        tools: '🛠️',
        utility: '🔧',
        downloader: '📥',
        search: '🔍',
        game: '🎮',
        group: '👥'
    };
    return icons[category.toLowerCase()] || '📁';
}


export default {
    name: 'menu',
    aliases: ['help', 'h', '?'],
    category: 'main',
    description: 'Menampilkan dasbor perintah dan status sistem.',
    
    async execute(sock, s, db, { plugins }) {
        const prefixLive = s.prefix;
        const userData = db.data.users[s.sender] || { xp: 0 };
        const levelInfo = xpToLevel(userData.xp);
        const role = getRoleForLevel(levelInfo.level);

        // --- PEMBUATAN HEADER DINAMIS ---
        const progressBarLength = 10;
        const progressFilled = Math.floor(progressBarLength * (levelInfo.pct / 100));
        const progressBar = '█'.repeat(progressFilled) + '░'.repeat(progressBarLength - progressFilled);
        
        let header = `*${config.botName} - Operator Interface*\n\n`;
        header += `*Operator:* ${s.pushName}\n`;
        header += `*Pangkat:* ${role} | *Level:* ${levelInfo.level}\n`;
        header += `*XP:* [${progressBar}] (${userData.xp.toLocaleString()} XP)\n\n`;

        // --- PEMBUATAN DASBOR METRIK SISTEM ---
        let systemMetrics = `*System Metrics*\n`;
        systemMetrics += `- Uptime: \`${formatUptime(process.uptime())}\`\n`;
        systemMetrics += `- Loaded Commands: \`${plugins.size}\`\n\n`;

        // --- PEMBUATAN DAFTAR PERINTAH BERKATEGORI ---
        const commandsByCategory = new Map();
        for (const plugin of plugins.values()) {
            if (!plugin.category || plugin.category === 'owner' && !s.is.owner) continue;
            if (!plugin.name) continue;

            if (!commandsByCategory.has(plugin.category)) {
                commandsByCategory.set(plugin.category, new Set());
            }
            commandsByCategory.get(plugin.category).add(plugin.name);
        }

        let commandList = `*Command Index*\n`;
        const sortedCategories = [...commandsByCategory.keys()].sort();

        for (const category of sortedCategories) {
            const commands = [...commandsByCategory.get(category)].sort();
            const icon = getCategoryIcon(category);
            const capitalizedCategory = category.charAt(0).toUpperCase() + category.slice(1);
            commandList += `${icon} *${capitalizedCategory}* (${commands.length})\n`;
            commandList += `\`\`\`${commands.map(cmd => `${prefixLive}${cmd}`).join(', ')}\`\`\`\n\n`;
        }
        
        // --- PEMBUATAN FOOTER ---
        const footer = `_Generated at: ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}_`;

        // --- MENGGABUNGKAN SEMUA BAGIAN ---
        const finalMenu = `${header}${systemMetrics}${commandList}${footer}`;

        await s.reply(finalMenu.trim());
    }
};