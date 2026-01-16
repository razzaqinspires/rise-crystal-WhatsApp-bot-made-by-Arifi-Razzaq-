// lib/metadata-cache.js
import { getGroupState } from './group-state-manager.js';
import db from './database.js';

class MetadataAccessor {
    constructor() {
        console.log('[METADATA-ACCESSOR] Beroperasi dalam mode State-DB.');
    }

    /**
     * Mengambil data grup langsung dari database state.
     * @param {object} sock - Socket (dipertahankan untuk kompatibilitas antarmuka).
     * @param {string} jid - The group JID.
     * @returns {Promise<object|null>} Metadata grup dari state.
     */
    async get(sock, jid) {
        // Panggilan ke 'sock' tidak lagi diperlukan, tapi parameter dijaga
        const state = getGroupState(jid, db);
        if (state) {
            // Rekonstruksi format output agar mirip dengan groupMetadata asli
            return {
                id: state.id,
                subject: state.subject,
                owner: state.owner,
                desc: state.desc,
                restrict: state.restrict,
                announce: state.announce,
                creation: state.creation,
                ephemeralDuration: state.ephemeralDuration,
                size: state.size,
                participants: state.participants.map(p => ({
                    id: p,
                    admin: (state.admins || []).includes(p) ? (p === state.owner ? 'superadmin' : 'admin') : 'member'
                }))
            };
        }
        
        // Fallback jika state belum ada (misal: bot baru join)
        try {
            console.warn(`[METADATA-ACCESSOR] State untuk ${jid} tidak ditemukan, melakukan fetch darurat...`);
            const metadata = await sock.groupMetadata(jid);
            // Inisialisasi state secara manual untuk kasus ini
            if (!db.data.groupState[jid]) db.data.groupState[jid] = {};
            db.data.groupState[jid] = {
                ...metadata,
                participants: metadata.participants.map(p => p.id),
                admins: metadata.participants.filter(p=> p.admin).map(p=>p.id)
            };
            return metadata;
        } catch (e) {
             console.error(`[METADATA-ACCESSOR] Fetch darurat untuk ${jid} gagal:`, e);
            return null;
        }
    }
}

export const metadataCache = new MetadataAccessor();