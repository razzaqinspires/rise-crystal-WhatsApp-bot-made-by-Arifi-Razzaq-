// plugins/owner/db.js
import { inspect } from 'util';
import { sessionManager } from '../../lib/session-manager.js';
import eventBus from '../../lib/events.js';

// State sesi dipindahkan ke lingkup global untuk persistensi antar hot-reload
global.dbQuerySessions = global.dbQuerySessions || new Map();
const PAGE_SIZE = 10;

/**
 * [HELPER] Mengambil properti nested dari objek menggunakan string path.
 */
function getObjectByPath(obj, path) {
    if (!path) return obj;
    return path.split('.').reduce((o, k) => (o && o[k] !== undefined) ? o[k] : undefined, obj);
}

/**
 * [HELPER] Menetapkan nilai ke properti nested menggunakan string path.
 */
function setObjectByPath(obj, path, value) {
    const keys = path.split('.');
    const lastKey = keys.pop();
    const target = keys.reduce((o, k) => o[k] = o[k] || {}, obj);
    target[lastKey] = value;
}

/**
 * [HELPER] Menghapus properti nested menggunakan string path.
 */
function deleteObjectByPath(obj, path) {
    const keys = path.split('.');
    const lastKey = keys.pop();
    const target = getObjectByPath(obj, keys.join('.'));
    if (target && target[lastKey] !== undefined) {
        delete target[lastKey];
        return true;
    }
    return false;
}

/**
 * [HELPER CANGGIH] Memformat data JSON untuk tampilan yang superior.
 */
function formatData(data) {
    const jsonString = JSON.stringify(data, null, 2);
    // Simulasi syntax highlighting sederhana
    return jsonString
        .replace(/("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?)/g, (match) => {
            if (/:$/.test(match)) return `*${match.slice(0, -1)}*:`; // Kunci (Key)
            return `_"${match.slice(1, -1)}_"`; // String
        })
        .replace(/\b(true|false)\b/g, `_${'$1'}_`) // Boolean
        .replace(/\b(null)\b/g, `_${'$1'}_`)     // Null
        .replace(/\b\d+\b/g, (match) => `_${match}_`); // Angka
}

// --- FUNGSI UTAMA ---

export default {
    name: 'db',
    aliases: ['database'],
    category: 'owner',
    description: 'Antarmuka Manajemen Database (DBMI) untuk interogasi dan modifikasi.',
    args: ['<get|set|delete> <path> [json_value]'],
    permission: { apply: ['owner'] },

    async execute(sock, s, db) {
        const [subCommand, queryPath, ...valueParts] = s.args;
        const valueString = valueParts.join(' ');

        switch (subCommand) {
            case 'get':
                await handleGet(sock, s, db, queryPath);
                break;
            case 'set':
                await handleSet(sock, s, db, queryPath, valueString);
                break;
            case 'delete':
                await handleDelete(sock, s, db, queryPath);
                break;
            default:
                await s.reply(
                    '*Bantuan Antarmuka Manajemen Database*\n\n' +
                    'Gunakan perintah ini untuk berinteraksi dengan database `db.json`.\n\n' +
                    '*Sub-Perintah:*\n' +
                    '1. `get <path>`\n' +
                    '   _Membaca dan menampilkan data dari path yang ditentukan. Mendukung paginasi._\n' +
                    '   _Contoh: `.db get users.12345@s.whatsapp.net`_\n\n' +
                    '2. `set <path> <nilai_json>`\n' +
                    '   _Menetapkan atau memperbarui nilai pada path. Nilai harus berupa JSON yang valid._\n' +
                    '   _Contoh: `.db set system.vitality.energy 100`_\n\n' +
                    '3. `delete <path>`\n' +
                    '   _Menghapus kunci dan nilainya dari path._\n' +
                    '   _Contoh: `.db delete users.12345@s.whatsapp.net.someOldData`_\n\n' +
                    '*Semua operasi tulis (`set`, `delete`) memerlukan konfirmasi.*'
                );
        }
    },

    async call(sock, s, db) {
        const session = global.dbQuerySessions.get(s.sender);
        if (!session) return;

        const input = s.body.toLowerCase();
        
        await sock.sendMessage(s.from, { delete: s.key }); // Hapus pesan pengguna
        
        // Reset timeout pada setiap interaksi yang valid
        clearTimeout(session.timeout);
        session.timeout = createSessionTimeout(s, session.messageKey);

        if (session.type === 'pagination' && input === 'next') {
            await handlePaginationNext(s, session);
        } else if (session.type === 'confirmation' && input === 'confirm') {
            await handleConfirmation(s, db, session);
        }
    }
};

// --- HANDLER UNTUK SUB-PERINTAH ---

async function handleGet(sock, s, db, queryPath) {
    const targetData = getObjectByPath(db.data, queryPath);

    if (targetData === undefined) {
        return s.reply(`Path tidak valid: '${queryPath}'. Tidak ada data yang ditemukan.`);
    }

    const dataEntries = Array.isArray(targetData) ? targetData.map((v, i) => [i, v]) : Object.entries(targetData);
    
    if (dataEntries.length <= PAGE_SIZE) {
        const output = `*DATABASE QUERY: GET*\n*Path:* \`${queryPath || 'root'}\`\n\n\`\`\`\n${formatData(targetData)}\n\`\`\``;
        return s.reply(output);
    }

    // Inisiasi Paginasi
    const page = 1;
    const totalPages = Math.ceil(dataEntries.length / PAGE_SIZE);
    const paginatedData = Object.fromEntries(dataEntries.slice(0, PAGE_SIZE));
    
    let output = `*DATABASE QUERY: GET*\n*Path:* \`${queryPath || 'root'}\`\n`;
    output += `*Halaman ${page}/${totalPages}* | *Total Entri: ${dataEntries.length}*\n\n`;
    output += `\`\`\`\n${formatData(paginatedData)}\n\`\`\`\n\n`;
    output += `Balas dengan "next" untuk melihat halaman berikutnya. Sesi berakhir dalam 60 detik.`;

    const initialMessage = await s.reply(output);

    sessionManager.createSession(s.sender, 'db', ['next']);
    global.dbQuerySessions.set(s.sender, {
        type: 'pagination',
        messageKey: initialMessage.key,
        queryPath,
        dataEntries,
        page,
        totalPages,
        timeout: createSessionTimeout(s, initialMessage.key)
    });
}

async function handleSet(sock, s, db, queryPath, valueString) {
    if (!queryPath || !valueString) return s.reply("Perintah `set` memerlukan path dan nilai. Contoh: `.db set path.to.key 123`");
    let valueToSet;
    try {
        valueToSet = JSON.parse(valueString);
    } catch (e) {
        valueToSet = valueString; // Jika bukan JSON, anggap sebagai string
    }

    const oldValue = getObjectByPath(db.data, queryPath);
    
    let report = `*KONFIRMASI OPERASI: SET*\n\n`;
    report += `*Path:* \`${queryPath}\`\n\n`;
    report += `*Nilai Lama:*\n\`\`\`\n${formatData(oldValue)}\n\`\`\`\n\n`;
    report += `*Nilai Baru:*\n\`\`\`\n${formatData(valueToSet)}\n\`\`\`\n\n`;
    report += `Balas dengan "confirm" untuk mengeksekusi. Sesi berakhir dalam 30 detik.`;
    
    const initialMessage = await s.reply(report);
    
    sessionManager.createSession(s.sender, 'db', ['confirm']);
    global.dbQuerySessions.set(s.sender, {
        type: 'confirmation',
        operation: 'set',
        messageKey: initialMessage.key,
        queryPath,
        value: valueToSet,
        timeout: createSessionTimeout(s, initialMessage.key, 30000)
    });
}

async function handleDelete(sock, s, db, queryPath) {
    if (!queryPath) return s.reply("Perintah `delete` memerlukan path. Contoh: `.db delete path.to.key`");

    const valueToDelete = getObjectByPath(db.data, queryPath);
    if(valueToDelete === undefined) return s.reply(`Path \`${queryPath}\` tidak ditemukan.`);

    let report = `*KONFIRMASI OPERASI: DELETE*\n\n`;
    report += `*Path:* \`${queryPath}\`\n\n`;
    report += `*Nilai yang akan dihapus:*\n\`\`\`\n${formatData(valueToDelete)}\n\`\`\`\n\n`;
    report += `Balas dengan "confirm" untuk mengeksekusi. Sesi berakhir dalam 30 detik.`;
    
    const initialMessage = await s.reply(report);

    sessionManager.createSession(s.sender, 'db', ['confirm']);
    global.dbQuerySessions.set(s.sender, {
        type: 'confirmation',
        operation: 'delete',
        messageKey: initialMessage.key,
        queryPath,
        timeout: createSessionTimeout(s, initialMessage.key, 30000)
    });
}


// --- HANDLER UNTUK SESI INTERAKTIF ---

function createSessionTimeout(s, messageKey, duration = 60000) {
    return setTimeout(() => {
        if (global.dbQuerySessions.has(s.sender)) {
            global.dbQuerySessions.delete(s.sender);
            sessionManager.clearSession(s.sender);
            s.edit("*Sesi query database telah berakhir karena tidak ada aktivitas.*", messageKey);
        }
    }, duration);
}

async function handlePaginationNext(s, session) {
    if (session.page >= session.totalPages) {
        s.edit(`*DATABASE QUERY: GET*\n*Path:* \`${session.queryPath || 'root'}\`\n\nIni adalah halaman terakhir. Sesi ditutup.`, session.messageKey);
        clearTimeout(session.timeout);
        global.dbQuerySessions.delete(s.sender);
        sessionManager.clearSession(s.sender);
        return;
    }

    session.page++;
    const startIndex = (session.page - 1) * PAGE_SIZE;
    const paginatedData = Object.fromEntries(session.dataEntries.slice(startIndex, startIndex + PAGE_SIZE));
    
    let output = `*DATABASE QUERY: GET*\n*Path:* \`${session.queryPath || 'root'}\`\n`;
    output += `*Halaman ${session.page}/${session.totalPages}* | *Total Entri: ${session.dataEntries.length}*\n\n`;
    output += `\`\`\`\n${formatData(paginatedData)}\n\`\`\`\n\n`;
    output += `Balas dengan "next" untuk halaman berikutnya.`;

    await s.edit(output, session.messageKey);
}

async function handleConfirmation(s, db, session) {
    let success = false;
    if (session.operation === 'set') {
        setObjectByPath(db.data, session.queryPath, session.value);
        success = true;
    } else if (session.operation === 'delete') {
        success = deleteObjectByPath(db.data, session.queryPath);
    }

    if (success) {
        await s.edit(`*OPERASI SUKSES*\n\nOperasi \`${session.operation.toUpperCase()}\` pada path \`${session.queryPath}\` telah dieksekusi. Memulai penyimpanan asinkron...`, session.messageKey);
        eventBus.emit('db:save');
    } else {
        await s.edit(`*OPERASI GAGAL*\n\nOperasi \`${session.operation.toUpperCase()}\` pada path \`${session.queryPath}\` gagal dieksekusi.`, session.messageKey);
    }
    
    clearTimeout(session.timeout);
    global.dbQuerySessions.delete(s.sender);
    sessionManager.clearSession(s.sender);
}