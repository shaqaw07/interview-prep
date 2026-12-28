'use strict';
/*
 * Natural voices (1.6.0): recorded voice clips for the questions the app speaks in Voice practice.
 *   What it is:  the built-in cards (and the follow-up questions of the General track) were spoken ONCE, on the author's computer, by a text-to-speech model
 *                (Kokoro 82M, Apache-2.0 licence) in two voices, A (US woman) and B (US man), and the audio ships with the app: one "pack" file per voice
 *                (audio/natural-A-xxxxxxxx.pack) and a small index (audio/natural-index.js) that says where each clip is inside its pack. Nothing is made on the
 *                device and nothing is sent anywhere.
 *   Matching:    a clip is found by the fingerprint of the exact spoken text (see fingerprint), never by a card id or a title. A card the person edited, imported or wrote
 *                has a different text, so it has no clip and the device voice reads it. The same goes for every text that is not in the index.
 *   Loading:     a pack is read once into memory (Windows app: a file in the app folder; phone: the network the first time, then the browser's own cache storage
 *                "interviewprep-audio-v1", which an app update does not clear). Until it is ready, and if it cannot be read, the device voice is used.
 *   Used by:     ui.js (which picks the voice and passes the clip to voice.js, which plays it) and the tests (which hand in fakes). No DOM here.
 * The same file is used, byte for byte, by the Windows app and the phone app.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NaturalKit = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const CACHE_NAME = 'interviewprep-audio-v1'; // not "interviewprep-mobile-...": the phone worker deletes those at every update
  const MODES = ['A', 'B', 'AB', 'off']; // A, B, alternate A and B (A on the 1st, 3rd, ... card of a round, B on the 2nd, 4th, ...), or no natural voice
  const MIME = 'audio/mp4'; // every clip is AAC in an .m4a (mp4) container

  // A fingerprint (64 bits, 16 hex digits) of the exact text that is spoken (the text after core.js speakable()).
  function fingerprint(text) {
    const s = String(text == null ? '' : text);
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) { const ch = s.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507); h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507); h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  }
  const cleanMode = (m) => (MODES.indexOf(m) >= 0 ? m : 'A');

  // env: the browser window (or a fake). opts: { index (the clip tables; default env.NaturalIndex), read(file, bytes) -> Promise<ArrayBuffer> (how a pack is read; default below) }.
  function create(env, opts) {
    const E = env || {};
    const o = opts || {};
    const indexNow = () => {
      const ix = Object.prototype.hasOwnProperty.call(o, 'index') ? o.index : E.NaturalIndex;
      return ix && typeof ix === 'object' && ix.voices && typeof ix.voices === 'object' ? ix : null;
    };
    const packs = {}; // slot -> { state: 'idle' | 'loading' | 'ready' | 'failed', buf, promise }
    const listeners = [];
    const changed = () => { listeners.slice().forEach((cb) => { try { cb(); } catch (e) { /* a listener must not break loading */ } }); };
    // A voice counts only when its entry is an object with a table of clips (a damaged entry is treated as a voice this app does not have).
    const entry = (slot) => {
      const ix = indexNow();
      if (!ix || !Object.prototype.hasOwnProperty.call(ix.voices, slot)) return null;
      const e = ix.voices[slot];
      return e && typeof e === 'object' && e.clips && typeof e.clips === 'object' ? e : null;
    };
    const slots = () => { const ix = indexNow(); return ix ? Object.keys(ix.voices).filter((k) => !!entry(k)) : []; };
    const available = () => slots().length > 0;
    function info(slot) {
      const e = entry(slot);
      if (!e) return null;
      return { id: slot, label: 'Natural voice ' + slot + (e.who ? ' (' + e.who + ')' : ''), who: e.who || '', bytes: Number(e.bytes) || 0, clips: e.clips ? Object.keys(e.clips).length : 0 };
    }
    // 'none' (no such voice in this app), 'idle' (not read yet), 'loading', 'ready', 'failed'
    function state(slot) {
      if (!entry(slot)) return 'none';
      return packs[slot] ? packs[slot].state : 'idle';
    }
    const ready = (slot) => state(slot) === 'ready';
    // The voices a mode needs, in order (a voice this app does not have is left out).
    function wanted(mode) {
      const m = cleanMode(mode);
      const list = m === 'A' ? ['A'] : m === 'B' ? ['B'] : m === 'AB' ? ['A', 'B'] : [];
      return list.filter((s) => !!entry(s));
    }
    // The voice for the card at `index` (0 for the first card of a round), or '' for none.
    function slotFor(mode, index) {
      const m = cleanMode(mode);
      let s = '';
      if (m === 'A' || m === 'B') s = m;
      else if (m === 'AB') s = (Math.max(0, Math.floor(Number(index) || 0)) % 2 === 0) ? 'A' : 'B';
      return s && entry(s) ? s : '';
    }
    // True when the voice has a clip for exactly this spoken text (whether or not the pack has been read yet).
    function has(slot, spoken) {
      const e = entry(slot);
      return !!(e && e.clips && Object.prototype.hasOwnProperty.call(e.clips, fingerprint(spoken)));
    }
    // The clip for exactly this spoken text, as { blob, ms, slot }, or null (no such voice, pack not ready, no clip for this text, or a damaged index entry).
    function clip(slot, spoken) {
      const e = entry(slot);
      const p = packs[slot];
      if (!e || !p || p.state !== 'ready' || !p.buf) return null;
      const h = fingerprint(spoken);
      if (!Object.prototype.hasOwnProperty.call(e.clips, h)) return null;
      const c = e.clips[h];
      if (!Array.isArray(c)) return null;
      const off = Number(c[0]), len = Number(c[1]), ms = Number(c[2]);
      if (!Number.isInteger(off) || !Number.isInteger(len) || off < 0 || len <= 0 || off + len > p.buf.byteLength) return null;
      const B = E.Blob || (typeof Blob !== 'undefined' ? Blob : null);
      if (!B) return null;
      try { return { blob: new B([new Uint8Array(p.buf, off, len)], { type: MIME }), ms: Number.isFinite(ms) && ms > 0 ? ms : 0, slot }; } catch (e2) { return null; }
    }

    // ----- reading a pack -----
    function readXhr(file) { // the Windows app: the page is a file in the app folder, and so is the pack
      return new Promise((resolve, reject) => {
        const x = new E.XMLHttpRequest();
        x.open('GET', file);
        x.responseType = 'arraybuffer';
        x.onload = () => { if ((x.status === 200 || x.status === 0) && x.response && x.response.byteLength) resolve(x.response); else reject(new Error('status ' + x.status)); };
        x.onerror = () => reject(new Error('read failed'));
        x.send();
      });
    }
    async function readWeb(file, bytes) { // the phone: the browser's cache storage first, then the network (and keep what came, if it is whole)
      const cs = E.caches && typeof E.caches.open === 'function' ? await E.caches.open(CACHE_NAME).catch(() => null) : null;
      const want = (b) => b && b.byteLength === bytes;
      if (cs) {
        const hit = await cs.match(file).catch(() => null);
        if (hit) { const b = await hit.arrayBuffer().catch(() => null); if (want(b)) return b; await cs.delete(file).catch(() => false); }
      }
      const r = await E.fetch(file);
      if (!r || !r.ok) throw new Error('status ' + (r && r.status));
      const buf = await r.arrayBuffer();
      if (!want(buf)) throw new Error('the file is not whole');
      if (cs) {
        try {
          await cs.put(file, new E.Response(buf.slice(0), { headers: { 'Content-Type': 'application/octet-stream' } }));
          const keys = await cs.keys(); // an older copy of the same voice (a pack of the same voice with another name) is no longer needed
          const name = file.split('/').pop();
          const prefix = name.replace(/[0-9a-f]{8}\.pack$/, ''); // 'natural-A-'
          const older = (k) => { const n = String(k.url).split('?')[0].split('#')[0].split('/').pop(); return prefix !== name && n !== name && n.indexOf(prefix) === 0 && /^[0-9a-f]{8}\.pack$/.test(n.slice(prefix.length)); };
          await Promise.all(keys.filter(older).map((k) => cs.delete(k).catch(() => false)));
        } catch (e) { /* not kept: it will be fetched again next time */ }
      }
      return buf;
    }
    function read(file, bytes) {
      if (typeof o.read === 'function') return Promise.resolve().then(() => o.read(file, bytes));
      const isFile = !!(E.location && E.location.protocol === 'file:');
      if (isFile) return E.XMLHttpRequest ? readXhr(file) : Promise.reject(new Error('no way to read a file'));
      return E.fetch ? readWeb(file, bytes) : Promise.reject(new Error('no way to fetch'));
    }
    // Reads the voice's pack into memory (once). Resolves true when it is ready, false when it cannot be used (the device voice is used instead).
    function load(slot) {
      const e = entry(slot);
      if (!e || !e.file) return Promise.resolve(false);
      const p = packs[slot];
      if (p && p.state === 'ready') return Promise.resolve(true);
      if (p && p.state === 'loading') return p.promise;
      const mine = { state: 'loading', buf: null, promise: null };
      packs[slot] = mine;
      mine.promise = read(e.file, Number(e.bytes) || 0).then((buf) => {
        if (!buf || !(buf.byteLength > 0) || (Number(e.bytes) > 0 && buf.byteLength !== Number(e.bytes))) throw new Error('the pack is not whole');
        mine.buf = buf; mine.state = 'ready';
        changed();
        return true;
      }).catch(() => { mine.state = 'failed'; mine.buf = null; changed(); return false; });
      changed();
      return mine.promise;
    }
    // Starts reading the voices a mode needs (a voice that failed before is tried again). Resolves when all are done.
    function ensure(mode) {
      const list = wanted(mode);
      list.forEach((s) => { if (packs[s] && packs[s].state === 'failed') delete packs[s]; });
      return Promise.all(list.map(load)).then((r) => r.every(Boolean));
    }
    function onChange(cb) { listeners.push(cb); return () => { const i = listeners.indexOf(cb); if (i >= 0) listeners.splice(i, 1); }; }
    // One plain sentence about the voices a mode needs (shown under the voice choice).
    function statusText(mode) {
      const m = cleanMode(mode);
      if (m === 'off') return 'Questions are read by the device voice.';
      if (!available()) return 'The natural voices are not in this app. The device voice is used.';
      const list = wanted(m);
      if (!list.length) return 'This voice is not in this app. The device voice is used.';
      const st = list.map(state);
      if (st.every((s) => s === 'ready')) return (list.length > 1 ? 'Both natural voices are ready' : 'Natural voice ' + list[0] + ' is ready') + ' (works without internet). Cards you wrote or changed use the device voice.';
      if (st.some((s) => s === 'loading')) return 'Getting the natural voice ready (about ' + Math.max(1, Math.round(list.reduce((t, s) => t + (info(s).bytes || 0), 0) / 1048576)) + ' MB). The device voice is used until it is ready.';
      if (st.some((s) => s === 'failed')) return 'The natural voice could not be loaded' + (E.navigator && E.navigator.onLine === false ? ' (this device is offline)' : '') + '. The device voice is used. Tap Test voice to try again.';
      return 'The natural voice has not been loaded yet. The device voice is used until it is.';
    }
    return { slots, available, info, state, ready, wanted, slotFor, has, clip, load, ensure, onChange, statusText, modes: MODES.slice(), cleanMode };
  }

  return { create, fingerprint, cleanMode, MODES, MIME, CACHE_NAME };
});
