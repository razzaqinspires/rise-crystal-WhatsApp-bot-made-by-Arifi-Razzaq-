// lib/func-manager.js
import {
  jidDecode,
  getBinaryNodeChild,
  getBinaryNodeChildren,
  downloadContentFromMessage,
  getContentType
} from '@whiskeysockets/baileys';
import fs from 'fs';
import path from 'path';
import Nexus from './nexus.js'; // Mengimpor Nexus untuk akses ke cache dan konfigurasi

// [ASIMILASI] Direktori untuk cache metadata berbasis file, dipertahankan sesuai doktrin.
const groupCacheDir = './database/groups/';
if (!fs.existsSync(groupCacheDir)) {
  fs.mkdirSync(groupCacheDir, { recursive: true });
}

export class Func {
    /**
     * Konstruktor yang diperkaya.
     * @param {object} params
     * @param {import('@whiskeysockets/baileys').WASocket} params.sock - Instance soket Baileys.
     * @param {object} params.db - Instance database persisten (db.json).
     */
    constructor({ sock, db }) {
        this.sock = sock;
        this.db = db; // Database persisten (db.json)
        this.cache = Nexus.RuntimeCache; // Cache runtime ('Data' global yang superior)
        this.config = Nexus.Config;      // Konfigurasi sistem ('cfg' global yang superior)
        
        // [ASIMILASI] Inisialisasi sistem metadata berbasis file dari kode teman Anda.
        this._metadataCache = { init: false };
        this._initializeFileMetadataCache();
    }

    // --- FUNGSI INTI HASIL ASIMILASI & REKAYASA ULANG ---

    /**
     * [EVOLUSI] Menyelesaikan JID pengirim, mengintegrasikan cache LID dari Nexus.
     * @param {string} jid - JID mentah.
     * @param {object} context - Konteks pesan ({ cht }).
     * @returns {Promise<string>} JID yang telah dinormalisasi.
     */
    async getSender(jid, { cht }) {
        if (!jid) return jid;
        let { user, server } = jidDecode(jid) || {};
        if (!user || !server) return jid;
        if (server === 's.whatsapp.net') return jid;

        // Prioritas 1: Cek pemetaan di Nexus Runtime Cache (pengganti Data.lids)
        const lidsCache = this.cache.lids || [];
        const mapped = lidsCache.find(l => l.lid === jid || l.id === jid);
        if (mapped) return mapped.id;

        // Prioritas 2: Heuristik menggunakan metadata grup
        if (server === 'lid' && cht?.is?.group) {
            try {
                const groupMeta = await this.getGroupMetadata(cht.from);
                if (groupMeta && groupMeta.participants) {
                    const participant = groupMeta.participants.find(p => jidDecode(p.id)?.user === user || jidDecode(p.lid)?.user === user);
                    if (participant) {
                        this.lidManager({ lid: participant.lid, id: participant.id });
                        return participant.id;
                    }
                }
            } catch (e) { console.error('[FUNC-GETSENDER] Gagal resolusi LID melalui metadata:', e); }
        }
        
        return `${user}@s.whatsapp.net`;
    }

    // [ASIMILASI] Dipertahankan tanpa perubahan.
    getGroupAdmins = (participants) => {
        return participants.filter((p) => p.admin).map((p) => p.id);
    };

    // --- SISTEM METADATA BERBASIS FILE (DIASIMILASI & DIADAPTASI) ---
    
    _initializeFileMetadataCache() {
        if (this._metadataCache.init) return;
        try {
            const files = fs.readdirSync(groupCacheDir);
            for (let file of files) {
                const id = file.replace(/\.json$/, '');
                try {
                    const raw = fs.readFileSync(path.join(groupCacheDir, file), 'utf-8');
                    this._metadataCache[id] = JSON.parse(raw);
                } catch (e) {
                    console.error(`[FUNC-CACHE] Gagal memuat cache metadata untuk ${id}:`, e);
                }
            }
            this._metadataCache.init = true;
        } catch (e) {
             console.error(`[FUNC-CACHE] Gagal membaca direktori cache grup:`, e);
        }
    }

    _getFileMetadata(id) {
        return this._metadataCache[id];
    }
    
    _setFileMetadata(id, data) {
        try {
            this._metadataCache[id] = data;
            fs.writeFileSync(path.join(groupCacheDir, `${id}.json`), JSON.stringify(data, null, 2));
            return true;
        } catch (e) {
            console.error(`[FUNC-CACHE] Gagal menyimpan cache metadata untuk ${id}:`, e);
            return false;
        }
    }

    /**
     * [ASIMILASI & EVOLUSI] Mengambil metadata grup, kini dengan cache file berlapis.
     * @param {string} chtId - JID grup.
     * @returns {Promise<object>} Metadata grup.
     */
    async getGroupMetadata(chtId) {
        const CACHE_DURATION = 1 * 60 * 1000; // 1 menit
        const cached = this._getFileMetadata(chtId);
        
        if (cached && (Date.now() - cached.timestamp < CACHE_DURATION)) {
            return cached.metadata;
        }

        let groupMetadata = await this.sock.groupMetadata(chtId).catch(() => null);
        if (!groupMetadata) return null;

        if (groupMetadata.addressingMode === 'lid') {
            try {
                const groupQuery = await getBinaryNodeChild(
                    await this.sock.query({
                        tag: 'iq', attrs: { type: 'get', xmlns: 'w:g2', to: chtId },
                        content: [{ tag: 'query', attrs: { request: 'interactive' } }],
                    }), 'group'
                );
                groupMetadata.participants = getBinaryNodeChildren(groupQuery, 'participant').map(({ attrs }) => ({
                    id: attrs.phone_number,
                    lid: attrs.lid || attrs.jid,
                    admin: attrs.type || null,
                }));
                this.lidManager(groupMetadata.participants);
            } catch (e) {
                console.error(`[FUNC-LIDQUERY] Gagal mengambil partisipan LID untuk ${chtId}:`, e);
            }
        }

        this._setFileMetadata(chtId, { metadata: groupMetadata, timestamp: Date.now() });
        return groupMetadata;
    }

    // --- FUNGSI UTILITAS YANG DIREKAYASA ULANG (MENGGUNAKAN NEXUS) ---
    
    lidManager(data) {
        if (!data) return this.cache.lids;
        const items = Array.isArray(data) ? data : [data];
        let added = 0, skipped = 0;
        for (let item of items) {
            if (!item?.lid || !item?.id) continue;
            if (!this.cache.lids.some(x => x.lid === item.lid && x.id === item.id)) {
                this.cache.lids.push({ lid: item.lid, id: item.id });
                added++;
            } else {
                skipped++;
            }
        }
        if (added > 0) Nexus.saveCache('lids');
        return `[LID Manager] Ditambahkan: ${added}, Dilewati: ${skipped}`;
    }

    addCmdUsage(commandName) {
        const stats = this.cache.use.cmds;
        stats.total = (stats.total || 0) + 1;
        let cmdData = stats.cmd.find(c => c.name === commandName);
        if (cmdData) {
            cmdData.use++;
            cmdData.times = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        } else {
            stats.cmd.push({ name: commandName, use: 1, times: new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) });
        }
        Nexus.saveCache('cmd');
    }
}