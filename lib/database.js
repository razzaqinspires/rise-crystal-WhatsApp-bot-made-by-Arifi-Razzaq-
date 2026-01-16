/**
 * database.js - Advanced Autonomous Database Agent v2.0
 *
 * Changelog v2.0:
 * - [FEATURE] Non-Blocking Archiving: Archiving & compression now offloaded to a dedicated worker thread to prevent blocking the main event loop.
 * - [FEATURE] Dynamic Self-Tuning: Agent now monitors I/O latency and adjusts its own health check and WAL compaction intervals based on load.
 * - [REFACTOR] Path Resolution: Switched to path.resolve for more robust path management.
 * - [REFACTOR] Encapsulated configuration for clarity.
 *
 * Features:
 * - Segment files: users.json, chats.json, stats.json
 * - Write-Ahead Log (wal.log) append-only for every mutation (durability)
 * - Atomic writes with .tmp and per-file backup
 * - Auto-archive tar.gz of segments when total size > threshold (non-blocking)
 * - Compressed incremental backups & rotation
 * - Health monitor + linear-regression-based growth predictor
 * - Locks with stale-lock takeover
 * - Debounced saves per-segment and WAL compaction/snapshot
 * - Checksums (SHA256) for integrity metadata
 *
 * Keep this file at project root lib/... and ensure Node >= 16.
 */

import fs from 'fs/promises';
import fssync from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import zlib from 'zlib';
import tar from 'tar-stream';
import { pipeline } from 'stream/promises';
import crypto from 'crypto';
import { Worker } from 'worker_threads';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CONFIG = {
    ARCHIVE_THRESHOLD_BYTES: 1 * 1024 * 1024 * 1024, // 1GB
    ARCHIVE_DIR: path.resolve(__dirname, '..', 'database_archive'),
    BACKUP_DIR: path.resolve(__dirname, '..', 'database_backup'),
    DB_DIR: path.resolve(__dirname, '..', 'database'),
    WAL_FILE: path.resolve(__dirname, '..', 'database', 'wal.log'),
    SNAPSHOT_META: path.resolve(__dirname, '..', 'database', 'snapshot_meta.json'),
    MAX_BACKUPS: 10,
    SAVE_DEBOUNCE_MS: 3000,
    BASE_WAL_COMPACT_INTERVAL_MS: 1000 * 60 * 60, // 1 jam (base)
    BASE_HEALTH_CHECK_INTERVAL_MS: 1000 * 60 * 15, // 15 menit (base)
    SIZE_HISTORY_LIMIT: 20,
    PERFORMANCE_METRIC_WINDOW: 100, // sample size for latency
};

const SEGMENTS = {
    users: path.join(CONFIG.DB_DIR, 'users.json'),
    chats: path.join(CONFIG.DB_DIR, 'chats.json'),
    stats: path.join(CONFIG.DB_DIR, 'stats.json'),
};

function sha256(bufOrStr) {
    return crypto.createHash('sha256').update(bufOrStr).digest('hex');
}

function nowIso() {
    return new Date().toISOString().replace(/:/g, '-');
}

class DatabaseAgent {
    constructor() {
        this.segments = { users: {}, chats: {}, stats: {} };
        this.dirty = { users: false, chats: false, stats: false };
        this.saveTimers = { users: null, chats: null, stats: null };
        this._writing = false;
        this.lockFile = path.join(CONFIG.DB_DIR, 'db.lock');
        this.sizeHistory = [];
        this.walAppendQueue = [];
        this.walWriting = false;
        this.isArchiving = false;

        // --- Self-Tuning State ---
        this.performanceMetrics = {
            walWriteLatencies: [], // ms
        };
        this.dynamicIntervals = {
            walCompact: CONFIG.BASE_WAL_COMPACT_INTERVAL_MS,
            healthCheck: CONFIG.BASE_HEALTH_CHECK_INTERVAL_MS,
        };
        this.timers = {
            healthCheck: null,
            backup: null,
            walCompact: null,
        };
    }

    // ----------------- FS Helpers -----------------
    async ensureDirs() {
        await fs.mkdir(CONFIG.DB_DIR, { recursive: true });
        await fs.mkdir(CONFIG.ARCHIVE_DIR, { recursive: true });
        await fs.mkdir(CONFIG.BACKUP_DIR, { recursive: true });
    }

    async readIfExists(p, enc = 'utf-8') {
        try {
            return await fs.readFile(p, enc);
        } catch (e) {
            if (e.code === 'ENOENT') return null;
            throw e;
        }
    }

    // ----------------- Locking -----------------
    async _isProcessRunning(pid) {
        try {
            process.kill(pid, 0);
            return true;
        } catch {
            return false;
        }
    }

    async takeLockOrFail() {
        try {
            const existing = await this.readIfExists(this.lockFile, 'utf-8');
            if (existing) {
                const pid = parseInt(existing, 10);
                if (!isNaN(pid) && !(await this._isProcessRunning(pid))) {
                    console.warn(`[AGENT] Stale lock for PID ${pid} detected. Taking over.`);
                    await fs.unlink(this.lockFile).catch(() => {});
                } else {
                    const err = `[AGENT] Another process (PID ${pid}) holds lock -> aborting to prevent corruption.`;
                    console.error(err);
                    throw new Error('Lock held by other process');
                }
            }
            await fs.writeFile(this.lockFile, String(process.pid));
        } catch (e) {
            throw e;
        }
    }

    async releaseLock() {
        await fs.unlink(this.lockFile).catch(() => {});
    }

    // ----------------- WAL (Write-Ahead Log) -----------------
    async walAppend(op) {
        const line = JSON.stringify(op) + '\n';
        this.walAppendQueue.push(line);
        if (!this.walWriting) await this._flushWal();
    }

    async _flushWal() {
        if (this.walWriting || this.walAppendQueue.length === 0) return;
        this.walWriting = true;
        const toWrite = this.walAppendQueue.splice(0);
        const startTime = Date.now();
        try {
            await fs.appendFile(CONFIG.WAL_FILE, toWrite.join(''), 'utf-8');
            const latency = Date.now() - startTime;
            this._recordMetric('walWriteLatencies', latency);
        } catch (e) {
            console.error('[AGENT] WAL append failed:', e);
            this.walAppendQueue.unshift(...toWrite);
        } finally {
            this.walWriting = false;
        }
    }

    async compactWalToSnapshot() {
        try {
            await this.takeLockOrFail();
            for (const key of Object.keys(SEGMENTS)) {
                await this._atomicWriteSegment(key);
            }
            const meta = {
                ts: Date.now(),
                checksum: this._computeTotalChecksum(),
            };
            await fs.writeFile(CONFIG.SNAPSHOT_META, JSON.stringify(meta, null, 2), 'utf-8');
            await fs.writeFile(CONFIG.WAL_FILE, '', 'utf-8');
            console.log('[AGENT] WAL compacted and snapshot saved.');
        } catch (e) {
            console.error('[AGENT] Compact WAL failed:', e);
        } finally {
            await this.releaseLock().catch(() => {});
        }
    }

    // ----------------- Load / Recovery -----------------
    async loadSegmentsFromDisk() {
        for (const [key, p] of Object.entries(SEGMENTS)) {
            const content = await this.readIfExists(p, 'utf-8');
            if (!content) {
                this.segments[key] = {};
                continue;
            }
            try {
                this.segments[key] = JSON.parse(content);
            } catch (e) {
                console.error(`[AGENT] Segment ${key} corrupted. Renaming and starting fresh.`);
                const corruptPath = p + `.corrupt_${Date.now()}`;
                await fs.rename(p, corruptPath).catch(() => {});
                this.segments[key] = {};
            }
        }
        const wal = await this.readIfExists(CONFIG.WAL_FILE, 'utf-8');
        if (wal) {
            const lines = wal.trim().split('\n').filter(Boolean);
            for (const ln of lines) {
                try {
                    const op = JSON.parse(ln);
                    if (op && op.segment && (op.type === 'set' || op.type === 'delete')) {
                        if (op.type === 'set') {
                            this.segments[op.segment][op.key] = op.value;
                        } else if (op.type === 'delete') {
                            delete this.segments[op.segment][op.key];
                        }
                    }
                } catch (e) {
                    console.warn('[AGENT] malformed wal line ignored:', ln.slice(0, 200));
                }
            }
        }
    }

    // ----------------- Atomic writes per segment -----------------
    async _atomicWriteSegment(segment) {
        const filePath = SEGMENTS[segment];
        const tmp = `${filePath}.tmp`;
        const backup = `${filePath}.bak`;
        const payload = JSON.stringify(this.segments[segment], null, 2);

        try { JSON.parse(payload); } catch (e) {
            console.error('[AGENT] payload not serializable for segment', segment, e);
            return;
        }

        try {
            try { await fs.copyFile(filePath, backup); } catch (e) { /* ignore no-file */ }
            await fs.writeFile(tmp, payload, 'utf-8');
            await fs.rename(tmp, filePath);
            const checksum = sha256(payload);
            await fs.writeFile(`${filePath}.sha256`, checksum, 'utf-8').catch(() => {});
        } catch (e) {
            console.error('[AGENT] atomic write failed for', segment, e);
            await fs.unlink(tmp).catch(() => {});
        }
    }

    // ----------------- API: set/get/delete for segments -----------------
    async set(segment, key, value) {
        if (!SEGMENTS[segment]) throw new Error('Unknown segment');
        this.segments[segment][key] = value;
        this.dirty[segment] = true;
        await this.walAppend({ ts: Date.now(), segment, type: 'set', key, value });
        this._scheduleSegmentSave(segment);
    }

    async delete(segment, key) {
        if (!SEGMENTS[segment]) throw new Error('Unknown segment');
        delete this.segments[segment][key];
        this.dirty[segment] = true;
        await this.walAppend({ ts: Date.now(), segment, type: 'delete', key });
        this._scheduleSegmentSave(segment);
    }

    get(segment, key) {
        if (!SEGMENTS[segment]) throw new Error('Unknown segment');
        return this.segments[segment][key];
    }

    // ----------------- Debounced segment save -----------------
    _scheduleSegmentSave(segment) {
        if (this.saveTimers[segment]) clearTimeout(this.saveTimers[segment]);
        this.saveTimers[segment] = setTimeout(async () => {
            try {
                await this.takeLockOrFail();
                await this._atomicWriteSegment(segment);
                await this._flushWal();
            } catch (e) {
                console.error('[AGENT] saveSegment error:', e);
            } finally {
                await this.releaseLock().catch(() => {});
                this.dirty[segment] = false;
            }
        }, CONFIG.SAVE_DEBOUNCE_MS);
    }

    // ----------------- Archiving (Non-Blocking) -----------------
    async archiveSegmentsAndReset() {
        if (this.isArchiving) {
            console.warn('[AGENT] Archiving already in progress. Skipping.');
            return;
        }
        this.isArchiving = true;
        console.log('[AGENT] Offloading archiving task to worker thread...');

        const workerData = {
            segments: SEGMENTS,
            walFile: CONFIG.WAL_FILE,
            archiveDir: CONFIG.ARCHIVE_DIR,
            timestamp: nowIso()
        };

        const worker = new Worker(path.resolve(__dirname, 'archive.worker.js'), { workerData });

        worker.on('message', async (message) => {
            if (message.status === 'success') {
                console.log('[AGENT] Worker finished archiving successfully:', message.archivePath);
                try {
                    await this.takeLockOrFail();
                    // Cleanup: reset segments in memory and to disk
                    for (const k of Object.keys(SEGMENTS)) {
                        this.segments[k] = {};
                        await this._atomicWriteSegment(k);
                    }
                    await fs.writeFile(CONFIG.WAL_FILE, '', 'utf-8');
                    console.log('[AGENT] Segments and WAL have been reset post-archive.');
                } catch(e) {
                    console.error('[AGENT] Post-archive cleanup failed:', e);
                } finally {
                    await this.releaseLock().catch(() => {});
                    this.isArchiving = false;
                }
            } else {
                console.error('[AGENT] Worker failed archiving:', message.error);
                this.isArchiving = false;
            }
        });

        worker.on('error', (err) => {
            console.error('[AGENT] Archiving worker encountered a fatal error:', err);
            this.isArchiving = false;
        });

        worker.on('exit', (code) => {
            if (code !== 0) {
                console.error(`[AGENT] Archiving worker stopped with exit code ${code}`);
                this.isArchiving = false;
            }
        });
    }

    // ----------------- Backup (gzip) + rotate -----------------
    async makeCompressedBackup() {
        try {
            const ts = nowIso();
            const outPath = path.join(CONFIG.BACKUP_DIR, `backup_${ts}.tar.gz`);
            const pack = tar.pack();
            const gzip = zlib.createGzip({ level: 6 });
            const dest = fssync.createWriteStream(outPath);

            for (const [k, p] of Object.entries(SEGMENTS)) {
                try {
                    const buf = fssync.readFileSync(p);
                    pack.entry({ name: `${k}.json` }, buf);
                } catch {
                    pack.entry({ name: `${k}.json` }, Buffer.from('{}'));
                }
            }
            pack.finalize();
            await pipeline(pack, gzip, dest);
            console.log('[AGENT] Compressed backup saved:', outPath);
            await this.rotateBackups();
        } catch (e) {
            console.error('[AGENT] makeCompressedBackup failed:', e);
        }
    }

    async rotateBackups() {
        try {
            const files = (await fs.readdir(CONFIG.BACKUP_DIR)).filter(f => f.endsWith('.tar.gz')).sort().reverse();
            if (files.length > CONFIG.MAX_BACKUPS) {
                const toDel = files.slice(CONFIG.MAX_BACKUPS);
                for (const f of toDel) {
                    await fs.unlink(path.join(CONFIG.BACKUP_DIR, f)).catch(() => {});
                }
                console.log('[AGENT] Rotated backup files, deleted', toDel.length);
            }
        } catch (e) {
            console.error('[AGENT] rotateBackups failed:', e);
        }
    }

    // ----------------- Health Check & Prediction -----------------
    async updateSizeHistory() {
        let total = 0;
        for (const p of Object.values(SEGMENTS)) {
            try {
                total += (await fs.stat(p)).size;
            } catch {}
        }
        this.sizeHistory.push({ ts: Date.now(), total });
        if (this.sizeHistory.length > CONFIG.SIZE_HISTORY_LIMIT) this.sizeHistory.shift();
        return total;
    }

    _linearRegression(history) {
        if (history.length < 2) return null;
        const xs = history.map((h) => h.ts);
        const ys = history.map(h => h.total);
        const n = xs.length;
        const meanX = xs.reduce((a, b) => a + b, 0) / n;
        const meanY = ys.reduce((a, b) => a + b, 0) / n;
        let num = 0, den = 0;
        for (let i = 0; i < n; i++) {
            num += (xs[i] - meanX) * (ys[i] - meanY);
            den += (xs[i] - meanX) * (xs[i] - meanX);
        }
        if (den === 0) return null;
        const slope = num / den;
        const intercept = meanY - slope * meanX;
        return { slope, intercept };
    }

    predictTimeToThreshold(thresholdBytes = CONFIG.ARCHIVE_THRESHOLD_BYTES) {
        const lr = this._linearRegression(this.sizeHistory);
        if (!lr) return null;
        const now = Date.now();
        const nowBytes = lr.slope * now + lr.intercept;
        if (lr.slope <= 0) return Infinity;
        const ms = (thresholdBytes - nowBytes) / lr.slope;
        return ms <= 0 ? 0 : ms;
    }
    
    // ----------------- Self-Tuning Mechanism -----------------
    _recordMetric(metric, value) {
        const metricArray = this.performanceMetrics[metric];
        if (metricArray) {
            metricArray.push(value);
            if (metricArray.length > CONFIG.PERFORMANCE_METRIC_WINDOW) {
                metricArray.shift();
            }
        }
    }

    _selfTuneParameters() {
        const latencies = this.performanceMetrics.walWriteLatencies;
        if (latencies.length < CONFIG.PERFORMANCE_METRIC_WINDOW / 2) return; // Need enough data

        const avgLatency = latencies.reduce((a, b) => a + b, 0) / latencies.length;

        // Dynamic Adjustment Logic (Example):
        // If avg latency > 50ms (high load), become more aggressive with checks.
        // If avg latency < 5ms (low load), relax the checks to save CPU cycles.
        if (avgLatency > 50) {
            this.dynamicIntervals.healthCheck = Math.max(CONFIG.BASE_HEALTH_CHECK_INTERVAL_MS / 2, 60000); // Check more often, min 1 min
            this.dynamicIntervals.walCompact = Math.max(CONFIG.BASE_WAL_COMPACT_INTERVAL_MS / 2, 300000); // Compact more often, min 5 min
            console.log(`[AGENT-TUNE] High I/O load detected (avg latency: ${avgLatency.toFixed(2)}ms). Adjusting intervals to be more aggressive.`);
        } else if (avgLatency < 5) {
            this.dynamicIntervals.healthCheck = CONFIG.BASE_HEALTH_CHECK_INTERVAL_MS * 1.5; // Less frequent
            this.dynamicIntervals.walCompact = CONFIG.BASE_WAL_COMPACT_INTERVAL_MS * 1.5;
            console.log(`[AGENT-TUNE] Low I/O load detected (avg latency: ${avgLatency.toFixed(2)}ms). Relaxing intervals.`);
        } else {
             // Revert to base if load is normal
            this.dynamicIntervals.healthCheck = CONFIG.BASE_HEALTH_CHECK_INTERVAL_MS;
            this.dynamicIntervals.walCompact = CONFIG.BASE_WAL_COMPACT_INTERVAL_MS;
        }

        // Reschedule timers with new intervals
        this._rescheduleTimers();
    }

    // ----------------- Health & Lifecycle -----------------
    async healthCheck() {
        try {
            const totalSize = await this.updateSizeHistory();
            const mb = (totalSize / (1024 * 1024)).toFixed(2);
            console.log(`[AGENT-HEALTH] Total DB size ${mb} MB. WAL Latency (avg): ${(this.performanceMetrics.walWriteLatencies.reduce((a, b) => a + b, 0) / (this.performanceMetrics.walWriteLatencies.length || 1)).toFixed(2)}ms`);

            // Check for archive threshold
            if (totalSize > CONFIG.ARCHIVE_THRESHOLD_BYTES) {
                console.warn(`[AGENT-HEALTH] Archive threshold breached (${mb} MB). Triggering archive process.`);
                await this.archiveSegmentsAndReset();
            }

            const predMs = this.predictTimeToThreshold();
            if (predMs === null) {
                console.log('[AGENT-HEALTH] Insufficient data to predict growth.');
            } else if (predMs === Infinity) {
                console.log('[AGENT-HEALTH] Growth non-increasing; threshold likely not reached.');
            } else {
                const hours = (predMs / (1000 * 60 * 60)).toFixed(2);
                console.log(`[AGENT-HEALTH] Predicted time to threshold: ${hours} hours`);
                if (predMs < 1000 * 60 * 60 * 24) {
                    console.warn('[AGENT-HEALTH] Threshold predicted within 24 hours.');
                }
            }

            // Perform self-tuning
            this._selfTuneParameters();
            
        } catch (e) {
            console.error('[AGENT-HEALTH] check failed:', e);
        }
    }

    _computeTotalChecksum() {
        const hashes = [];
        for (const p of Object.values(SEGMENTS)) {
            try {
                hashes.push(sha256(fssync.readFileSync(p)));
            } catch {
                hashes.push(sha256('{}'));
            }
        }
        return sha256(hashes.join('|'));
    }

    // ----------------- Init/Run/Shutdown -----------------
    _rescheduleTimers() {
        // Clear existing timers
        Object.values(this.timers).forEach(timer => clearTimeout(timer));

        // Set new timers with dynamic intervals
        this.timers.healthCheck = setInterval(() => this.healthCheck(), this.dynamicIntervals.healthCheck);
        this.timers.walCompact = setInterval(() => this.compactWalToSnapshot(), this.dynamicIntervals.walCompact);
        // Backup can remain static or be made dynamic as well
        this.timers.backup = setInterval(() => this.makeCompressedBackup(), 1000 * 60 * 60 * 6);
    }
    
    async init() {
        await this.ensureDirs();
        try {
            await this.takeLockOrFail();
        } catch (e) {
            console.error('[AGENT] failed to take lock during init:', e);
            throw e;
        }
        try {
            await this.loadSegmentsFromDisk();
            this._rescheduleTimers();
            console.log('[AGENT] Initialized and running with dynamic intervals.');
        } finally {
            await this.releaseLock().catch(() => {});
        }
    }

    async shutdown() {
        console.log('[AGENT] shutting down: flushing WAL and snapshotting...');
        Object.values(this.timers).forEach(timer => clearTimeout(timer)); // stop scheduled tasks
        await this._flushWal();
        await this.compactWalToSnapshot();
        await this.releaseLock().catch(() => {});
        console.log('[AGENT] Shutdown complete.');
    }
}

const dbAgent = new DatabaseAgent();
export default dbAgent;