'use strict';
/*
 * Voice engine (1.3.16): the browser parts of Voice practice and Listen. No DOM, no app logic (that is core.js).
 *   Speech:      the device's own voices (speechSynthesis). Nothing is sent anywhere by this app.
 *   Microphone:  used ONLY to read the sound level (is the person still talking?). Nothing is recorded, stored or transcribed.
 *   Wake lock:   asks the browser to keep the screen on while a round runs (where the device allows it; otherwise it does nothing).
 * Everything is created from an `env` (the browser window) so the tests can hand in fakes: VoiceKit.create(window).
 * The same file is used, byte for byte, by the Windows app and the phone app.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VoiceKit = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const START_TIMEOUT_MS = 2500; // a voice that has not started by then is taken as blocked (iPhone refuses speech that does not start from a tap)

  function create(env) {
    const E = env || {};
    const later = (fn, ms) => (E.setTimeout || setTimeout)(fn, ms);
    const unlater = (id) => (E.clearTimeout || clearTimeout)(id);
    let token = 0;
    let job = null;
    let mic = null;
    let micJobs = 0;
    let wake = null;
    let wantWake = false;
    let primed = null; // an audio context made inside a tap (see prime)

    const synth = () => E.speechSynthesis || null;
    const supported = () => !!(E.speechSynthesis && E.SpeechSynthesisUtterance);

    // ----- speech -----
    function voices() {
      const s = synth();
      if (!s || typeof s.getVoices !== 'function') return [];
      let list = [];
      try { list = s.getVoices() || []; } catch (e) { list = []; }
      return Array.prototype.map.call(list, (v) => ({ name: v.name, lang: v.lang, voiceURI: v.voiceURI, localService: !!v.localService, default: !!v.default }));
    }
    // The list of voices can arrive a moment after the page starts. Returns a function that stops listening.
    function onVoices(cb) {
      const s = synth();
      if (!s) return () => {};
      if (typeof s.addEventListener === 'function') { s.addEventListener('voiceschanged', cb); return () => s.removeEventListener('voiceschanged', cb); }
      s.onvoiceschanged = cb;
      return () => { if (s.onvoiceschanged === cb) s.onvoiceschanged = null; };
    }
    function findVoice(id) {
      const s = synth();
      if (!s || !id) return null;
      let list = [];
      try { list = Array.prototype.slice.call(s.getVoices() || []); } catch (e) { return null; }
      return list.find((v) => v.voiceURI === id) || list.find((v) => v.name === id) || null;
    }
    function estimateMs(text, rate) {
      const words = String(text || '').trim().split(/\s+/).filter(Boolean).length;
      return Math.round((words / (2.2 * Math.max(0.5, rate || 1))) * 1000 + 1500);
    }

    // Reads the pieces aloud, one after the other (all handed to the voice at once, from the tap that asked for it).
    // o: { voiceId, rate, onStart(), onEnd(), onError(code), onBlocked() }. Returns a number; cancel() ends it. Exactly one of onEnd, onError and onBlocked is called.
    function speak(texts, o) {
      const opt = o || {};
      cancel();
      const list = (Array.isArray(texts) ? texts : [texts]).map((t) => String(t == null ? '' : t).trim()).filter(Boolean);
      const my = ++token;
      if (!supported()) { later(() => { if (my === token) { opt.onError && opt.onError('unsupported'); } }, 0); return my; }
      if (!list.length) { later(() => { if (my === token) { opt.onEnd && opt.onEnd(); } }, 0); return my; }
      const s = synth();
      const rate = Number(opt.rate) > 0 ? Number(opt.rate) : 1;
      const v = findVoice(opt.voiceId);
      const j = { id: my, started: false, finished: false, timers: [], done: 0, total: list.length };
      job = j;
      const finish = (how, code) => {
        if (j.finished || job !== j) return;
        j.finished = true;
        j.timers.forEach(unlater);
        job = null;
        if (how !== 'end') { try { s.cancel(); } catch (e) { /* nothing to cancel */ } }
        if (how === 'end') opt.onEnd && opt.onEnd();
        else if (how === 'blocked') opt.onBlocked && opt.onBlocked();
        else opt.onError && opt.onError(code || 'error');
      };
      const started = () => {
        if (j.started || j.finished) return;
        j.started = true;
        const total = list.reduce((t, x) => t + estimateMs(x, rate), 0);
        j.timers.push(later(() => finish('end'), total)); // a voice that never says it has finished must not hang the round
        opt.onStart && opt.onStart();
      };
      list.forEach((text, i) => {
        const u = new E.SpeechSynthesisUtterance(text);
        u.rate = rate;
        if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-US';
        u.onstart = () => { if (i === 0) started(); };
        u.onend = () => { j.done += 1; if (j.done >= j.total) finish('end'); };
        u.onerror = (e) => { const code = e && e.error; if (code === 'canceled' || code === 'interrupted') return; finish('error', code); };
        s.speak(u);
      });
      j.timers.push(later(() => {
        if (j.started || j.finished) return;
        if (s.speaking) started(); // it is playing but never said so
        else finish('blocked');
      }, Number(E.voiceStartTimeoutMs) > 0 ? Number(E.voiceStartTimeoutMs) : START_TIMEOUT_MS)); // (E.voiceStartTimeoutMs: tests only)
      return my;
    }
    function cancel() {
      token += 1;
      if (job) { job.timers.forEach(unlater); job.finished = true; job = null; }
      const s = synth();
      if (s && (s.speaking || s.pending)) { try { s.cancel(); } catch (e) { /* nothing to cancel */ } }
    }
    const speaking = () => !!job;

    // ----- microphone (level only) -----
    function stopStream(stream) { try { stream.getTracks().forEach((t) => t.stop()); } catch (e) { /* already stopped */ } }
    // Call this from a tap: an iPhone only lets sound processing start from a tap, so the audio context is made and resumed here and used later by openMic().
    function prime() {
      const AC = E.AudioContext || E.webkitAudioContext;
      if (!AC || (primed && primed.state !== 'closed')) return;
      try {
        primed = new AC();
        if (primed.state === 'suspended' && typeof primed.resume === 'function') { const r = primed.resume(); if (r && r.catch) r.catch(() => {}); }
      } catch (e) { primed = null; }
    }
    // Asks for the microphone (call it from a tap). Resolves { ok: true } or { ok: false, reason: 'unsupported' | 'denied' | 'nomic' | 'error' | 'closed' }.
    async function openMic() {
      if (mic && micState() === 'ok') return { ok: true };
      closeMic(true);
      const my = ++micJobs;
      const nav = E.navigator;
      const AC = E.AudioContext || E.webkitAudioContext;
      if (!nav || !nav.mediaDevices || typeof nav.mediaDevices.getUserMedia !== 'function' || !AC) return { ok: false, reason: 'unsupported' };
      prime(); // a no-op when a tap already did it
      let stream;
      try {
        stream = await nav.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      } catch (e) {
        const n = e && e.name;
        return { ok: false, reason: n === 'NotAllowedError' || n === 'SecurityError' || n === 'PermissionDeniedError' ? 'denied' : n === 'NotFoundError' || n === 'DevicesNotFoundError' || n === 'OverconstrainedError' ? 'nomic' : 'error' };
      }
      if (my !== micJobs) { stopStream(stream); return { ok: false, reason: 'closed' }; }
      try {
        const ctx = primed && primed.state !== 'closed' ? primed : new AC();
        primed = null;
        if (ctx.state === 'suspended' && typeof ctx.resume === 'function') { try { await ctx.resume(); } catch (e) { /* tried */ } }
        if (my !== micJobs) { stopStream(stream); try { ctx.close(); } catch (e) { /* closed */ } return { ok: false, reason: 'closed' }; }
        const src = ctx.createMediaStreamSource(stream);
        const an = ctx.createAnalyser();
        an.fftSize = 1024;
        an.smoothingTimeConstant = 0;
        src.connect(an);
        const useFloat = typeof an.getFloatTimeDomainData === 'function';
        mic = { stream, ctx, src, an, useFloat, buf: useFloat ? new Float32Array(an.fftSize) : new Uint8Array(an.fftSize), lost: false };
        const track = stream.getAudioTracks && stream.getAudioTracks()[0];
        if (track) track.addEventListener ? track.addEventListener('ended', () => { if (mic && mic.stream === stream) mic.lost = true; }) : (track.onended = () => { if (mic && mic.stream === stream) mic.lost = true; });
        return { ok: true };
      } catch (e) {
        stopStream(stream);
        return { ok: false, reason: 'error' };
      }
    }
    // 'off' (not open), 'ok' (hearing), 'lost' (the device took it away: screen lock, another app, unplugged)
    function micState() {
      if (!mic) return 'off';
      const track = mic.stream && mic.stream.getAudioTracks ? mic.stream.getAudioTracks()[0] : null;
      if (mic.lost || (track && track.readyState && track.readyState !== 'live') || mic.ctx.state === 'closed') return 'lost';
      return 'ok';
    }
    // The sound level now, 0 to 1 (root mean square of the last moment), or -1 when there is no valid reading.
    function level() {
      if (!mic || micState() !== 'ok') return -1;
      if (mic.ctx.state === 'suspended') { try { mic.ctx.resume(); } catch (e) { /* tried */ } return -1; }
      let sum = 0;
      const b = mic.buf;
      if (mic.useFloat) { mic.an.getFloatTimeDomainData(b); for (let i = 0; i < b.length; i++) sum += b[i] * b[i]; }
      else { mic.an.getByteTimeDomainData(b); for (let i = 0; i < b.length; i++) { const x = (b[i] - 128) / 128; sum += x * x; } }
      return Math.min(1, Math.sqrt(sum / b.length));
    }
    function closeMic(keepPrimed) {
      micJobs += 1;
      if (primed && !keepPrimed) { try { primed.close(); } catch (e) { /* closed */ } primed = null; }
      const m = mic;
      mic = null;
      if (!m) return;
      stopStream(m.stream);
      try { m.src.disconnect(); } catch (e) { /* not connected */ }
      try { m.ctx.close(); } catch (e) { /* closed */ }
    }

    // ----- screen wake lock (where the device has it) -----
    async function wakeOn() {
      wantWake = true;
      const nav = E.navigator;
      if (wake || !nav || !nav.wakeLock || typeof nav.wakeLock.request !== 'function') return !!wake;
      try {
        const w = await nav.wakeLock.request('screen');
        if (!wantWake) { try { await w.release(); } catch (e) { /* released */ } return false; }
        wake = w;
        if (typeof w.addEventListener === 'function') w.addEventListener('release', () => { if (wake === w) wake = null; });
        return true;
      } catch (e) { return false; } // not allowed here (older iPhone home-screen app, low battery): nothing happens
    }
    function wakeOff() {
      wantWake = false;
      const w = wake;
      wake = null;
      if (w && typeof w.release === 'function') { try { const r = w.release(); if (r && r.catch) r.catch(() => {}); } catch (e) { /* released */ } }
    }

    return { supported, voices, onVoices, speak, cancel, speaking, prime, openMic, micState, level, closeMic, wakeOn, wakeOff, estimateMs, START_TIMEOUT_MS };
  }

  return { create, START_TIMEOUT_MS };
});
