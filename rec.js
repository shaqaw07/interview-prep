'use strict';
/*
 * Recording store (1.5.0): where the recorded answers of Voice practice are kept. No DOM, no app logic (that is core.js and ui.js).
 *   Where:   the browser storage of THIS device only (IndexedDB database "interviewprep-recordings", its own database: the phone app's main data in
 *            "interviewprep-mobile" is never touched). Never in a backup, never in the sync file, never sent anywhere.
 *   Kept:    one recording per card per run (recording again replaces it). The newest `keep` are kept; the oldest beyond that are deleted automatically
 *            after each save, and a run's recordings are deleted with the run (removeRun). There is no other way to delete one, on purpose.
 *   Audio:   stored as an ArrayBuffer plus its type (not a Blob: some iPhones have had trouble keeping Blobs in IndexedDB).
 *   Failure: if IndexedDB is missing, blocked or full, the recordings of this session stay in memory (they still play) and the answer of put() says so.
 * Everything is created from an `env` (the browser window) so the tests can hand in fakes: RecKit.create(window).
 * The same file is used, byte for byte, by the Windows app and the phone app.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RecKit = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const DB_NAME = 'interviewprep-recordings';
  const KEEP = 20;
  const keyOf = (attemptId, qid) => String(attemptId) + ':' + String(qid);

  // The keys to delete so that only the newest `keep` of `list` ({ key, at }) remain.
  function pruneKeys(list, keep) {
    const n = Math.max(0, Math.floor(Number(keep)));
    const sorted = (Array.isArray(list) ? list : []).slice().sort((a, b) => (b.at - a.at) || (a.key < b.key ? 1 : a.key > b.key ? -1 : 0));
    return sorted.slice(Number.isFinite(n) ? n : KEEP).map((x) => x.key);
  }

  function toBuffer(bytes) {
    if (bytes && Object.prototype.toString.call(bytes) === '[object ArrayBuffer]') return bytes; // (not `instanceof`: a buffer from another window or frame is still a buffer)
    if (bytes && ArrayBuffer.isView(bytes)) return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    return null;
  }

  function create(env) {
    const E = env || {};
    const now = () => (typeof E.now === 'function' ? E.now() : Date.now());
    const index = new Map(); // key -> { key, attemptId, qid, ms, mime, bytes, at }  (small, always in memory so the screens stay synchronous)
    const mem = new Map(); // key -> { bytes, mime }  (audio that is not (yet) on disk: waiting for its write, or no storage)
    let db = null;
    let mode = 'memory'; // 'idb' once the database is open
    let lastError = '';
    let lastAt = 0;
    let ready = null;

    function openDb(idb) {
      return new Promise((resolve, reject) => {
        const r = idb.open(DB_NAME, 1);
        r.onupgradeneeded = () => { r.result.createObjectStore('meta', { keyPath: 'key' }); r.result.createObjectStore('audio'); };
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error || new Error('Could not open recording storage'));
        r.onblocked = () => reject(new Error('Recording storage is blocked by another window'));
      });
    }
    function readMeta(d) {
      return new Promise((resolve, reject) => {
        const out = [];
        const c = d.transaction('meta', 'readonly').objectStore('meta').openCursor();
        c.onsuccess = () => { const cur = c.result; if (cur) { out.push(cur.value); cur.continue(); } else resolve(out); };
        c.onerror = () => reject(c.error || new Error('Could not read recording storage'));
      });
    }
    function cleanMeta(m) {
      if (!m || typeof m.key !== 'string') return null;
      const num = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : 0);
      return { key: m.key, attemptId: String(m.attemptId == null ? '' : m.attemptId), qid: String(m.qid == null ? '' : m.qid), ms: num(m.ms), mime: typeof m.mime === 'string' ? m.mime : '', bytes: num(m.bytes), at: num(m.at) };
    }

    // Opens the storage and loads the list of recordings. Never rejects: resolves { ok, mode, count, error }.
    function init() {
      if (ready) return ready;
      ready = (async () => {
        const idb = E.indexedDB || null;
        if (!idb) { mode = 'memory'; lastError = 'unsupported'; return { ok: false, mode, count: index.size, error: lastError }; }
        try {
          db = await openDb(idb);
          if (typeof db.addEventListener === 'function') db.addEventListener('versionchange', () => { try { db.close(); } catch (e) { /* closed */ } db = null; mode = 'memory'; });
          const metas = await readMeta(db);
          metas.map(cleanMeta).filter(Boolean).forEach((m) => { if (!index.has(m.key)) index.set(m.key, m); lastAt = Math.max(lastAt, m.at); });
          mode = 'idb';
          return { ok: true, mode, count: index.size };
        } catch (e) {
          db = null; mode = 'memory'; lastError = String(e && e.message || e);
          return { ok: false, mode, count: index.size, error: lastError };
        }
      })();
      return ready;
    }

    function write(fn) { // runs one read-write transaction on both stores; resolves { ok, error }
      return new Promise((resolve) => {
        if (mode !== 'idb' || !db) { resolve({ ok: false, error: 'no storage' }); return; }
        try {
          const tx = db.transaction(['meta', 'audio'], 'readwrite');
          fn(tx.objectStore('meta'), tx.objectStore('audio'));
          tx.oncomplete = () => resolve({ ok: true });
          tx.onerror = () => resolve({ ok: false, error: String(tx.error && tx.error.message || 'write failed') });
          tx.onabort = () => resolve({ ok: false, error: String(tx.error && tx.error.message || 'write aborted') });
        } catch (e) { resolve({ ok: false, error: String(e && e.message || e) }); }
      });
    }

    // Saves a recording (replacing the one with the same key) and deletes the oldest beyond `keep`. rec: { bytes, mime, ms, attemptId, qid }.
    // The list is updated at once; the answer says where the audio ended up: saved 'disk' or 'memory' (this session only), and which keys were deleted.
    async function put(key, rec, keep) {
      const buf = toBuffer(rec && rec.bytes);
      if (typeof key !== 'string' || !key || !buf || !buf.byteLength) return { ok: false, error: 'nothing to save', removed: [] };
      await init();
      lastAt = Math.max(now(), lastAt + 1);
      const meta = cleanMeta({ key, attemptId: rec.attemptId, qid: rec.qid, ms: rec.ms, mime: rec.mime, bytes: buf.byteLength, at: lastAt });
      index.set(key, meta);
      mem.set(key, { bytes: buf, mime: meta.mime });
      const removed = pruneKeys(Array.from(index.values()), keep == null ? KEEP : keep);
      removed.forEach((k) => { index.delete(k); mem.delete(k); });
      const kept = index.has(key);
      if (mode !== 'idb') return { ok: kept, saved: 'memory', removed, error: lastError || 'no storage' };
      const r = await write((m, a) => { if (kept) { m.put(meta); a.put(buf, key); } removed.forEach((k) => { m.delete(k); a.delete(k); }); });
      if (r.ok) { if (kept && index.get(key) === meta) mem.delete(key); return { ok: kept, saved: 'disk', removed }; }
      lastError = r.error || 'write failed';
      return { ok: kept, saved: 'memory', removed, error: lastError }; // the audio stays in memory: it still plays in this session
    }

    // The recording { bytes, mime, ms } or null.
    async function get(key) {
      await init();
      const meta = index.get(key);
      if (!meta) return null;
      const m = mem.get(key);
      if (m) return { bytes: m.bytes, mime: m.mime || meta.mime, ms: meta.ms };
      if (mode !== 'idb' || !db) return null;
      try {
        const bytes = await new Promise((resolve, reject) => {
          const q = db.transaction('audio', 'readonly').objectStore('audio').get(key);
          q.onsuccess = () => resolve(q.result);
          q.onerror = () => reject(q.error || new Error('read failed'));
        });
        const buf = toBuffer(bytes);
        return buf && buf.byteLength ? { bytes: buf, mime: meta.mime, ms: meta.ms } : null;
      } catch (e) { lastError = String(e && e.message || e); return null; }
    }

    // Deletes every recording of one run (used when the run is deleted). Returns how many were deleted.
    async function removeRun(attemptId) {
      await init();
      const id = String(attemptId);
      const keys = Array.from(index.values()).filter((m) => m.attemptId === id).map((m) => m.key);
      keys.forEach((k) => { index.delete(k); mem.delete(k); });
      if (keys.length && mode === 'idb') await write((m, a) => { keys.forEach((k) => { m.delete(k); a.delete(k); }); });
      return keys.length;
    }

    return {
      init, put, get, removeRun,
      has: (key) => index.has(key),
      meta: (key) => { const m = index.get(key); return m ? Object.assign({}, m) : null; },
      list: () => Array.from(index.values()).sort((a, b) => b.at - a.at).map((m) => Object.assign({}, m)),
      totalBytes: () => Array.from(index.values()).reduce((t, m) => t + m.bytes, 0),
      mode: () => mode,
      error: () => lastError,
      KEEP
    };
  }

  return { create, pruneKeys, keyOf, KEEP, DB_NAME };
});
