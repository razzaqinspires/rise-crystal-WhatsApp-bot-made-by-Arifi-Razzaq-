// handler.js
import util from 'util';
import { exec } from 'child_process';
import { color } from './lib/colors.js';
import config from './config.js';
import db from './lib/database.js';
import { sessionManager } from './lib/session-manager.js';
import { calculateXpFromMessage } from './lib/workload-tracker.js';
import { xpToLevel, getRoleForLevel } from './plugins/user/profile.js'; 
import { getGroqResponse } from './lib/groq-provider.js';
import { checkCognitivePressure } from './lib/intelligence-assimilator.js';

const conversationHistory = new Map();

export function getCleanUser(jid) {
    let user = jid['cutBeautiful']`@`(0, undefined, { all: true, keyAfter: [-1] }); // ambil semua sebelum "@"
    const colonIndex = user.indexOf(':');
    if (colonIndex > -1) user = user.slice(0, colonIndex); // hapus ":id" jika ada
    return user;
}

async function sendResponse(s, aiResponse) {
    const trimmedResponse = aiResponse.trim();
    const emojiRegex = /^(?:[\u2700-\u27bf]|(?:\ud83c[\udde6-\uddff]){2}|[\ud800-\udbff][\udc00-\udfff]|[\u0023-\u0039]\ufe0f?\u20e3|\u3299|\u3297|\u303d|\u3030|\u24c2|\ud83c[\udd70-\udd71]|\ud83c[\udd7e-\udd7f]|\ud83c\udd8e|\ud83c[\udd91-\udd9a]|\ud83c[\udde6-\uddff]|\ud83c[\ude01-\ude02]|\ud83c\ude1a|\ud83c\ude2f|\ud83c[\ude32-\ude3a]|\ud83c[\ude50-\ude51]|\u203c|\u2049|[\u25aa-\u25ab]|\u25b6|\u25c0|[\u25fb-\u25fe]|\u00a9|\u00ae|\u2122|\u2139|\ud83c\udc04|[\u2600-\u26ff]|\u2b05|\u2b06|\u2b07|\u2b1b|\u2b1c|\u2b50|\u2b55|\u231a|\u231b|\u2328|\u23cf|[\u23e9-\u23f3]|[\u23f8-\u23fa]|\ud83c\udccf|\u2934|\u2935|[\u2190-\u21ff])+$/;

    if (emojiRegex.test(trimmedResponse) && trimmedResponse.length <= 4) {
        await s.react(trimmedResponse);
    } else {
        await s.reply(aiResponse); 
    }
}

async function handler(sock, s, plugins, activeLogger, { q, messageCache, jid, msg, workerStartTime }) {
    try {
        const msgTimestamp = (typeof msg.messageTimestamp === 'number')
        ? msg.messageTimestamp * 1000
        : workerStartTime;

        // --- Filter hanya pesan realtime terbaru ---
        if (msgTimestamp < workerStartTime) return;

        if (!s.universal) s.universal = { ...q.universal, messageCache, jid }

        console.log(`[AUTH_CHECK] Sender: ${s.sender} | isOwner: ${s.is.owner}`);

        const ignoreFrom = new Set(['status@broadcast']);
        if (s.sender === global.botJid || ignoreFrom.has(s.from)) return;
        if (s.is.me || s.from === "status@broadcast") return;

        const isSelfMode = (db.data.system.mode || config.botMode) === 'self';
        if (isSelfMode && !s.is.owner) return;

        if (!db.data.users[s.sender]) {
            db.data.users[s.sender] = { xp: 0, energy: 100, balance: 1000, commandStats: {} };
        }

        const userData = db.data.users[s.sender];

        db.data.system.lastInteractionTime = workerStartTime;
        db.data.system.vitality.loneliness = 0;
        userData.points = (userData.points || 0) + (config.POINT_PER_INTERACTION || 1);

        if (s.quoted && s.body.toLowerCase().startsWith('confirm db')) {
            const chargeId = s.body.split(' ')[2];
            if (userData.chargeHistory?.pending?.[chargeId]) {
                const pendingData = userData.chargeHistory.pending[chargeId];
                if (!userData.chargeHistory.confirmed) userData.chargeHistory.confirmed = [];
                userData.chargeHistory.confirmed.push(pendingData);
                delete userData.chargeHistory.pending[chargeId];
                return s.reply(`✅ Riwayat pengisian dengan ID ${chargeId} telah disimpan secara permanen.`);
            }
        }

        if (s.is.owner && s.body.startsWith('=>')) {
            const code = s.body.slice(3);
            try {
                const result = await eval(`(async () => { ${code} })()`);
                await s.reply(util.format(result));
            } catch (e) { await s.reply(util.format(e)); }
            return;
        }

        if (s.is.owner && s.body.startsWith('$')) {
            const command = s.body.slice(2);
            try {
                const { stdout, stderr } = await util.promisify(exec)(command);
                let response = (stdout ? `*Output:*\n${stdout}\n` : '') + (stderr ? `*Error:*\n${stderr}` : '');
                await s.reply(response.trim() || "Perintah dieksekusi tanpa output.");
            } catch (e) { await s.reply(util.format(e)); }
            return;
        }

        const activeSession = sessionManager.getSession(s.sender);
        if (activeSession && activeSession.expectedReplies.includes(s.body.toLowerCase())) {
            for (const plugin of [...new Set(plugins.values())]) {
                if (plugin.name === activeSession.commandName && plugin.call) {
                    await plugin.call(sock, s, db, { dependencies: { plugins } });
                }
            }
            return;
        }

        for (const plugin of [...new Set(plugins.values())]) {
            if (plugin.call && typeof plugin.call === 'function') {
                await plugin.call(sock, s, db, { plugins });
            }
        }

        if (s.isCommand) {
            const plugin = plugins.get(s.command);
            if (plugin) {
                if (plugin.permission && plugin.permission.apply) {
                    const hasPermission = plugin.permission.apply.some(perm => s.is[perm]);
                    if (!hasPermission) {
                        const denialMessage = plugin.permission.do?.text?.prompt || config.permissionMessages[plugin.permission.apply[0]] || "Akses ditolak.";
                        return s.reply(denialMessage);
                    }
                }

                console.log(`\n${color.bold}${color.brightYellow}┌─⟨ COMMAND EXECUTION ⟩${color.reset}`);
                console.log(`${color.brightBlue}├─${color.reset} ${color.cyan}Command:${color.reset} ${color.yellow}${s.command}${color.reset}`);
                console.log(`${color.brightBlue}├─${color.reset} ${color.cyan}User:${color.reset} ${color.green}${s.sender}${color.reset}`);
                console.log(`${color.brightBlue}└─${color.reset} ${color.cyan}Chat:${color.reset} ${color.magenta}${s.is.group ? s.from : 'Private Chat'}${color.reset}`);

                db.data.stats.commandUsage[s.command] = (db.data.stats.commandUsage[s.command] || { totalHits: 0, topUsers: {} });
                db.data.stats.commandUsage[s.command].totalHits++;
                db.data.stats.commandUsage[s.command].topUsers[s.sender] = (db.data.stats.commandUsage[s.command].topUsers[s.sender] || 0) + 1;
                
                await plugin.execute(sock, s, db, { plugins });
            }
            return;
        } else {
            let shouldTriggerAI = false;
            const triggers = config.aiGroupResponseTriggers || [];
            
            if (!s.is.group) {
                shouldTriggerAI = true;
            } else {
                if (triggers.includes('all')) shouldTriggerAI = true;
                if (triggers.includes('mention') && s.body.includes(`@${sock.user.id.split(':')[0]}`)) shouldTriggerAI = true;
                if (triggers.includes('reply') && s.quoted?.is?.me) shouldTriggerAI = true;
            }

            if (shouldTriggerAI) {
                const aiVitality = db.data.system.vitality;
                if (aiVitality.energy < 3) return;
                if (userData.energy < config.AI_RESPONSE_ENERGY_COST) {
                    return s.reply(`Energi Anda tidak cukup (${userData.energy}/${config.USER_ENERGY_MAX}).`);
                }
                
                userData.energy -= config.AI_RESPONSE_ENERGY_COST;

                let systemPrompt, dopamineChange = 0;
                if (aiVitality.energy < 20) {
                    systemPrompt = `SYSTEM ALERT: Energy levels critical (${aiVitality.energy.toFixed(0)}%). Respond briefly.`;
                    dopamineChange = -5;
                } else {
                    const threatAssessment = await getGroqResponse(`Is this message hostile? Answer Yes or No. Message: "${s.body}"`, userData);
                    if (threatAssessment?.toLowerCase().includes('yes')) {
                        systemPrompt = `User is hostile. Respond curtly and dismissively.`;
                        dopamineChange = -20;
                    } else {
                        dopamineChange = 2;
                    }
                }

                const aiResponse = await getGroqResponse(s.body, userData, conversationHistory.get(s.sender) || [], systemPrompt);
                
                if (aiResponse) {
                    await sendResponse(s, aiResponse);
                    db.data.system.vitality.dopamine = Math.max(0, Math.min(100, db.data.system.vitality.dopamine + dopamineChange));
                    const userHistory = conversationHistory.get(s.sender) || [];
                    userHistory.push({ role: 'user', content: s.body }, { role: 'assistant', content: aiResponse });
                    conversationHistory.set(s.sender, userHistory.slice(-10));
                }
            }
            
            const gainedXp = calculateXpFromMessage(s);
            if (gainedXp > 0) {
                const oldLevel = xpToLevel(userData.xp).level;
                userData.xp += gainedXp;
                const newLevelInfo = xpToLevel(userData.xp);
                if (newLevelInfo.level > oldLevel) {
                    const newRole = getRoleForLevel(newLevelInfo.level);
                    const levelUpMessage = `*LEVEL UP!*\n\nSelamat, @${s.sender.split('@')[0]}! Anda telah mencapai *Level ${newLevelInfo.level}* dan meraih pangkat *${newRole}*!`;
                    await sock.sendMessage(s.from, { text: levelUpMessage, mentions: [s.sender] });
                }
            }
        }
    } catch (error) {
        console.error(`${color.red}[HANDLER] Terjadi kesalahan fatal selama pemrosesan:${color.reset}`, error);
    } finally {
        const endTime = workerStartTime;
        const processingTime = endTime - workerStartTime;
        const procStats = db.data.system.processingStats || { latencies: [], ignoredCommands: 0 };
        procStats.latencies.push(processingTime);
        if (procStats.latencies.length > 100) procStats.latencies.shift();
        
        if (s && s.is.group) {
            checkCognitivePressure(s.from, db);
        }
    }
}

export default handler;