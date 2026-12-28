'use strict';
/*
 * Voice engine (1.3.16, recording added in 1.5.0, natural voice clips in 1.6.0): the browser parts of Voice practice and Listen. No DOM, no app logic (that is core.js).
 *   Speech:      the device's own voices (speechSynthesis), or, when speak() is given a clip (a recorded natural voice, see natural.js), the clip played through one audio
 *                element; a clip that cannot start is replaced at once by the device voice reading the same text. Nothing is sent anywhere by this app.
 *   Microphone:  reads the sound level (is the person still talking?), measured on the voice band only (a copy of the sound filtered to about 300 to 3400 Hz, so fan,
 *                air-conditioner and traffic rumble do not count), and feeds the recorder. Nothing is transcribed or scored.
 *   Recording:   a MediaRecorder on the microphone stream (the unfiltered sound) records a "take"; recStop() hands the audio back (to rec.js, which keeps it on this
 *                device only). Play-back is an audio element on a blob address. Neither sends anything anywhere.
 *   Wake lock:   asks the browser to keep the screen on while a round runs (where the device allows it; otherwise it does nothing).
 * Everything is created from an `env` (the browser window) so the tests can hand in fakes: VoiceKit.create(window).
 * The same file is used, byte for byte, by the Windows app and the phone app.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VoiceKit = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const START_TIMEOUT_MS = 2500; // a voice that has not started by then is taken as blocked (iPhone refuses speech that does not start from a tap)
  const REC_BITS = 32000; // speech does not need more (about 240 KB a minute); a device may ignore the hint
  const REC_STOP_WAIT_MS = 3000; // a recorder that has been told to stop must say so by then
  // The first recording type the browser can make: Windows (Chromium) webm/opus; iPhone mp4/AAC (newer ones also webm). '' lets the browser choose.
  const REC_TYPES = ['audio/webm;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'];
  function pickMime(isSupported) {
    const f = typeof isSupported === 'function' ? isSupported : () => false;
    for (let i = 0; i < REC_TYPES.length; i++) { let ok = false; try { ok = !!f(REC_TYPES[i]); } catch (e) { ok = false; } if (ok) return REC_TYPES[i]; }
    return '';
  }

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
    let recJob = null; // the take being recorded, or the last one (see recStart)
    let player = null; // the play-back of one take (see play)
    let narr = null; // the one audio element that plays natural-voice clips (made on first use and kept: an iPhone lets an element that has been started from a tap start again by itself)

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

    // ----- natural voice clips (1.6.0) -----
    const canClip = () => typeof E.Audio === 'function' && !!E.URL && typeof E.URL.createObjectURL === 'function';
    function narrator() {
      if (narr) return narr;
      try {
        narr = new E.Audio();
        narr.preload = 'auto';
        narr.preservesPitch = true; narr.webkitPreservesPitch = true; narr.mozPreservesPitch = true; // a different speed must not change the voice's pitch
      } catch (e) { narr = null; }
      return narr;
    }
    function dropClip(j) {
      const a = j.audio;
      if (a) { a.onplaying = null; a.onended = null; a.onerror = null; try { a.pause(); } catch (e) { /* stopped */ } }
      try { E.URL.revokeObjectURL(j.url); } catch (e) { /* revoked */ }
    }
    // Plays opt.clip ({ blob, ms }) instead of the device voice. Returns false when it cannot even begin (the caller then uses the device voice). Once begun, a clip that does not
    // start in time, is refused (an iPhone wants a tap) or fails before it started is replaced by the device voice reading the same text, so a clip is never worse than no clip.
    function startClip(my, list, opt) {
      const a = narrator();
      if (!a) return false;
      let url;
      try { url = E.URL.createObjectURL(opt.clip.blob); } catch (e) { return false; }
      const rate = Number(opt.rate) > 0 ? Number(opt.rate) : 1;
      const j = { id: my, clip: true, started: false, finished: false, timers: [], audio: a, url };
      job = j;
      const finish = (how, code) => {
        if (j.finished || job !== j) return;
        j.finished = true;
        j.timers.forEach(unlater);
        dropClip(j);
        job = null;
        if (how === 'end') opt.onEnd && opt.onEnd(); else opt.onError && opt.onError(code || 'error');
      };
      const fallBack = () => { // the device voice reads the same text (its own blocked and error handling applies)
        if (j.finished || job !== j) return;
        j.finished = true;
        j.timers.forEach(unlater);
        dropClip(j);
        job = null;
        if (token === my) speakDevice(my, list, Object.assign({}, opt, { clip: null }));
      };
      const started = () => {
        if (j.started || j.finished) return;
        j.started = true;
        j.timers.forEach(unlater);
        j.timers = [later(() => finish('end'), Math.round((Number(opt.clip.ms) > 0 ? Number(opt.clip.ms) : 20000) / rate) + 4000)]; // a clip that never says it has ended must not hang the round
        opt.onStart && opt.onStart();
      };
      a.onplaying = started;
      a.onended = () => finish('end');
      a.onerror = () => { if (j.started) finish('error', 'error'); else fallBack(); };
      j.timers.push(later(() => { if (!j.started) fallBack(); }, Number(E.voiceStartTimeoutMs) > 0 ? Number(E.voiceStartTimeoutMs) : START_TIMEOUT_MS));
      try {
        a.defaultPlaybackRate = rate;
        a.src = url;
        a.playbackRate = rate;
        const r = a.play();
        if (r && typeof r.then === 'function') r.then(() => {}, () => { if (j.started) finish('error', 'error'); else fallBack(); });
      } catch (e) { later(() => { if (j.started) finish('error', 'error'); else fallBack(); }, 0); }
      return true;
    }

    // Reads the pieces aloud, one after the other (all handed to the voice at once, from the tap that asked for it).
    // o: { voiceId, rate, clip ({ blob, ms }: the recorded natural voice for the whole text), onStart(), onEnd(), onError(code), onBlocked() }. Returns a number; cancel() ends it.
    // Exactly one of onEnd, onError and onBlocked is called.
    function speak(texts, o) {
      const opt = o || {};
      cancel();
      const list = (Array.isArray(texts) ? texts : [texts]).map((t) => String(t == null ? '' : t).trim()).filter(Boolean);
      const my = ++token;
      if (list.length && opt.clip && opt.clip.blob && canClip() && startClip(my, list, opt)) return my;
      return speakDevice(my, list, opt);
    }
    function speakDevice(my, list, opt) {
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
      if (job) { job.timers.forEach(unlater); job.finished = true; if (job.clip) dropClip(job); job = null; }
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
        stream = await nav.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false } }); // gain control off: it turns the microphone UP when the person stops talking, so the room gets louder exactly when the app needs it quiet (a device may ignore this)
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
        // The level meter listens to the voice band only: two high-pass filters (about 300 Hz, steep) and a low-pass (about 3400 Hz). Where the device has no filters the meter
        // listens to the whole sound, as before. (The recorder uses the stream itself, unfiltered.)
        const chain = [];
        if (typeof ctx.createBiquadFilter === 'function') {
          const mk = (type, hz) => { const f = ctx.createBiquadFilter(); f.type = type; if (f.frequency) f.frequency.value = hz; return f; };
          chain.push(mk('highpass', 300), mk('highpass', 300), mk('lowpass', 3400));
        }
        let tail = src;
        chain.forEach((f) => { tail.connect(f); tail = f; });
        tail.connect(an);
        const useFloat = typeof an.getFloatTimeDomainData === 'function';
        mic = { stream, ctx, src, an, chain, useFloat, buf: useFloat ? new Float32Array(an.fftSize) : new Uint8Array(an.fftSize), lost: false };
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
      // A take that is still being recorded is told to stop and the microphone is released when the recorder has handed over its audio (stopping the tracks first can lose the end).
      if (recJob && !recJob.done && recJob.stream === m.stream) { recJob.closeAfter = true; try { if (recJob.recorder.state !== 'inactive') recJob.recorder.stop(); } catch (e) { /* already stopped */ } armStopWait(recJob); }
      else stopStream(m.stream);
      try { m.src.disconnect(); } catch (e) { /* not connected */ }
      (m.chain || []).forEach((f) => { try { f.disconnect(); } catch (e) { /* not connected */ } });
      try { m.ctx.close(); } catch (e) { /* closed */ }
    }

    // ----- recording (1.5.0) -----
    const nowMs = () => (typeof E.now === 'function' ? E.now() : Date.now());
    const canRecord = () => typeof E.MediaRecorder === 'function';
    const recActive = () => !!recJob && !recJob.done;
    function armStopWait(job) { if (!job.waitTimer) job.waitTimer = later(() => finishRec(job), REC_STOP_WAIT_MS); }
    // The audio of a finished take as an ArrayBuffer, then the answer { ok, bytes, mime, ms, reason }.
    function finishRec(job, reason) {
      if (job.done) return;
      job.done = true;
      if (job.waitTimer) { unlater(job.waitTimer); job.waitTimer = null; }
      if (job.closeAfter) stopStream(job.stream);
      const ms = Math.max(0, nowMs() - job.t0);
      const type = (job.recorder && job.recorder.mimeType) || job.mime || 'audio/webm';
      const give = (bytes) => job.resolve(bytes && bytes.byteLength > 0 && !reason ? { ok: true, bytes, mime: type, ms } : { ok: false, reason: reason || 'empty', ms });
      try {
        const blob = new E.Blob(job.chunks, { type });
        if (typeof blob.arrayBuffer === 'function') blob.arrayBuffer().then(give, () => give(null));
        else if (E.FileReader) { const fr = new E.FileReader(); fr.onload = () => give(fr.result); fr.onerror = () => give(null); fr.readAsArrayBuffer(blob); }
        else give(null);
      } catch (e) { give(null); }
    }
    // Starts recording the open microphone. Returns { ok: true, mime } or { ok: false, reason: 'unsupported' | 'nomic' | 'error' }.
    function recStart() {
      if (!canRecord()) return { ok: false, reason: 'unsupported' };
      const m = mic;
      if (!m || micState() !== 'ok') return { ok: false, reason: 'nomic' };
      if (recJob && !recJob.done) return { ok: true, mime: recJob.mime, already: true };
      let mime = '';
      try { mime = pickMime((t) => typeof E.MediaRecorder.isTypeSupported === 'function' && E.MediaRecorder.isTypeSupported(t)); } catch (e) { mime = ''; }
      let recorder = null;
      try { recorder = new E.MediaRecorder(m.stream, Object.assign(mime ? { mimeType: mime } : {}, { audioBitsPerSecond: REC_BITS })); }
      catch (e) { try { recorder = new E.MediaRecorder(m.stream); } catch (e2) { return { ok: false, reason: 'error' }; } }
      const job = { recorder, stream: m.stream, chunks: [], mime: recorder.mimeType || mime || '', t0: nowMs(), done: false, closeAfter: false, waitTimer: null, resolve: null, promise: null };
      job.promise = new Promise((resolve) => { job.resolve = resolve; });
      recorder.ondataavailable = (e) => { if (e && e.data && e.data.size > 0) job.chunks.push(e.data); };
      recorder.onerror = () => finishRec(job, 'error');
      recorder.onstop = () => finishRec(job);
      try { recorder.start(); } catch (e) { return { ok: false, reason: 'error' }; }
      recJob = job;
      return { ok: true, mime: job.mime };
    }
    // Stops the take and resolves { ok, bytes, mime, ms } (or { ok: false, reason }). Safe to call twice, or with nothing recording.
    function recStop() {
      const job = recJob;
      if (!job) return Promise.resolve({ ok: false, reason: 'norecording' });
      if (!job.done) { try { if (job.recorder.state !== 'inactive') job.recorder.stop(); } catch (e) { /* already stopped */ } armStopWait(job); }
      return job.promise;
    }

    // ----- play-back of a take (1.5.0) -----
    const canPlay = () => typeof E.Audio === 'function' && !!E.URL && typeof E.URL.createObjectURL === 'function' && typeof E.Blob === 'function';
    function dropPlayer(p) { p.done = true; try { p.audio.pause(); } catch (e) { /* stopped */ } try { E.URL.revokeObjectURL(p.url); } catch (e) { /* revoked */ } if (player === p) player = null; }
    // Plays the audio. o: { onEnd(), onError(code: 'unsupported' | 'blocked' | 'format' | 'error') }. Exactly one of them is called, unless stopPlay() ends it first. Returns true when it started.
    function play(bytes, mime, o) {
      const opt = o || {};
      stopPlay();
      if (!canPlay()) { later(() => { opt.onError && opt.onError('unsupported'); }, 0); return false; }
      let url, audio;
      try { url = E.URL.createObjectURL(new E.Blob([bytes], { type: mime || 'audio/webm' })); audio = new E.Audio(); } catch (e) { later(() => { opt.onError && opt.onError('error'); }, 0); return false; }
      const p = { audio, url, state: 'playing', done: false };
      player = p;
      const end = (code) => { if (p.done) return; dropPlayer(p); if (code) opt.onError && opt.onError(code); else opt.onEnd && opt.onEnd(); };
      audio.onended = () => end('');
      audio.onerror = () => end('format');
      audio.src = url;
      try {
        const r = audio.play();
        if (r && typeof r.then === 'function') r.then(() => {}, (e) => end(e && e.name === 'NotAllowedError' ? 'blocked' : 'error'));
      } catch (e) { end('blocked'); return false; }
      return true;
    }
    const playerState = () => (player && !player.done ? player.state : 'idle'); // 'idle' | 'playing' | 'paused'
    function pausePlay() { if (!player || player.state !== 'playing') return false; try { player.audio.pause(); player.state = 'paused'; return true; } catch (e) { return false; } }
    function resumePlay() {
      if (!player || player.state !== 'paused') return false;
      const p = player;
      try { const r = p.audio.play(); p.state = 'playing'; if (r && typeof r.then === 'function') r.then(() => {}, () => { if (!p.done) { dropPlayer(p); } }); return true; } catch (e) { return false; }
    }
    function stopPlay() { if (player) dropPlayer(player); }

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

    return { supported, canClip, voices, onVoices, speak, cancel, speaking, prime, openMic, micState, level, closeMic, wakeOn, wakeOff, estimateMs, START_TIMEOUT_MS, canRecord, recStart, recStop, recActive, canPlay, play, pausePlay, resumePlay, stopPlay, playerState };
  }

  return { create, pickMime, START_TIMEOUT_MS, REC_BITS, REC_TYPES };
});
