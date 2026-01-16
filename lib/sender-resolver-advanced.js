// lib/sender-resolver-advanced.js
import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import crypto from "crypto";
import { pipeline } from "stream";
import { promisify } from "util";
import zlib from "zlib";
import EventEmitter from "events";
import { jidDecode } from "@whiskeysockets/baileys";

const pipelineAsync = promisify(pipeline);

function nowISO() {
  return new Date().toISOString();
}
function sha256(str) {
  return crypto.createHash("sha256").update(str).digest("hex");
}
function isValidJid(j) {
  return typeof j === "string" && j.includes("@") && j.length <= 200;
}
function ensureDirSync(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

/**
 * Validate cache schema (slightly simplified but strict enough)
 */
function validateCacheSchema(obj) {
  if (!obj || typeof obj !== "object") return { ok: false, reason: "cache not object" };
  if (typeof obj.groups !== "object" || typeof obj.users !== "object") return { ok: false, reason: "missing groups/users" };
  if (typeof obj.meta !== "object") return { ok: false, reason: "missing meta" };
  // skip deep validation for archives (costly), but ensure keys look valid
  return { ok: true, value: obj };
}

/**
 * AdvancedSenderResolver
 * - persistent JSON snapshot + journal
 * - lockfile for concurrency
 * - write queue
 * - autosync listeners
 * - archive / compact to gzipped ndjson shards by prefix
 * - streaming lookup in archives
 * - rotation/archiving of snapshot (rotateNow + scheduler)
 */
class AdvancedSenderResolver extends EventEmitter {
  /**
   * options:
   *  - cacheFile, journalFile, lockFile
   *  - archivesDir (base dir for archives)
   *  - shardPrefixLength (how many leading chars to shard by; e.g. 2 or 4)
   *  - journalThresholdBytes
   *  - maxCacheFileBytes
   *  - lockStaleMs
   *  - activeUsersMax (keep only most recent N users in active cache)
   *  - autoRotateIntervalMs (optional; if set, schedule auto-rotate)
   */
  constructor(sock, options = {}) {
    super();
    this.sock = sock;
    this.opts = Object.assign(
      {
        cacheFile: path.resolve("cache", "sender.json"),
        journalFile: path.resolve("cache", "sender.journal.ndjson"),
        lockFile: path.resolve("cache", "sender.lock"),
        archivesDir: path.resolve("cache", "archives"),
        shardPrefixLength: 3,
        journalThresholdBytes: 1024 * 1024 * 8,
        maxCacheFileBytes: 1024 * 1024 * 40,
        lockStaleMs: 1000 * 60 * 5,
        activeUsersMax: 200_000, // memory cap for active users
        autoRotateIntervalMs: null, // example: 24*3600*1000
      },
      options
    );

    ensureDirSync(path.dirname(this.opts.cacheFile));
    ensureDirSync(this.opts.archivesDir);
    ensureDirSync(path.join(this.opts.archivesDir, "users"));
    ensureDirSync(path.join(this.opts.archivesDir, "groups"));
    ensureDirSync(path.join(this.opts.archivesDir, "snapshots"));

    this._writeQueue = Promise.resolve();
    this._autoRotateTimer = null;

    // in-memory active cache — keep small
    this.cache = { groups: {}, users: {}, meta: { createdAt: nowISO(), version: 2 } };

    // archive index: prefix -> { files: [...] } loaded from prefix index files to speed lookup
    this._archiveIndex = { users: {}, groups: {} };

    // index for fast lookup (populated by buildIndex)
    this.index = { byId: new Map(), byLid: new Map(), byPhone: new Map(), groups: new Map() };

    // keep reference to init promise so external callers can await init
    this._initPromise = this._init();
    this._initPromise.catch((e) => {
      this.emit("error", e);
      console.error("[AdvancedSenderResolver init error]", e);
    });

    this.registerListeners();

    // schedule auto-rotate if requested
    if (this.opts.autoRotateIntervalMs && typeof this.opts.autoRotateIntervalMs === "number") {
      this.scheduleAutoRotate({ intervalMs: this.opts.autoRotateIntervalMs });
    }
  }

  /**
   * Public: wait until internal init finishes and return cache
   */
  async load() {
    await this._initPromise;
    return this.cache;
  }

  // ---------- Lock helpers ----------
  async _acquireLock() {
    const lockPath = this.opts.lockFile;
    const me = { pid: process.pid, ts: Date.now(), iso: nowISO() };
    try {
      const fd = await fsp.open(lockPath, "wx");
      await fd.writeFile(JSON.stringify(me), "utf8");
      await fd.close();
      return true;
    } catch (e) {
      // check staleness
      try {
        const raw = await fsp.readFile(lockPath, "utf8");
        const obj = JSON.parse(raw || "{}");
        if (obj.ts && Date.now() - obj.ts > this.opts.lockStaleMs) {
          await fsp.unlink(lockPath).catch(() => {});
          // try again
          const fd2 = await fsp.open(lockPath, "wx");
          await fd2.writeFile(JSON.stringify(me), "utf8");
          await fd2.close();
          return true;
        }
      } catch (_) {
        // try remove and create
        try {
          await fsp.unlink(lockPath).catch(() => {});
          const fd3 = await fsp.open(lockPath, "wx");
          await fd3.writeFile(JSON.stringify(me), "utf8");
          await fd3.close();
          return true;
        } catch (__) {
          return false;
        }
      }
      return false;
    }
  }
  async _releaseLock() {
    try {
      await fsp.unlink(this.opts.lockFile);
    } catch (e) {
      // ignore
    }
  }

  // ---------- Write queue / atomic write ----------
  _enqueueWrite(fn) {
    this._writeQueue = this._writeQueue.then(() => fn()).catch((e) => {
      this.emit("error", e);
      console.error("[write error]", e);
    });
    return this._writeQueue;
  }

  async _atomicWriteCache(data) {
    const ok = await this._acquireLock();
    if (!ok) throw new Error("unable to acquire lock for cache write");
    try {
      const tmp = `${this.opts.cacheFile}.tmp.${process.pid}.${Date.now()}`;
      const payload = JSON.stringify(data);
      const wrapped = { checksum: sha256(payload), payload, writtenAt: nowISO() };
      await fsp.writeFile(tmp, JSON.stringify(wrapped), "utf8");
      await fsp.rename(tmp, this.opts.cacheFile);
    } finally {
      await this._releaseLock();
    }
  }

  // writes compressed snapshot (.tar.gz like but actually gzip)
  async _writeCompressedSnapshot(payload) {
    try {
      const gzPath = `${this.opts.cacheFile}.tar.gz`;
      const buf = zlib.gzipSync(payload);
      await fsp.writeFile(gzPath, buf);
      return gzPath;
    } catch (e) {
      // non-fatal
      this.emit("warn", "failed to write compressed snapshot: " + e.message);
      return null;
    }
  }

  async saveCache() {
    const snapshot = this._snapshotCacheForSave();
    return this._enqueueWrite(async () => {
      const entry = { op: "snapshot", at: nowISO(), data: snapshot };
      await fsp.appendFile(this.opts.journalFile, JSON.stringify(entry) + "\n", "utf8");
      await this._atomicWriteCache(snapshot);
      // also write compressed snapshot for quick backup/restore
      try {
        const payload = JSON.stringify(snapshot);
        await this._writeCompressedSnapshot(payload);
      } catch (e) {
        // ignore non-fatal
      }
      await this._maybeCompactJournal();
    });
  }

  _snapshotCacheForSave() {
    const out = { groups: {}, users: {}, meta: Object.assign({}, this.cache.meta) };
    // We keep only "activeUsersMax" most recent users in snapshot to limit size.
    const userEntries = Object.entries(this.cache.users || {});
    // sort by addedAt descending (newest first)
    userEntries.sort((a, b) => {
      const aa = a[1].addedAt || "1970-01-01T00:00:00.000Z";
      const bb = b[1].addedAt || "1970-01-01T00:00:00.000Z";
      return new Date(bb.addedAt || bb) - new Date(aa.addedAt || aa);
    });
    const limited = userEntries.slice(0, this.opts.activeUsersMax);
    for (const [k, v] of limited) {
      out.users[k] = { id: v.id, lid: v.lid || null, addedAt: v.addedAt || nowISO() };
    }
    // groups: store all groups (assume groups smaller)
    for (const [k, v] of Object.entries(this.cache.groups || {})) {
      out.groups[k] = {
        id: v.id || k,
        subject: v.subject || "",
        participants: Array.isArray(v.participants) ? v.participants.map((p) => ({ id: p.id, lid: p.lid })) : [],
        lastUpdated: v.lastUpdated || nowISO()
      };
    }
    return out;
  }

  // ---------- init / recovery ----------
  async _init() {
    // ensure journal exists
    try {
      await fsp.access(this.opts.journalFile);
    } catch (_) {
      await fsp.writeFile(this.opts.journalFile, "", "utf8");
    }

    // load archive index (if any)
    await this._loadArchiveIndex().catch((e) => {
      // don't fail init if indexing fails
      this.emit("warn", "archive index load failed: " + (e && e.message));
    });

    if (fs.existsSync(this.opts.cacheFile)) {
      const st = await fsp.stat(this.opts.cacheFile);
      if (st.size > this.opts.maxCacheFileBytes) {
        this.emit("warn", "cache too big, will attempt recovery via journal");
        await this._recoverFromJournal();
      } else {
        try {
          const raw = await fsp.readFile(this.opts.cacheFile, "utf8");
          const wrapped = JSON.parse(raw);
          const { checksum, payload } = wrapped;
          if (!checksum || !payload) throw new Error("invalid structure");
          if (sha256(payload) !== checksum) throw new Error("checksum mismatch");
          const parsed = JSON.parse(payload);
          const v = validateCacheSchema(parsed);
          if (!v.ok) throw new Error("schema invalid: " + v.reason);
          this.cache = parsed;
          this.emit("loaded", { from: "cacheFile" });
        } catch (e) {
          console.error("[init] cache load failed:", e);
          await this._recoverFromJournal();
        }
      }
    } else {
      this.cache = { groups: {}, users: {}, meta: { createdAt: nowISO(), version: 2 } };
      await this.saveCache();
    }
  }

  async _recoverFromJournal() {
    try {
      const raw = await fsp.readFile(this.opts.journalFile, "utf8");
      const lines = raw.split("\n").filter(Boolean);
      let lastSnapshot = null;
      for (const ln of lines) {
        try {
          const e = JSON.parse(ln);
          if (e.op === "snapshot" && e.data) {
            const v = validateCacheSchema(e.data);
            if (v.ok) lastSnapshot = e.data;
          } else if (e.op === "update" && e.data) {
            if (!lastSnapshot) lastSnapshot = { groups: {}, users: {}, meta: { createdAt: nowISO(), version: 2 } };
            if (e.data.groups) {
              for (const [gid, g] of Object.entries(e.data.groups)) {
                lastSnapshot.groups[gid] = Object.assign(lastSnapshot.groups[gid] || {}, g);
              }
            }
            if (e.data.users) {
              for (const [uid, u] of Object.entries(e.data.users)) {
                lastSnapshot.users[uid] = Object.assign(lastSnapshot.users[uid] || {}, u);
              }
            }
          }
        } catch (_) {
          continue;
        }
      }
      if (lastSnapshot) {
        const v = validateCacheSchema(lastSnapshot);
        if (!v.ok) throw new Error("recovered snapshot invalid: " + v.reason);
        this.cache = lastSnapshot;
        await this._atomicWriteCache(lastSnapshot);
        await this._compactJournalToSnapshot();
        this.emit("recovered", { method: "journal" });
      } else {
        // fresh empty
        this.cache = { groups: {}, users: {}, meta: { createdAt: nowISO(), version: 2 } };
        await this._atomicWriteCache(this.cache);
      }
    } catch (e) {
      this.emit("error", e);
      console.error("[recoverFromJournal]", e);
      this.cache = { groups: {}, users: {}, meta: { createdAt: nowISO(), version: 2 } };
      try {
        await this._atomicWriteCache(this.cache);
      } catch (_) {}
    }
  }

  async appendJournalEntry(entry) {
    const e = Object.assign({ at: nowISO() }, entry);
    await fsp.appendFile(this.opts.journalFile, JSON.stringify(e) + "\n", "utf8");
  }

  async _maybeCompactJournal() {
    try {
      const st = await fsp.stat(this.opts.journalFile);
      if (st.size > this.opts.journalThresholdBytes) {
        await this._compactJournalToSnapshot();
      }
    } catch (_) {}
  }

  async _compactJournalToSnapshot() {
    const snapshot = this._snapshotCacheForSave();
    await this._atomicWriteCache(snapshot);
    const entry = { op: "snapshot", at: nowISO(), data: snapshot };
    await fsp.writeFile(this.opts.journalFile, JSON.stringify(entry) + "\n", "utf8");
    this.emit("compacted");
  }

  // ---------- Public API: getSender (like earlier) ----------
  /**
   * getSender(jid, { rawMessage, get: 's.whatsapp.net'|'lid' })
   * returns requested jid or original jid if unknown
   */
  async getSender(jid, { rawMessage: cht, get = "s.whatsapp.net" } = {}) {
    if (!jid) return jid;
    const decoded = jidDecode(jid) || {};
    const user = decoded.user || jid.split("@")[0];
    const server = decoded.server || jid.split("@")[1];
    if (/:\d+@/gi.test(jid) && user && server) jid = `${user}@${server}`;

    const isGroup = cht?.key?.remoteJid?.endsWith?.("@g.us");
    try {
      let participants = [];
      if (isGroup) {
        const gid = cht.key.remoteJid;
        if (this.cache.groups[gid] && Array.isArray(this.cache.groups[gid].participants)) {
          participants = this.cache.groups[gid].participants;
        } else {
          try {
            const meta = await this.sock.groupMetadata(gid);
            const parts = (meta?.participants || []).map((p) => ({ id: p.id, lid: p.lid }));
            this.cache.groups[gid] = { id: gid, subject: meta.subject || "", participants: parts };
            await this.appendJournalEntry({ op: "update", data: { groups: { [gid]: this.cache.groups[gid] } } });
            await this.saveCache();
            participants = parts;
          } catch (_) {
            participants = this.cache.groups[gid]?.participants || [];
          }
        }
      }

      let matched = participants.find((a) => (a.id || "").split("@")[0] === user || (a.lid || "").split("@")[0] === user);

      if (!matched) {
        // Check active users cache
        const candidateKey = Object.keys(this.cache.users).find((k) => k.split("@")[0] === user);
        if (candidateKey) matched = this.cache.users[candidateKey];
      }

      if (!matched) {
        // If direct s.whatsapp.net, register to active cache for next time
        if (get === "s.whatsapp.net" && isValidJid(jid)) {
          const entry = { id: jid, lid: jid.split("@")[0] + "@lid", addedAt: nowISO() };
          this.cache.users[jid] = entry;
          await this.appendJournalEntry({ op: "update", data: { users: { [jid]: entry } } });
          await this.saveCache();
          matched = entry;
        } else {
          // As last resort, try archive lookup by prefix (fast path via index, else streaming)
          const fromArchive = await this._lookupUserInArchivesByLocal(user);
          if (fromArchive) matched = fromArchive;
        }
      }

      if (matched && matched.id) {
        if (!this.cache.users[matched.id]) {
          this.cache.users[matched.id] = { id: matched.id, lid: matched.lid || (matched.id.split("@")[0] + "@lid"), addedAt: nowISO() };
          await this.appendJournalEntry({ op: "update", data: { users: { [matched.id]: this.cache.users[matched.id] } } });
          await this.saveCache();
        }
      }

      if (!matched) return jid;
      if (get === "lid") return matched.lid || jid;
      if (get === "s.whatsapp.net") return matched.id || jid;
      return jid;
    } catch (e) {
      this.emit("error", e);
      console.error("[getSender error]", e);
      return jid;
    }
  }

  // ---------- Archives / compaction to gzipped ndjson shards ----------
  /**
   * compactToArchives(options)
   * - move less-recent users (or all) to archives directory
   * - shards based on prefix length
   */
  async compactToArchives({ keepRecentUsers = 10000, minAgeDays = 7 } = {}) {
    // prepare directories
    const usersDir = path.join(this.opts.archivesDir, "users");
    const groupsDir = path.join(this.opts.archivesDir, "groups");
    ensureDirSync(usersDir);
    ensureDirSync(groupsDir);

    // determine candidates: users older than minAgeDays OR beyond keepRecentUsers limit
    const allUsers = Object.entries(this.cache.users || {});
    // parse addedAt
    allUsers.sort((a, b) => {
      const aa = new Date(a[1].addedAt || 0).getTime();
      const bb = new Date(b[1].addedAt || 0).getTime();
      return bb - aa; // newest first
    });

    const now = Date.now();
    const minAgeMs = minAgeDays * 24 * 3600 * 1000;
    const toArchive = [];
    for (let i = 0; i < allUsers.length; i++) {
      const [uid, obj] = allUsers[i];
      const added = new Date(obj.addedAt || 0).getTime();
      if (i >= keepRecentUsers || now - added > minAgeMs) {
        toArchive.push([uid, obj]);
      }
    }

    if (toArchive.length === 0) return { archivedUsers: 0, prefixes: [] };

    // Write by prefix group
    const prefixMap = new Map(); // prefix -> array of user objects
    for (const [uid, obj] of toArchive) {
      const prefix = uid.split("@")[0].slice(0, this.opts.shardPrefixLength);
      if (!prefixMap.has(prefix)) prefixMap.set(prefix, []);
      prefixMap.get(prefix).push({ id: uid, lid: obj.lid || null, addedAt: obj.addedAt || nowISO() });
    }

    // streaming write each prefix to gz file (append if exists)
    for (const [prefix, arr] of prefixMap.entries()) {
      const outPath = path.join(usersDir, `${prefix}.ndjson.gz`);
      const tempPath = outPath + `.tmp.${Date.now()}`;
      // write ndjson gz
      await this._writeNdjsonGz(tempPath, arr.map((u) => JSON.stringify(u)));
      // append temp to outPath (or move if not exists)
      if (!fs.existsSync(outPath)) {
        await fsp.rename(tempPath, outPath);
      } else {
        // append bytes of gzip (concatenate gzip members)
        const buf = await fsp.readFile(tempPath);
        await fsp.appendFile(outPath, buf);
        await fsp.unlink(tempPath);
      }
      // record index pointer (simple index file)
      const idxPath = path.join(usersDir, `${prefix}.index.json`);
      let index = {};
      try {
        index = JSON.parse(await fsp.readFile(idxPath, "utf8"));
      } catch (_) {
        index = { prefix, files: [] };
      }
      index.files.push({ file: path.basename(outPath), appendedAt: nowISO(), count: arr.length });
      await fsp.writeFile(idxPath, JSON.stringify(index, null, 2), "utf8");
      // update in-memory archive index for fast lookup
      this._archiveIndex.users[prefix] = this._archiveIndex.users[prefix] || { files: [] };
      this._archiveIndex.users[prefix].files.push({ file: path.basename(outPath), appendedAt: nowISO(), count: arr.length });
    }

    // Remove archived users from active cache
    for (const [uid] of toArchive) {
      delete this.cache.users[uid];
    }
    // journal and persist
    await this.appendJournalEntry({ op: "compact", data: { archivedUsers: toArchive.length, at: nowISO() } });
    await this.saveCache();
    this.emit("compacted:archives", { archivedUsers: toArchive.length });
    return { archivedUsers: toArchive.length, prefixes: Array.from(prefixMap.keys()) };
  }

  async _writeNdjsonGz(outPath, linesArray) {
    // linesArray are strings (already JSON stringified)
    const gz = zlib.createGzip();
    const writeStream = fs.createWriteStream(outPath, { flags: "w" });
    // create a readable stream from lines
    const { Readable } = await import("stream");
    const rs = new Readable({
      read() {
        for (const ln of linesArray) {
          this.push(ln + "\n");
        }
        this.push(null);
      },
    });
    await pipelineAsync(rs, gz, writeStream);
  }

  // ---------- lookup in archives (streaming) ----------
  async _lookupUserInArchivesByLocal(localUserPart) {
    if (!localUserPart) return null;
    const prefix = localUserPart.slice(0, this.opts.shardPrefixLength);
    const usersDir = path.join(this.opts.archivesDir, "users");
    // fast path: consult in-memory index if present
    if (this._archiveIndex.users && this._archiveIndex.users[prefix] && Array.isArray(this._archiveIndex.users[prefix].files)) {
      // try each file in index (most recent appended last)
      const files = [...this._archiveIndex.users[prefix].files].reverse();
      for (const fi of files) {
        const fpath = path.join(usersDir, fi.file);
        if (fs.existsSync(fpath)) {
          const found = await this._findInGzNdjson(fpath, (obj) => (obj.id || "").split("@")[0] === localUserPart);
          if (found) return found;
        }
      }
    }
    // fallback: try direct prefix file
    const filePath = path.join(usersDir, `${prefix}.ndjson.gz`);
    if (fs.existsSync(filePath)) {
      const found = await this._findInGzNdjson(filePath, (obj) => (obj.id || "").split("@")[0] === localUserPart);
      if (found) return found;
    }
    // graceful fallback: try fewer prefix lengths
    for (let p = this.opts.shardPrefixLength - 1; p >= 1; p--) {
      const f = path.join(usersDir, `${localUserPart.slice(0, p)}.ndjson.gz`);
      if (fs.existsSync(f)) {
        const found = await this._findInGzNdjson(f, (obj) => (obj.id || "").split("@")[0] === localUserPart);
        if (found) return found;
      }
    }
    return null;
  }

  async _findInGzNdjson(gzPath, predicate) {
    // streams through gz decompressed ndjson and checks predicate per line
    const gunzip = zlib.createGunzip();
    const rs = fs.createReadStream(gzPath);
    const { StringDecoder } = await import("string_decoder");
    const decoder = new StringDecoder("utf8");
    let leftover = "";
    return new Promise((resolve, reject) => {
      let resolved = false;
      rs.pipe(gunzip);
      gunzip.on("data", (chunk) => {
        const text = decoder.write(chunk);
        const combined = leftover + text;
        const parts = combined.split("\n");
        leftover = parts.pop(); // last partial line
        for (const line of parts) {
          if (!line) continue;
          try {
            const obj = JSON.parse(line);
            if (predicate(obj)) {
              if (!resolved) {
                resolved = true;
                resolve(obj);
                rs.destroy();
                gunzip.destroy();
                return;
              }
            }
          } catch (_) {
            // ignore invalid line
          }
        }
      });
      gunzip.on("end", () => {
        if (resolved) return;
        if (leftover) {
          try {
            const obj = JSON.parse(leftover);
            if (predicate(obj)) {
              resolved = true;
              resolve(obj);
              return;
            }
          } catch (_) {}
        }
        if (!resolved) resolve(null);
      });
      gunzip.on("error", (e) => {
        if (!resolved) reject(e);
      });
      rs.on("error", (e) => {
        if (!resolved) reject(e);
      });
    });
  }

  // ---------- Prune utility ----------
  /**
   * prune(options)
   * - move users older than keepDays to archives immediately
   */
  async prune({ keepDays = 30 } = {}) {
    const minAgeMs = keepDays * 24 * 3600 * 1000;
    const now = Date.now();
    const candidates = [];
    for (const [uid, obj] of Object.entries(this.cache.users || {})) {
      const added = new Date(obj.addedAt || 0).getTime();
      if (now - added > minAgeMs) candidates.push([uid, obj]);
    }
    // Archive them using compactToArchives behavior but limit to batch size to avoid blocking
    if (candidates.length === 0) return { archived: 0 };
    const batch = candidates.slice(0, 10000);
    // write them into archive files
    const prefixMap = new Map();
    for (const [uid, obj] of batch) {
      const prefix = uid.split("@")[0].slice(0, this.opts.shardPrefixLength);
      if (!prefixMap.has(prefix)) prefixMap.set(prefix, []);
      prefixMap.get(prefix).push({ id: uid, lid: obj.lid || null, addedAt: obj.addedAt || nowISO() });
    }
    // write
    for (const [prefix, arr] of prefixMap.entries()) {
      const usersDir = path.join(this.opts.archivesDir, "users");
      ensureDirSync(usersDir);
      const outPath = path.join(usersDir, `${prefix}.ndjson.gz`);
      const temp = outPath + `.tmp.${Date.now()}`;
      await this._writeNdjsonGz(temp, arr.map((u) => JSON.stringify(u)));
      if (!fs.existsSync(outPath)) await fsp.rename(temp, outPath);
      else {
        const buf = await fsp.readFile(temp);
        await fsp.appendFile(outPath, buf);
        await fsp.unlink(temp);
      }
      const idxPath = path.join(usersDir, `${prefix}.index.json`);
      let idx = {};
      try {
        idx = JSON.parse(await fsp.readFile(idxPath, "utf8"));
      } catch (_) {
        idx = { prefix, files: [] };
      }
      idx.files.push({ file: path.basename(outPath), appendedAt: nowISO(), count: arr.length });
      await fsp.writeFile(idxPath, JSON.stringify(idx, null, 2), "utf8");
      // update in-memory archive index
      this._archiveIndex.users[prefix] = this._archiveIndex.users[prefix] || { files: [] };
      this._archiveIndex.users[prefix].files.push({ file: path.basename(outPath), appendedAt: nowISO(), count: arr.length });
    }
    // remove from active cache
    for (const [uid] of batch) delete this.cache.users[uid];
    await this.appendJournalEntry({ op: "prune", data: { count: batch.length } });
    await this.saveCache();
    this.emit("pruned", { archived: batch.length });
    return { archived: batch.length };
  }

  // ---------- Explicit add/update methods ----------
  async addOrUpdateUser({ id, lid }) {
    if (!isValidJid(id)) throw new Error("invalid id");
    const entry = { id, lid: lid || (id.split("@")[0] + "@lid"), addedAt: nowISO() };
    this.cache.users[id] = entry;
    await this.appendJournalEntry({ op: "update", data: { users: { [id]: entry } } });
    await this.saveCache();
    return entry;
  }

  async setGroupParticipants(gid, participants = [], subject = "") {
    if (!isValidJid(gid)) throw new Error("invalid group id");
    const normalized = participants.map((p) => {
      if (!p || typeof p !== "object") throw new Error("invalid participant");
      if (!isValidJid(p.id)) throw new Error("invalid participant id");
      return { id: p.id, lid: p.lid || (p.id.split("@")[0] + "@lid") };
    });
    this.cache.groups[gid] = { id: gid, subject: subject || (this.cache.groups[gid] && this.cache.groups[gid].subject) || "", participants: normalized, lastUpdated: nowISO() };
    await this.appendJournalEntry({ op: "update", data: { groups: { [gid]: this.cache.groups[gid] } } });
    await this.saveCache();
    return this.cache.groups[gid];
  }

  // ---------- Listeners for sock events (auto-sync) ----------
  registerListeners() {
    if (!this.sock || !this.sock.ev) return;
    this.sock.ev.on("group-participants.update", async (update) => {
      try {
        const { id, participants, action } = update;
        const current = this.cache.groups[id] ? [...this.cache.groups[id].participants] : [];
        if (action === "add") {
          for (const j of participants) {
            const p = typeof j === "string" ? { id: j, lid: j.split("@")[0] + "@lid" } : j;
            if (!current.find((x) => x.id === p.id)) current.push({ id: p.id, lid: p.lid || (p.id.split("@")[0] + "@lid") });
            if (!this.cache.users[p.id]) {
              this.cache.users[p.id] = { id: p.id, lid: p.lid || (p.id.split("@")[0] + "@lid"), addedAt: nowISO() };
              await this.appendJournalEntry({ op: "update", data: { users: { [p.id]: this.cache.users[p.id] } } });
            }
          }
        } else if (action === "remove") {
          for (const j of participants) {
            const idStr = typeof j === "string" ? j : j.id;
            const idx = current.findIndex((x) => x.id === idStr);
            if (idx >= 0) current.splice(idx, 1);
          }
        }
        this.cache.groups[id] = this.cache.groups[id] || { id, subject: "" };
        this.cache.groups[id].participants = current;
        this.cache.groups[id].lastUpdated = nowISO();
        await this.appendJournalEntry({ op: "update", data: { groups: { [id]: this.cache.groups[id] } } });
        await this.saveCache();
        this.emit("autosync:group-participants", { id, action });
      } catch (e) {
        this.emit("error", e);
        console.error("[listener group-participants.update error]", e);
      }
    });

    this.sock.ev.on("groups.update", async (updates) => {
      try {
        for (const upd of updates) {
          const jid = upd.id;
          try {
            const meta = await this.sock.groupMetadata(jid);
            const parts = (meta?.participants || []).map((p) => ({ id: p.id, lid: p.lid }));
            this.cache.groups[jid] = { id: jid, subject: meta.subject || "", participants: parts, lastUpdated: nowISO() };
            await this.appendJournalEntry({ op: "update", data: { groups: { [jid]: this.cache.groups[jid] } } });
            await this.saveCache();
            this.emit("autosync:groups.update", jid);
          } catch (_) {}
        }
      } catch (e) {
        this.emit("error", e);
      }
    });
  }

  // ---------- Utility getters ----------
  // Get user (tries active cache, else archive)
  async getUser(id) {
    if (!isValidJid(id)) throw new Error("invalid id");
    if (this.cache.users[id]) return this.cache.users[id];
    // try archive lookup by local part
    const local = id.split("@")[0];
    const found = await this._lookupUserInArchivesByLocal(local);
    if (found) {
      const entry = { id: found.id, lid: found.lid || (found.id.split("@")[0] + "@lid"), addedAt: found.addedAt || nowISO() };
      // rehydrate into active cache
      this.cache.users[entry.id] = entry;
      await this.appendJournalEntry({ op: "update", data: { users: { [entry.id]: entry } } });
      await this.saveCache();
      return entry;
    }
    return null;
  }

  async getGroup(gid) {
    return this.cache.groups[gid] || null;
  }

  // ---------- Archive Snapshot Rotation / Auto-Rotate ----------
  /**
   * rotateNow()
   * - create compressed snapshot of current snapshot, put into archives/snapshots/<timestamp>-sender.json.gz
   * - update main cacheFile.tar.gz
   */
  async rotateNow() {
    try {
      const snapshot = this._snapshotCacheForSave();
      const payload = JSON.stringify(snapshot);
      const gzBuf = zlib.gzipSync(payload);
      // write per-timestamp snapshot
      const ts = new Date().toISOString().replace(/[:.]/g, "-");
      const snapshotsDir = path.join(this.opts.archivesDir, "snapshots");
      ensureDirSync(snapshotsDir);
      const outPath = path.join(snapshotsDir, `${ts}-sender.json.gz`);
      await fsp.writeFile(outPath, gzBuf);
      // overwrite top-level compressed snapshot as well
      const topGz = `${this.opts.cacheFile}.tar.gz`;
      await fsp.writeFile(topGz, gzBuf);
      this.emit("rotated", { snapshot: outPath });
      return outPath;
    } catch (e) {
      this.emit("error", e);
      console.error("[rotateNow error]", e);
      throw e;
    }
  }

  scheduleAutoRotate({ intervalMs = 24 * 3600 * 1000 } = {}) {
    if (this._autoRotateTimer) clearInterval(this._autoRotateTimer);
    this._autoRotateTimer = setInterval(() => {
      this.rotateNow().catch((e) => {
        this.emit("error", e);
      });
    }, intervalMs);
    // return handle
    return this._autoRotateTimer;
  }

  stopAutoRotate() {
    if (this._autoRotateTimer) {
      clearInterval(this._autoRotateTimer);
      this._autoRotateTimer = null;
    }
  }

  // ---------- Archive Index Loader ----------
  /**
   * _loadArchiveIndex()
   * - loads simple index files created by compaction: archives/users/<prefix>.index.json
   * - stores in-memory index to speed lookups
   */
  async _loadArchiveIndex() {
    try {
      const usersDir = path.join(this.opts.archivesDir, "users");
      const files = await fsp.readdir(usersDir).catch(() => []);
      for (const fname of files) {
        if (!fname.endsWith(".index.json")) continue;
        try {
          const prefix = fname.replace(".index.json", "");
          const idxPath = path.join(usersDir, fname);
          const raw = await fsp.readFile(idxPath, "utf8");
          const parsed = JSON.parse(raw);
          this._archiveIndex.users[prefix] = parsed;
        } catch (_) {
          // ignore individual index read failures
        }
      }
      // groups index (optional)
      const groupsDir = path.join(this.opts.archivesDir, "groups");
      const gfiles = await fsp.readdir(groupsDir).catch(() => []);
      for (const fname of gfiles) {
        if (!fname.endsWith(".index.json")) continue;
        try {
          const prefix = fname.replace(".index.json", "");
          const idxPath = path.join(groupsDir, fname);
          const raw = await fsp.readFile(idxPath, "utf8");
          const parsed = JSON.parse(raw);
          this._archiveIndex.groups[prefix] = parsed;
        } catch (_) {}
      }
      this.emit("archiveIndexLoaded");
    } catch (e) {
      // ignore entire indexing if fails
      this.emit("warn", "failed to load archive index: " + (e && e.message));
    }
  }

  /**
   * Build index untuk mempercepat pencarian user/group.
   * Index ini berbasis in-memory (Map) agar lookup sangat cepat.
   * Dipanggil saat load awal atau setelah compaction besar.
   */
  async buildIndex() {
    // reset
    this.index = {
      byId: new Map(),
      byLid: new Map(),
      byPhone: new Map(),
      groups: new Map()
    };

    // index users
    for (const [jid, record] of Object.entries(this.cache.users || {})) {
      if (!record) continue;
      if (record.id) this.index.byId.set(record.id, record);
      if (record.lid) this.index.byLid.set(record.lid, record);
      const phone = (record.id || record.lid || "").split("@")[0];
      if (phone) this.index.byPhone.set(phone, record);
    }

    // index groups (store group meta)
    for (const [gid, ginfo] of Object.entries(this.cache.groups || {})) {
      this.index.groups.set(gid, ginfo);
      // optionally index participants for quick reverse-lookup
      if (Array.isArray(ginfo.participants)) {
        for (const p of ginfo.participants) {
          if (p && p.id) {
            // store participant -> group mapping only if not exists (small helper)
            const current = this.index.byId.get(p.id);
            if (!current) {
              // store lightweight record for participant if not present
              this.index.byId.set(p.id, { id: p.id, lid: p.lid || (p.id.split("@")[0] + "@lid"), addedAt: nowISO(), group: gid });
            }
          }
        }
      }
    }

    this.emit('indexBuilt', {
      total: {
        id: this.index.byId.size,
        lid: this.index.byLid.size,
        phone: this.index.byPhone.size,
        groups: this.index.groups.size
      }
    });
  }
}

export default AdvancedSenderResolver;