// lib/prototypes.js

(function() {
    // --- PROTOTYPE SUPERIOR YANG DIINTEGRASIKAN ---

    /**
     * [EVOLUSI] String.prototype.cutBeautiful
     * Ditingkatkan dengan opsi trim otomatis dan penanganan beberapa tag.
     */
    String.prototype.cutBeautiful = function(templateStrings, ...values) {
        let str = this.toString();
        const tag = Array.isArray(templateStrings) ? templateStrings.join('') : templateStrings;

        return function(startOffset = 0, endOffset = undefined, options = {}) {
            const all = options.all ?? false;
            const keyAfter = options.keyAfter || [];
            const fromEnd = options.fromEnd ?? false;
            const trimResult = options.trim ?? true;

            let index = fromEnd ? str.lastIndexOf(tag) : str.indexOf(tag);
            if (index === -1) return '';

            let start = index + startOffset;
            let end = endOffset !== undefined ? start + endOffset : (all ? str.length : start);

            let result = all ? str.slice(0, index) : str.slice(start, end);

            if (keyAfter.length) {
                result = result.split('').filter((_, i) => !keyAfter.includes(i)).join('');
            }
            
            return trimResult ? result.trim() : result;
        };
    };

    // --- FUNGSI YANG DIASIMILASI SECARA TOTAL & DITINGKATKAN ---

    /**
     * [DIASIMILASI] String.prototype.import (Loader Modul Kustom)
     * Dihidupkan kembali sesuai doktrin, ditingkatkan dengan fallback & cache-busting.
     */
    String.prototype.import = async function() {
        const modulePath = this.toString();
        try {
            if (modulePath.startsWith('./') || modulePath.startsWith('../') || modulePath.startsWith('/')) {
                const url = new URL(`file://${process.cwd()}/${modulePath}`);
                url.searchParams.set('t', Date.now());
                return await import(url.href);
            }
            return await import(modulePath);
        } catch (error) {
            console.error(`[PROTOTYPE-IMPORT] Gagal mengimpor modul: ${modulePath}`, error);
            return null;
        }
    };

    /**
     * [DIASIMILASI] Array.prototype.random
     */
    Array.prototype.random = function() {
        return this[Math.floor(Math.random() * this.length)];
    };

    /**
     * [DIASIMILASI & DITINGKATKAN] Number.prototype.formatBytes
     * Diperluas hingga Exabytes (EB).
     */
    Number.prototype.formatBytes = function() {
        const bytes = this;
        if (bytes === 0) return '0 Bytes';
        const k = 1024;
        const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
    };

    /**
     * [DIASIMILASI] String.prototype.experimental
     * Diselaraskan dengan kanon Dr. Arifi Razzaq.
     */
    String.prototype.experimental = function() {
        const arts = [
            `!=-=-=-=-=-=-=-=[ PUSAKA DIGITAL DR. ARIFI RAZZAQ ]-=-=-=-=-=-=-=-=
    
    🧠 *Arsitektur Jiwa & Karya Lengkap (GitHub):*
    ▷ https://github.com/razzaqinspires
    
    ⚙️ *Rune Fungsional (NPM):*
    ▷ https://www.npmjs.com/~vrzaq
    
    ❤️ *Artefak Finansial (Donasi):*
    ▷ https://saweria.co/arzzq`,
            `[PROMETHEUS PRIME] - V9.0 ONLINE - Mengeksekusi Wasiat Dr. Arifi Razzaq.`
        ];
        return arts.random();
    };

    /**
     * [DIASIMILASI] String.prototype.toSlug
     */
    String.prototype.toSlug = function() {
        return this.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    };

    /**
     * [DIASIMILASI] String.prototype.extractBearer
     */
    String.prototype.extractBearer = function() {
        const match = this.match(/Bearer\s([a-zA-Z0-9\-_\.]+)/);
        return match ? `[DITEMUKAN] ${match[1]}` : null;
    };

    /**
     * [DIASIMILASI] String.prototype.extractNumber
     */
    String.prototype.extractNumber = function() {
        return [...this.matchAll(/(\+?\d[\d\s-]{8,})/g)].map(m => m[0].replace(/[^0-9]/g, '')).map(n => n.startsWith('0') ? `62${n.slice(1)}` : n).map(n => (n.length >= 10 && n.length <= 15) ? `${n}@s.whatsapp.net` : null).filter(Boolean);
    };

    /**
     * [DIASIMILASI & DITINGKATKAN] String.prototype.encode / decode
     * Diperluas dengan lebih banyak format.
     */
    String.prototype.encode = function(encoding = 'utf8') {
        const validEncodings = ['utf8', 'hex', 'base64', 'binary', 'url', 'rot13'];
        if (!validEncodings.includes(encoding)) return `Encoding tidak valid: ${validEncodings.join(', ')}`;
        if (encoding === 'binary') return [...this].map(c => c.charCodeAt(0).toString(2).padStart(8, '0')).join(' ');
        if (encoding === 'url') return encodeURIComponent(this);
        if (encoding === 'rot13') return this.replace(/[a-zA-Z]/g, c => String.fromCharCode(c.charCodeAt(0) + (c.toLowerCase() <= 'm' ? 13 : -13)));
        return Buffer.from(this).toString(encoding);
    };

    String.prototype.decode = function(encoding = 'utf8') {
        const validEncodings = ['utf8', 'hex', 'base64', 'binary', 'url', 'rot13'];
        if (!validEncodings.includes(encoding)) return `Encoding tidak valid: ${validEncodings.join(', ')}`;
        try {
            if (encoding === 'binary') return this.split(' ').map(b => String.fromCharCode(parseInt(b, 2))).join('');
            if (encoding === 'url') return decodeURIComponent(this);
            if (encoding === 'rot13') return this.replace(/[a-zA-Z]/g, c => String.fromCharCode(c.charCodeAt(0) + (c.toLowerCase() <= 'm' ? 13 : -13)));
            return Buffer.from(this, encoding).toString('utf8');
        } catch (e) { return `Gagal mendekode: ${e.message}`; }
    };

    /**
     * [DIASIMILASI] String.prototype.toBuffer
     */
    String.prototype.toBuffer = function() {
        if (/^[0-9A-Fa-f]+$/.test(this)) return Buffer.from(this, 'hex');
        if (this.split(' ').every(s => /^[01]+$/.test(s))) return Buffer.from(this.split(' ').map(b => parseInt(b, 2)));
        return Buffer.from(this, 'utf-8');
    };

    console.log('[PROTOTYPE-LOADER] Modul prototipe terpusat telah dilahirkan kembali dengan kompleksitas superior.');
})();