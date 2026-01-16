import config from '../../config.js';

export default {
    name: 'convert',
    aliases: ['tukar'],
    category: 'economy',
    description: `Menukarkan Poin menjadi Balance. Rate: ${config.POINT_TO_BALANCE_CONVERSION_RATE} Poin = 1 Balance.`,
    args: ['<jumlah | all>'],
    
    async execute(sock, s, db) {
        const userData = db.data.users[s.sender];
        const amountArg = s.args[0];
        const conversionRate = config.POINT_TO_BALANCE_CONVERSION_RATE || 10;

        if (!amountArg) {
            return s.reply(`Penggunaan: .convert <jumlah> atau .convert all\n\nAnda memiliki ${userData.points || 0} Poin.\nRate: ${conversionRate} Poin = 1 Balance.`);
        }

        let pointsToConvert;
        const userPoints = userData.points || 0;

        if (amountArg.toLowerCase() === 'all') {
            pointsToConvert = userPoints;
        } else {
            pointsToConvert = parseInt(amountArg);
            if (isNaN(pointsToConvert) || pointsToConvert <= 0) {
                return s.reply("Harap masukkan jumlah Poin yang valid untuk dikonversi.");
            }
        }

        if (userPoints < pointsToConvert) {
            return s.reply(`Poin Anda tidak cukup. Anda hanya memiliki ${userPoints} Poin.`);
        }
        
        if (pointsToConvert < conversionRate) {
            return s.reply(`Konversi minimum adalah ${conversionRate} Poin.`);
        }

        const balanceGained = Math.floor(pointsToConvert / conversionRate);
        const pointsSpent = balanceGained * conversionRate; // Hitung poin yang benar-benar terpakai

        // Lakukan transaksi
        userData.points -= pointsSpent;
        userData.balance = (userData.balance || 0) + balanceGained;

        let responseText = `*TRANSAKSI BERHASIL*\n\n`;
        responseText += `Anda menukarkan *${pointsSpent.toLocaleString()}* Poin.\n`;
        responseText += `Anda menerima *${balanceGained.toLocaleString()}* Balance.\n\n`;
        responseText += `*Sisa Aset:*\n`;
        responseText += `• Poin: ${userData.points.toLocaleString()}\n`;
        responseText += `• Balance: ${userData.balance.toLocaleString()}`;

        await s.reply(responseText);
    }
};