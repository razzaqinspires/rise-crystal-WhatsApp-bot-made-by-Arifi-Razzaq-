import config from '../../config.js';

export default {
    name: 'store',
    aliases: ['shop'],
    category: 'economy',
    description: 'Membeli aset digital menggunakan Balance.',
    args: ['[buy] [item_id]'],
    
    async execute(sock, s, db) {
        const items = config.STORE_ITEMS;
        const userData = db.data.users[s.sender];

        // [PENINGKATAN] Inisialisasi data inventaris jika tidak ada
        if (!userData.inventory) {
            userData.inventory = { tokens: {}, plugins: [] };
        }
        if (!userData.inventory.tokens) {
            userData.inventory.tokens = {};
        }
        if (!userData.inventory.plugins) {
            userData.inventory.plugins = [];
        }

        if (!s.args[0] || s.args[0].toLowerCase() !== 'buy') {
            let storeText = `*RISE AI - ASSET STORE*\n\n`;
            storeText += `Anda memiliki *${(userData.balance || 0).toLocaleString()}* Balance.\n\n`;
            for (const id in items) {
                const item = items[id];
                storeText += `*${item.name}*\n`;
                storeText += `ID: \`${id}\` | Harga: ${item.price} Balance\n`;
                storeText += `_${item.description}_\n\n`;
            }
            storeText += `Untuk membeli, gunakan: *.store buy <item_id>*`;
            return s.reply(storeText);
        }

        const itemId = s.args[1];
        const item = items[itemId];

        if (!item) {
            return s.reply("Item dengan ID tersebut tidak ditemukan.");
        }
        if ((userData.balance || 0) < item.price) {
            return s.reply(`Balance tidak cukup. Anda memiliki ${(userData.balance || 0)}, butuh ${item.price}.`);
        }

        // Lakukan Transaksi
        userData.balance -= item.price;
        let successMessage = `✅ *Pembelian Berhasil!*\n\n*Aset Diperoleh:* ${item.name}`;

        if (itemId.includes('_token')) {
            userData.inventory.tokens[itemId] = (userData.inventory.tokens[itemId] || 0) + 1;
            successMessage += `\n*Total Dimiliki:* ${userData.inventory.tokens[itemId]} token`;
        } else if (itemId.includes('plugin_')) {
            if (userData.inventory.plugins.includes(itemId)) {
                // Kembalikan uang jika plugin sudah dimiliki
                userData.balance += item.price;
                return s.reply("Transaksi dibatalkan. Anda sudah memiliki plugin ini.");
            }
            userData.inventory.plugins.push(itemId);
            successMessage += `\n*Status:* Plugin sekarang aktif di akun Anda.`;
        }
        
        successMessage += `\n*Sisa Balance:* ${userData.balance.toLocaleString()}`;
        await s.reply(successMessage);
    }
};