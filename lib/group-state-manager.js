// lib/group-state-manager.js
import config from '../config.js';

console.log('[STATE-MANAGER] Modul Manajer Status Grup dimuat.');

// Inisialisasi struktur database jika belum ada
function initializeDatabases(db) {
    if (!db.data.groupState) db.data.groupState = {};
    if (!db.data.userArchive) db.data.userArchive = {};
    if (!db.data.conversationArchive) db.data.conversationArchive = {};
    if (!db.data.lidToPnMap) db.data.lidToPnMap = {};
}

/**
 * Mengorkestrasi semua status grup secara real-time berdasarkan event.
 * @param {import('@whiskeysockets/baileys').WASocket} sock - The Baileys socket instance.
 * @param {object} db - The database instance.
 */
export function initializeGroupStateManager(sock, db) {
    initializeDatabases(db);

    sock.ev.on('group-participants.update', async (event) => {
        const { id: groupId, participants, action } = event;
        console.log(`[STATE-MANAGER] Event diterima: Aksi '${action}' di grup ${groupId}`);

        try {
            // Inisialisasi state grup jika belum ada
            if (!db.data.groupState[groupId]) {
                console.log(`[STATE-MANAGER] State untuk grup ${groupId} tidak ada, mengambil metadata awal...`);
                const metadata = await sock.groupMetadata(groupId);
                db.data.groupState[groupId] = {
                    ...metadata,
                    participants: metadata.participants.map(p => p.id) // Simpan hanya JID untuk efisiensi
                };
            }
            
            const groupState = db.data.groupState[groupId];
            let participantsChanged = false;

            for (const jid of participants) {
                const isLid = jid.endsWith('@lid');
                const isPn = jid.endsWith('@s.whatsapp.net');

                // Update state partisipan
                if (action === 'add' && !groupState.participants.includes(jid)) {
                    groupState.participants.push(jid);
                    participantsChanged = true;
                    console.log(`[STATE-MANAGER] Menambahkan ${jid} ke grup ${groupId}`);
                } else if (action === 'remove' && groupState.participants.includes(jid)) {
                    groupState.participants = groupState.participants.filter(p => p !== jid);
                    participantsChanged = true;
                    console.log(`[STATE-MANAGER] Menghapus ${jid} dari grup ${groupId}`);
                }

                // Update Arsip Pengguna Abadi & Peta LID-PN
                if (isPn && !db.data.userArchive[jid]) {
                    db.data.userArchive[jid] = {
                        firstSeen: Date.now(),
                        groups: [groupId]
                    };
                    console.log(`[USER-ARCHIVE] Pengguna baru ${jid} diarsipkan.`);
                }
            }

            // Jika ada perubahan, update jumlah partisipan
            if (participantsChanged) {
                 groupState.size = groupState.participants.length;
            }

        } catch (error) {
            console.error(`[STATE-MANAGER] Gagal memproses event group-participants.update:`, error);
        }
    });
}

/**
 * Mengambil metadata grup dari state yang tersimpan di database.
 * @param {string} groupId - JID grup.
 * @param {object} db - The database instance.
 * @returns {object|null} Metadata grup atau null jika tidak ditemukan.
 */
export function getGroupState(groupId, db) {
    return db.data.groupState[groupId] || null;
}