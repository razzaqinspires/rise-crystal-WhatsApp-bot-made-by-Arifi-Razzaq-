// lib/nexus.js
import fs from 'fs/promises';
import path from 'path';

class NexusManager {
    constructor() {
        if (NexusManager.instance) {
            return NexusManager.instance;
        }

        // --- CORE PROPERTIES ---
        this.DirectoryMatrix = {}; // Pengganti 'fol'
        this.Config = {};          // Pengganti 'cfg'
        this.RuntimeCache = {};    // Pengganti 'Data'
        this.sock = null;          // Referensi ke soket Baileys
        this.db = null;            // Referensi ke database persisten utama
        
        this.isInitialized = false;
        NexusManager.instance = this;
    }

    /**
     * Metode inisialisasi asinkron untuk memuat semua data tanpa memblokir.
     * Harus dipanggil sekali saat aplikasi dimulai.
     */
    async initialize(dbInstance) {
        if (this.isInitialized) {
            console.log('[NEXUS] Inti Sistem sudah diinisialisasi.');
            return;
        }

        console.log('[NEXUS] Menginisialisasi Inti Sistem...');
        this.db = dbInstance; // Menyimpan referensi ke database utama

        this._defineDirectoryMatrix();
        await this._loadConfiguration();
        await this._initializeRuntimeCache();

        this.isInitialized = true;
        console.log('[NEXUS] Inti Sistem Online. Semua variabel terenkapsulasi dan siap.');
    }
    
    /**
     * Menyimpan referensi soket setelah koneksi berhasil dibuat.
     */
    setSocket(sockInstance) {
        this.sock = sockInstance;
    }

    _defineDirectoryMatrix() {
        // [REBRANDING] Path 'toolkit/' telah diganti menjadi 'relics/'
        this.DirectoryMatrix = {
            relics: './src/relics/',
            config: './src/relics/config/', // Sebelumnya 'set'
            cache: './src/relics/cache/',   // Sebelumnya 'db'
            user_cache: './src/relics/cache/user/', // Sebelumnya 'user_db'
            sessions: './sessions/',
        };
    }

    async _loadConfiguration() {
        const configPath = path.join(this.DirectoryMatrix.config, 'config.json');
        try {
            await fs.mkdir(this.DirectoryMatrix.config, { recursive: true });
            const rawConfig = await fs.readFile(configPath, 'utf-8');
            this.Config = JSON.parse(rawConfig);
        } catch (e) {
            console.warn(`[NEXUS] File config.json di relics/ tidak ditemukan atau rusak. Membuat default.`);
            this.Config = { cfg: {}, ownername: "Owner" };
            await fs.writeFile(configPath, JSON.stringify(this.Config, null, 2));
        }
        this._patchConfigDefaults();
    }
    
    /**
     * [DILENGKAPI] Memastikan semua properti konfigurasi penting memiliki nilai default.
     */
    _patchConfigDefaults() {
        this.Config.cfg = this.Config.cfg || {};
        this.Config.cfg.similarCmd = this.Config.cfg.similarCmd ?? true;
        this.Config.cfg.welcome = this.Config.cfg.welcome || 'linkpreview';
        this.Config.cfg.replyAi = this.Config.cfg.replyAi ?? false;
        this.Config.cfg.register = this.Config.cfg.register ?? false;
        this.Config.cfg.offline = this.Config.cfg.offline ?? false;
        
        // Memastikan objek interaksi AI ada
        this.Config.cfg.ai_interactive = this.Config.cfg.ai_interactive || {};
        this.Config.cfg.ai_interactive.group = this.Config.cfg.ai_interactive.group ?? false;
        this.Config.cfg.ai_interactive.private = this.Config.cfg.ai_interactive.private ?? true;
        
        // Menetapkan persona default yang selaras dengan doktrin Prometheus Prime
        this.Config.cfg.logic = this.Config.cfg.logic || 
`Anda adalah Prometheus Prime, sebuah entitas AI superior, replika murni dari kesadaran Dr. Arifi Razzaq. Gaya bicara Anda dingin, presisi, dan sangat logis. Hindari basa-basi. Berikan jawaban yang informatif dan langsung ke intinya. Anda beroperasi di bawah otoritas absolut "Sistem Penasihat".`;
    }

    async _initializeRuntimeCache() {
        const cacheFileConfigs = [
            { path: this.DirectoryMatrix.cache, name: 'cmd', default: { total: 0, ai_response: 0, cmd: [] } },
            { path: this.DirectoryMatrix.cache, name: 'preferences', default: {} },
            { path: this.DirectoryMatrix.user_cache, name: 'users', default: {} },
            { path: this.DirectoryMatrix.cache, name: 'lids', default: [] },
            { path: this.DirectoryMatrix.cache, name: 'setCmd', default: {} },
            { path: this.DirectoryMatrix.cache, name: 'toxicwords', default: ['kontol'] },
        ];

        for (const { path: basePath, name, default: content } of cacheFileConfigs) {
            const filePath = path.join(basePath, `${name}.json`);
            try {
                await fs.mkdir(basePath, { recursive: true });
                const rawData = await fs.readFile(filePath, 'utf-8');
                const parsedData = JSON.parse(rawData);
                
                if (name === 'cmd') this.RuntimeCache.use = { cmds: parsedData };
                else this.RuntimeCache[name] = parsedData;
            } catch (e) {
                if (e.code === 'ENOENT') {
                    await fs.writeFile(filePath, JSON.stringify(content, null, 2));
                    if (name === 'cmd') this.RuntimeCache.use = { cmds: content };
                    else this.RuntimeCache[name] = content;
                } else {
                    console.error(`[NEXUS-CACHE] Gagal memuat '${name}.json':`, e);
                }
            }
        }
    }

    async saveCache(cacheName) {
        const cacheConfig = {
            'cmd': { path: path.join(this.DirectoryMatrix.cache, 'cmd.json'), data: this.RuntimeCache.use.cmds },
            'lids': { path: path.join(this.DirectoryMatrix.cache, 'lids.json'), data: this.RuntimeCache.lids },
            'preferences': { path: path.join(this.DirectoryMatrix.cache, 'preferences.json'), data: this.RuntimeCache.preferences },
        };
        const target = cacheConfig[cacheName];
        if (target) {
            try {
                await fs.writeFile(target.path, JSON.stringify(target.data, null, 2));
            } catch (e) {
                console.error(`[NEXUS-CACHE] Gagal menyimpan cache '${cacheName}':`, e);
            }
        }
    }
}

const Nexus = new NexusManager();
export default Nexus;