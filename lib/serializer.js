// lib/serializer.js
import { getContentType, jidDecode, downloadMediaMessage, proto } from '@whiskeysockets/baileys';
import config from '../config.js';
import { metadataCache } from './metadata-cache.js';
import { Func } from './func-manager.js';
import { getCleanUser } from '../handler.js';
import AdvancedSenderResolver from './sender-resolver-advanced.js';

export async function serialize(sock, m, db) {
    if (!m || !m.message) return null;

    const s = {};
    const func = new Func({ sock, db });

    const resolver = new AdvancedSenderResolver(sock, {
        cacheFile: './src/relics/cache/sender.json', // ubah lokasi sesuai kebutuhan
        archivesDir: './src/relics/cache/archives',
        shardPrefixLength: 3,
        activeUsersMax: 200000,
        autoRotateIntervalMs: null // set number (ms) kalau mau auto-rotate
    });

    // Tunggu inisialisasi selesai
    await resolver.load();

    // Bangun index (penting jika mau lookup cepat)
    await resolver.buildIndex();

    // --- CORE PROPERTIES ---
    s.key = m.key;
    s.from = m.key.remoteJid;
    s.id = s.key.id;
    s.pushName = m.pushName || 'Unknown Operator';
    s.message = m.message;
    s.timestamp = (typeof m.messageTimestamp === 'number')
        ? m.messageTimestamp
        : (m.messageTimestamp?.low || m.messageTimestamp?.high) || Math.floor(Date.now() / 1000);
    s.func = func;
    s.isGroup = s.from.endsWith('@g.us');

    // --- [LOGIKA IDENTIFIKASI PENGIRIM YANG BENAR] ---
    const rawSender = s.isGroup ? m.key.participant : s.from;

    // Kunci pengaman: Jika tidak ada pengirim yang jelas, hentikan pemrosesan.
    if (!rawSender) return null; 

    const decoded = jidDecode(rawSender) || jidDecode(s.from);

    if (decoded?.server === 's.whatsapp.net') {
        s.sender = `${decoded.user}@s.whatsapp.net`;
    } else if (decoded?.server === 'g.us' && s.isGroup) {
        // Untuk group, resolve lewat cache
        s.sender = await resolver.getSender(rawSender, { rawMessage: s, get: 's.whatsapp.net' });
    } else {
        // fallback jika decode gagal
        s.sender = rawSender;
    }

    // --- lanjutkan parsing konten ---
    s.type = getContentType(s.message);
    if (!s.type) return null;

    let msgBody = s.message[s.type];
    if (s.type === 'viewOnceMessage' || s.type === 'viewOnceMessageV2') {
        if (msgBody && msgBody.message) {
            const innerType = getContentType(msgBody.message);
            msgBody = msgBody.message[innerType];
        }
    }
    s.msg = msgBody || {};
    s[s.type] = s.msg;

    const potentialBodies = [
        s.message.conversation, s.msg.text, s.msg.caption, s.msg.selectedDisplayText, s.msg.title, s.msg.name,
        s.msg.selectedButtonId, s.msg.singleSelectReply?.selectedRowId, s.msg.selectedId,
        s.msg.nativeFlowResponseMessage?.paramsJson ? JSON.stringify(s.msg.nativeFlowResponseMessage.paramsJson) : undefined,
        s.msg.contentText
    ];
    s.body = potentialBodies.find(content => content && typeof content === 'string') || '';
    
    // --- COMMAND & ARGUMENT ---
    s.mentionedJid = s.msg?.contextInfo?.mentionedJid || [];
    const prefix = config.multiPrefix.find(p => s.body && s.body.startsWith(p));
    s.prefix = prefix;
    s.isCommand = !!prefix;
    s.command = s.isCommand ? s.body.slice(prefix.length).trim().split(/ +/).shift().toLowerCase() : null;
    s.args = s.isCommand ? s.body.trim().split(/ +/).slice(1) : [];
    s.text = s.isCommand ? s.args.join(' ') : s.body;
    s.q = s.args.join(' ') || '';

    // --- RECURSIVE QUOTED MESSAGE ---
    s.quoted = null;
    const contextInfo = s.msg?.contextInfo;
    if (contextInfo && contextInfo.quotedMessage) {
        const quotedM = {
            key: { 
                remoteJid: s.from, 
                id: contextInfo.stanzaId, 
                participant: contextInfo.participant, 
                fromMe: (
                    await resolver.getSender(contextInfo.participant, { rawMessage: s, get: 's.whatsapp.net' })
                ) === s.sender 
            }, 
            message: contextInfo.quotedMessage
        };
        s.quoted = await serialize(sock, quotedM, db);
    }

    // --- IS FLAGS ---
    s.is = {
        group: s.isGroup,
    };
    s.is.me = s.key.fromMe || s.sender === getCleanUser(sock.user.id) + 's.whatsapp.net';
    s.is.owner = config.ownerNumbers.includes(s.sender) || s.is.me;
    s.is.baileys = s.id.startsWith('BAE5') || s.id.startsWith('3EB');
    s.is.media = !!s.msg?.mimetype || !!s.msg?.thumbnailDirectPath;
    s.is.image = s.type === 'imageMessage' || (s.type.startsWith('viewOnce') && s.msg.mimetype?.startsWith('image'));
    s.is.video = s.type === 'videoMessage' || (s.type.startsWith('viewOnce') && s.msg.mimetype?.startsWith('video'));
    s.is.audio = s.type === 'audioMessage' || (s.type.startsWith('viewOnce') && s.msg.mimetype?.startsWith('audio'));
    s.is.sticker = s.type === 'stickerMessage';
    s.is.document = s.type === 'documentMessage';
    s.is.url = (s.body.match(/https?:\/\/[^\s]+/g) || []).length > 0;

    // --- GROUP METADATA ---
    if (s.is.group) {
        global.botJid = getCleanUser(sock.user.id) + 's.whatsapp.net';
        const groupMetadata = await metadataCache.get(sock, s.from);
        if (groupMetadata) {
            s.groupMetadata = groupMetadata;
            s.groupMembers = groupMetadata.participants;
            s.groupName = groupMetadata.subject;
            s.groupAdmins = func.getGroupAdmins(groupMetadata.participants);
            s.is.botAdmin = s.groupAdmins.includes(global.botJid);
            s.is.admin = s.groupAdmins.includes(s.sender);
        }
    }

    // --- DYNAMIC UTILITY METHODS ---
    s.reply = (content, messageOptions = {}) => {
        let payload = {};
        const isText = typeof content === 'string';
        
        if (isText) {
            payload = { text: content };
        } else {
            payload = { ...content };
        }

        if (config.enableAds) {
            const randomAd = config.adMessages[Math.floor(Math.random() * config.adMessages.length)];
            if (isText) {
                payload.text += `\n\n${randomAd}`;
            } else if (payload.caption) {
                payload.caption += `\n\n${randomAd}`;
            } else {
                payload.caption = randomAd;
            }
        }
        
        const finalPayload = { ...payload, ...messageOptions };
        return sock.sendMessage(s.from, finalPayload, { quoted: m });
    };

    s.edit = (text, key) => {
        return sock.relayMessage(s.from, {
            protocolMessage: { key: key, type: 14 || proto.Message.ProtocolMessage.Type.MESSAGE_EDIT },
            editedMessage: { conversation: text }
        }, {});
    };
    
    s.delete = () => sock.sendMessage(s.from, { delete: s.key });
    s.react = (emoji) => sock.sendMessage(s.from, { react: { text: emoji, key: s.key } });
    s.download = () => downloadMediaMessage(m, 'buffer', {});

    // --- LEGACY PROPS (compatibility layer) ---
    const legacyProperties = {
        isGroup: 'group',
        isOwner: 'owner',
        isBotAdmin: 'botAdmin',
        isAdmin: 'admin',
        isMedia: 'media',
        isImage: 'image',
        isVideo: 'video',
        isAudio: 'audio',
        isSticker: 'sticker',
        isDocument: 'document',
        isUrl: 'url',
    };

    for (const prop in legacyProperties) {
        Object.defineProperty(s, prop, {
            get: () => s.is[legacyProperties[prop]],
            enumerable: false,
            configurable: true
        });
    }

    return s;
}