'use strict';
/* Interview Prep v1.7 Mobile UI (phone build; shares its logic with the desktop app's core.js). Uses Core for all logic. All text goes in via textContent (never as markup). */
(function () {
  const C = window.Core;
  const V_KEY = 'interviewprep.db.v1'; // used only when IndexedDB storage is not available (tests, plain browser)
  const $ = (id) => document.getElementById(id);

  let db = C.createEmptyDb();
  const QL = window.QuickLogic;
  const ML = window.MobileLogic;
  const APP_BUILD = '1.13.1';
  const KIND_LABEL = { mc: 'Multiple choice', recall: 'Say it', walkthrough: 'Walkthrough' };
  let view = { name: 'home' };
  let attempt = null; // the attempt being taken (also lives in db.attempts)
  let timerHandle = null;
  let storageOk = true;
  let lastSaveError = false;
  let readOnly = false; // true when saved data could not be read or is from a newer app: nothing is written
  let saveTimer = null;
  let storyDraft = null; // the story being edited in the story bank (not saved until you click Save story)
  const liveState = { query: '', theme: '', open: '', full: {}, all: {}, blank: false }; // the Live interview page (nothing here is saved)
  const STORY_ROWS_SHOWN = 3; // story rows shown before "Show all"
  let showAllFor = ''; // card whose full story list is open in practice (not saved)
  let hintFor = ''; // id of the card whose hint is open in practice (not saved)
  let hintLevel = 1; // for the two-step Hint on cards without a story: 1 = the start line, 2 = more help (not saved)

  // ---------- tiny DOM helper ----------
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach((k) => {
        const v = props[k];
        if (v == null || v === false) return;
        if (k === 'class') el.className = v;
        else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
        else if (k === 'disabled' || k === 'checked' || k === 'value' || k === 'readOnly') el[k] = v;
        else el.setAttribute(k, v === true ? '' : v);
      });
    }
    kids.flat(Infinity).forEach((c) => {
      if (c == null || c === false) return;
      el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
    });
    return el;
  }

  // ---------- storage ----------
  // Phone app: window.AppStore (IndexedDB, set up by boot.js). Otherwise: browser localStorage (tests, plain browser).
  const adapter = window.AppStore ? {
    kind: 'phone',
    load: () => window.AppStore.loadSync(),
    save: (text) => window.AppStore.saveSync(text),
    backupRaw: (name, text) => window.AppStore.backupRawSync(name, text)
  } : {
    kind: 'browser',
    load: () => {
      try { const t = localStorage.getItem(V_KEY); return t == null ? { status: 'empty', text: null } : { status: 'ok', text: t }; } catch (e) { return { status: 'empty', text: null }; }
    },
    save: (text) => { try { localStorage.setItem(V_KEY, text); return { ok: true }; } catch (e) { return { ok: false, error: String(e) }; } },
    backupRaw: (name, text) => { try { localStorage.setItem('interviewprep.backup.' + name + '.' + Date.now(), text); return { ok: true }; } catch (e) { return { ok: false, error: String(e) }; } }
  };

  // A short list of what the one-time update of an older library changed, shown on the home screen until dismissed.
  let seedNotice = null;
  function noteSeedUpdate(up) { if (up && up.changed && up.notes.length) seedNotice = up.notes; }

  function load() {
    const r = adapter.load();
    let loaded = null;
    if (r.status === 'ok' || r.status === 'recovered') {
      loaded = C.parseDbText(r.text);
      if (loaded.tooNew) {
        readOnly = true;
        db = C.createEmptyDb();
        toast('Your saved data was made by a newer version of Interview Prep. Nothing will be saved. Please use the newer app.');
        return;
      }
      if (loaded.corrupt) loaded = null; // fall through to the empty/corrupt handling below
    }
    if (loaded) {
      db = loaded.db;
      if (r.status === 'recovered') toast('Your main data file could not be read, so the latest automatic backup was loaded (' + (r.recoveredFrom || 'backup') + ').');
    } else if (r.status === 'corrupt' || r.status === 'ok' || r.status === 'recovered') {
      readOnly = true; // data exists but is unusable: never overwrite it silently
      db = C.createEmptyDb();
      toast('Saved data could not be read. Nothing will be saved until you choose "Start fresh" or restore a backup file.');
    } else {
      db = C.createEmptyDb();
    }
    if (readOnly) return;
    const seed = window.SEED || { tracks: [], sets: [] };
    if (!db.seeded) C.seedFresh(db, seed, window.MINE);
    else noteSeedUpdate(C.applySeedUpdates(db, seed, window.MINE));
    saveNow();
  }

  // save() is cheap and can be called often: it writes soon after. saveNow() writes immediately.
  function save() {
    if (readOnly) return;
    if (saveTimer) return;
    saveTimer = setTimeout(saveNow, 400);
  }
  function saveNow() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    if (readOnly) return;
    const res = adapter.save(C.serializeDb(db));
    if (res && res.ok) { lastSaveError = false; storageOk = true; return; }
    storageOk = false;
    if (!lastSaveError) toast('Could not save your progress (' + ((res && res.error) || 'unknown error') + '). Save a backup file to be safe.');
    lastSaveError = true;
  }

  // ---------- small UI pieces ----------
  function toast(msg) {
    const t = h('div', { class: 'toast' }, msg);
    $('toastRoot').appendChild(t);
    setTimeout(() => t.remove(), 4500);
  }

  function modal(title, body, buttons) {
    return new Promise((resolve) => {
      const root = $('modalRoot');
      const close = (v) => { back.remove(); resolve(v); };
      const row = h('div', { class: 'row end' }, buttons.map((b) =>
        h('button', { class: b.kind || '', onclick: () => { if (b.onTap) { try { b.onTap(); } catch (e) { /* a helper must never block the button */ } } close(b.value); } }, b.label)));
      const back = h('div', { class: 'modal-back', role: 'dialog', 'aria-modal': 'true' },
        h('div', { class: 'modal' }, h('h2', { style: 'margin-top:0' }, title), body, row));
      back.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(buttons[0] && buttons[0].value); });
      root.appendChild(back);
      const first = row.querySelector('button.primary') || row.querySelector('button');
      if (first) { try { first.focus({ preventScroll: true }); } catch (e) { first.focus(); } }
      back.scrollTop = 0;
      const mm = back.querySelector('.modal'); if (mm) mm.scrollTop = 0;
    });
  }

  const confirmBox = (title, text, yes, kind) =>
    modal(title, h('p', null, text), [{ label: 'Cancel', value: false }, { label: yes, value: true, kind: kind || 'primary' }]);

  // 1.12.0: the picture viewer. The picture opens at the full width of the window and scrolls inside the box when it is taller (a tall cheat sheet is not shrunk to fit,
  // which would make its text unreadable); Close or Esc closes it. The phone page also lets you pinch-zoom.
  function openImage(it) {
    const body = h('div', { class: 'imgView', id: 'imageView' }, h('img', { src: 'images/' + it.file, alt: it.caption, width: it.w, height: it.h }));
    const done = modal(it.caption, body, [{ label: 'Close', value: true, kind: 'primary' }]);
    const back = $('modalRoot').lastElementChild;
    if (back) back.classList.add('imgviewer');
    return done;
  }

  // 1.13.0: one picture tile (thumbnail and caption). The track page and the Images page use the same tile.
  const imageTile = (it) => h('button', { class: 'imgTile', 'data-image': it.id, 'aria-label': 'Open image: ' + it.caption, onclick: () => openImage(it) },
    h('img', { src: 'images/' + it.thumb, alt: '', width: it.tw, height: it.th, loading: 'lazy' }),
    h('span', { class: 'imgCap' }, it.caption));

  // Small settings kept outside the main data (last backup time, the import banner switch). IndexedDB when available, else localStorage.
  const META_LS = 'interviewprep.mobile.meta';
  function getMeta() {
    if (window.AppStore && window.AppStore.getMeta) return window.AppStore.getMeta();
    try { return JSON.parse(localStorage.getItem(META_LS) || '{}') || {}; } catch (e) { return {}; }
  }
  function setMeta(patch) {
    if (window.AppStore && window.AppStore.setMeta) return window.AppStore.setMeta(patch);
    try { localStorage.setItem(META_LS, JSON.stringify(Object.assign(getMeta(), patch))); } catch (e) { /* ignore */ }
  }
  // A touch screen (phone): no keyboard hints, share sheet for saving files.
  const TOUCH = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const kbd = (t) => (TOUCH ? '' : t);

  // Save a file. On a phone this opens the share sheet (Save to Files, AirDrop...); otherwise a normal download.
  // onDone(how) runs only when the file was really handed over ('shared' or 'downloaded').
  function download(filename, text, mime, onDone) {
    const anchor = () => { downloadViaLink(filename, text, mime); if (onDone) onDone('downloaded'); };
    if (TOUCH && typeof File === 'function' && navigator.share && navigator.canShare) {
      for (const type of [mime || 'text/plain', 'text/plain']) {
        let file = null;
        try { file = new File([text], filename, { type }); } catch (e) { file = null; }
        if (file && navigator.canShare({ files: [file] })) {
          navigator.share({ files: [file], title: filename }).then(() => { if (onDone) onDone('shared'); }).catch((e) => {
            if (e && e.name === 'AbortError') return; // the person closed the share sheet
            anchor();
          });
          return;
        }
      }
    }
    anchor();
  }
  function downloadViaLink(filename, text, mime) {
    const blob = new Blob([text], { type: mime || 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: filename });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  // Copy text to the clipboard. Returns true when it worked.
  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; }
    } catch (e) { /* fall through to the older way */ }
    try {
      const ta = h('textarea', { style: 'position:fixed;left:-9999px;top:0' });
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand && document.execCommand('copy');
      ta.remove();
      return !!ok;
    } catch (e) { return false; }
  }

  const stamp = () => new Date().toISOString().slice(0, 10);
  const pctText = (p) => (p == null ? '-' : p.toFixed(p % 1 === 0 ? 0 : 1) + '%');
  const dateText = (ms) => new Date(ms).toLocaleString();
  const bar = (p) => h('div', { class: 'bar ' + (p == null ? '' : p < 50 ? 'low' : p >= 75 ? 'high' : '') }, h('i', { style: 'width:' + (p || 0) + '%' }));
  const trackName = (id) => (db.tracks[id] ? db.tracks[id].name : id);
  const allAreas = () => [].concat(...Object.values(db.tracks).map((t) => t.areas || []));
  const areaName = (p, id) => (p.areas.find((d) => d.id === id) || allAreas().find((d) => d.id === id) || { name: id }).name;
  const themeName = (id) => (C.STORY_THEMES.find((t) => t.id === id) || { name: id }).name;
  const kindPill = (kind) => h('span', { class: 'pill kind-' + kind }, KIND_LABEL[kind] || kind);
  const KIND_NAMES = { quick: 'Quick study', topic: 'By topic', 'keep-missing': 'Keep missing', rotation: 'In rotation', mock: 'Mock interview', retake: 'Retake', normal: 'Set run', voice: 'Voice practice' };
  const attemptLabel = (a) => (C.isPeerAttempt(a) ? 'Practice with a person' : KIND_NAMES[a.kind || (a.retakeOf ? 'retake' : 'normal')] || 'Set run');
  // wording of a result status for one card
  function statusText(it) {
    if (it.kind === 'mc') return it.status === 'correct' ? 'correct' : it.status === 'incorrect' ? 'wrong' : it.status;
    return it.status === 'correct' ? 'got it' : it.status === 'incorrect' ? 'missed' : it.status;
  }
  const statusClass = (it) => (it.status === 'correct' ? 'good' : it.status === 'incorrect' ? 'bad' : 'warn');
  const kindsText = (kinds) => [kinds.recall ? kinds.recall + ' say-it' : null, kinds.walkthrough ? kinds.walkthrough + ' walkthrough' : null, kinds.mc ? kinds.mc + ' multiple choice' : null].filter(Boolean).join(', ');

  // ---------- per-install settings: text size, Quick study size, mock setup. Not in data.json, so not in backups. ----------
  const SETTINGS_KEY = 'interviewprep.settings.v1';
  function getSettings() { try { const d = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'); return d && typeof d === 'object' ? d : {}; } catch (e) { return {}; } }
  function setSettings(patch) { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(Object.assign(getSettings(), patch))); } catch (e) { /* settings are a convenience only */ } }
  function applyTextSize(id) { document.documentElement.setAttribute('data-textsize', QL.cleanTextSize(id)); }
  applyTextSize(getSettings().textSize);

  // ---------- navigation ----------
  // Back button. navStack holds the screens we came from. Going to a screen that is already in the stack drops the
  // screens above it, so "Back to <track>" buttons do not pile up screens. Home clears the stack.
  let navStack = [];
  const vkey = (v) => v.name + ':' + (v.trackId || v.attemptId || v.id || '');
  function pushPrev(v) {
    if (!v || v.name === 'take' || v.name === 'home' || v.name === 'listen') return;
    if (navStack.length && vkey(navStack[navStack.length - 1]) === vkey(v)) navStack[navStack.length - 1] = v; else navStack.push(v);
    if (navStack.length > 20) navStack.shift();
  }
  function viewExists(v) {
    if (v.name === 'home' || v.name === 'stories' || v.name === 'answers' || v.name === 'live' || v.name === 'picks' || v.name === 'videos' || v.name === 'images') return true;
    if (v.name === 'video') return !!db.videos.items[v.id];
    if (v.name === 'results') return !!(db.attempts[v.attemptId] && db.tracks[db.attempts[v.attemptId].trackId]);
    return !!db.tracks[v.trackId];
  }
  function parentView(v) {
    if (v.name === 'results') { const a = db.attempts[v.attemptId]; return a && db.tracks[a.trackId] ? { name: 'track', trackId: a.trackId } : { name: 'home' }; }
    if (v.name === 'video') return { name: 'videos' };
    if (v.name === 'history' || v.name === 'review' || v.name === 'listen') return db.tracks[v.trackId] ? { name: 'track', trackId: v.trackId } : { name: 'home' };
    return { name: 'home' };
  }
  function goBack() {
    if (view.name === 'home' || view.name === 'take') return;
    let target = null;
    if (!view.fresh) { while (navStack.length && !target) { const c = navStack.pop(); if (viewExists(c) && vkey(c) !== vkey(view)) target = c; } }
    if (!target) { target = parentView(view); navStack = []; }
    go(target, true);
  }
  function go(v, isBack) {
    stopTimer();
    swStop();
    vidStop(); // an Overview videos player ends when the page is left
    if (v.name !== 'listen') vzStopAll(); // leaving a voice run or Listen: the voice, the microphone and the screen request stop
    storyDraft = null;
    if (attempt && attempt.status === 'in-progress') { C.tick(attempt, Date.now()); C.saveAttempt(db, attempt); saveNow(); }
    attempt = null;
    if (!isBack) {
      if (v.name === 'home') navStack = [];
      else {
        const at = navStack.findIndex((x) => vkey(x) === vkey(v));
        if (at >= 0) navStack.length = at; // going back to a screen we already passed: drop the ones above it
        else pushPrev(view);
      }
    }
    view = v;
    render();
  }

  let study = null; // the study timer (see the end of this file)
  const VIEWS = {};
  function render(keepScroll) {
    const main = $('main');
    const top = main.scrollTop;
    main.replaceChildren();
    $('crumb').textContent = '';
    $('backBtn').hidden = view.name === 'home' || view.name === 'take';
    document.body.classList.toggle('taking', view.name === 'take');
    if (readOnly) main.appendChild(readOnlyBanner());
    main.appendChild(VIEWS[view.name]());
    main.scrollTop = keepScroll ? top : 0;
    if (view.name === 'take') updateTimer();
  }

  // ---------- own material missing (phone build) ----------
  // The phone site has no personal text. A fresh phone (or one whose storage was cleared) has no stories or written answers
  // until the backup from the computer is restored, so say so on Home and on the pages that would otherwise look empty.
  let importSnoozed = false; // "Not now": hidden until the app is opened again
  function importBanner() {
    return h('div', { class: 'note importbanner', id: 'importBanner' },
      h('strong', null, 'Your stories and answers are not on this phone yet.'),
      h('p', { class: 'small', style: 'margin:6px 0' }, 'Without them, Hint, Live and My answers are mostly empty. On your computer open Interview Prep, choose Backup / Restore and Save backup file. Send that file to this phone (AirDrop or Files), then restore it here. It holds your own material, so keep it private.'),
      h('div', { class: 'row' },
        h('button', { class: 'primary', id: 'importBannerBtn', onclick: () => openImport() }, 'Restore from a file'),
        h('button', { id: 'importNotNowBtn', onclick: () => { importSnoozed = true; render(true); } }, 'Not now'),
        h('button', { id: 'importOffBtn', onclick: async () => {
          if (!(await confirmBox('Stop reminding you?', 'The reminder will not come back on this phone. You can still restore a backup any time from Backup / Restore or Import.', 'Stop reminding'))) return;
          setMeta({ importBannerOff: true }); render(true);
        } }, 'Do not remind me')));
  }
  function importNeededNote(id) {
    return h('div', { class: 'note importnote', id },
      h('div', null, 'Your own stories and answers are not on this phone yet, so this page is mostly empty. Restore your backup file from the computer to bring them over.'),
      h('button', { class: 'primary', style: 'margin-top:6px', onclick: () => openImport() }, 'Restore from a file'));
  }

  // ---------- home ----------
  let featureResume = true; // the Resume card is shown the first time the home screen appears after the app opens
  // The Home "Study time" card: today, the last 7 days, the total, the last 14 days with Remove, and the idle setting.
  function studyCard() {
    const now = Date.now();
    const st = C.studyTotals(db, now);
    const pending = study ? Math.max(0, study.state().todayMs - st.today) : 0; // counted today but not written to the library yet
    const stat = (label, ms, id) => h('div', { class: 'studystat' }, h('div', { class: 'small muted' }, label), h('div', { class: 'big', id }, C.formatStudyTime(ms)));
    const card = h('div', { class: 'card', id: 'studyCard' }, h('h3', { style: 'margin-top:0' }, 'Study time'),
      h('div', { class: 'row', style: 'gap:16px' }, stat('Today', st.today + pending, 'studyTodayBig'), stat('Last 7 days', st.last7 + pending, 'studyWeekBig'), stat('Total', st.total + pending, 'studyTotalBig')),
      h('p', { class: 'small muted' }, 'Use the Start button under the top bar. It pauses when you pause a practice run, and after a while with no activity (that idle time is not counted).'));
    const sel = h('select', { id: 'studyIdle', 'aria-label': 'Pause the timer after no activity for', onchange: () => { if (study) study.setIdleMin(Number(sel.value)); } },
      C.IDLE_CHOICES.map((m) => h('option', { value: String(m) }, m === 0 ? 'Never pause when idle' : 'Pause after ' + m + ' min with no activity')));
    sel.value = String(study ? study.idleMin() : 10);
    card.appendChild(h('div', { class: 'row', style: 'margin-bottom:8px' }, sel));
    if (st.days.length) {
      const list = h('details', { id: 'studyDays' }, h('summary', null, 'Days with study time (' + Math.min(14, st.days.length) + ' most recent)'));
      st.days.slice(0, 14).forEach((d) => {
        const p = d.date.split('-').map(Number);
        const label = new Date(p[0], p[1] - 1, p[2]).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
        list.appendChild(h('div', { class: 'row between studyday', 'data-date': d.date, style: 'margin:4px 0' }, h('span', null, label + ': ' + C.formatStudyTime(d.ms)),
          h('button', { class: 'studyRemove', onclick: async () => { if (await confirmBox('Remove this day?', 'Remove the study time for ' + label + ' (' + C.formatStudyTime(d.ms) + ')? This also removes it from the sync file.', 'Remove', 'danger')) { C.removeStudyDay(db, d.date, Date.now()); save(); render(true); } } }, 'Remove')));
      });
      card.appendChild(list);
    }
    return card;
  }

  VIEWS.home = function renderHome() {
    const root = h('div');
    root.appendChild(h('h1', null, 'Your tracks'));
    const ids = C.homeTrackOrder(db); // General first, then your tracks in your own order, then the two longer starter tracks (1.7.1)
    const ownOrder = Object.keys(db.tracks); // the Night-before review button keeps using your own order
    if (seedNotice) {
      root.appendChild(h('div', { class: 'card', id: 'updateNotice' }, h('h3', { style: 'margin-top:0' }, 'Your library was updated'),
        h('ul', { class: 'small' }, seedNotice.map((t) => h('li', null, t))),
        h('button', { id: 'updateNoticeBtn', onclick: () => { seedNotice = null; render(true); } }, 'OK')));
    }
    if (!readOnly && ML.showImportBanner(C, db, getMeta(), importSnoozed)) root.appendChild(importBanner());
    const unfinished = C.inProgressAttempts(db).filter((a) => db.tracks[a.trackId]);
    let featured = null;
    if (featureResume && unfinished.length) {
      featured = unfinished[0];
      const c = C.progressCounts(featured);
      root.appendChild(h('div', { class: 'card resumecard', id: 'resumeCard' },
        h('h3', { style: 'margin-top:0' }, 'Continue where you left off'),
        h('div', null, trackName(featured.trackId) + ' / ' + featured.setTitle),
        h('div', { class: 'small muted' }, C.isPeerAttempt(featured) ? 'Practice with a person. ' + (featured.peer.phase === 'round' ? 'Card ' + (featured.currentIndex + 1) + ' of ' + c.total + ', ' + C.peerAskedCount(featured) + ' asked.' : 'The round is finished; your turn to rate is next.') : attemptLabel(featured) + ', ' + featured.mode + ' mode. Card ' + (featured.currentIndex + 1) + ' of ' + c.total + ', ' + c.answered + ' answered.'),
        h('button', { class: 'primary', id: 'resumeBigBtn', style: 'margin-top:8px', onclick: () => resume(featured.id) }, 'Resume')));
    }
    featureResume = false;
    const bk = ML.backupDue(C, db, getMeta(), Date.now());
    if (bk.due && !readOnly) {
      root.appendChild(h('div', { class: 'note', id: 'backupReminder' },
        h('div', null, bk.days == null ? 'You have your own material or results here but no backup yet.' : 'Your last backup was ' + bk.days + ' days ago.'),
        h('div', { class: 'small' }, 'This phone keeps your data, and iPhone can clear it. Save a backup file to Files.'),
        h('button', { class: 'primary', style: 'margin-top:6px', id: 'backupNowBtn', onclick: () => openData() }, 'Back up now')));
    }
    const inprog = C.inProgressAttempts(db).filter((a) => !featured || a.id !== featured.id);
    if (inprog.length) {
      const card = h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Unfinished attempts'));
      inprog.forEach((a) => card.appendChild(h('div', { class: 'row between', style: 'margin:6px 0' },
        h('span', null, trackName(a.trackId) + ' / ' + a.setTitle + (C.isPeerAttempt(a) ? ' (with a person, ' + C.peerAskedCount(a) + ' of ' + a.questions.length + ' asked)' : ' (' + a.mode + ', ' + C.progressCounts(a).answered + ' of ' + a.questions.length + ' answered)')),
        h('span', { class: 'row' },
          h('button', { class: 'primary', onclick: () => resume(a.id) }, 'Resume'),
          h('button', { class: 'danger', onclick: async () => { if (await confirmBox('Discard attempt?', 'This attempt will be deleted.', 'Discard', 'danger')) { C.deleteAttempt(db, a.id); dropRun(a.id); save(); render(); } } }, 'Discard')))));
      root.appendChild(card);
    }
    if (!ids.length) root.appendChild(h('p', { class: 'muted' }, 'No tracks yet. Use Import to add a track file.'));
    const grid = h('div', { class: 'grid' });
    let videosShown = false;
    let jobHeadShown = false;
    ids.forEach((id) => {
      const p = db.tracks[id];
      if (!videosShown && !p.shared) { grid.appendChild(vidHomeCard()); const imgCard = imagesHomeCard(); if (imgCard) grid.appendChild(imgCard); videosShown = true; }
      // 1.9.0: tracks made for one real job posting (job: true) come last, under their own heading.
      if (!jobHeadShown && p.job === true) { grid.appendChild(h('h2', { id: 'jobPositionsHeading', style: 'grid-column:1 / -1;margin:10px 0 0' }, 'Job positions')); jobHeadShown = true; }
      const sum = C.topicSummary(db, id);
      grid.appendChild(h('div', { class: 'card' },
        h('h3', { style: 'margin-top:0' }, p.name, p.shared ? h('span', { class: 'pill', style: 'margin-left:8px' }, 'All roles') : null, p.job === true ? h('span', { class: 'pill', style: 'margin-left:8px' }, 'Job position') : null),
        h('div', { class: 'muted small' }, p.description || ''),
        h('div', { class: 'small', style: 'margin:8px 0' }, p.areas.length + ' areas'),
        h('div', { class: 'small muted', style: 'margin-bottom:10px' }, C.setsForTrack(db, id).length + ' set(s), ' + sum.total + ' cards' + (sum.total ? ' (' + kindsText(sum.kinds) + ')' : '')),
        h('button', { class: 'primary', onclick: () => go({ name: 'track', trackId: id }) }, 'Open')));
    });
    if (!videosShown) { grid.appendChild(vidHomeCard()); const imgCard = imagesHomeCard(); if (imgCard) grid.appendChild(imgCard); }
    root.appendChild(grid);
    const nStories = Object.keys(db.stories).length;
    const picksList = C.themedQuestions(db);
    const picksTotal = picksList.length;
    const picksSet = picksList.filter((q) => { const k = C.getPick(db, q.trackId, q.setId, q.id); return k && k.story; }).length;
    const nAnswers = C.answersList(db).filter((a) => a.text.trim()).length;
    const itv = C.getInterview(db);
    root.appendChild(studyCard());
    root.appendChild(h('h2', null, 'Your own prep'));
    root.appendChild(h('div', { class: 'card' },
      h('p', { class: 'small muted', style: 'margin-top:0' }, 'These belong to you, not to a track. They stay when you remove a track.'),
      h('div', { class: 'row' },
        h('button', { id: 'liveBtn', class: 'primary', onclick: () => { liveState.query = ''; liveState.theme = ''; liveState.open = ''; liveState.full = {}; liveState.all = {}; liveState.blank = false; go({ name: 'live' }); } }, 'Live interview'),
        h('button', { id: 'interviewBtn', onclick: () => go({ name: 'interview' }) }, 'This interview' + (itv.company ? ' (' + (itv.company.length > 22 ? itv.company.slice(0, 21) + '…' : itv.company) + ')' : '')),
        h('button', { id: 'storiesBtn', onclick: () => go({ name: 'stories' }) }, 'My story bank (' + nStories + ')'),
        h('button', { id: 'picksBtn', onclick: () => go({ name: 'picks' }) }, 'Story picks (' + picksSet + ' of ' + picksTotal + ')'),
        h('button', { id: 'answersBtn', onclick: () => go({ name: 'answers' }) }, 'My answers (' + nAnswers + ' written)'),
        h('button', { id: 'reviewBtn', disabled: !ids.length, onclick: () => go({ name: 'review', trackId: ownOrder.find((x) => !db.tracks[x].shared) || ownOrder[0] }) }, 'Night-before review'))));
    return root;
  };

  function resume(id) {
    const a = db.attempts[id];
    if (!a || !db.tracks[a.trackId]) return toast('That attempt cannot be opened.');
    C.restoreAttempt(a, Date.now());
    if (C.isPeerAttempt(a) && a.peer.phase !== 'round') C.resumeAttempt(a, Date.now()); // "Your turn" has no pause
    peerRateOpen = false;
    attempt = a;
    pushPrev(view);
    view = { name: 'take', idx: a.currentIndex };
    render();
    startTimer();
  }

  // ---------- track page ----------
  VIEWS.track = function renderTrack() {
    const p = db.tracks[view.trackId];
    if (!p) return h('p', null, 'This track no longer exists.');
    $('crumb').textContent = '/ ' + p.name;
    const root = h('div');
    root.appendChild(h('h1', null, p.name));
    if (p.description) root.appendChild(h('p', { class: 'muted' }, p.description));
    if (p.shared) root.appendChild(h('p', { class: 'small', id: 'sharedNote' }, 'This track is for every role. Its cards also come up in mock interviews for your role tracks, and what you miss here shows in their lists too.'));
    root.appendChild(h('table', { style: 'margin:10px 0;max-width:420px' },
      h('thead', null, h('tr', null, h('th', null, 'Area'), h('th', null, 'Cards'))),
      h('tbody', null, C.topicSummary(db, p.id).areas.map((d) => h('tr', null, h('td', null, d.name), h('td', null, String(d.count)))))));

    const prefs = C.getTrackPrefs(db, p.id);
    const prefBox = (key, label) => h('div', null, h('label', null, h('input', { type: 'checkbox', checked: !!prefs[key], onchange: (e) => { C.setTrackPref(db, p.id, key, e.target.checked); save(); } }), ' ' + label));
    root.appendChild(h('div', { class: 'card' },
      prefBox('shuffleQuestions', 'Shuffle card order'),
      prefBox('shuffleOptions', 'Shuffle multiple-choice answers ("all of the above" style options keep their order)'),
      prefBox('pauseAllowed', 'Allow pause in mock interviews'),
      prefBox('showStudyTimer', 'Show a timer in study mode (counts up)')));
    const kmCount = C.keepMissing(db, p.id, { minMisses: prefs.keepMissingMinMisses }).length;
    root.appendChild(h('div', { class: 'row', style: 'margin-bottom:6px' },
      h('button', { id: 'mockBtn', class: 'primary', onclick: () => openMock(p) }, 'Mock interview'),
      C.isPeerTrack(p.id) ? h('button', { id: 'peerBtn', onclick: () => openPeer(p) }, 'Practice with a person') : null,
      h('button', { id: 'voiceBtn', onclick: () => openVoice(p) }, 'Voice practice'),
      h('button', { id: 'listenBtn', onclick: () => openListen(p) }, 'Listen'),
      h('button', { id: 'quickBtn', onclick: () => openQuickStudy(p) }, 'Quick study'),
      h('button', { id: 'topicBtn', disabled: !C.topicSummary(db, p.id).total, onclick: () => openTopicStudy(p) }, 'Study by topic'),
      h('button', { onclick: () => go({ name: 'history', trackId: p.id, setId: 'all' }) }, 'History and trends'),
      h('button', { disabled: !kmCount, onclick: () => go({ name: 'history', trackId: p.id, setId: 'all', focus: 'keep' }) }, 'Cards I keep missing (' + kmCount + ')'),
      h('button', { id: 'rotationBtn', onclick: () => go({ name: 'history', trackId: p.id, setId: 'all', focus: 'rotation' }) }, 'Cards I\'m keeping (' + C.keptCards(db, p.id).length + ')'),
      h('button', { id: 'trackReviewBtn', onclick: () => go({ name: 'review', trackId: p.id }) }, 'Night-before review'),
      h('button', { id: 'claudeBtn', onclick: () => openPromptPack(p) }, 'Practice with Claude (optional)')));

    const peerCard = peerFeedbackCard(p);
    if (peerCard) root.appendChild(peerCard);

    // where to practice next (weak-area targeting)
    const stats = C.areaStats(db, p.id);
    if (stats.length) {
      root.appendChild(h('h2', null, 'Where to practice next'));
      const card = h('div', { class: 'card', id: 'weakAreas' },
        h('div', { class: 'small muted', style: 'margin-bottom:6px' }, 'Based on your last 3 times with each card. Partly counts as missed. Areas you have not practiced yet are listed last.'));
      const tb = h('tbody');
      stats.forEach((a) => {
        const gotPct = a.practiced ? ((a.seen - a.misses) / a.seen) * 100 : null;
        tb.appendChild(h('tr', null, h('td', null, a.name), h('td', null, a.cards + ' cards'),
          h('td', { style: 'width:180px' }, a.practiced ? bar(gotPct) : h('span', { class: 'muted small' }, 'not practiced yet')),
          h('td', null, a.practiced ? pctText(gotPct) + ' got it' : ''),
          h('td', null, h('button', { 'data-area': a.id, onclick: () => practiceArea(p, a.id) }, 'Practice'))));
      });
      card.appendChild(h('table', null, tb));
      root.appendChild(card);
    }

    root.appendChild(h('h2', null, 'Interview sets'));
    const sets = C.setsForTrack(db, p.id);
    if (!sets.length) root.appendChild(h('p', { class: 'muted' }, 'No sets yet. Use Import to add an interview set file for this track.'));
    sets.forEach((s) => {
      const kinds = { mc: 0, recall: 0, walkthrough: 0 };
      s.questions.forEach((q) => { kinds[C.kindOf(q)]++; });
      root.appendChild(h('div', { class: 'card' },
        h('div', { class: 'row between' },
          h('div', null, h('strong', null, s.title), h('div', { class: 'small muted' }, s.questions.length + ' cards (' + kindsText(kinds) + ')' + (s.description ? ' - ' + s.description : ''))),
          h('div', { class: 'row' },
            h('button', { class: 'primary', onclick: () => start(p, s, 'study') }, 'Study'),
            h('button', { class: 'danger', onclick: async () => { if (await confirmBox('Delete set?', 'Delete "' + s.title + '"? Past results stay.', 'Delete', 'danger')) { C.deleteSet(db, p.id, s.id); save(); render(); } } }, 'Delete')))));
    });

    // 1.12.0: the pictures built into the app for this track (static starter content, see Core.imagesFor). Shown only when the track has some.
    const pics = C.imagesFor(window.SEED && window.SEED.images, p.id);
    if (pics.length) {
      root.appendChild(h('h2', { id: 'imagesHeading' }, 'Images'));
      const grid = h('div', { class: 'imgGrid', id: 'imageGrid' });
      pics.forEach((it) => grid.appendChild(imageTile(it)));
      root.appendChild(grid);
    }

    root.appendChild(h('h2', null, 'Past attempts'));
    const past = C.attemptsForTrack(db, p.id).filter((a) => a.status === 'finished');
    if (!past.length) root.appendChild(h('p', { class: 'muted' }, 'No finished attempts yet.'));
    else {
      const tb = h('tbody');
      past.forEach((a) => {
        const peerRun = C.isPeerAttempt(a);
        const s = C.summarize(peerRun ? C.peerViewAttempt(a) : a, p, allAreas());
        tb.appendChild(h('tr', null,
          h('td', null, dateText(a.startedAt)), h('td', null, a.setTitle), h('td', null, attemptLabel(a)),
          h('td', null, peerRun && C.peerBasis(a) === 'none' ? 'not rated' : pctText(s.percent) + ' got it (' + s.correctCount + '/' + s.total + ')' + (s.partlyCount ? ', ' + s.partlyCount + ' partly' : '') + (peerRun && C.peerBasis(a) === 'friend' ? ' (your friend\'s ratings)' : '')),
          h('td', null, h('button', { onclick: () => go({ name: 'results', attemptId: a.id }) }, 'View'),
            ' ', h('button', { class: 'danger', onclick: async () => { if (await confirmBox('Delete this result?', 'It will be removed from history.', 'Delete', 'danger')) { C.deleteAttempt(db, a.id); dropRun(a.id); save(); render(); } } }, 'Delete'))));
      });
      root.appendChild(h('table', null, h('thead', null, h('tr', null, ['Date', 'Set', 'Type', 'Result', ''].map((x) => h('th', null, x)))), tb));
    }
    root.appendChild(h('div', { style: 'margin-top:24px' },
      h('button', { class: 'danger', onclick: async () => { if (await confirmBox('Remove track?', 'This deletes the track, its sets, its attempts and its logged Claude sessions. Your stories and answers are kept.', 'Remove everything', 'danger')) { const gone = Object.keys(db.attempts).filter((k) => db.attempts[k].trackId === p.id); C.deleteTrack(db, p.id); gone.forEach(dropRun); save(); go({ name: 'home' }); } } }, 'Remove this track')));
    return root;
  };

  function practiceArea(p, areaId) {
    const set = C.buildTopicSet(db, p.id, { area: areaId, count: 10, weakestFirst: true });
    if (!set.questions.length) return toast('No cards in that area.');
    start(p, set, 'study', { kind: 'topic', shuffleQuestions: false });
  }

  // Quick study: 5, 10 or 20 cards. Missed first, then unseen, then got-it. Study mode; not in the trend.
  function openQuickStudy(p) {
    let size = QL.cleanQuickSize(getSettings().quickSize);
    const info = h('div');
    const row = h('div', { class: 'row', id: 'quickSizeRow' });
    const refresh = () => {
      row.querySelectorAll('button').forEach((b) => { const on = Number(b.getAttribute('data-size')) === size; b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.className = on ? 'primary' : ''; });
      const q = QL.quickStudy(C, db, p.id, { size });
      info.replaceChildren(q
        ? h('p', { id: 'quickInfo' }, 'A short study run of ' + q.set.questions.length + ' cards: ' + QL.quickSummary(q.counts) + '.')
        : h('p', { class: 'muted', id: 'quickInfo' }, 'No cards yet. Import an interview set first.'));
    };
    QL.QUICK_SIZES.forEach((n) => row.appendChild(h('button', { 'data-size': String(n), onclick: () => { size = n; setSettings({ quickSize: n }); refresh(); } }, String(n))));
    refresh();
    const body = h('div', null, h('div', { class: 'row' }, h('span', null, 'How many cards'), row), info,
      h('p', { class: 'small muted' }, 'Cards you missed (or got only partly) come first, then ones you have not seen, then ones you got right. Only finished attempts count. These runs are left out of your trend.'));
    modal('Quick study', body, [{ label: 'Cancel', value: null }, { label: 'Start', value: 'go', kind: 'primary' }]).then((v) => {
      if (v !== 'go') return;
      const q = QL.quickStudy(C, db, p.id, { size });
      if (!q) return toast('No cards yet. Import an interview set first.');
      start(p, q.set, 'study', { kind: 'quick', shuffleQuestions: false });
    });
  }

  // Study by topic: pick an area, topic and type (and optionally one set), then study those cards.
  function openTopicStudy(p) {
    let setId = 'all';
    const setSel = h('select', { 'aria-label': 'Set' }, h('option', { value: 'all' }, 'All sets'),
      C.setsForTrack(db, p.id).map((s) => h('option', { value: s.id }, s.title)));
    const areaSel = h('select', { 'aria-label': 'Area' });
    const topicSel = h('select', { 'aria-label': 'Topic' });
    const kindSel = h('select', { 'aria-label': 'Type' }, h('option', { value: 'all' }, 'All types'),
      C.KINDS.map((k) => h('option', { value: k }, KIND_LABEL[k])));
    const countIn = h('input', { type: 'number', min: '1', value: '10', 'aria-label': 'How many cards', style: 'width:80px' });
    const weakest = h('input', { type: 'checkbox', checked: true });
    const info = h('p', { class: 'muted small' });
    let sum = C.topicSummary(db, p.id);
    const matching = () => C.buildTopicSet(db, p.id, { setId, area: areaSel.value, topic: topicSel.value, kind: kindSel.value }).questions.length;
    const refresh = () => {
      setId = setSel.value;
      sum = C.topicSummary(db, p.id, setId);
      const ar = areaSel.value || 'all';
      areaSel.replaceChildren(h('option', { value: 'all' }, 'All areas (' + sum.total + ')'), ...sum.areas.filter((d) => d.count).map((d) => h('option', { value: d.id }, d.name + ' (' + d.count + ')')));
      areaSel.value = Array.from(areaSel.options).some((o) => o.value === ar) ? ar : 'all';
      const topics = sum.topics.filter((t) => areaSel.value === 'all' || t.areas[areaSel.value]);
      const prev = topicSel.value;
      topicSel.replaceChildren(h('option', { value: 'all' }, 'All topics'), ...topics.map((t) => h('option', { value: t.key }, t.topic + ' (' + (areaSel.value === 'all' ? t.count : t.areas[areaSel.value]) + ')')));
      topicSel.value = Array.from(topicSel.options).some((o) => o.value === prev) ? prev : 'all';
      const n = matching();
      countIn.max = String(n);
      if (Number(countIn.value) > n) countIn.value = String(n);
      info.textContent = n + ' card' + (n === 1 ? '' : 's') + ' match. Study mode shows the answer after each card.';
    };
    [setSel, areaSel, topicSel, kindSel].forEach((s) => s.addEventListener('change', refresh));
    refresh();
    const body = h('div', null,
      h('div', { class: 'row' }, h('label', null, 'Set ', setSel)), h('div', { class: 'row' }, h('label', null, 'Area ', areaSel)), h('div', { class: 'row' }, h('label', null, 'Topic ', topicSel)),
      h('div', { class: 'row' }, h('label', null, 'Type ', kindSel)), h('div', { class: 'row' }, h('label', null, 'How many ', countIn)),
      h('div', null, h('label', null, weakest, ' Weakest first (most recently missed first, never-asked cards last). Unchecked: use my shuffle setting.')),
      info);
    modal('Study by topic', body, [{ label: 'Cancel', value: null }, { label: 'Start study mode', value: 'go', kind: 'primary' }]).then((v) => {
      if (v !== 'go') return;
      if (!matching()) return toast('No cards match.');
      const set = C.buildTopicSet(db, p.id, { setId, area: areaSel.value, topic: topicSel.value, kind: kindSel.value, count: countIn.value, weakestFirst: weakest.checked });
      const extra = { kind: 'topic' };
      if (weakest.checked) extra.shuffleQuestions = false;
      start(p, set, 'study', extra);
    });
  }

  // Mock interview: random cards, optional countdown, no feedback on multiple choice until the end.
  function openMock(p) {
    const st = getSettings();
    const kindsNow = Array.isArray(st.mockKinds) && st.mockKinds.length ? st.mockKinds.filter((k) => C.KINDS.indexOf(k) >= 0) : ['recall', 'walkthrough'];
    const formatNow = C.MOCK_FORMATS.some((f) => f.id === st.mockFormat) ? st.mockFormat : 'full';
    const formatSel = h('select', { 'aria-label': 'Format', id: 'mockFormat' }, C.MOCK_FORMATS.map((f) => h('option', { value: f.id }, f.name)));
    formatSel.value = formatNow;
    const countSel = h('select', { 'aria-label': 'Number of cards', id: 'mockCount' }, [5, 8, 10, 15].map((n) => h('option', { value: String(n) }, String(n))));
    countSel.value = String([5, 8, 10, 15].indexOf(Number(st.mockCount)) >= 0 ? st.mockCount : 8);
    const secSel = h('select', { 'aria-label': 'Timer', id: 'mockTimer' }, [[0, 'No timer'], [60, '1 minute per card'], [120, '2 minutes per card'], [180, '3 minutes per card']].map(([v, t]) => h('option', { value: String(v) }, t)));
    secSel.value = String([0, 60, 120, 180].indexOf(Number(st.mockSeconds)) >= 0 ? st.mockSeconds : 0);
    const kindBoxes = C.KINDS.map((k) => ({ k, box: h('input', { type: 'checkbox', 'data-kind': k, checked: kindsNow.indexOf(k) >= 0 }) }));
    const areaSel = h('select', { 'aria-label': 'Area', id: 'mockArea' }, h('option', { value: 'all' }, 'All areas'), p.areas.map((d) => h('option', { value: d.id }, d.name)));
    const focus = h('input', { type: 'checkbox', id: 'mockFocus', checked: !!st.mockFocus });
    const gap = h('input', { type: 'checkbox', id: 'mockGap', checked: st.mockGap !== false });
    const salary = h('input', { type: 'checkbox', id: 'mockSalary', checked: formatNow === 'phone' });
    const info = h('p', { class: 'small muted', id: 'mockInfo' });
    const chosenKinds = () => kindBoxes.filter((x) => x.box.checked).map((x) => x.k);
    const cfg = () => ({ count: Number(countSel.value), format: formatSel.value, kinds: chosenKinds(), area: areaSel.value, focusWeak: focus.checked, includeGap: gap.checked, includeSalary: salary.checked });
    const STAGE_TEXT = [['opening', 'opening'], ['gap', 'about a gap'], ['salary', 'about salary'], ['behavioral', 'behavioral'], ['technical', 'technical'], ['closing', 'closing']];
    const refresh = () => {
      const f = formatSel.value;
      const screenOk = f === 'full' || f === 'phone' || f === 'random';
      gap.disabled = !screenOk; salary.disabled = !screenOk;
      if (!chosenKinds().length) { info.textContent = 'Pick at least one card type.'; return; }
      const plan = C.planMock(db, p.id, cfg());
      let text;
      if (!plan.total) text = 'No cards match these choices.';
      else if (f === 'random') text = plan.total + ' cards in random order (' + plan.available.all + ' match).';
      else text = 'Plan (' + plan.total + ' cards, in this order): ' + STAGE_TEXT.filter(([k]) => plan.counts[k]).map(([k, label]) => plan.counts[k] + ' ' + label).join(', ') + '.';
      info.textContent = text + (plan.notes.length ? ' ' + plan.notes.join(' ') : '');
    };
    formatSel.addEventListener('change', () => { salary.checked = formatSel.value === 'phone'; refresh(); });
    [countSel, areaSel, secSel, focus, gap, salary].forEach((x) => x.addEventListener('change', refresh));
    kindBoxes.forEach((x) => x.box.addEventListener('change', refresh));
    refresh();
    const body = h('div', null,
      h('p', { class: 'small muted', style: 'margin-top:0' }, 'Cards follow the order of a real interview. Answer out loud, reveal the answer, then rate yourself honestly. Multiple choice shows no feedback until the end.'),
      h('div', { class: 'row' }, h('label', null, 'Format ', formatSel)),
      h('div', { class: 'row' }, h('label', null, 'Cards ', countSel), h('label', null, 'Timer ', secSel)),
      h('div', { class: 'row' }, h('span', null, 'Technical card types:'), kindBoxes.map((x) => h('label', null, x.box, ' ' + KIND_LABEL[x.k]))),
      h('div', { class: 'row' }, h('label', null, 'Technical area ', areaSel)),
      h('div', null, h('label', null, focus, ' Focus on cards I have been missing (up to half of each stage)')),
      h('div', null, h('label', null, gap, ' Include questions about my gap and why I left')),
      h('div', null, h('label', null, salary, ' Include salary questions')),
      info,
      h('p', { class: 'small' }, h('button', { class: 'link', id: 'mockClaudeBtn', onclick: () => { document.querySelectorAll('.modal-back').forEach((m) => m.remove()); openPromptPack(p); } }, 'Or practice with Claude in a chat (optional)...')));
    modal('Mock interview', body, [{ label: 'Cancel', value: null }, { label: 'Start mock interview', value: 'go', kind: 'primary' }]).then((v) => {
      if (v !== 'go') return;
      const c = cfg();
      if (!c.kinds.length) return toast('Pick at least one card type.');
      const seconds = Number(secSel.value);
      setSettings({ mockCount: c.count, mockSeconds: seconds, mockKinds: c.kinds, mockFocus: c.focusWeak, mockFormat: c.format, mockGap: c.includeGap });
      const set = C.buildMockSet(db, p.id, c);
      if (!set) return toast('No cards match these choices.');
      start(p, set, 'mock', { kind: 'mock', shuffleQuestions: false, secondsPerQuestion: seconds });
    });
  }

  // Optional: a prompt to paste into a chat with Claude, and a place to keep the feedback. Nothing is sent by the app.
  function openPromptPack(p) {
    const st = getSettings();
    const countSel = h('select', { 'aria-label': 'Number of questions', id: 'packCount' }, [5, 8, 10, 15].map((n) => h('option', { value: String(n) }, String(n))));
    countSel.value = String([5, 8, 10, 15].indexOf(Number(st.packCount)) >= 0 ? st.packCount : 8);
    const incl = h('input', { type: 'checkbox', id: 'packStories', checked: !!st.packStories });
    const ta = h('textarea', { id: 'promptText', readOnly: true, 'aria-label': 'Prompt for Claude', style: 'min-height:200px' });
    const status = h('span', { class: 'small muted', id: 'copyStatus' });
    const refresh = () => { ta.value = C.buildPromptPack(db, p.id, { count: Number(countSel.value), includeStories: incl.checked, includeGap: getSettings().mockGap !== false }); status.textContent = ''; setSettings({ packCount: Number(countSel.value), packStories: incl.checked }); };
    countSel.addEventListener('change', refresh);
    incl.addEventListener('change', refresh);
    refresh();
    const fb = h('textarea', { id: 'feedbackText', placeholder: 'Paste the feedback summary from Claude here.', 'aria-label': 'Feedback from Claude', style: 'min-height:110px' });
    const logBtn = h('button', { id: 'logFeedbackBtn', onclick: () => {
      const r = C.addSession(db, { trackId: p.id, feedback: fb.value }, Date.now());
      if (!r.ok) return toast(r.errors[0]);
      saveNow();
      fb.value = '';
      toast('Saved to your history for ' + p.name + '.');
    } }, 'Save feedback to my history');
    const body = h('div', null,
      h('p', { class: 'small muted', style: 'margin-top:0' }, 'Optional. This app works fully without it. Nothing is sent anywhere: you copy the text and paste it into a chat with Claude yourself (that needs an internet connection and Claude).'),
      h('div', { class: 'row' }, h('label', null, 'Questions to start with ', countSel), h('label', null, incl, ' Include my story titles and themes (not the story text)')),
      ta,
      h('div', { class: 'row', style: 'margin:8px 0' }, h('button', { class: 'primary', id: 'copyPackBtn', onclick: async () => { const ok = await copyText(ta.value); status.textContent = ok ? 'Copied. Paste it into a chat with Claude.' : 'Could not copy automatically. Select the text and copy it.'; if (!ok) { ta.focus(); ta.select(); } } }, 'Copy prompt'), status),
      h('h3', null, 'When you are done'),
      h('p', { class: 'small muted' }, 'Paste the feedback summary here to keep it with this track. The app stores it as a note and does not read it.'),
      fb, h('div', { class: 'row', style: 'margin-top:8px' }, logBtn));
    modal('Practice with Claude (optional)', body, [{ label: 'Close', value: true }]);
  }


  function start(track, set, mode, extra) {
    set = C.withNudges(db, track.id, set); // cards copied from past runs ("Cards I keep missing", "Practice the cards I missed or got partly") get the library's written nudge (1.4.0)
    const pr = C.getTrackPrefs(db, track.id);
    const opts = Object.assign({ track, set, mode, now: Date.now(), pauseAllowed: !!pr.pauseAllowed, showTimer: !!pr.showStudyTimer, shuffleQuestions: !!pr.shuffleQuestions, shuffleOptions: !!pr.shuffleOptions }, extra || {});
    try { attempt = extra && extra.voice ? C.createVoiceAttempt(opts) : C.createAttempt(opts); } catch (e) { return toast(e.message); }
    C.saveAttempt(db, attempt);
    save();
    pushPrev(view);
    view = { name: 'take' };
    render();
    startTimer();
  }

  // ---------- timer ----------
  function startTimer() {
    stopTimer();
    timerHandle = setInterval(onTick, 500);
  }
  function stopTimer() {
    if (timerHandle) clearInterval(timerHandle);
    timerHandle = null;
  }
  let lastSaved = 0;
  function onTick() {
    if (!attempt || attempt.status !== 'in-progress') return stopTimer();
    const now = Date.now();
    if (C.isExpired(attempt, now)) return finish(true);
    updateTimer();
    updateStopwatch();
    if (now - lastSaved > 5000) { C.tick(attempt, now); C.saveAttempt(db, attempt); save(); lastSaved = now; }
  }
  function updateTimer() {
    const el = $('timerText');
    if (!el || !attempt) return;
    const now = Date.now();
    if (attempt.limitMs != null) {
      const rem = C.remainingMs(attempt, now);
      el.textContent = C.formatDuration(rem);
      el.classList.toggle('low', rem < 60000);
    } else if (attempt.showTimer) el.textContent = C.formatDuration(C.activeMs(attempt, now));
  }

  // ---------- stopwatch (say-it and walkthrough cards): practice staying inside a spoken length ----------
  let sw = { qid: null, elapsed: 0, running: false, since: 0 };
  function swSync(qid) { if (sw.qid !== qid) sw = { qid, elapsed: 0, running: false, since: 0 }; }
  function swMs() { return sw.elapsed + (sw.running ? Date.now() - sw.since : 0); }
  function swStop() { if (sw.running) { sw.elapsed = swMs(); sw.running = false; } }
  function swToggle(q) { swSync(q.id); if (sw.running) swStop(); else { sw.since = Date.now(); sw.running = true; } render(true); }
  function swReset(q) { sw = { qid: q.id, elapsed: 0, running: false, since: 0 }; render(true); }
  const swTarget = (q) => (Array.isArray(q.targetSeconds) ? q.targetSeconds : [60, 90]);
  function swClass(q, ms) { const s = ms / 1000; const t = swTarget(q); return s < t[0] ? '' : s <= t[1] ? 'ok' : 'over'; }
  function updateStopwatch() {
    const el = $('swText');
    if (!el || !attempt) return;
    const q = C.currentQuestion(attempt);
    if (sw.qid !== q.id) return;
    el.textContent = C.formatDuration(swMs());
    el.className = 'swtime ' + swClass(q, swMs());
  }
  function stopwatchBlock(q) {
    swSync(q.id);
    const t = swTarget(q);
    return h('div', { class: 'stopwatch', id: 'stopwatch' },
      h('span', { id: 'swText', class: 'swtime ' + swClass(q, swMs()), 'aria-label': 'stopwatch' }, C.formatDuration(swMs())),
      h('button', { id: 'swBtn', onclick: () => swToggle(q) }, (sw.running ? 'Stop' : 'Start stopwatch') + kbd(' (S)')),
      h('button', { id: 'swReset', disabled: !sw.elapsed && !sw.running, onclick: () => swReset(q) }, 'Reset'),
      h('span', { class: 'small muted' }, 'Aim for ' + t[0] + ' to ' + t[1] + ' seconds.'));
  }

  // ---------- taking ----------
  function suggestText(a, q) {
    const list = C.checklistOf(q);
    if (!list.length) return '';
    const n = ((a.ticks && a.ticks[q.id]) || []).length;
    return 'You ticked ' + n + ' of ' + list.length + '. That suggests: ' + C.RATING_LABEL[C.suggestedRating(a, q)] + '. You decide.';
  }
  function updateSuggestion(q) { const el = $('suggest'); if (el && attempt) el.textContent = suggestText(attempt, q); }

  function followUpBlock(q) {
    if (!Array.isArray(q.followUps) || !q.followUps.length) return null;
    return h('div', { class: 'followups', id: 'followUps' }, h('h4', { style: 'margin:12px 0 4px' }, 'A real interviewer might ask next:'),
      q.followUps.map((f) => h('details', null, h('summary', null, f.text),
        f.keyPoints && f.keyPoints.length ? h('ul', { class: 'small' }, f.keyPoints.map((k) => h('li', null, k))) : h('div', { class: 'small muted' }, 'Say your answer out loud, then check it against the topic.'))));
  }

  // An answer's text with the "This interview" details filled in (display only; the saved answer is never changed). Filled values and blanks that are
  // still empty are highlighted; values go in as plain text, never as HTML.
  function filledNodes(text) {
    return C.fillParts(text, db.interview).map((x) => (x.kind === 'text' ? x.text : h('span', { class: x.kind === 'filled' ? 'fill' : 'blank' }, x.text)));
  }

  // The person's own prepared answer (from My answers) for cards that point to one, such as "Tell me about yourself".
  function prepBlock(q) {
    if (!q.answerRef) return null;
    const entry = C.answersList(db).find((x) => x.id === q.answerRef);
    const text = entry ? entry.text.trim() : '';
    const box = h('div', { class: 'prepanswer', id: 'prepAnswer' }, h('h4', { style: 'margin:12px 0 4px' }, 'Your prepared answer' + (entry ? ': ' + entry.title : '')));
    if (text) box.appendChild(h('div', { class: 'explain', style: 'white-space:pre-wrap' }, ...filledNodes(text)));
    else {
      box.appendChild(h('p', { class: 'small' }, 'You have not written this one yet. Write it in My answers before the interview.'));
      box.appendChild(h('button', { id: 'openAnswersBtn', onclick: () => go({ name: 'answers' }) }, 'Open my answers'));
    }
    return box;
  }

  // One story in a list of fits: title and themes on the summary line; tap for the 60-second version. withPickButtons adds Make my pick / Use as backup / Clear.
  function storyChoiceRow(q, c, withPickButtons, num) {
    const st = c.story;
    const text = st.short.trim() ? st.short : [st.situation, st.task, st.action, st.result].filter((t) => t.trim()).join('\n\n');
    const label = st.short.trim() ? C.spokenLabel(st.short) : '';
    const home = C.cardHome(attempt, q);
    const act = (fn) => () => { fn(); showAllFor = ''; save(); render(true); startTimerKeep(); }; // after a change the list folds back to the pick (and backup)
    const buttons = [];
    if (withPickButtons) {
      if (c.role === 'pick') buttons.push(h('button', { 'data-act': 'clear-pick', onclick: act(() => C.clearPick(db, home.trackId, home.setId, home.qid, 'story')) }, 'Clear my pick'));
      else {
        buttons.push(h('button', { 'data-act': 'make-pick', onclick: act(() => C.setPick(db, home.trackId, home.setId, home.qid, 'story', st.id)) }, 'Make this my pick'));
        if (c.role === 'backup') buttons.push(h('button', { 'data-act': 'clear-backup', onclick: act(() => C.clearPick(db, home.trackId, home.setId, home.qid, 'backup')) }, 'Clear backup'));
        else if (C.getPick(db, home.trackId, home.setId, home.qid)) buttons.push(h('button', { 'data-act': 'make-backup', onclick: act(() => C.setPick(db, home.trackId, home.setId, home.qid, 'backup', st.id)) }, 'Use as backup'));
      }
    }
    // Already your pick for another question? (only on rows that are not this question's own pick)
    const also = c.role === 'pick' ? [] : C.pickedFor(db, st.id, home);
    const alsoLine = also.length ? h('span', { class: 'also small muted', 'data-also': st.id }, 'Also your pick for: ' + also.map((x) => x.label).join(', ')) : null;
    return h('details', { class: 'story-choice', 'data-story': st.id, 'data-role': c.role },
      h('summary', null, num ? h('span', { class: 'rownum' }, num + '. ') : null,
        c.role === 'pick' ? h('span', { class: 'pill good' }, 'My pick') : null, c.role === 'backup' ? h('span', { class: 'pill' }, 'Backup') : null,
        (c.role ? ' ' : '') + st.title, ...c.shared.map((t) => h('span', { class: 'pill theme' }, themeName(t))),
        alsoLine),
      h('div', { class: 'explain' }, label ? h('div', { class: 'small muted' }, '60-second version, ' + label) : null, text || '(This story has no text yet.)'),
      buttons.length ? h('div', { class: 'row', style: 'margin-top:6px' }, buttons) : null);
  }

  // The numbered list of stories for a question: a caption, the rows (1, 2, 3 in rank order), and "Showing 3 of N" with Show all when there are more.
  // foldToPick (the Hint): when the question has a pick or a backup, show only those, with "Show other fits" for the rest (so there is nothing to choose between). No pick: unchanged.
  // The number is the order, not a score. `idPrefix` keeps ids unique when two lists could be on screen.
  function storyList(q, withPickButtons, idPrefix, foldToPick) {
    const home = C.cardHome(attempt, q);
    const all = C.storyChoices(db, home.trackId, home.setId, home.qid, q.themes, Infinity);
    const key = attempt.id + ':' + q.id;
    const expanded = showAllFor === key;
    const picked = all.filter((x) => x.role);
    const fold = !!foldToPick && picked.length > 0;
    const base = fold ? picked : all.slice(0, STORY_ROWS_SHOWN);
    const shown = expanded ? all : base;
    const out = [];
    out.push(h('div', { class: 'small muted storycaption', id: idPrefix + 'Caption' }, fold && !expanded ? 'Your pick first, then your backup.' : (all.some((x) => x.role) ? 'Your pick first, then your backup, then best fits.' : 'Best fit first.')));
    shown.forEach((x, i) => out.push(storyChoiceRow(q, x, withPickButtons, i + 1)));
    if (all.length > base.length) {
      out.push(h('div', { class: 'row storycount', style: 'margin-top:6px' },
        h('span', { class: 'small muted', id: idPrefix + 'Count' }, expanded ? 'Showing all ' + all.length + ' stories.' : 'Showing ' + shown.length + ' of ' + all.length + ' stories.'),
        h('button', { id: idPrefix + 'More', 'aria-expanded': expanded ? 'true' : 'false', onclick: () => { showAllFor = expanded ? '' : key; render(true); startTimerKeep(); } }, fold ? (expanded ? 'Hide other fits' : 'Show other fits') : (expanded ? 'Show fewer' : 'Show all'))));
    }
    return out;
  }

  function noStoryBlock(q, id) {
    const box = h('div', { id }, h('p', { class: 'small' }, ML.needsImport(C, db) ? 'Your stories are not on this phone yet. Restore your backup file (Import) to bring them over.' : 'You have no story tagged with these themes yet. Write one in your story bank before the interview.'),
      h('button', { id: 'openStoriesBtn', onclick: () => go({ name: 'stories' }) }, 'Open my story bank'));
    return box;
  }

  function storyBlock(q) {
    if (!Array.isArray(q.themes) || !q.themes.length) return null;
    const home = C.cardHome(attempt, q);
    const has = C.storyChoices(db, home.trackId, home.setId, home.qid, q.themes, 1).length > 0;
    const box = h('div', { class: 'storymatch', id: 'storyMatch' }, h('h4', { style: 'margin:12px 0 4px' }, 'Stories that fit this question'),
      h('div', { class: 'small muted' }, 'Themes: ' + q.themes.map(themeName).join(', ')));
    if (!has) box.appendChild(noStoryBlock(q, 'noStoryHere'));
    else storyList(q, true, 'story').forEach((n) => box.appendChild(n));
    return box;
  }

  // Before the answer is revealed: a tap-to-show hint. Story cards (they have themes): which story to tell (titles and themes only; tap one for its 60-second version).
  // The opening, screening and closing cards without a story get a two-step hint instead: how to start, then "More help" (see hintStepsBlock).
  function hintBlock(q) {
    if (!Array.isArray(q.themes) || !q.themes.length) return hintStepsBlock(q);
    const hk = attempt.id + ':' + q.id;
    const open = hintFor === hk;
    const box = h('div', { class: 'hintbox', id: 'hintBox' },
      h('button', { id: 'hintBtn', 'aria-expanded': open ? 'true' : 'false', onclick: () => { hintFor = open ? '' : hk; render(true); startTimerKeep(); } }, (open ? 'Hide hint' : 'Hint: which story?') + kbd(' (H)')));
    if (open) {
      const home = C.cardHome(attempt, q);
      const has = C.storyChoices(db, home.trackId, home.setId, home.qid, q.themes, 1).length > 0;
      box.appendChild(h('div', { class: 'small muted', style: 'margin-top:6px' }, 'Themes: ' + q.themes.map(themeName).join(', ')));
      if (!has) box.appendChild(noStoryBlock(q, 'noStoryHint'));
      else storyList(q, true, 'hint', true).forEach((n) => box.appendChild(n));
    }
    return box;
  }

  // Two steps, never saved and never scored. Step 1 is the start line of your written answer (or its first sentence), or the card's written nudge,
  // or (a card with no nudge) its first key point or first step; "More help" adds your short summary, or the card's key points (a numbered list of
  // steps for a walkthrough card) when none is written.
  function hintStepsBlock(q) {
    const hf = C.hintFor(db, q);
    if (!hf) return null;
    const hk = attempt.id + ':' + q.id;
    const open = hintFor === hk;
    const box = h('div', { class: 'hintbox', id: 'hintBox' },
      h('button', { id: 'hintBtn', 'aria-expanded': open ? 'true' : 'false', onclick: () => { hintFor = open ? '' : hk; hintLevel = 1; render(true); startTimerKeep(); } }, (open ? 'Hide hint' : 'Hint: how do I start?') + kbd(' (H)')));
    if (!open) return box;
    const more = hintLevel >= 2;
    box.appendChild(h('div', { class: 'small muted', style: 'margin-top:6px' }, hf.step1From === 'nudge' ? 'To get started:' : hf.step1From === 'keypoint' ? (hf.walk ? 'First step:' : 'First thing to cover:') : 'Start with:'));
    if (hf.step1) box.appendChild(h('div', { id: 'hintStep1', style: 'white-space:pre-wrap' }, hf.step1));
    if (hf.state === 'empty') {
      const noBackup = ML.needsImport(C, db);
      box.appendChild(h('p', { class: 'small', id: 'hintEmpty', style: 'margin:6px 0' }, noBackup ? 'Your answers are not on this phone yet. Restore your backup file (Import) to bring them over.' : 'You have not written this answer yet. Write it in My answers before the interview.'));
      box.appendChild(h('button', { id: 'hintAnswersBtn', onclick: () => go({ name: 'answers' }) }, 'Open my answers'));
    }
    if (!more) {
      box.appendChild(h('div', { style: 'margin-top:8px' }, h('button', { id: 'hintMoreBtn', onclick: () => { hintLevel = 2; render(true); startTimerKeep(); } }, 'More help')));
    } else if (hf.step2) {
      box.appendChild(h('div', { class: 'small muted', style: 'margin-top:8px' }, 'In short:'));
      box.appendChild(h('div', { id: 'hintStep2', style: 'white-space:pre-wrap' }, hf.step2));
    } else if (hf.points.length) {
      box.appendChild(h('div', { class: 'small muted', style: 'margin-top:8px' }, hf.walk ? 'Cover these steps, in order:' : 'Cover these points:'));
      box.appendChild(h(hf.walk ? 'ol' : 'ul', { id: 'hintStep2', style: 'margin:4px 0 0 ' + (hf.walk ? 22 : 18) + 'px;padding:0' }, ...hf.points.map((x) => h('li', null, x))));
    }
    return box;
  }

  VIEWS.take = function renderTake() {
    const a = attempt;
    if (C.isPeerAttempt(a)) return peerTake();
    const p = db.tracks[a.trackId];
    $('crumb').textContent = '/ ' + p.name + ' / ' + a.setTitle + ' (' + a.mode + ' mode)';
    const q = C.currentQuestion(a);
    if (hintFor && hintFor !== a.id + ':' + q.id) { hintFor = ''; hintLevel = 1; } // the hint belongs to one visit to one card
    if (showAllFor && showAllFor !== a.id + ':' + q.id) showAllFor = ''; // so does "Show all"
    const kind = C.kindOf(q);
    const checked = !!a.checked[q.id];
    const sel = a.answers[q.id] || [];
    const voiceOn = C.isVoiceAttempt(a) && kind !== 'mc';
    vzSync(q); // a new card on screen stops whatever the old one was doing (voice, read aloud)
    const c = C.progressCounts(a);
    const paused = !a.clock.running;
    const root = h('div');

    const head = h('div', { class: 'take-head' },
      (a.limitMs != null || a.showTimer) ? h('span', { id: 'timerText', class: 'timer', 'aria-label': 'time' }, '') : null,
      h('span', { class: 'muted' }, 'Card ' + (a.currentIndex + 1) + ' of ' + c.total),
      h('span', { class: 'pill' }, c.answered + ' answered'),
      h('span', { class: 'pill ' + (c.unanswered ? 'warn' : 'good') }, c.unanswered + ' unanswered'),
      h('span', { class: 'pill' }, c.flagged + ' flagged'),
      h('span', { style: 'flex:1' }),
      a.pauseAllowed ? h('button', { onclick: doPause }, 'Pause' + kbd(' (P)')) : null,
      h('button', { class: 'primary', onclick: () => finishFlow() }, 'Finish'));
    root.appendChild(head);

    const left = h('div', { class: 'card' });
    left.appendChild(h('div', { class: 'row small muted' }, kindPill(kind), C.isKept(db, a, q) ? h('span', { class: 'pill good', id: 'keptPill' }, 'In rotation') : null, C.phaseOf(q) !== 'technical' ? h('span', { class: 'pill', id: 'stagePill' }, C.PHASE_LABEL[C.phaseOf(q)]) : null, h('span', null, areaName(p, q.area)), q.topic && q.topic !== areaName(p, q.area) ? h('span', null, '/ ' + q.topic) : null));
    left.appendChild(questionBlock(a, q, kind, checked));

    if (kind === 'mc') {
      const n = q.selectCount || q.correct.length;
      if (n > 1) left.appendChild(h('div', { class: 'note' }, 'Select ' + n + ' answers.'));
      q.options.forEach((o, i) => {
        let cls = 'opt';
        if (sel.includes(o.id)) cls += ' sel';
        if (checked) {
          if (q.correct.includes(o.id)) cls = 'opt good';
          else if (sel.includes(o.id)) cls = 'opt bad';
        }
        left.appendChild(h('button', { class: cls, disabled: checked, 'aria-pressed': sel.includes(o.id) ? 'true' : 'false', onclick: () => pick(q, o.id) },
          h('span', { class: 'key' }, C.optionLabel(i) + '.'), h('span', null, o.text)));
      });
      if (checked) {
        const g = C.gradeQuestion(q, sel);
        left.appendChild(h('div', { class: 'note', style: g.correct ? 'background:var(--good-bg);color:var(--good)' : 'background:var(--bad-bg);color:var(--bad)' },
          g.correct ? 'Correct.' : 'Incorrect. Correct answer: ' + C.correctLabels(q).join(', ') + '.'));
        left.appendChild(explainBlock(q, ansKey(a, q)));
      }
    } else if (!checked && voiceOn) {
      left.appendChild(voicePanel(q));
      const hbv = hintBlock(q); if (hbv) left.appendChild(hbv);
    } else if (!checked) {
      left.appendChild(stopwatchBlock(q));
      left.appendChild(h('div', { class: 'note soft' }, kind === 'walkthrough' ? 'Say your steps out loud, in order. Then reveal the checklist.' : 'Say your answer out loud first. Then reveal the model answer.'));
      left.appendChild(h('button', { class: 'primary', id: 'revealBtn', onclick: () => reveal(q) }, (kind === 'walkthrough' ? 'Reveal checklist' : 'Reveal answer') + kbd(' (Enter)')));
      const hb = hintBlock(q); if (hb) left.appendChild(hb);
    } else {
      if (sw.qid === q.id && sw.elapsed) left.appendChild(h('div', { class: 'small muted', id: 'spoke' }, 'You spoke for ' + C.formatDuration(sw.elapsed) + ' (aim: ' + swTarget(q)[0] + ' to ' + swTarget(q)[1] + ' seconds).'));
      revealedBody(a, q, kind, left);
      const vr = voiceReveal(a, q); if (vr) left.appendChild(vr);
      const cur = sel[0];
      left.appendChild(h('div', { class: 'ratebox' }, h('div', { class: 'small muted' }, 'How did you do? Be honest: partly counts as missed in your review loop.'),
        h('div', { class: 'row', id: 'ratingRow' }, C.RATINGS.map((r, i) => h('button', { class: 'rate ' + r + (cur === r ? ' on' : ''), 'data-rating': r, 'aria-pressed': cur === r ? 'true' : 'false', onclick: () => rate(q, r) }, (i + 1) + '. ' + C.RATING_LABEL[r])))));
    }

    const nav = h('div', { class: 'row takenav', style: 'margin-top:14px' },
      h('button', { disabled: a.currentIndex === 0, onclick: () => move(-1) }, 'Previous'),
      h('button', { disabled: a.currentIndex === c.total - 1, onclick: () => move(1) }, 'Next'),
      h('button', { onclick: () => { C.toggleFlag(a, q); persist(); render(true); startTimerKeep(); } }, a.flagged[q.id] ? 'Unflag' + kbd(' (F)') : 'Flag for review' + kbd(' (F)')),
      h('button', { id: 'keepBtn', 'aria-pressed': C.isKept(db, a, q) ? 'true' : 'false', onclick: () => { keepToggle(a, q); startTimerKeep(); } }, C.isKept(db, a, q) ? 'Kept in rotation: remove' + kbd(' (K)') : 'Keep in rotation' + kbd(' (K)')),
      kind === 'mc' && !checked ? h('button', { onclick: () => { C.clearAnswer(a, q); persist(); render(true); startTimerKeep(); } }, 'Clear answer') : null,
      kind !== 'mc' && sel.length ? h('button', { id: 'clearRatingBtn', onclick: () => { C.clearAnswer(a, q); persist(); render(true); startTimerKeep(); } }, 'Clear rating') : null,
      a.mode === 'study' && kind === 'mc' && !checked ? h('button', { class: 'primary', disabled: !sel.length, onclick: () => { C.checkQuestion(a, q); persist(); render(true); startTimerKeep(); } }, 'Check answer' + kbd(' (Enter)')) : null);
    left.appendChild(nav);

    const right = h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Cards'));
    const grid = h('div', { class: 'navgrid' });
    a.questions.forEach((qq, i) => {
      let cls = '';
      if (i === a.currentIndex) cls += ' cur';
      if (a.answers[qq.id] && a.answers[qq.id].length) cls += ' ans';
      if (a.flagged[qq.id]) cls += ' flg';
      grid.appendChild(h('button', { class: cls.trim(), 'aria-label': 'Go to card ' + (i + 1), onclick: () => jump(i) }, String(i + 1)));
    });
    right.appendChild(grid);
    right.appendChild(h('div', { class: 'small muted legend', style: 'margin-top:10px' }, 'Blue = answered or rated. Flag mark = flagged.'));
    if (!TOUCH) right.appendChild(h('div', { class: 'small muted', style: 'margin-top:8px' }, (kind === 'mc' ? 'Keys: A-H or 1-8 choose, Enter checks (study), ' : 'Keys: Enter reveals, 1 2 3 rate, S stopwatch, ' + ((Array.isArray(q.themes) && q.themes.length) || C.hintCardKind(q) ? 'H hint, ' : '')) + '← → move, F flag, K keep' + (a.pauseAllowed ? ', P pause' : '') + '.'));

    root.appendChild(h('div', { class: 'take' }, left, right));

    if (paused) {
      root.appendChild(h('div', { class: 'overlay', id: 'pauseOverlay' }, h('div', { class: 'card', style: 'text-align:center;min-width:300px' },
        h('h2', { style: 'margin-top:0' }, a.clock.pausedMs > 0 || a.pauseAllowed ? 'Paused' : 'Ready to continue'),
        h('p', { class: 'muted' }, 'The clock is stopped. Cards are hidden while paused.'),
        h('button', { class: 'primary', id: 'resumeBtn', onclick: doResume }, 'Continue'))));
      setTimeout(() => { const b = $('resumeBtn'); if (b) b.focus(); }, 0);
    }
    return root;
  };

  // The answer side of a revealed say-it or walkthrough card: the model answer, the tick-box checklist, your prepared answer, follow-ups and the stories that fit.
  // Used by the normal practice screen and by the friend's screen (Practice with a person), so both show exactly the same.
  // `part` is empty for everything, 'checklist' for the tick list only, 'reference' for the rest (the friend's screen puts the rating between the two).
  function revealedBody(a, q, kind, left, part) {
    const key = ansKey(a, q);
    const av = C.answerView(q, ansIsFull(key));
    const list = av.list;
    const ticks = (a.ticks && a.ticks[q.id]) || [];
    const listEl = list.length ? h('div', { class: 'checkbox-list', id: 'checklist' },
      h('h4', { style: 'margin:10px 0 4px' }, kind === 'walkthrough' ? 'Steps, in order. Tick the ones you named.' : 'Key points. Tick the ones you covered.'),
      h(kind === 'walkthrough' ? 'ol' : 'ul', { class: 'checklist' }, list.map((t, i) => h('li', null, h('label', null,
        h('input', { type: 'checkbox', 'data-i': String(i), checked: ticks.indexOf(i) >= 0, onchange: () => { C.toggleTick(a, q, i); persist(); updateSuggestion(q); } }), ' ' + t)))),
      h('div', { class: 'small muted', id: 'suggest' }, suggestText(a, q))) : null;
    const showList = part !== 'reference', showRef = part !== 'checklist';
    const ansEl = av.answer ? h('div', { class: 'explain', id: 'answerText' }, av.answer) : null;
    const tog = showRef && av.hasBrief ? fullAnswerButton(key, av.full) : null;
    const fullEl = showRef && av.fullList.length ? fullListBlock(kind, av.fullList) : null;
    if (kind === 'walkthrough') { if (showList && listEl) left.appendChild(listEl); if (showRef && ansEl) left.appendChild(ansEl); if (tog) left.appendChild(tog); if (fullEl) left.appendChild(fullEl); }
    else { if (showRef && ansEl) left.appendChild(ansEl); if (tog) left.appendChild(tog); if (showList && listEl) left.appendChild(listEl); if (fullEl) left.appendChild(fullEl); }
    if (!showRef) return;
    const pb = prepBlock(q); if (pb) left.appendChild(pb);
    const fu = followUpBlock(q); if (fu) left.appendChild(fu);
    const sb = storyBlock(q); if (sb) left.appendChild(sb);
  }

  // 1.10.0: short and full answers. A starter card with a short version shows it, and a button shows the full answer (and back); Settings, "Show the full answer first",
  // sets which one a card starts with on this computer. The ticked checklist is always the short one, so ticks and ratings mean the same in both views.
  const ansFull = {};
  const ansKey = (a, q) => 'a:' + ((a && a.id) || '') + ':' + q.id;
  const ansIsFull = (key) => (ansFull[key] === undefined ? getSettings().fullAnswers === true : ansFull[key]);
  function fullAnswerButton(key, isFull, label) {
    return h('button', { class: 'small fullToggle', id: 'fullToggle', 'aria-pressed': isFull ? 'true' : 'false', style: 'margin:8px 0', onclick: () => { ansFull[key] = !isFull; render(true); } },
      isFull ? (label ? 'Show short answers' : 'Show short answer') : (label ? 'Show full answers' : 'Show full answer'));
  }
  function fullListBlock(kind, items) {
    return h('div', { class: 'small', id: 'fullList' }, h('h4', { style: 'margin:10px 0 4px' }, kind === 'walkthrough' ? 'Full steps (to read, not ticked)' : 'Full key points (to read, not ticked)'),
      h(kind === 'walkthrough' ? 'ol' : 'ul', null, items.map((t) => h('li', null, t))));
  }

  // keep the interval running after a re-render (render does not stop it, so this is a no-op guard)
  function startTimerKeep() { if (!timerHandle && attempt && attempt.status === 'in-progress') startTimer(); }

  function explainBlock(q, key, noButton) {
    const box = h('div');
    const av = C.answerView(q, key ? ansIsFull(key) : false);
    if (av.explanation) box.appendChild(h('div', { class: 'explain' }, av.explanation));
    if (av.hasBrief && key && !noButton) box.appendChild(fullAnswerButton(key, av.full));
    if (q.optionNotes) {
      const items = [];
      q.options.forEach((o, oi) => {
        if (q.optionNotes[o.id]) items.push(h('li', null, h('strong', null, C.optionLabel(oi) + '. ' + (o.text.length > 60 ? o.text.slice(0, 60) + '...' : o.text) + ': '), q.optionNotes[o.id]));
      });
      if (items.length) box.appendChild(h('ul', { class: 'small' }, items));
    }
    return box;
  }

  function persist() { if (attempt) { C.tick(attempt, Date.now()); C.saveAttempt(db, attempt); save(); } }
  // "Keep in rotation": keeps or un-keeps the card without touching its rating.
  function keepToggle(a, q) {
    const r = C.toggleKept(db, a, q, Date.now());
    if (r === null) { toast('This card is not in your library any more (or was edited), so it cannot be kept.'); return; }
    toast(r ? 'Kept in rotation.' : 'Removed from rotation.');
    persist(); render(true);
  }
  function pick(q, id) {
    if (!attempt.clock.running) return;
    C.toggleOption(attempt, q, id);
    persist();
    render(true);
  }
  function reveal(q) {
    if (!attempt.clock.running) return;
    swSync(q.id);
    swStop();
    if (C.revealCard(attempt, q)) { persist(); render(true); startTimerKeep(); }
  }
  function rate(q, r) {
    if (!attempt.clock.running) return;
    if (C.rateCard(attempt, q, r)) { persist(); render(true); startTimerKeep(); }
  }
  function move(d) { if (!attempt.clock.running) return; C.goTo(attempt, attempt.currentIndex + d); persist(); render(); }
  function jump(i) { if (!attempt.clock.running) return; C.goTo(attempt, i); persist(); render(); }
  function doPause() { swStop(); vzStopAll(); if (C.pauseAttempt(attempt, Date.now())) { if (study) study.runPaused(); persist(); render(true); } }
  function doResume() { if (C.resumeAttempt(attempt, Date.now())) { if (study) study.runResumed(); persist(); render(true); startTimerKeep(); } }

  async function finishFlow() {
    if (!attempt.clock.running) return;
    swStop();
    const c = C.progressCounts(attempt);
    const body = C.isVoiceAttempt(attempt) ? voiceFinishBody(c) : h('div', null,
      h('p', null, 'You answered or rated ' + c.answered + ' of ' + c.total + ' cards.'),
      c.unanswered ? h('p', { class: 'note' }, c.unanswered + ' card(s) are unanswered and will count as missed.') : null,
      c.flagged ? h('p', { class: 'note' }, c.flagged + ' card(s) are flagged for review.') : null,
      h('p', null, attempt.mode === 'mock' ? 'You cannot change your answers after finishing.' : 'Finish and see your results?'));
    const ok = await modal('Finish attempt?', body, [{ label: 'Keep working', value: false }, { label: 'Finish and see results', value: true, kind: 'primary' }]);
    if (ok && attempt && attempt.status === 'in-progress') finish(false);
  }

  function finish(timedOut) {
    if (!attempt || attempt.status !== 'in-progress') return;
    stopTimer();
    swStop();
    vzStopAll();
    if (C.isVoiceAttempt(attempt)) {
      if (C.voiceIsEmpty(attempt)) { // nothing was practiced: nothing is saved
        const t = attempt.trackId;
        C.deleteAttempt(db, attempt.id);
        dropRun(attempt.id);
        attempt = null;
        saveNow();
        document.querySelectorAll('.modal-back').forEach((m) => m.remove());
        go({ name: 'track', trackId: t });
        toast('No card was practiced, so nothing was saved.');
        return;
      }
      C.voiceTrim(attempt); // cards that were never reached leave the run
    }
    if (C.isPeerAttempt(attempt)) C.peerComplete(attempt, Date.now()); else C.finishAttempt(attempt, Date.now(), timedOut);
    C.saveAttempt(db, attempt);
    saveNow();
    const id = attempt.id;
    attempt = null;
    document.querySelectorAll('.modal-back').forEach((m) => m.remove());
    view = { name: 'results', attemptId: id, filter: 'all', fresh: true }; // fresh: Back goes to the track page, not into the attempt
    render();
    if (timedOut) toast('Time is up. Your attempt was submitted.');
  }

  // ---------- voice practice and Listen (1.3.16) ----------
  // Voice practice: a normal study-mode run (kind "voice") on the usual practice screen, where the "say your answer out loud" part is a voice panel:
  // Start reads the question aloud, a short thinking gap follows (the quiet room is measured in it), then the answer is timed and, with "Record my answers" on, recorded
  // as a "take" until Stop (or until auto-finish hears the chosen wait of quiet: 5, 7, 10 or 15 seconds, 7 at first); the review lets the person play the take back, record again, or tap Done; then the card's
  // follow-up is read and answered (recorded too, as a take of its own: Stop, review, Done; or Skip the follow-up), then the usual reveal, the self-review tags and the self-rating. Without recording, Done ends the answer, as in 1.4.
  // Listen is a separate screen that stores nothing and uses no microphone.
  // The sound goes through voice.js (the device's own voices; the microphone reads the sound level and records the take) and rec.js (keeps the takes on this device only).
  // Nothing is transcribed, scored or sent anywhere.
  // Every question starts from a tap (an iPhone refuses speech that does not). The state here (vz, ls) is not saved: after a restart a card is simply "ready".
  const NO_VOICE = { supported: () => false, canClip: () => false, voices: () => [], onVoices: () => () => {}, speak: (t, o) => { if (o && o.onError) o.onError('unsupported'); return 0; }, cancel() {}, speaking: () => false, prime() {}, openMic: async () => ({ ok: false, reason: 'unsupported' }), micState: () => 'off', level: () => -1, closeMic() {}, wakeOn: async () => false, wakeOff() {}, canRecord: () => false, recStart: () => ({ ok: false, reason: 'unsupported' }), recStop: async () => ({ ok: false, reason: 'norecording' }), recActive: () => false, canPlay: () => false, play: () => false, pausePlay: () => false, resumePlay: () => false, stopPlay() {}, playerState: () => 'idle' };
  const V = window.VoiceKit ? window.VoiceKit.create(window) : NO_VOICE;
  const NO_REC = { init: async () => ({ ok: false, mode: 'memory' }), put: async () => ({ ok: false, removed: [] }), get: async () => null, removeRun: async () => 0, has: () => false, meta: () => null, list: () => [], totalBytes: () => 0, mode: () => 'memory', error: () => '', KEEP: 20 };
  const Rec = window.RecKit ? window.RecKit.create({ indexedDB: (() => { try { return window.indexedDB || null; } catch (e) { return null; } })() }) : NO_REC;
  Rec.init().then(() => { if (view && view.name === 'results') render(true); }); // the list of recordings is known a moment after the app starts
  const voiceCfg = () => C.cleanVoiceSettings(getSettings());
  const sayChunks = (text) => C.speechChunks(C.speakable(text));
  // Natural voices (1.6.0, natural.js): recorded voices A and B for the questions of the built-in cards. Where there is no clip (a card the person wrote, changed or imported, a Listen
  // text, a voice that is not loaded yet) the device voice reads, so nothing is ever left silent.
  const NO_NAT = { slots: () => [], available: () => false, info: () => null, state: () => 'none', ready: () => false, wanted: () => [], slotFor: () => '', has: () => false, clip: () => null, load: async () => false, ensure: async () => false, onChange: () => () => {}, statusText: () => 'The natural voices are not in this app. The device voice is used.' };
  const Nat = window.NaturalKit ? window.NaturalKit.create(window) : NO_NAT;
  Nat.ensure(voiceCfg().natural); // reads the chosen voice's file in the background (the phone fetches it once and keeps it); until it is ready the device voice is used
  // The voice to use: the saved one if it is still there, else the best English voice. `text` (what is about to be spoken) and `idx` (the card's place in the round, 0 for the
  // first) let a natural voice read it: the clip is found by the exact spoken text, and there is none for any other text.
  function voiceOpts(extra, text, idx) {
    const cfg = voiceCfg();
    const d = C.voiceDefault(V.voices(), cfg.voiceId);
    const o = { voiceId: d ? d.id : '', rate: cfg.rate };
    if (text != null) {
      const slot = Nat.slotFor(cfg.natural, idx);
      const c = slot ? Nat.clip(slot, C.speakable(text)) : null;
      if (c) o.clip = c;
    }
    return Object.assign(o, extra || {});
  }
  const cardIndex = (q) => (attempt && Array.isArray(attempt.questions) && q ? Math.max(0, attempt.questions.findIndex((x) => x.id === q.id)) : 0);
  const isVoiceRun = () => !!attempt && C.isVoiceAttempt(attempt);
  const MIC_TEXT = {
    opening: 'Waiting for the microphone. If you are asked, allow it. You can always tap Done yourself.',
    denied: 'The microphone is not allowed, so tap Done when you finish. (Allow it for this app in the device settings to use auto-finish.)',
    nomic: 'No microphone was found, so tap Done when you finish.',
    unsupported: 'This device cannot listen, so tap Done when you finish.',
    lost: 'The microphone stopped (the screen locked or another app took it), so tap Done when you finish.',
    error: 'The microphone could not start, so tap Done when you finish.'
  };

  function vzFresh() { return { qid: null, state: 'ready', mic: 'off', micJob: null, gapEndsAt: 0, gapStart: 0, cal: [], ceil: null, si: null, follow: null, blocked: '', lost: false, noRead: 0, holdUntil: 0, timer: null, showQ: '', rec: false, recWhy: '', takeStart: 0, takeMs: 0, take: '', again: false, f: false }; }
  let vz = vzFresh();
  let ls = null; // the Listen round: { set, i, state, ... } (not saved)

  // ----- recorded answers (1.5.0): rec.js keeps the audio on this device; the run itself only remembers that a card was recorded (voice.recorded) -----
  const recKey = (a, q) => String(a.id) + ':' + String(q.id);
  const recKeyF = (a, q) => recKey(a, q) + ':f'; // the follow-up answer of the same card (1.6.1): a recording of its own
  const vzTakeKey = (a, q) => (vz.f ? recKeyF(a, q) : recKey(a, q)); // the take that is being recorded or reviewed
  let playKey = ''; // the take that is playing or paused (one at a time, in the whole app)
  let recWarned = false;
  const vzClockMs = () => (vz.rec ? Date.now() - vz.takeStart : swMs());
  const vzRecOn = (cfg) => !!cfg.record && V.canRecord(); // recording is wanted and this device can do it
  const vzWantsMic = (cfg) => cfg.auto || vzRecOn(cfg);
  function syncPlay() {
    document.querySelectorAll('button[data-play]').forEach((b) => {
      const on = !!playKey && b.getAttribute('data-play') === playKey && V.playerState() === 'playing';
      b.textContent = on ? 'Pause' : (b.getAttribute('data-label') || 'Play');
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  function playStop() { playKey = ''; V.stopPlay(); syncPlay(); }
  // Play / Pause for one take. Playing starts it; Pause stops it where it is; Play again carries on. (No seeking.)
  function playToggle(key) {
    const st = V.playerState();
    if (playKey === key && st === 'playing') { V.pausePlay(); return syncPlay(); }
    if (playKey === key && st === 'paused') { V.resumePlay(); return syncPlay(); }
    playKey = key;
    V.stopPlay();
    syncPlay();
    Rec.get(key).then((r) => {
      if (playKey !== key) return;
      if (!r) { playKey = ''; toast('That recording is not on this device any more.'); return syncPlay(); }
      const gone = (msg) => { if (playKey === key) playKey = ''; if (msg) toast(msg); syncPlay(); };
      const started = V.play(r.bytes, r.mime, {
        onEnd: () => gone(''),
        onError: (code) => gone(code === 'blocked' ? 'The sound did not start. Tap Play again.' : 'This device could not play that recording.')
      });
      if (!started) return;
      syncPlay();
    }).catch(() => { if (playKey === key) playKey = ''; syncPlay(); });
  }
  function playBtn(key, id, label) {
    const on = playKey === key && V.playerState() === 'playing';
    return h('button', { id, class: 'playbtn', 'data-play': key, 'data-label': label || 'Play', 'aria-pressed': on ? 'true' : 'false', onclick: () => playToggle(key) }, on ? 'Pause' : (label || 'Play'));
  }
  // A run was deleted (Discard, Delete this result, Remove track, an empty run): its recordings go with it.
  function dropRun(id) { Rec.removeRun(id).then(() => { if (view && view.name === 'results') render(true); }).catch(() => {}); }

  function vzClearTimer() { if (vz.timer) { clearInterval(vz.timer); vz.timer = null; } }
  function vzStartTimer() { if (!vz.timer) vz.timer = setInterval(vzTick, 100); }
  function vzCloseMic() { V.closeMic(); if (vz.mic === 'ok' || vz.mic === 'lost' || vz.mic === 'opening') vz.mic = 'off'; }
  // Everything stops: voice, microphone, recording, play-back, screen lock request, timers. Used when leaving a run, pausing, finishing, or when the app is hidden.
  // A take that is being recorded is stopped and kept (see vzHarvest).
  function vzStopAll() {
    vzHarvest();
    V.cancel();
    playStop();
    vzClearTimer();
    lsStopAll();
    V.closeMic();
    V.wakeOff();
    vz = vzFresh();
  }
  // A new card on screen: whatever was happening for the old card stops (the microphone stays open for the round, except while recording: it is closed between cards).
  function vzSync(q) {
    if (vz.qid === q.id) return;
    const left = vz.qid !== null;
    vzHarvest();
    V.cancel();
    playStop();
    vzClearTimer();
    Object.assign(vz, { qid: q.id, state: 'ready', si: null, follow: null, blocked: '', lost: false, noRead: 0, holdUntil: 0, showQ: '', rec: false, recWhy: '', take: '', takeMs: 0, again: false, f: false, cal: [], ceil: null });
    if (left && vzRecOn(voiceCfg())) vzCloseMic();
  }
  const vzHere = (q) => isVoiceRun() && !!q && vz.qid === q.id && C.currentQuestion(attempt).id === q.id;

  // Asks for the microphone (from a tap). Returns a promise that ends when the answer is known.
  function vzOpenMic() {
    if (vz.mic === 'opening' && vz.micJob) return vz.micJob;
    vz.mic = 'opening';
    const job = V.openMic().then((r) => {
      vz.mic = r.ok ? 'ok' : (r.reason === 'closed' ? 'off' : r.reason);
      if (vz.micJob === job) vz.micJob = null;
      if (r.reason !== 'closed' && isVoiceRun() && view.name === 'take' && $('voicePanel') && vz.state !== 'answer' && vz.state !== 'fanswer') render(true);
      return r;
    });
    vz.micJob = job;
    return job;
  }

  // ----- the run -----
  function startVoice(p, set, cfg) {
    vzStopAll();
    if (vzWantsMic(cfg)) vzOpenMic(); // asks for the microphone now, from the tap that started the round (one question per round, not per card)
    start(p, set, 'study', { kind: 'voice', voice: true, shuffleQuestions: false });
    if (!isVoiceRun()) { vzStopAll(); return; }
    V.wakeOn();
  }

  function vzStart(q) {
    if (!isVoiceRun() || !attempt.clock.running || !vzHere(q) || vz.state !== 'ready') return;
    const cfg = voiceCfg();
    Object.assign(vz, { follow: null, blocked: '', lost: false, noRead: 0, si: null, take: '', again: false });
    sw = { qid: q.id, elapsed: 0, running: false, since: 0 };
    V.prime();
    V.wakeOn();
    if (vzWantsMic(cfg) && V.micState() !== 'ok' && vz.mic !== 'opening') vzOpenMic();
    vzSpeakQuestion(q);
  }
  function vzSpeakQuestion(q) {
    vz.state = 'speaking';
    V.speak(sayChunks(q.text), voiceOpts({
      onEnd: () => { if (vzHere(q) && vz.state === 'speaking') vzQuestionRead(q); },
      onBlocked: () => { if (vzHere(q) && vz.state === 'speaking') vzBlocked('question'); },
      onError: (code) => { if (!vzHere(q) || vz.state !== 'speaking') return; if (code === 'unsupported') vzQuestionRead(q); else vzBlocked('question'); }
    }, q.text, cardIndex(q)));
    render(true);
  }
  function vzQuestionRead(q) {
    const cfg = voiceCfg();
    vz.state = 'gap';
    vz.gapStart = Date.now();
    vz.gapEndsAt = vz.gapStart + cfg.gap * 1000;
    vz.cal = []; // the quiet room is measured during the thinking time (see vzTick)
    if (!cfg.gap) return vzBeginAnswer(q);
    vzStartTimer();
    render(true);
  }
  // A new auto-finish rule for one answer: the measured room ceiling and the wait the person chose (5, 7, 10 or 15 seconds; 1.6.1).
  const vzSilence = () => C.silenceNew({ ceil: vz.ceil, quietMs: (voiceCfg().quiet || 7) * 1000 });
  // The noise ceiling for auto-finish: measured in the thinking gap, else the last Room check when it is recent.
  function vzGapCeiling(cfg) {
    const g = C.silenceCeiling(vz.cal);
    if (g) return g;
    return cfg.roomCeil && cfg.roomAt && Date.now() - cfg.roomAt < 6 * 3600 * 1000 ? cfg.roomCeil : null;
  }
  // Starts recording this take (when recording is on and possible). Without it the answer works as in 1.4: Done ends it.
  function vzTakeBegin() {
    const cfg = voiceCfg();
    vz.rec = false;
    vz.recWhy = '';
    vz.takeStart = Date.now();
    if (!vzRecOn(cfg)) return;
    const r = !V.canRecord() ? { ok: false, reason: 'unsupported' } : V.micState() !== 'ok' ? { ok: false, reason: 'nomic' } : V.recStart();
    vz.rec = !!r.ok;
    vz.recWhy = r.ok ? '' : r.reason;
  }
  function vzBeginAnswer(q) {
    const cfg = voiceCfg();
    if (vzRecOn(cfg) && vz.mic === 'opening') { // the first time the browser is asking for the microphone: the take waits for the answer
      vz.state = 'gap';
      vz.gapEndsAt = Math.min(vz.gapEndsAt || Date.now(), Date.now());
      vzStartTimer();
      render(true);
      return;
    }
    vz.ceil = vz.ceil || vzGapCeiling(cfg);
    vz.state = 'answer';
    sw = { qid: q.id, elapsed: 0, running: true, since: Date.now() };
    vz.si = vzSilence();
    vz.noRead = 0;
    vz.lost = false;
    vz.holdUntil = 0;
    vz.take = '';
    vz.again = false;
    vz.f = false;
    vzTakeBegin();
    vzStartTimer();
    render(true);
  }
  // Blocked: the voice did not start (an iPhone wants a tap) or failed. The text is shown with a button; the person can also go on without the voice.
  function vzBlocked(what) {
    vzClearTimer();
    vz.state = 'blocked';
    vz.blocked = what;
    render(true);
  }
  function vzHear(q) {
    if (!vzHere(q) || vz.state !== 'blocked') return;
    if (vz.blocked === 'follow') vzSpeakFollow(q); else vzSpeakQuestion(q);
  }
  function vzGoOn(q) {
    if (!vzHere(q) || vz.state !== 'blocked') return;
    if (vz.blocked === 'follow') vzBeginFollowAnswer(q); else vzQuestionRead(q);
  }
  function vzStopSpeaking(q) {
    if (!vzHere(q) || (vz.state !== 'speaking' && vz.state !== 'fspeaking')) return;
    V.cancel();
    if (vz.state === 'fspeaking') return vzReveal(q);
    vz.state = 'ready';
    render(true);
  }
  function vzSkipGap(q) { if (vzHere(q) && vz.state === 'gap') vzBeginAnswer(q); }

  function vzRepeat(q) {
    if (!vzHere(q) || (vz.state !== 'answer' && vz.state !== 'fanswer')) return;
    const text = vz.state === 'fanswer' && vz.follow ? vz.follow.text : q.text;
    const after = () => { vz.holdUntil = Date.now() + 500; }; // the voice itself is not "speech"; a moment after it is ignored too
    V.speak(sayChunks(text), voiceOpts({ onEnd: after, onBlocked: () => { after(); toast('The voice could not start. Tap Repeat again.'); }, onError: after }, text, cardIndex(q)));
  }

  // ----- a recorded take -----
  // The take ends (Stop, auto-finish, the 5-minute limit, or leaving the card). A take of at least 1 second replaces the card's earlier one and is saved (the run remembers it
  // was recorded); a shorter one is dropped and the earlier one stays. Returns true when the take was kept.
  // 1.6.1: the follow-up answer is a take of its own (key attemptId:qid:f; the run remembers it in voice.recordedF). It is not timed: the spoken time of the card stays the main answer's.
  function vzEndTake(q, leaving) {
    if (!vz.rec) return false;
    const att = attempt, fol = vz.f, key = vzTakeKey(att, q);
    const ms = Math.min(C.TAKE_MAX_MS, Math.max(0, Date.now() - vz.takeStart));
    const keep = ms >= C.TAKE_MIN_MS;
    const had = Rec.has(key);
    vz.rec = false;
    const job = V.recStop();
    if (!leaving) { if (!fol) swStop(); V.cancel(); }
    if (keep) { if (!fol) C.voiceSetSpoke(att, q, ms); C.voiceMarkRecorded(att, q, fol); vz.take = 'saved'; vz.takeMs = ms; } // the run remembers the recording at once (a Finish a moment later must not lose that)
    else {
      if (!had && !fol) C.voiceSetSpoke(att, q, ms); // the card still counts as answered, as in 1.4
      vz.take = had ? 'kept-old' : 'short';
      vz.takeMs = had && Rec.meta(key) ? Rec.meta(key).ms : 0;
    }
    persist();
    const unflag = () => { const m = att.voice && att.voice[fol ? 'recordedF' : 'recorded']; if (m && m[q.id]) { delete m[q.id]; if (db.attempts[att.id]) save(); } }; // the audio could not be saved after all
    const again = () => { if (isVoiceRun() && attempt === att && view.name === 'take' && vz.qid === q.id) render(true); else if (view && view.name === 'results' && view.attemptId === att.id) render(true); };
    job.then((r) => {
      if (!keep) return null;
      if (!r || !r.ok) { unflag(); if (vz.qid === q.id && vz.f === fol && (vz.state === 'review' || vz.state === 'freview')) vz.take = 'failed'; return null; }
      return Rec.put(key, { bytes: r.bytes, mime: r.mime, ms, attemptId: att.id, qid: q.id }, C.VOICE_KEEP);
    }).then((res) => {
      if (keep && res) {
        if (!db.attempts[att.id]) Rec.removeRun(att.id); // the run was deleted while this was being saved
        else if (res.ok) save();
        else unflag();
        if (res.ok && res.saved === 'memory' && !recWarned) { recWarned = true; toast('This device could not save recordings, so they will play only until you close the app.'); }
      }
      again();
    }).catch(() => { again(); });
    return keep;
  }
  // Leaving the card or the round while a take is being recorded: the take is stopped and kept.
  function vzHarvest() {
    if (!vz.rec) return false;
    const q = isVoiceRun() ? attempt.questions.find((x) => x.id === vz.qid) : null;
    if (!q) { vz.rec = false; V.recStop(); return false; }
    return vzEndTake(q, true);
  }
  // Stop (or auto-finish, the time limit, a lost microphone): the take ends and the review shows.
  function vzStopTake(q, note) {
    if (!vzHere(q) || (vz.state !== 'answer' && vz.state !== 'fanswer') || !vz.rec) return;
    const fol = vz.state === 'fanswer';
    vzEndTake(q, false);
    vz.state = fol ? 'freview' : 'review';
    vz.again = false;
    vz.si = null;
    vzClearTimer();
    const cfg = voiceCfg();
    const follow = vzWantsMic(cfg) && cfg.follow && !!(db.tracks[attempt.trackId] && db.tracks[attempt.trackId].shared);
    if (fol || !follow) vzCloseMic(); // the microphone is on only while answering (kept only when a follow-up may need it, for auto-finish or to record it)
    if (note) toast(note);
    render(true);
  }
  // Record again: the same card, the same question (not read again), no thinking time; the earlier take is replaced when the new one is saved.
  const vzInReview = () => vz.state === 'review' || vz.state === 'freview';
  function vzAgain(q) {
    if (!vzHere(q) || !vzInReview() || vz.again || !attempt.clock.running) return;
    playStop();
    vz.again = true;
    V.prime();
    if (V.micState() === 'ok') return vzAgainGo(q);
    render(true);
    vzOpenMic().then(() => {
      if (!vzHere(q) || !vzInReview() || !vz.again) return;
      if (V.micState() === 'ok') return vzAgainGo(q);
      vz.again = false;
      toast('The microphone could not start. Your earlier take was kept.');
      render(true);
    });
  }
  function vzAgainGo(q) {
    vz.again = false;
    vz.state = vz.f ? 'fanswer' : 'answer'; // the follow-up is recorded again without touching the main answer's clock
    if (!vz.f) sw = { qid: q.id, elapsed: 0, running: true, since: Date.now() };
    vz.si = vzSilence();
    vz.noRead = 0;
    vz.lost = false;
    vz.holdUntil = 0;
    vz.take = '';
    vzTakeBegin();
    vzStartTimer();
    render(true);
  }

  // Done: the answer is over. Without recording, Done (or auto-finish) ends the answer; with recording, Stop ends the take and Done comes after the review.
  function vzFinishAnswer(q) {
    if (!vzHere(q) || !attempt.clock.running) return;
    if ((vz.state === 'answer' || vz.state === 'fanswer') && vz.rec) return vzStopTake(q);
    if (vz.state === 'answer') {
      V.cancel();
      swStop();
      C.voiceSetSpoke(attempt, q, swMs());
      return vzAfterAnswer(q);
    }
    if (vz.state === 'review') { playStop(); return vzAfterAnswer(q); }
    if (vz.state === 'freview') { playStop(); return vzReveal(q); }
    if (vz.state === 'fanswer') { V.cancel(); vzReveal(q); }
  }
  // "Skip the follow-up": what was recorded so far is kept (as when leaving the card), then the answer is shown.
  function vzSkipFollow(q) {
    if (!vzHere(q) || !attempt.clock.running || (vz.state !== 'fanswer' && vz.state !== 'fspeaking')) return;
    vzHarvest();
    V.cancel();
    vzReveal(q);
  }
  // Then the follow-up (if on and the card has one), else the reveal.
  function vzAfterAnswer(q) {
    const cfg = voiceCfg();
    const f = cfg.follow ? C.voiceFollowUpFor(db, attempt, q) : null;
    if (!f) return vzReveal(q);
    vz.follow = f;
    C.voiceSetFollowUp(attempt, q, f.text);
    persist();
    if (vzWantsMic(cfg) && V.micState() !== 'ok' && vz.mic !== 'opening') vzOpenMic();
    return vzSpeakFollow(q);
  }
  function vzSpeakFollow(q) {
    vzClearTimer();
    vz.state = 'fspeaking';
    V.speak(sayChunks(vz.follow.text), voiceOpts({
      onEnd: () => { if (vzHere(q) && vz.state === 'fspeaking') vzBeginFollowAnswer(q); },
      onBlocked: () => { if (vzHere(q) && vz.state === 'fspeaking') vzBlocked('follow'); },
      onError: (code) => { if (!vzHere(q) || vz.state !== 'fspeaking') return; if (code === 'unsupported') vzBeginFollowAnswer(q); else vzBlocked('follow'); }
    }, vz.follow.text, cardIndex(q)));
    render(true);
  }
  function vzBeginFollowAnswer(q) {
    vz.state = 'fanswer';
    vz.f = true;
    vz.si = vzSilence();
    vz.noRead = 0;
    vz.lost = false;
    vz.holdUntil = 0;
    vz.take = '';
    vz.again = false;
    vzTakeBegin(); // 1.6.1: the follow-up answer is recorded like the main one (Stop, Play, Record again, Done)
    vzStartTimer();
    render(true);
  }
  function vzReveal(q) {
    if (!attempt || !attempt.clock.running) return;
    V.cancel();
    playStop();
    vzHarvest(); // a follow-up take that is still being recorded is stopped and kept
    vzClearTimer();
    if (vzRecOn(voiceCfg())) vzCloseMic(); // the microphone is on only while answering
    vz.state = 'done';
    vz.si = null;
    reveal(q);
  }

  function vzHintText(cfg) {
    const stop = vz.rec ? 'Stop' : 'Done';
    const mt = (k) => (vz.rec ? String(MIC_TEXT[k]).replace('Done', 'Stop') : MIC_TEXT[k]);
    const pre = vzRecOn(cfg) && (vz.state === 'answer' || vz.state === 'fanswer') && !vz.rec ? 'This answer is not being recorded. ' : '';
    if (!cfg.auto) return vz.rec ? 'Recording. Tap Stop when you finish.' : pre + 'Auto-finish is off. Tap Done when you finish.';
    if (vz.mic === 'opening') return mt('opening');
    if (vz.lost || V.micState() === 'lost') return pre + mt('lost');
    if (V.micState() !== 'ok') return pre + (mt(vz.mic) || mt('error'));
    const si = vz.si;
    if (si && si.noisy) return 'The room is too noisy for auto-finish. Tap ' + stop + ' when you finish.';
    if (si && si.weak) return 'Auto-finish cannot hear your voice well enough over the room, so it will not end this answer. Tap ' + stop + ' when you finish.';
    if (si && si.heard && si.quietMs >= si.o.hintMs) return 'Quiet for ' + Math.floor(si.quietMs / 1000) + ' seconds. Say something to keep going, or tap ' + stop + '.';
    return 'Listening. Your answer ends after ' + cfg.quiet + ' seconds of quiet. You can also tap ' + stop + '.';
  }

  // Runs every 0.1 s while a gap or an answer is on screen: counts the gap down, measures the quiet room in the gap, moves the clock, reads the microphone level.
  function vzTick() {
    if (!isVoiceRun() || !attempt.clock.running) return vzClearTimer();
    const q = C.currentQuestion(attempt);
    if (vz.qid !== q.id) return vzClearTimer();
    const now = Date.now();
    const cfg = voiceCfg();
    if (vz.state === 'gap') {
      if (now >= vz.gapEndsAt) { if (vzRecOn(cfg) && vz.mic === 'opening') return; return vzBeginAnswer(q); }
      if (cfg.auto && V.micState() === 'ok' && !V.speaking() && now >= vz.holdUntil && now - vz.gapStart >= 1000) { const g = V.level(); if (g >= 0) vz.cal.push(g); }
      const el = $('vzGapLeft');
      if (el) el.textContent = String(Math.ceil((vz.gapEndsAt - now) / 1000));
      return;
    }
    if (vz.state !== 'answer' && vz.state !== 'fanswer') return vzClearTimer();
    if (vz.state === 'answer') {
      const clock = $('vzClock');
      if (clock) { clock.textContent = C.formatDuration(vzClockMs()); clock.className = 'swtime ' + swClass(q, vzClockMs()); }
      if (vz.rec && now - vz.takeStart >= C.TAKE_MAX_MS) return vzStopTake(q, 'This take reached 5 minutes, so it was stopped.');
    } else if (vz.state === 'fanswer') {
      if (!vz.rec && vz.recWhy === 'nomic' && vzRecOn(cfg) && V.micState() === 'ok') { vzTakeBegin(); if (vz.rec) return render(true); } // the microphone came on late: the follow-up take starts now
      const clock = $('vzClock');
      if (clock && vz.rec) clock.textContent = C.formatDuration(vzClockMs());
      if (vz.rec && now - vz.takeStart >= C.TAKE_MAX_MS) return vzStopTake(q, 'This take reached 5 minutes, so it was stopped.');
    }
    let lv = 0;
    if ((cfg.auto || vz.rec) && vz.si && !vz.lost) {
      const ms = V.micState();
      if (ms === 'lost') { vz.lost = true; vz.mic = 'lost'; }
      else if (ms === 'ok') {
        lv = V.level();
        if (lv < 0) { vz.noRead += 100; lv = 0; if (vz.noRead >= 1500) { vz.lost = true; vz.mic = 'lost'; } }
        else {
          vz.noRead = 0;
          if (cfg.auto) {
            C.silenceFeed(vz.si, lv, now, V.speaking() || now < vz.holdUntil);
            if (vz.si.ended) return vz.rec ? vzStopTake(q) : vzFinishAnswer(q);
          }
        }
      }
    }
    if (vz.lost && vz.rec) return vzStopTake(q, 'The microphone stopped, so the take ended.');
    const bar = $('vzLevel');
    if (bar) bar.style.width = Math.min(100, Math.round(lv * 400)) + '%';
    const hint = $('vzHint');
    if (hint) hint.textContent = vzHintText(cfg);
  }

  // Ready screen: what the microphone will do.
  const REC_MIC_TEXT = {
    denied: 'The microphone is not allowed, so your answers will not be recorded. Tap Done when you finish. (Allow it for this app in the device settings to record.)',
    nomic: 'No microphone was found, so your answers will not be recorded. Tap Done when you finish.',
    unsupported: 'This device cannot listen, so your answers will not be recorded. Tap Done when you finish.',
    lost: 'The microphone stopped (the screen locked or another app took it), so this answer may not be recorded. Tap Done when you finish.',
    error: 'The microphone could not start, so your answers will not be recorded. Tap Done when you finish.'
  };
  function vzReadyMic(cfg) {
    const autoOnly = cfg.auto ? (vz.mic === 'ok' ? 'Microphone is on. Your answer ends by itself after ' + cfg.quiet + ' seconds of quiet, or tap Done.' : (MIC_TEXT[vz.mic] || 'Auto-finish needs the microphone. You will be asked to allow it.')) : 'Auto-finish is off. Tap Done when you finish.';
    if (!cfg.record || !V.canRecord()) return autoOnly;
    if (REC_MIC_TEXT[vz.mic]) return REC_MIC_TEXT[vz.mic];
    return 'Your answer (and the follow-up answer, if there is one) is recorded so you can play it back. Only your answers are recorded, and the microphone is closed between cards. ' + (cfg.auto ? 'The take ends by itself after ' + cfg.quiet + ' seconds of quiet, or tap Stop.' : 'Tap Stop when you finish.');
  }

  // The panel that replaces "say your answer out loud, then reveal" on a voice run.
  function voicePanel(q) {
    const cfg = voiceCfg();
    const t = swTarget(q);
    const walk = C.kindOf(q) === 'walkthrough';
    const box = h('div', { class: 'voicepanel', id: 'voicePanel', 'data-state': vz.state });
    const status = (...kids) => h('div', { class: 'vzstatus', id: 'vzStatus', 'aria-live': 'polite' }, ...kids);
    const btn = (id, label, onclick, primary) => h('button', { id, class: primary ? 'primary' : '', onclick }, label);
    const followText = vz.follow ? h('div', { class: 'vzfollow', id: 'vzFollowText' }, h('div', { class: 'small muted' }, 'Follow-up question'), cfg.hide ? '(hidden: listen to it)' : vz.follow.text) : null;
    const meter = () => [
      h('div', { class: 'vzlevel', id: 'vzMeter', 'aria-hidden': 'true' }, h('i', { id: 'vzLevel', style: 'width:0%' })),
      h('div', { class: 'small muted', id: 'vzHint' }, vzHintText(cfg))];
    switch (vz.state) {
      case 'speaking':
        box.appendChild(status('Listening to the question...'));
        box.appendChild(h('div', { class: 'row vzbtns' }, btn('vzStopBtn', 'Stop', () => vzStopSpeaking(q))));
        break;
      case 'gap':
        box.appendChild(status(vzRecOn(cfg) && vz.mic === 'opening' && Date.now() >= vz.gapEndsAt ? 'Waiting for the microphone. If you are asked, allow it.' : ['Think about it. Your answer starts in ', h('b', { id: 'vzGapLeft' }, String(Math.max(0, Math.ceil((vz.gapEndsAt - Date.now()) / 1000)))), ' seconds.']));
        box.appendChild(h('div', { class: 'row vzbtns' }, btn('vzSkipGapBtn', 'Start answering now', () => vzSkipGap(q), true)));
        break;
      case 'answer':
        box.appendChild(status((vz.rec ? 'Recording. ' : '') + (walk ? 'Say your steps out loud, in order.' : 'Answer out loud.')));
        box.appendChild(h('div', { class: 'stopwatch' }, h('span', { id: 'vzClock', class: 'swtime ' + swClass(q, vzClockMs()), 'aria-label': 'answer clock' }, C.formatDuration(vzClockMs())), h('span', { class: 'small muted' }, 'Aim for ' + t[0] + ' to ' + t[1] + ' seconds.'), vz.rec ? h('span', { class: 'pill warn', id: 'vzRecPill' }, 'Recording') : null));
        if (cfg.auto || vz.rec) box.appendChild(h('div', null, meter()));
        else box.appendChild(h('div', { class: 'small muted', id: 'vzHint' }, vzHintText(cfg)));
        box.appendChild(h('div', { class: 'row vzbtns' }, vz.rec ? btn('vzStopTakeBtn', 'Stop' + kbd(' (Enter)'), () => vzStopTake(q), true) : btn('vzDoneBtn', 'Done' + kbd(' (Enter)'), () => vzFinishAnswer(q), true), btn('vzRepeatBtn', 'Repeat question' + kbd(' (R)'), () => vzRepeat(q))));
        break;
      case 'review':
      case 'freview': {
        const fr = vz.state === 'freview';
        const key = fr ? recKeyF(attempt, q) : recKey(attempt, q);
        const msg = vz.again ? 'Starting the microphone...' : vz.take === 'saved' ? (fr ? 'Follow-up recorded ' : 'Recorded ') + C.formatDuration(vz.takeMs) + '. Play it back, record it again, or tap Done.'
          : vz.take === 'kept-old' ? 'That take was under 1 second, so your earlier one was kept. Play it, record again, or tap Done.'
          : vz.take === 'failed' ? 'The recording did not work on this device. Record again, or tap Done.'
          : 'Nothing was recorded (under 1 second). Record again, or tap Done.';
        box.appendChild(status(msg));
        if (fr && followText) box.appendChild(followText);
        box.appendChild(h('div', { class: 'row vzbtns' },
          Rec.has(key) ? playBtn(key, 'vzPlayBtn') : null,
          h('button', { id: 'vzAgainBtn', disabled: vz.again, onclick: () => vzAgain(q) }, 'Record again' + kbd(' (A)')),
          btn('vzDoneBtn', 'Done' + kbd(' (Enter)'), () => vzFinishAnswer(q), true)));
        break;
      }
      case 'fspeaking':
        box.appendChild(status('Listening to a follow-up question...'));
        if (followText) box.appendChild(followText);
        box.appendChild(h('div', { class: 'row vzbtns' }, btn('vzStopBtn', 'Skip the follow-up', () => vzStopSpeaking(q))));
        break;
      case 'fanswer':
        box.appendChild(status((vz.rec ? 'Recording. ' : '') + 'Answer the follow-up out loud (optional: it is not timed or rated).'));
        if (followText) box.appendChild(followText);
        if (vz.rec) box.appendChild(h('div', { class: 'stopwatch' }, h('span', { id: 'vzClock', class: 'swtime', 'aria-label': 'follow-up recording clock' }, C.formatDuration(vzClockMs())), h('span', { class: 'pill warn', id: 'vzRecPill' }, 'Recording')));
        if (cfg.auto || vz.rec) box.appendChild(h('div', null, meter()));
        else box.appendChild(h('div', { class: 'small muted', id: 'vzHint' }, vzHintText(cfg)));
        box.appendChild(h('div', { class: 'row vzbtns' }, vz.rec ? btn('vzStopTakeBtn', 'Stop' + kbd(' (Enter)'), () => vzStopTake(q), true) : btn('vzDoneBtn', 'Done, show the answer' + kbd(' (Enter)'), () => vzFinishAnswer(q), true), btn('vzRepeatBtn', 'Repeat follow-up' + kbd(' (R)'), () => vzRepeat(q)), btn('vzSkipFollowBtn', 'Skip the follow-up', () => vzSkipFollow(q))));
        break;
      case 'blocked':
        box.appendChild(status('The voice did not start. Your device may need a tap to allow it, or the sound may be off (check the volume and the silent switch).'));
        if (vz.blocked === 'follow' && followText) box.appendChild(followText);
        box.appendChild(h('div', { class: 'row vzbtns' }, btn('vzHearBtn', 'Tap to hear it', () => vzHear(q), true), btn('vzGoOnBtn', 'Go on without the voice', () => vzGoOn(q))));
        break;
      default: { // ready
        box.appendChild(status('Press Start. The question is read aloud' + (cfg.gap ? ', you get ' + cfg.gap + ' seconds to think' : '') + ', then your answer is timed' + (vzRecOn(cfg) ? ' and recorded' : '') + '. Aim for ' + t[0] + ' to ' + t[1] + ' seconds.'));
        box.appendChild(h('div', { class: 'small muted', id: 'vzMic' }, vzReadyMic(cfg)));
        const old = Rec.meta(recKey(attempt, q));
        if (old) box.appendChild(h('div', { class: 'row', id: 'vzOldTake' }, h('span', null, 'Your last take on this card (' + C.formatDuration(old.ms) + ')'), playBtn(recKey(attempt, q), 'vzOldPlayBtn')));
        box.appendChild(h('div', { class: 'row vzbtns' }, btn('vzStartBtn', 'Start' + kbd(' (Enter)'), () => vzStart(q), true), btn('revealBtn', 'Show the answer without answering', () => { vzReveal(q); })));
      }
    }
    return box;
  }

  // The question text on the practice screen: hidden on a voice run when that option is on; a "Read aloud" button on a normal run.
  function questionBlock(a, q, kind, checked) {
    const el = h('div', { class: 'qtext', id: 'qtext' }, q.text);
    if (kind === 'mc') return el;
    if (C.isVoiceAttempt(a)) {
      if (!checked && voiceCfg().hide && vz.showQ !== q.id) return h('div', { class: 'qtext', id: 'qtext' }, h('em', null, 'The question is hidden. Listen to it. '), h('button', { id: 'vzShowQ', onclick: () => { vz.showQ = q.id; render(true); } }, 'Show the question'));
      return el;
    }
    if (!V.supported()) return el;
    return h('div', null, el, h('div', { class: 'row', style: 'margin:4px 0' }, h('button', { id: 'readAloudBtn', 'aria-pressed': V.speaking() ? 'true' : 'false', onclick: () => readAloud(q) }, V.speaking() ? 'Stop reading' : 'Read aloud')));
  }
  function readAloud(q) {
    if (V.speaking()) { V.cancel(); return render(true); }
    const same = () => !!attempt && view.name === 'take' && C.currentQuestion(attempt).id === q.id;
    V.speak(sayChunks(q.text), voiceOpts({
      onEnd: () => { if (same()) render(true); },
      onBlocked: () => { toast('The voice did not start. Check the volume and the silent switch, then tap Read aloud again.'); if (same()) render(true); },
      onError: () => { toast('The voice could not be played on this device.'); if (same()) render(true); }
    }, q.text, cardIndex(q)));
    render(true);
  }

  // Keys on a voice run (Windows): Enter starts, stops the take, finishes the answer, or plays a blocked voice; R repeats; in the review P or Space plays and pauses and A records again;
  // S (the old stopwatch key) does nothing here.
  function voiceKey(e, k, q, kind) {
    if (kind === 'mc' || attempt.checked[q.id]) return false;
    if (k === 'enter') {
      e.preventDefault();
      if (vz.state === 'ready') vzStart(q);
      else if (vz.state === 'answer' || vz.state === 'review' || vz.state === 'fanswer' || vz.state === 'freview') vzFinishAnswer(q);
      else if (vz.state === 'blocked') vzHear(q);
      return true;
    }
    if (k === 'r') { if (vz.state === 'answer' || vz.state === 'fanswer') vzRepeat(q); return true; }
    if (vz.state === 'review' || vz.state === 'freview') {
      const rk = vz.state === 'freview' ? recKeyF(attempt, q) : recKey(attempt, q);
      if ((k === 'p' || k === ' ') && Rec.has(rk)) { e.preventDefault(); playToggle(rk); return true; }
      if (k === 'a') { vzAgain(q); return true; }
    }
    if (k === 's') return true;
    return false;
  }

  function voiceReached(a) { return a.questions.filter((x) => C.voiceCardReached(a, x)).length; }
  function voiceFinishBody(c) {
    const n = voiceReached(attempt);
    return h('div', null,
      h('p', null, n ? 'You practiced ' + n + ' of ' + c.total + ' cards. The cards you did not reach are left out of this run; they do not count as missed.' : 'No card was practiced yet, so nothing will be saved.'),
      c.flagged ? h('p', { class: 'note' }, c.flagged + ' card(s) are flagged for review.') : null,
      h('p', null, 'Finish and see your results?'));
  }
  function voiceTopTags(a) {
    const tc = C.voiceTagCounts(a);
    const order = (t) => C.PEER_TAGS.findIndex((x) => x.id === t);
    return Object.keys(tc).sort((x, y) => tc[y] - tc[x] || order(x) - order(y)).map((t) => ({ id: t, n: tc[t] }));
  }
  function voiceSummaryLine(a) {
    const d = C.voiceData(a);
    const ids = Object.keys(d.spokeMs);
    const tags = voiceTopTags(a);
    if (!ids.length && !tags.length) return null;
    const avg = ids.length ? ids.reduce((t, id) => t + d.spokeMs[id], 0) / ids.length : 0;
    const over = a.questions.filter((q) => d.spokeMs[q.id] != null && d.spokeMs[q.id] / 1000 > swTarget(q)[1]).length;
    const under = a.questions.filter((q) => d.spokeMs[q.id] != null && d.spokeMs[q.id] / 1000 < swTarget(q)[0]).length;
    return h('div', { class: 'card', id: 'voiceSummary' }, h('strong', null, 'Voice practice'),
      ids.length ? h('div', { class: 'small' }, ids.length + (ids.length === 1 ? ' answer' : ' answers') + ' timed. Average ' + C.formatDuration(avg) + '. ' + over + ' longer than the aim, ' + under + ' shorter.') : null,
      tags.length ? h('div', { class: 'small', id: 'voiceTagSummary' }, 'Tagged most often: ' + tags.slice(0, 3).map((x) => C.peerTagName(x.id) + ' (' + x.n + ')').join(', ') + '.') : null);
  }
  const tagPill = (t) => h('span', { class: 'pill ' + (C.PEER_TAGS.find((x) => x.id === t).tone === 'good' ? 'good' : 'warn') }, C.peerTagName(t));
  // On the results screen: how long the answer was, the follow-up, Play for the recording, and the tags.
  function voiceInfo(a, q) {
    const d = C.voiceData(a);
    if (!d) return null;
    const bits = [];
    if (d.spokeMs[q.id] != null) { const t = swTarget(q); bits.push('Spoke ' + C.formatDuration(d.spokeMs[q.id]) + ' (aim ' + t[0] + ' to ' + t[1] + ' seconds)'); }
    if (d.followUp[q.id]) bits.push('Follow-up asked: ' + d.followUp[q.id]);
    const info = bits.length ? h('div', { class: 'small muted voiceinfo', style: 'margin:6px 0' }, bits.join('. ') + '.') : null;
    const key = recKey(a, q);
    const rec = Rec.has(key) ? h('div', { class: 'row voicerec', style: 'margin:6px 0' }, playBtn(key, 'vzResPlay' + q.id, 'Play my answer'))
      : d.recorded[q.id] ? h('div', { class: 'small muted voicerec', style: 'margin:6px 0' }, 'The recording is no longer on this device.') : null;
    const keyF = recKeyF(a, q);
    const recF = Rec.has(keyF) ? h('div', { class: 'row voicerec', style: 'margin:6px 0' }, playBtn(keyF, 'vzResPlayF' + q.id, 'Play my follow-up answer'))
      : d.recordedF[q.id] ? h('div', { class: 'small muted voicerec', style: 'margin:6px 0' }, 'The follow-up recording is no longer on this device.') : null;
    const tg = d.tags[q.id] || [];
    const tags = tg.length ? h('div', { class: 'row small voicetags', style: 'margin:6px 0' }, tg.map(tagPill)) : null;
    if (!rec && !recF && !tags) return info;
    return h('div', { class: 'voiceextra' }, info, rec, recF, tags);
  }
  // On a revealed voice card, above the rating buttons: your recording (if there is one) and the self-review tags (any number; tap again to remove).
  function voiceReveal(a, q) {
    if (!C.isVoiceAttempt(a) || C.kindOf(q) === 'mc') return null;
    const key = recKey(a, q);
    const m = Rec.meta(key);
    const keyF = recKeyF(a, q), mF = Rec.meta(keyF);
    const d = C.voiceData(a);
    const tags = (d && d.tags[q.id]) || [];
    return h('div', { class: 'voicereview', id: 'voiceReview' },
      m ? h('div', { class: 'row', id: 'voiceRecRow', style: 'margin:6px 0' }, h('span', null, 'Your recording (' + C.formatDuration(m.ms) + ')'), playBtn(key, 'vzRevPlayBtn')) : null,
      mF ? h('div', { class: 'row', id: 'voiceRecRowF', style: 'margin:6px 0' }, h('span', null, 'Your follow-up recording (' + C.formatDuration(mF.ms) + ')'), playBtn(keyF, 'vzRevPlayFBtn')) : null,
      h('div', { class: 'small muted' }, 'Tag what you noticed (optional). Tap again to remove a tag.'),
      h('div', { class: 'row', id: 'voiceTags' }, C.PEER_TAGS.map((t) => h('button', { class: 'tagbtn ' + t.tone + (tags.indexOf(t.id) >= 0 ? ' on' : ''), 'data-tag': t.id, 'aria-pressed': tags.indexOf(t.id) >= 0 ? 'true' : 'false', onclick: () => voiceTagTap(q, t.id) }, t.name))));
  }
  function voiceTagTap(q, t) {
    if (!attempt || !attempt.clock.running) return;
    if (C.voiceToggleTag(attempt, q, t)) { persist(); render(true); }
  }

  // ----- the voice settings (shared by both setup dialogs) -----
  function voiceBox() {
    const cfg = voiceCfg();
    const sel = h('select', { id: 'voiceSel', 'aria-label': Nat.available() ? 'Device voice' : 'Voice' });
    const rate = h('input', { type: 'range', id: 'voiceRate', min: '0.7', max: '1.3', step: '0.05', 'aria-label': 'Speed' });
    rate.value = String(cfg.rate);
    const rateText = h('span', { id: 'voiceRateText', class: 'small' }, String(cfg.rate) + 'x');
    const out = h('div', { class: 'small muted', id: 'voiceTestInfo' });
    const found = h('div', { class: 'small muted', id: 'voiceFound' });
    // The natural voices (1.6.0): which recorded voice reads the questions of the built-in cards. Shown only where this app has them.
    const natSel = h('select', { id: 'voiceNatural', 'aria-label': 'Voice for the questions' });
    const natInfo = h('div', { class: 'small muted', id: 'voiceNaturalInfo', 'aria-live': 'polite' });
    const natShow = () => { natInfo.textContent = Nat.statusText(natSel.value); };
    if (Nat.available()) {
      Nat.slots().forEach((id) => natSel.appendChild(h('option', { value: id }, Nat.info(id).label)));
      if (Nat.slots().length > 1) natSel.appendChild(h('option', { value: 'AB' }, 'Alternate A and B (a different voice on each question)'));
      natSel.appendChild(h('option', { value: 'off' }, 'Device voice only'));
      natSel.value = cfg.natural;
      if (natSel.value !== cfg.natural) natSel.value = 'off';
      natShow();
      natSel.addEventListener('change', () => { setSettings({ voiceNatural: natSel.value }); Nat.ensure(natSel.value); natShow(); });
      let unNat = () => {};
      unNat = Nat.onChange(() => { if (!natSel.isConnected) { unNat(); return; } natShow(); });
    }
    const fill = () => {
      const all = V.voices();
      const choices = C.voiceChoices(all);
      const hidden = C.voiceHiddenCount(all);
      sel.replaceChildren();
      if (!choices.length) sel.appendChild(h('option', { value: '' }, 'Device voice (no English voice listed yet)'));
      choices.forEach((v) => sel.appendChild(h('option', { value: v.id }, v.label + (v.quality >= 2 ? ' - better quality' : ''))));
      const d = C.voiceDefault(all, voiceCfg().voiceId);
      sel.value = d ? d.id : '';
      found.textContent = choices.length
        ? 'This device offers ' + choices.length + ' English voice' + (choices.length === 1 ? '' : 's') + (hidden ? ' (' + hidden + ' novelty or robotic one' + (hidden === 1 ? ' is' : 's are') + ' hidden).' : '.')
        : 'This device has not listed an English voice yet.';
    };
    fill();
    let un = () => {};
    un = V.onVoices(() => { if (!sel.isConnected) { un(); return; } fill(); });
    sel.addEventListener('change', () => setSettings({ voiceId: sel.value }));
    const setRate = () => { const r = Number(rate.value); rateText.textContent = (Math.round(r * 100) / 100) + 'x'; setSettings({ voiceRate: r }); };
    rate.addEventListener('input', setRate);
    rate.addEventListener('change', setRate);
    const test = h('button', { id: 'voiceTestBtn', onclick: () => {
      out.textContent = '';
      const T = 'This is how the questions will sound.';
      const mode = voiceCfg().natural;
      if (Nat.available() && mode !== 'off') { Nat.ensure(mode); natShow(); } // a voice that could not be loaded is tried again
      // Some phones only add voices to the list once speech has started from a tap, so the list is read again when the test starts and ends.
      // "Alternate A and B" plays one sentence in each voice.
      const say = (idx, then) => V.speak(sayChunks(T), voiceOpts({
        onStart: () => { if (sel.isConnected) fill(); },
        onEnd: () => { if (sel.isConnected) fill(); if (then) then(); },
        onBlocked: () => { out.textContent = 'The voice did not start. Check the volume and the silent switch.'; },
        onError: () => { out.textContent = 'The voice could not be played on this device.'; }
      }, T, idx));
      say(0, mode === 'AB' ? () => { if (sel.isConnected) say(1); } : null);
    } }, 'Test voice');
    return h('div', { class: 'voicebox', id: 'voiceBox' },
      Nat.available() ? h('div', { class: 'row' }, h('label', null, 'Voice for the questions ', natSel)) : null,
      Nat.available() ? natInfo : null,
      h('div', { class: 'row' }, h('label', null, (Nat.available() ? 'Device voice ' : 'Voice '), sel)),
      h('div', { class: 'row' }, h('label', null, 'Speed ', rate, ' '), rateText, test),
      out,
      found,
      Nat.available() ? h('p', { class: 'small muted' }, 'The device voice reads Listen, any card you wrote, changed or imported, and the questions while a natural voice is not ready.') : null,
      h('p', { class: 'small muted' }, 'The list shows the voices this device gives to apps. An iPhone often does not offer its downloaded Enhanced or Premium voices to a web app, so Samantha may be the best voice there.'));
  }

  // "Check my room" (Voice practice setup): 3 seconds of quiet, then 3 seconds of talking. Shows whether auto-finish can tell the two apart here, and keeps the result
  // (used for auto-finish when the thinking time is too short to measure the room). Nothing is recorded in the room check.
  function roomBox() {
    const btn = h('button', { id: 'roomBtn' }, 'Check my room');
    const out = h('div', { class: 'small', id: 'roomOut', 'aria-live': 'polite' });
    const lvl = (x) => Math.min(100, Math.round(x * 400));
    const show = () => {
      const c = voiceCfg();
      const v = C.roomVerdict(c.roomCeil, c.roomVoice);
      out.textContent = v.kind === 'none' ? 'Not checked yet. It takes 6 seconds.' : v.text + ' (Room level ' + lvl(c.roomCeil) + ', your voice ' + lvl(c.roomVoice) + ', out of 100.)';
    };
    show();
    const pctile = (list, p) => { const s = list.slice().sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };
    let timer = null, busy = false;
    const end = () => { if (timer) { clearInterval(timer); timer = null; } busy = false; V.closeMic(); btn.disabled = false; };
    btn.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      btn.disabled = true;
      out.textContent = 'Asking for the microphone...';
      V.prime();
      const r = await V.openMic();
      if (!btn.isConnected) { end(); return; }
      if (!r.ok) { out.textContent = String(MIC_TEXT[r.reason] || MIC_TEXT.error).replace('Done', 'Stop'); end(); return; }
      const quiet = [], voice = [];
      const t0 = Date.now();
      out.textContent = 'Stay quiet for 3 seconds...';
      timer = setInterval(() => {
        if (!btn.isConnected) return end();
        const t = Date.now() - t0;
        const lv = V.level();
        if (t < 3000) { if (t >= 300 && lv >= 0) quiet.push(lv); }
        else if (t < 6000) { out.textContent = 'Now talk for 3 seconds, as if you were answering a question.'; if (lv >= 0) voice.push(lv); }
        else {
          end();
          if (quiet.length < 10 || voice.length < 10) { out.textContent = 'The microphone gave no sound readings. Check it and try again.'; return; }
          const room = Math.max(C.silenceCeiling(quiet) || pctile(quiet, 0.9), 0.0005);
          setSettings({ roomCeil: room, roomVoice: pctile(voice, 0.75), roomAt: Date.now() });
          show();
        }
      }, 100);
    });
    return h('div', { class: 'roombox', id: 'roomBox' }, h('div', { class: 'row' }, btn, h('span', { class: 'small muted' }, 'Optional: see if auto-finish can tell your voice from the room noise.')), out);
  }

  function voiceUnavailable(title) {
    return modal(title, h('p', null, 'This device has no voice to read the questions aloud, so this is not available here.'), [{ label: 'Close', value: null, kind: 'primary' }]);
  }

  function openVoice(p) {
    if (!V.supported()) { voiceUnavailable('Voice practice'); return; }
    const st = voiceCfg();
    const formatSel = h('select', { 'aria-label': 'Format', id: 'voiceFormat' }, C.MOCK_FORMATS.map((f) => h('option', { value: f.id }, f.name)));
    formatSel.value = st.format;
    const countSel = h('select', { 'aria-label': 'Number of cards', id: 'voiceCount' }, C.VOICE_COUNTS.map((n) => h('option', { value: String(n) }, String(n))));
    countSel.value = String(st.count);
    const areaSel = h('select', { 'aria-label': 'Area', id: 'voiceArea' }, h('option', { value: 'all' }, 'All areas'), p.areas.map((d) => h('option', { value: d.id }, d.name)));
    const focus = h('input', { type: 'checkbox', id: 'voiceFocus', checked: st.focus });
    const gapQ = h('input', { type: 'checkbox', id: 'voiceGapQ', checked: st.gapQ });
    const salary = h('input', { type: 'checkbox', id: 'voiceSalary', checked: st.salary });
    const gapSel = h('select', { 'aria-label': 'Thinking time', id: 'voiceGap' }, C.VOICE_GAPS.map((n) => h('option', { value: String(n) }, n ? n + ' seconds' : 'None')));
    gapSel.value = String(st.gap);
    const canRec = V.canRecord();
    const record = h('input', { type: 'checkbox', id: 'voiceRecord', checked: st.record && canRec, disabled: !canRec });
    const auto = h('input', { type: 'checkbox', id: 'voiceAuto', checked: st.auto });
    const quietSel = h('select', { 'aria-label': 'Wait before ending my answer', id: 'voiceQuiet' }, C.VOICE_QUIETS.map((n) => h('option', { value: String(n) }, n + ' seconds')));
    quietSel.value = String(st.quiet);
    quietSel.disabled = !st.auto;
    auto.addEventListener('change', () => { quietSel.disabled = !auto.checked; });
    const follow = h('input', { type: 'checkbox', id: 'voiceFollow', checked: st.follow });
    const followOk = !!(db.tracks[p.id] && db.tracks[p.id].shared); // follow-up questions are for the General interview track only
    const hide = h('input', { type: 'checkbox', id: 'voiceHide', checked: st.hide });
    const info = h('p', { class: 'small muted', id: 'voiceInfo' });
    const cfg = () => ({ count: Number(countSel.value), format: formatSel.value, kinds: ['recall', 'walkthrough'], area: areaSel.value, focusWeak: focus.checked, includeGap: gapQ.checked, includeSalary: salary.checked });
    const refresh = () => {
      const f = formatSel.value;
      const screenOk = f === 'full' || f === 'phone' || f === 'random';
      gapQ.disabled = !screenOk; salary.disabled = !screenOk;
      const plan = C.planMock(db, p.id, cfg());
      info.textContent = !plan.total ? 'No cards match these choices.' : plan.total + ' cards' + (f === 'random' ? ' in random order' : ', in interview order') + '.';
    };
    formatSel.addEventListener('change', () => { salary.checked = formatSel.value === 'phone'; refresh(); });
    [countSel, areaSel, focus, gapQ, salary].forEach((x) => x.addEventListener('change', refresh));
    refresh();
    const body = h('div', { class: 'vzdialog' },
      h('p', { class: 'small muted', style: 'margin-top:0' }, 'Press Start on a card and a voice reads the question. After a short thinking time, answer out loud. Then reveal the answer and rate yourself honestly.'),
      h('div', { class: 'row' }, h('label', null, 'Format ', formatSel)),
      h('div', { class: 'row' }, h('label', null, 'Cards ', countSel), h('label', null, 'Technical area ', areaSel)),
      h('div', null, h('label', null, focus, ' Focus on cards I have been missing (up to half of each stage)')),
      h('div', null, h('label', null, gapQ, ' Include questions about my gap and why I left')),
      h('div', null, h('label', null, salary, ' Include salary questions')),
      h('div', { class: 'row' }, h('label', null, 'Thinking time before my answer ', gapSel)),
      h('div', null, h('label', null, record, ' Record my answers so I can play them back (kept on this device only; the newest ' + C.VOICE_KEEP + ' are kept)')),
      canRec ? null : h('p', { class: 'small muted', id: 'voiceRecordNo' }, 'This device cannot record, so answers are timed but not recorded.'),
      h('div', null, h('label', null, auto, ' End my answer by itself when I stop talking (uses the microphone)')),
      h('div', { class: 'row' }, h('label', null, 'How long it waits in quiet before ending my answer ', quietSel)),
      followOk ? h('div', null, h('label', null, follow, ' Ask me one follow-up question after my answer (optional, not timed or rated)')) : null,
      h('div', null, h('label', null, hide, ' Hide the question text while I answer')),
      voiceBox(),
      roomBox(),
      h('p', { class: 'small muted', id: 'voiceMicInfo' }, 'The microphone is used to hear whether you are still talking and, if you turn recording on, to record your answers. Recordings stay on this device: they are never uploaded, and they are not in backups or the sync file. Nothing is transcribed or scored.'),
      info);
    modal('Voice practice', body, [{ label: 'Cancel', value: null }, { label: 'Start voice practice', value: 'go', kind: 'primary', onTap: () => V.prime() }]).then((v) => {
      if (v !== 'go') return;
      const c = cfg();
      setSettings({ voiceCount: c.count, voiceFormat: c.format, voiceFocus: c.focusWeak, voiceGapQ: c.includeGap, voiceSalary: c.includeSalary, voiceGap: Number(gapSel.value), voiceAuto: auto.checked, voiceQuiet: Number(quietSel.value), voiceRecord: record.disabled ? st.record : record.checked, voiceFollow: follow.checked, voiceHide: hide.checked });
      const set = C.buildVoiceSet(db, p.id, c);
      if (!set) return toast('No cards match these choices.');
      startVoice(p, set, voiceCfg());
    });
  }

  // ----- Listen: the voice reads the question, waits, then reads the key points (or the answer). Stores nothing, needs no microphone. -----
  function lsClearTimer() { if (ls && ls.timer) { clearInterval(ls.timer); ls.timer = null; } }
  function lsStopAll() { if (ls) { lsClearTimer(); ls = null; } }
  const lsCard = () => ls.set.questions[ls.i];
  const lsHere = (tok) => !!ls && view.name === 'listen' && ls.tok === tok;
  function lsPrepared(q) {
    if (!q.answerRef) return '';
    const entry = C.answersList(db).find((x) => x.id === q.answerRef);
    return entry && entry.text ? C.fillParts(entry.text, db.interview).map((x) => x.text).join('') : '';
  }
  function lsSpeak(text, tok, onEnd, what) {
    V.speak(sayChunks(text), voiceOpts({
      onEnd: () => { if (lsHere(tok)) onEnd(); },
      onBlocked: () => { if (lsHere(tok)) { ls.state = 'blocked'; ls.blocked = what; render(true); } },
      onError: (code) => { if (!lsHere(tok)) return; if (code === 'unsupported') onEnd(); else { ls.state = 'blocked'; ls.blocked = what; render(true); } }
    }));
  }
  function lsSayQuestion() {
    const q = lsCard();
    const tok = ++ls.tok;
    ls.state = 'q';
    V.wakeOn();
    lsSpeak(q.text, tok, () => lsWait(ls.pause * 1000), 'question');
    render(true);
  }
  function lsWait(ms) {
    const tok = ++ls.tok;
    ls.state = 'pause';
    ls.endsAt = Date.now() + ms;
    lsClearTimer();
    ls.timer = setInterval(() => {
      if (!lsHere(tok)) return;
      const left = ls.endsAt - Date.now();
      if (left <= 0) { lsClearTimer(); lsSayAnswer(); return; }
      const el = $('lsLeft'); if (el) el.textContent = String(Math.ceil(left / 1000));
    }, 250);
    render(true);
  }
  function lsSayAnswer() {
    const q = lsCard();
    const tok = ++ls.tok;
    lsClearTimer();
    ls.state = 'a';
    ls.said = C.listenAnswerText(q, ls.read, lsPrepared(q), getSettings().fullAnswers === true);
    lsSpeak(ls.said, tok, () => { ls.state = 'end'; render(true); }, 'answer');
    render(true);
  }
  function lsPauseToggle() {
    if (!ls) return;
    if (ls.state === 'paused') {
      const was = ls.paused; ls.paused = null;
      if (was.state === 'q') return lsSayQuestion();
      if (was.state === 'pause') return lsWait(Math.max(1000, was.left));
      return lsSayAnswer();
    }
    if (ls.state !== 'q' && ls.state !== 'pause' && ls.state !== 'a') return;
    const left = ls.state === 'pause' ? ls.endsAt - Date.now() : 0;
    ls.tok += 1;
    V.cancel();
    lsClearTimer();
    ls.paused = { state: ls.state, left };
    ls.state = 'paused';
    render(true);
  }
  function lsMove(d) {
    if (!ls) return;
    const n = ls.i + d;
    if (n < 0 || n >= ls.set.questions.length) return;
    ls.tok += 1;
    V.cancel();
    lsClearTimer();
    ls.i = n;
    ls.state = 'ready';
    ls.paused = null;
    ls.said = '';
    render();
  }
  function lsHear() {
    if (!ls || ls.state !== 'blocked') return;
    if (ls.blocked === 'answer') lsSayAnswer(); else lsSayQuestion();
  }
  function lsStop() {
    const t = ls ? ls.trackId : null;
    go(t && db.tracks[t] ? { name: 'track', trackId: t } : { name: 'home' });
  }

  VIEWS.listen = function renderListen() {
    if (!ls) return h('p', null, 'Nothing is playing. Choose Listen on a track page.');
    const p = db.tracks[ls.trackId];
    $('crumb').textContent = '/ ' + (p ? p.name : '') + ' / Listen';
    const q = lsCard();
    const n = ls.set.questions.length;
    const root = h('div');
    root.appendChild(h('div', { class: 'row between' }, h('h1', null, 'Listen'), h('button', { id: 'lsStopBtn', onclick: lsStop }, 'Stop listening')));
    const card = h('div', { class: 'card', id: 'listenCard' });
    card.appendChild(h('div', { class: 'row small muted' }, h('span', null, 'Card ' + (ls.i + 1) + ' of ' + n), kindPill(C.kindOf(q)), h('span', null, p ? areaName(p, q.area) : '')));
    card.appendChild(h('div', { class: 'qtext', id: 'qtext' }, q.text));
    const status = (...kids) => h('div', { class: 'vzstatus', id: 'lsStatus', 'aria-live': 'polite' }, ...kids);
    const btn = (id, label, onclick, primary, disabled) => h('button', { id, class: primary ? 'primary' : '', disabled: !!disabled, onclick }, label);
    const main = h('div', { class: 'row vzbtns' });
    switch (ls.state) {
      case 'q': card.appendChild(status('Listening to the question...')); main.appendChild(btn('lsPauseBtn', 'Pause', lsPauseToggle)); break;
      case 'pause':
        card.appendChild(status('Say the answer yourself now. The answer is read in ', h('b', { id: 'lsLeft' }, String(Math.max(0, Math.ceil((ls.endsAt - Date.now()) / 1000)))), ' seconds.'));
        main.appendChild(btn('lsSkipBtn', 'Read it now', () => lsSayAnswer(), true)); main.appendChild(btn('lsPauseBtn', 'Pause', lsPauseToggle)); break;
      case 'a': case 'end': case 'blocked':
        card.appendChild(status(ls.state === 'a' ? 'Listening to the answer...' : ls.state === 'end' ? 'That is the end of this card.' : 'The voice did not start. Your device may need a tap, or the sound may be off (check the volume and the silent switch).'));
        if (ls.said) card.appendChild(h('div', { class: 'explain', id: 'lsText' }, ls.said));
        if (ls.state === 'a') main.appendChild(btn('lsPauseBtn', 'Pause', lsPauseToggle));
        if (ls.state === 'blocked') main.appendChild(btn('lsHearBtn', 'Tap to hear it', lsHear, true));
        if (ls.state === 'end') main.appendChild(btn('lsReplayBtn', 'Replay this card', () => lsSayQuestion()));
        break;
      case 'paused': card.appendChild(status('Paused.')); main.appendChild(btn('lsPauseBtn', 'Resume', lsPauseToggle, true)); break;
      default: card.appendChild(status('Press Start. The question is read, there is a pause for you to answer, then the ' + (ls.read === 'answer' ? 'full answer' : ls.read === 'prepared' ? 'answer you prepared (or the key points)' : 'key points') + ' are read.')); main.appendChild(btn('lsStartBtn', 'Start' + kbd(' (Enter)'), () => lsSayQuestion(), true));
    }
    card.appendChild(main);
    card.appendChild(h('div', { class: 'row vzbtns' }, btn('lsPrevBtn', 'Previous', () => lsMove(-1), false, ls.i === 0), btn('lsNextBtn', 'Next card', () => lsMove(1), ls.state === 'end' && ls.i < n - 1, ls.i >= n - 1)));
    if (ls.state === 'end' && ls.i >= n - 1) card.appendChild(h('div', { class: 'note soft', id: 'lsLast' }, 'That was the last card. Choose Stop listening when you are done.'));
    root.appendChild(card);
    return root;
  };
  document.addEventListener('keydown', (e) => {
    if (view.name !== 'listen' || !ls || document.querySelector('.modal-back')) return;
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT') return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'enter') { e.preventDefault(); if (ls.state === 'ready') lsSayQuestion(); else if (ls.state === 'blocked') lsHear(); else if (ls.state === 'end') lsSayQuestion(); else if (ls.state === 'pause') lsSayAnswer(); }
    else if (k === 'arrowright') lsMove(1);
    else if (k === 'arrowleft') lsMove(-1);
    else if (k === 'p' || k === ' ') { e.preventDefault(); lsPauseToggle(); }
  });

  function openListen(p) {
    if (!V.supported()) { voiceUnavailable('Listen'); return; }
    const st = voiceCfg();
    const countSel = h('select', { 'aria-label': 'Number of cards', id: 'listenCount' }, C.VOICE_COUNTS.map((n) => h('option', { value: String(n) }, String(n))));
    countSel.value = String(st.listenCount);
    const areaSel = h('select', { 'aria-label': 'Area', id: 'listenArea' }, h('option', { value: 'all' }, 'All areas'), p.areas.map((d) => h('option', { value: d.id }, d.name)));
    const focus = h('input', { type: 'checkbox', id: 'listenFocus', checked: st.focus });
    const pauseSel = h('select', { 'aria-label': 'Pause', id: 'listenPause' }, C.LISTEN_PAUSES.map((n) => h('option', { value: String(n) }, n + ' seconds')));
    pauseSel.value = String(st.listenPause);
    const readSel = h('select', { 'aria-label': 'What is read after the pause', id: 'listenRead' }, C.LISTEN_READS.map((r) => h('option', { value: r.id }, r.name)));
    readSel.value = st.listenRead;
    const info = h('p', { class: 'small muted', id: 'listenInfo' });
    const cfg = () => ({ count: Number(countSel.value), format: 'random', area: areaSel.value, focusWeak: focus.checked });
    const refresh = () => { const plan = C.planMock(db, p.id, Object.assign({ kinds: ['recall', 'walkthrough'] }, cfg())); info.textContent = plan.total ? plan.total + ' cards, in random order.' : 'No cards match these choices.'; };
    [countSel, areaSel, focus].forEach((x) => x.addEventListener('change', refresh));
    refresh();
    const body = h('div', { class: 'vzdialog' },
      h('p', { class: 'small muted', style: 'margin-top:0' }, 'For studying without looking at the screen. The voice reads a question, waits while you answer out loud, then reads the answer. Nothing is saved and no microphone is used.'),
      h('div', { class: 'row' }, h('label', null, 'Cards ', countSel), h('label', null, 'Technical area ', areaSel)),
      h('div', null, h('label', null, focus, ' Focus on cards I have been missing')),
      h('div', { class: 'row' }, h('label', null, 'Pause for my answer ', pauseSel)),
      h('div', { class: 'row' }, h('label', null, 'Then read ', readSel)),
      voiceBox(),
      info);
    modal('Listen', body, [{ label: 'Cancel', value: null }, { label: 'Start listening', value: 'go', kind: 'primary' }]).then((v) => {
      if (v !== 'go') return;
      const c = cfg();
      setSettings({ listenCount: c.count, listenPause: Number(pauseSel.value), listenRead: readSel.value, voiceFocus: c.focusWeak });
      const set = C.buildVoiceSet(db, p.id, c);
      if (!set) return toast('No cards match these choices.');
      const cf = voiceCfg();
      vzStopAll();
      ls = { set, trackId: p.id, i: 0, state: 'ready', read: cf.listenRead, pause: cf.listenPause, tok: 0, timer: null, endsAt: 0, paused: null, blocked: '', said: '' };
      go({ name: 'listen', trackId: p.id, fresh: true });
    });
  }


  // ---------- practice with a person (1.3.15) ----------
  // A friend runs a mock interview on this device: they ask the cards, run the clock, give hints, tick the points they heard, and rate and tag each answer.
  // The person only touches the device at the end ("Your turn") or to stop. The friend's data is in attempt.peer (see core.js); the person's own ratings are
  // attempt.answers, and only those count in the history. The card clock reuses the stopwatch state (sw); it is not saved.
  const PEER_FORMAT_NAMES = {
    full: 'Full loop (opening, screening, behavioral, closing)',
    phone: 'Phone screen (opening and screening questions)',
    behavioral: 'Behavioral round',
    random: 'Random order'
  };
  let peerRateOpen = false; // the "Your turn" list is open (not saved)

  function openPeer(p) {
    const st = getSettings();
    const formatNow = C.PEER_FORMATS.indexOf(st.peerFormat) >= 0 ? st.peerFormat : 'full';
    const formatSel = h('select', { 'aria-label': 'Format', id: 'peerFormat' }, C.PEER_FORMATS.map((f) => h('option', { value: f }, PEER_FORMAT_NAMES[f])));
    formatSel.value = formatNow;
    const countSel = h('select', { 'aria-label': 'Number of cards', id: 'peerCount' }, [5, 8, 10, 15].map((n) => h('option', { value: String(n) }, String(n))));
    countSel.value = String([5, 8, 10, 15].indexOf(Number(st.peerCount)) >= 0 ? st.peerCount : 8);
    const gap = h('input', { type: 'checkbox', id: 'peerGap', checked: st.peerGap !== false });
    const salary = h('input', { type: 'checkbox', id: 'peerSalary', checked: formatNow === 'phone' || !!st.peerSalary });
    const focus = h('input', { type: 'checkbox', id: 'peerFocus', checked: !!st.peerFocus });
    const info = h('p', { class: 'small muted', id: 'peerInfo' });
    const cfg = () => ({ count: Number(countSel.value), format: formatSel.value, includeGap: gap.checked, includeSalary: salary.checked, focusWeak: focus.checked });
    const STAGE_TEXT = [['opening', 'opening'], ['gap', 'about a gap'], ['salary', 'about salary'], ['behavioral', 'behavioral'], ['technical', 'other'], ['closing', 'closing']];
    const refresh = () => {
      const f = formatSel.value;
      const screenOk = f === 'full' || f === 'phone' || f === 'random';
      gap.disabled = !screenOk; salary.disabled = !screenOk;
      const plan = C.planPeer(db, p.id, cfg());
      let text;
      if (!plan.total) text = 'No cards match these choices.';
      else if (f === 'random') text = plan.total + ' cards in random order.';
      else text = 'Plan (' + plan.total + ' cards, in this order): ' + STAGE_TEXT.filter(([k]) => plan.counts[k]).map(([k, label]) => plan.counts[k] + ' ' + label).join(', ') + '.';
      const notes = plan.notes.filter((n) => !/technical/i.test(n));
      info.textContent = text + (notes.length ? ' ' + notes.join(' ') : '');
    };
    formatSel.addEventListener('change', () => { salary.checked = formatSel.value === 'phone'; refresh(); });
    [countSel, gap, salary, focus].forEach((x) => x.addEventListener('change', refresh));
    refresh();
    const body = h('div', null,
      h('p', { class: 'small muted', style: 'margin-top:0' }, 'Hand this device to your friend. They ask the questions, run the clock, give you a hint when you ask, tick the points they heard and rate each answer. You do not touch the device until the end. Your friend can see everything in the app, including your stories and prepared answers.'),
      h('div', { class: 'row' }, h('label', null, 'Format ', formatSel)),
      h('div', { class: 'row' }, h('label', null, 'Cards ', countSel)),
      h('div', null, h('label', null, focus, ' Focus on cards I have been missing (up to half of each stage)')),
      h('div', null, h('label', null, gap, ' Include questions about my gap and why I left')),
      h('div', null, h('label', null, salary, ' Include salary questions')),
      info);
    modal('Practice with a person', body, [{ label: 'Cancel', value: null }, { label: 'Start', value: 'go', kind: 'primary' }]).then((v) => {
      if (v !== 'go') return;
      const c = cfg();
      setSettings({ peerCount: c.count, peerFormat: c.format, peerGap: c.includeGap, peerSalary: c.includeSalary, peerFocus: c.focusWeak });
      const set = C.buildPeerSet(db, p.id, c);
      if (!set) return toast('No cards match these choices.');
      startPeer(p, set);
    });
  }

  function startPeer(track, set) {
    try { attempt = C.createPeerAttempt({ track, set, now: Date.now() }); } catch (e) { return toast(e.message); }
    peerRateOpen = false;
    C.saveAttempt(db, attempt);
    save();
    pushPrev(view);
    view = { name: 'take' };
    render();
    startTimer();
  }

  // The card clock starts by itself when an unasked card is on the screen and the run is not paused (Restart clock sets it to 0 and it starts again).
  function peerClockEnsure(q) {
    swSync(q.id);
    if (!sw.running && attempt.clock.running && !attempt.checked[q.id]) { sw.since = Date.now(); sw.running = true; }
  }
  const peerAimText = (q) => { const t = C.peerAim(q); return 'Aim for ' + t[0] + ' to ' + t[1] + ' seconds.'; };
  const ratingTone = (r) => (r === 'got' ? 'good' : r === 'partly' ? 'warn' : r ? 'bad' : '');

  // The friend's side of one card, as small pills: rating, tags, hint used, spoken time against the aim.
  function peerFeedbackPills(a, q, withMine) {
    const d = C.peerData(a);
    const f = d.ratings[q.id];
    const mine = a.answers && a.answers[q.id] && a.answers[q.id][0];
    const out = [h('span', { class: 'pill ' + ratingTone(f) }, f ? 'Your friend: ' + C.RATING_LABEL[f] : 'Your friend: not rated')];
    if (withMine) {
      const m = C.RATINGS.indexOf(mine) >= 0 ? mine : null;
      out.push(h('span', { class: 'pill ' + ratingTone(m) }, m ? 'You: ' + C.RATING_LABEL[m] : 'You: not rated'));
      if (f && m && f !== m) out.push(h('span', { class: 'pill warn' }, C.RATINGS.indexOf(m) < C.RATINGS.indexOf(f) ? 'You rated yourself higher' : 'You rated yourself lower'));
    }
    (d.tags[q.id] || []).forEach((t) => out.push(h('span', { class: 'pill ' + (C.PEER_TAGS.find((x) => x.id === t).tone === 'good' ? 'good' : 'warn') }, C.peerTagName(t))));
    if (d.hints[q.id]) out.push(h('span', { class: 'pill' }, 'Hint used'));
    const ms = d.spokeMs[q.id];
    if (ms != null) {
      const t = C.peerAim(q), s = ms / 1000;
      out.push(h('span', { class: 'pill ' + (s > t[1] ? 'bad' : s < t[0] ? 'warn' : 'good') }, 'Spoke ' + C.formatDuration(ms) + (s > t[1] ? ' (over the aim)' : s < t[0] ? ' (under the aim)' : ' (inside the aim)')));
    }
    return out;
  }

  function peerTake() {
    const a = attempt;
    $('crumb').textContent = '/ ' + db.tracks[a.trackId].name + ' / Practice with a person';
    return a.peer.phase === 'yourTurn' ? peerYourTurn() : peerRoundView();
  }

  function peerRoundView() {
    const a = attempt;
    const q = C.currentQuestion(a);
    if (hintFor && hintFor !== a.id + ':' + q.id) { hintFor = ''; hintLevel = 1; } // the hint belongs to one visit to one card
    if (showAllFor && showAllFor !== a.id + ':' + q.id) showAllFor = '';
    const kind = C.kindOf(q);
    const checked = !!a.checked[q.id];
    const total = a.questions.length;
    const d = C.peerData(a);
    const root = h('div');
    root.appendChild(h('div', { class: 'take-head' },
      h('span', { class: 'muted', id: 'peerCardNo' }, 'Card ' + (a.currentIndex + 1) + ' of ' + total),
      h('span', { class: 'pill', id: 'peerAsked' }, C.peerAskedCount(a) + ' asked'),
      h('span', { style: 'flex:1' }),
      h('button', { id: 'peerPauseBtn', onclick: doPause }, 'Pause' + kbd(' (P)')),
      h('button', { id: 'peerEndBtn', onclick: () => peerEndFlow(true) }, 'End practice')));
    const left = h('div', { class: 'card' });
    left.appendChild(h('div', { class: 'row small muted' }, kindPill(kind), C.phaseOf(q) !== 'technical' ? h('span', { class: 'pill', id: 'stagePill' }, C.PHASE_LABEL[C.phaseOf(q)]) : null,
      d.hints[q.id] || (!checked && hintFor === a.id + ':' + q.id) ? h('span', { class: 'pill', id: 'hintUsedPill' }, 'Hint used') : null));
    left.appendChild(h('div', { class: 'qtext', id: 'qtext' }, q.text));
    if (!checked) {
      peerClockEnsure(q);
      left.appendChild(h('div', { class: 'stopwatch', id: 'stopwatch' },
        h('span', { id: 'swText', class: 'swtime ' + swClass(q, swMs()), 'aria-label': 'clock' }, C.formatDuration(swMs())),
        h('button', { id: 'peerRestartBtn', onclick: () => swReset(q) }, 'Restart clock'),
        h('span', { class: 'small muted' }, peerAimText(q))));
      left.appendChild(h('div', { class: 'note soft' }, 'Ask the question and listen. Tap "Answer finished" when the answer is done.'));
      left.appendChild(h('button', { class: 'primary', id: 'peerDoneBtn', onclick: () => peerDone(q) }, 'Answer finished' + kbd(' (Enter)')));
      const hb = hintBlock(q);
      if (hb) { left.appendChild(hb); if (hintFor === a.id + ':' + q.id) C.peerMarkHint(a, q); }
    } else {
      const ms = d.spokeMs[q.id];
      if (ms != null) {
        const t = C.peerAim(q), s = ms / 1000;
        left.appendChild(h('div', { class: 'small', id: 'spoke' }, 'Spoke for ' + C.formatDuration(ms) + ' (aim: ' + t[0] + ' to ' + t[1] + ' seconds): ' + (s > t[1] ? 'over the aim.' : s < t[0] ? 'under the aim.' : 'inside the aim.')));
      }
      revealedBody(a, q, kind, left, 'checklist');
      const cur = d.ratings[q.id];
      left.appendChild(h('div', { class: 'ratebox' }, h('div', { class: 'small muted' }, 'Your friend\'s rating of this answer'),
        h('div', { class: 'row', id: 'peerRatingRow' }, C.RATINGS.map((r, i) => h('button', { class: 'rate ' + r + (cur === r ? ' on' : ''), 'data-rating': r, 'aria-pressed': cur === r ? 'true' : 'false', onclick: () => peerRateTap(q, r) }, (i + 1) + '. ' + C.RATING_LABEL[r])))));
      const tags = d.tags[q.id] || [];
      left.appendChild(h('div', { class: 'peertags', id: 'peerTags' }, h('div', { class: 'small muted' }, 'Tags (optional): tap any that fit'),
        h('div', { class: 'row' }, C.PEER_TAGS.map((t) => h('button', { class: 'tagbtn ' + t.tone + (tags.indexOf(t.id) >= 0 ? ' on' : ''), 'data-tag': t.id, 'aria-pressed': tags.indexOf(t.id) >= 0 ? 'true' : 'false', onclick: () => peerTagTap(q, t.id) }, t.name)))));
    }
    // Previous / Next card sit right under the rating and tags, so they never end up below a long prepared answer.
    const last = a.currentIndex === total - 1;
    left.appendChild(h('div', { class: 'row takenav', style: 'margin-top:14px' },
      h('button', { id: 'peerPrevBtn', disabled: a.currentIndex === 0, onclick: () => peerMove(-1) }, 'Previous'),
      h('button', { id: 'peerNextBtn', class: checked ? 'primary' : '', onclick: () => peerNext() }, last ? 'Finish round' : 'Next card')));
    // The model answer, your prepared answer, follow-ups and stories: for checking against, below the buttons.
    if (checked) revealedBody(a, q, kind, left, 'reference');
    root.appendChild(h('div', { class: 'take peerlayout' }, left));
    if (!a.clock.running) {
      root.appendChild(h('div', { class: 'overlay', id: 'pauseOverlay' }, h('div', { class: 'card', style: 'text-align:center;min-width:300px' },
        h('h2', { style: 'margin-top:0' }, 'Paused'),
        h('p', { class: 'muted' }, 'The clock is stopped. Cards are hidden while paused.'),
        h('button', { class: 'primary', id: 'resumeBtn', onclick: doResume }, 'Continue'))));
      setTimeout(() => { const b = $('resumeBtn'); if (b) b.focus(); }, 0);
    }
    return root;
  }

  function peerDone(q) {
    if (!attempt.clock.running) return;
    swSync(q.id);
    swStop();
    if (C.peerAnswerDone(attempt, q, sw.elapsed)) { persist(); render(true); startTimerKeep(); }
  }
  function peerRateTap(q, r) {
    if (!attempt.clock.running) return;
    if (C.peerRate(attempt, q, r)) { persist(); render(true); startTimerKeep(); }
  }
  function peerTagTap(q, t) {
    if (!attempt.clock.running) return;
    if (C.peerToggleTag(attempt, q, t)) { persist(); render(true); startTimerKeep(); }
  }
  function peerMove(d) {
    if (!attempt.clock.running) return;
    const i = attempt.currentIndex + d;
    if (i < 0 || i >= attempt.questions.length) return;
    swStop();
    C.goTo(attempt, i);
    persist();
    render();
  }
  function peerNext() {
    if (!attempt.clock.running) return;
    if (attempt.currentIndex < attempt.questions.length - 1) peerMove(1); else peerEndFlow(false);
  }

  // Keys in the round: arrows move, P pauses, H is the normal hint key, Enter finishes the answer and then moves on, 1 2 3 rate. Everything else is ignored.
  // Returns true when the key was handled (or ignored on purpose), false to let the normal hint key code run.
  function peerKey(e, k, q) {
    if (attempt.peer.phase !== 'round') return true;
    if (k === 'arrowright') { peerNext(); e.preventDefault(); }
    else if (k === 'arrowleft') { peerMove(-1); e.preventDefault(); }
    else if (k === 'p') doPause();
    else if (k === 'h') return !(!attempt.checked[q.id] && ((Array.isArray(q.themes) && q.themes.length) || C.hintCardKind(q)));
    else if (k === 'enter') { e.preventDefault(); if (!attempt.checked[q.id]) peerDone(q); else peerNext(); }
    else if (attempt.checked[q.id] && /^[1-3]$/.test(k)) peerRateTap(q, C.RATINGS[Number(k) - 1]);
    return true;
  }

  // "End practice" always asks; "Finish round" (last card) asks only when some cards were not asked.
  async function peerEndFlow(always) {
    if (!attempt || !attempt.clock.running || attempt.peer.phase !== 'round') return;
    swStop();
    const asked = C.peerAskedCount(attempt);
    const unasked = attempt.questions.length - asked;
    if (always || unasked) {
      const lines = [];
      if (!asked) lines.push('Nothing has been asked yet, so nothing will be saved.');
      else {
        lines.push(asked + (asked === 1 ? ' card was' : ' cards were') + ' asked.');
        if (unasked) lines.push(unasked + (unasked === 1 ? ' card was' : ' cards were') + ' not asked and will not count.');
      }
      const ok = await modal(always ? 'End practice?' : 'Finish the round?', h('div', null, lines.map((t) => h('p', null, t))),
        [{ label: 'Keep going', value: false }, { label: always ? 'End practice' : 'Finish round', value: true, kind: 'primary' }]);
      if (!ok) { if (attempt) render(true); return; }
    }
    if (!attempt || attempt.peer.phase !== 'round') return;
    peerRoundOver();
  }

  function peerRoundOver() {
    swStop();
    const trackId = attempt.trackId;
    const r = C.peerEndRound(attempt, Date.now());
    if (!r.asked) {
      stopTimer();
      C.deleteAttempt(db, attempt.id);
      dropRun(attempt.id);
      attempt = null;
      saveNow();
      go({ name: 'track', trackId });
      toast('Nothing was asked, so nothing was saved.');
      return;
    }
    peerRateOpen = false;
    persist();
    saveNow();
    render();
  }

  function peerYourTurn() {
    const a = attempt;
    const root = h('div');
    if (!peerRateOpen) {
      const n = a.questions.length;
      root.appendChild(h('div', { class: 'card', id: 'peerRoundDone' },
        h('h2', { style: 'margin-top:0' }, 'Round finished'),
        h('p', null, n + (n === 1 ? ' card was' : ' cards were') + ' asked' + (a.peer.planned > n ? ' (of ' + a.peer.planned + ' planned)' : '') + '. You can take the device back now.'),
        h('p', { class: 'small muted' }, 'Your turn is optional. You rate how you think each answer went, with your friend\'s rating shown beside each card. A card you do not rate counts as nothing in your history.'),
        h('div', { class: 'row' },
          h('button', { class: 'primary', id: 'peerYourTurnBtn', onclick: () => { peerRateOpen = true; render(); } }, 'Your turn: rate yourself'),
          h('button', { id: 'peerSkipTurnBtn', onclick: () => finish(false) }, 'Skip and see results'))));
      return root;
    }
    root.appendChild(h('div', { class: 'row between' }, h('h2', { style: 'margin:0' }, 'Your turn'),
      h('button', { class: 'primary', id: 'peerResultsBtn', onclick: () => finish(false) }, 'Done, see results')));
    root.appendChild(h('p', { class: 'small muted' }, 'Tap how you think each answer went. Tap the same button again to clear it. A card you leave unrated counts as nothing.'));
    a.questions.forEach((q, i) => {
      const cur = a.answers[q.id] && a.answers[q.id][0];
      root.appendChild(h('div', { class: 'card peerturn', 'data-qid': q.id },
        h('div', { class: 'row small muted' }, h('strong', null, 'Card ' + (i + 1)), peerFeedbackPills(a, q, false)),
        h('div', { class: 'qtext' }, q.text),
        h('div', { class: 'row' }, C.RATINGS.map((r) => h('button', { class: 'rate ' + r + (cur === r ? ' on' : ''), 'data-rating': r, 'aria-pressed': cur === r ? 'true' : 'false', onclick: () => peerSelfTap(q, r) }, C.RATING_LABEL[r])))));
    });
    root.appendChild(h('div', { class: 'row', style: 'margin:10px 0' }, h('button', { class: 'primary', id: 'peerResultsBtn2', onclick: () => finish(false) }, 'Done, see results')));
    return root;
  }
  function peerSelfTap(q, r) {
    if (C.peerSelfRate(attempt, q, r)) { persist(); render(true); }
  }

  // ----- Results for a run with a person -----
  function peerCounts(label, c, id, none) {
    return h('div', { class: 'peercount', id }, h('div', { class: 'small muted' }, label),
      c.rated ? h('div', { class: 'row' }, h('span', { class: 'pill good' }, c.got + ' got it'), h('span', { class: 'pill warn' }, c.partly + ' partly'), h('span', { class: 'pill bad' }, c.missed + ' missed'),
        c.unrated ? h('span', { class: 'pill' }, c.unrated + ' not rated') : null)
        : h('div', { class: 'small' }, none));
  }
  function peerResultsTop(a) {
    const ps = C.peerSummary(a);
    const bits = [ps.asked + (ps.notAsked ? ' of ' + ps.planned : '') + (ps.asked === 1 ? ' card asked.' : ' cards asked.')];
    if (ps.hintsUsed) bits.push('Hint used on ' + ps.hintsUsed + '.');
    if (ps.averageSpokeMs != null) bits.push('Average answer ' + C.formatDuration(ps.averageSpokeMs) + ' (' + ps.overAim + ' over the aim, ' + ps.underAim + ' under).');
    if (ps.roundMs != null) bits.push('Round time ' + C.formatDuration(ps.roundMs) + '.');
    const basisText = ps.basis === 'self' ? 'The tables and the review below use your ratings. Your friend\'s ratings are feedback.'
      : ps.basis === 'friend' ? 'You did not rate yourself, so the tables below show your friend\'s ratings. They are not added to your history or to "Cards I keep missing".'
        : 'Nobody rated these cards, so the tables below are empty.';
    const card = h('div', { class: 'card', id: 'peerTop' },
      h('div', { class: 'row', style: 'gap:30px;align-items:flex-start' },
        peerCounts('Your friend rated', ps.friend, 'peerFriendCounts', 'Your friend did not rate any card.'),
        peerCounts('You rated', ps.self, 'peerSelfCounts', 'You did not rate yourself, so no card counts in your history.')),
      h('div', { class: 'small muted', style: 'margin-top:10px', id: 'peerFacts' }, bits.join(' ')),
      ps.gaps.length ? h('div', { class: 'small', id: 'peerGaps', style: 'margin-top:6px' }, ps.gaps.length + (ps.gaps.length === 1 ? ' card was' : ' cards were') + ' rated differently by you and your friend (see Review).') : null,
      h('div', { class: 'small muted', id: 'peerBasis', style: 'margin-top:6px' }, basisText));
    const tagIds = Object.keys(ps.tagCounts).sort((x, y) => ps.tagCounts[y] - ps.tagCounts[x] || C.PEER_TAGS.findIndex((t) => t.id === x) - C.PEER_TAGS.findIndex((t) => t.id === y));
    if (tagIds.length) {
      card.appendChild(h('div', { class: 'row', id: 'peerTagCounts', style: 'margin-top:8px' }, h('span', { class: 'small muted' }, 'Tags this round:'),
        tagIds.map((t) => h('span', { class: 'pill ' + (C.PEER_TAGS.find((x) => x.id === t).tone === 'good' ? 'good' : 'warn') }, C.peerTagName(t) + ' (' + ps.tagCounts[t] + ')'))));
    }
    const ta = h('textarea', { id: 'peerNote', 'aria-label': 'Overall note', placeholder: 'One overall note (optional), for example what to work on.', maxlength: String(C.PEER_NOTE_MAX), style: 'min-height:70px;margin-top:10px' });
    ta.value = ps.note;
    card.appendChild(ta);
    card.appendChild(h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { id: 'peerNoteBtn', onclick: () => {
      if (!C.peerSaveNote(db, a.id, ta.value)) return toast('This note could not be saved.');
      saveNow();
      toast('Note saved.');
    } }, 'Save note')));
    return card;
  }

  // "Feedback from friends": how often each tag came up in the last 6 runs with a person (track page).
  function peerFeedbackCard(p) {
    if (!C.isPeerTrack(p.id)) return null;
    const st = C.peerTagStats(db, p.id, 6);
    if (!st.runs) return null;
    const card = h('div', { class: 'card', id: 'peerFeedback' }, h('h3', { style: 'margin-top:0' }, 'Feedback from friends'),
      h('div', { class: 'small muted' }, 'How often each tag came up in your last ' + st.runs + (st.runs === 1 ? ' practice run' : ' practice runs') + ' with a person.'));
    if (!st.tags.length) card.appendChild(h('p', { class: 'small muted', style: 'margin-bottom:0' }, 'No tags were given yet.'));
    else card.appendChild(h('div', { class: 'row', style: 'margin-top:6px' }, st.tags.map((t) => h('span', { class: 'pill ' + (t.tone === 'good' ? 'good' : 'warn'), 'data-tag': t.id }, t.name + ': ' + t.runs + ' of ' + st.runs))));
    return card;
  }

  // ---------- results ----------
  VIEWS.results = function renderResults() {
    const a = db.attempts[view.attemptId];
    if (!a) return h('p', null, 'This result no longer exists.');
    const p = db.tracks[a.trackId];
    if (!p) return h('p', null, 'The track for this result was removed.');
    $('crumb').textContent = '/ ' + p.name + ' / results';
    const peer = C.isPeerAttempt(a);
    const va = peer ? C.peerViewAttempt(a) : a; // a run with a person is read by your ratings, or by your friend's when you rated none
    const s = C.summarize(va, p, allAreas());
    const root = h('div');
    root.appendChild(h('div', { class: 'row between' }, h('h1', null, 'Results'),
      h('button', { onclick: () => go({ name: 'track', trackId: p.id }) }, 'Back to ' + p.name)));
    root.appendChild(peer ? peerResultsTop(a) : h('div', { class: 'card' },
      h('div', { class: 'row', style: 'gap:30px' },
        h('div', null, h('div', { class: 'big', id: 'gotPct' }, pctText(s.percent)), h('div', { class: 'muted small' }, s.correctCount + ' of ' + s.total + ' got it')),
        h('div', { class: 'row' },
          h('span', { class: 'pill good', id: 'cntGot' }, s.correctCount + ' got it'),
          h('span', { class: 'pill warn', id: 'cntPartly' }, s.partlyCount + ' partly'),
          h('span', { class: 'pill bad', id: 'cntMissed' }, s.incorrectCount + ' missed'),
          h('span', { class: 'pill', id: 'cntUnanswered' }, s.unansweredCount + ' unanswered'))),
      h('div', { class: 'small muted', style: 'margin-top:10px' },
        attemptLabel(a) + ' (' + a.mode + ' mode). Time used: ' + C.formatDuration(s.timeUsedMs) + (a.limitMs ? ' of ' + C.formatDuration(a.limitMs) : '') +
        '. Paused: ' + C.formatDuration(s.pausedMs) + '. ' + s.flaggedCount + ' flagged.' + (s.timedOut ? ' Submitted automatically when time ran out.' : '') +
        ' Partly counts as missed when the app picks cards for you to review.' +
        (a.shuffle && ((a.shuffle.questions) || (a.shuffle.options && a.questions.some((q) => C.kindOf(q) === 'mc'))) ? ' Order was shuffled (' + [a.shuffle.questions ? 'cards' : null, (a.shuffle.options && a.questions.some((q) => C.kindOf(q) === 'mc')) ? 'multiple-choice answers' : null].filter(Boolean).join(' and ') + ').' : ''))));

    if (C.isVoiceAttempt(a)) { const vl = voiceSummaryLine(a); if (vl) root.appendChild(vl); }
    if (a.rotationOut && a.rotationOut.length) {
      root.appendChild(h('div', { class: 'card', id: 'rotationOut' }, h('strong', null, a.rotationOut.length === 1 ? 'One card left your rotation' : a.rotationOut.length + ' cards left your rotation'),
        h('div', { class: 'small muted' }, 'You got ' + (a.rotationOut.length === 1 ? 'it' : 'them') + ' enough times in a row. Open a card below and tap Keep in rotation to put it back.'),
        h('ul', null, a.rotationOut.map((x) => h('li', null, x.text.length > 120 ? x.text.slice(0, 120) + '...' : x.text)))));
    }
    if (s.perKind.length > 1) {
      root.appendChild(h('h2', null, 'By type'));
      root.appendChild(h('div', { class: 'card' }, h('table', null, h('thead', null, h('tr', null, ['Type', 'Got it', 'Partly', 'Cards'].map((x) => h('th', null, x)))),
        h('tbody', null, s.perKind.map((k) => h('tr', null, h('td', null, KIND_LABEL[k.kind] || k.kind), h('td', null, k.correct + ' (' + pctText(k.percent) + ')'), h('td', null, String(k.partly)), h('td', null, String(k.total))))))));
    }
    if (s.perPhase.length > 1) {
      root.appendChild(h('h2', null, 'By stage'));
      root.appendChild(h('div', { class: 'card', id: 'stageTable' }, h('table', null, h('thead', null, h('tr', null, ['Stage', 'Got it', 'Partly', 'Cards'].map((x) => h('th', null, x)))),
        h('tbody', null, s.perPhase.map((k) => h('tr', null, h('td', null, k.name), h('td', null, k.correct + ' (' + pctText(k.percent) + ')'), h('td', null, String(k.partly)), h('td', null, String(k.total))))))));
    }
    root.appendChild(h('h2', null, 'By area'));
    root.appendChild(h('div', { class: 'card' }, h('table', null, h('thead', null, h('tr', null, ['Area', 'Got it', 'Partly', ''].map((x) => h('th', null, x)))),
      h('tbody', null, s.perArea.map((d) => h('tr', null, h('td', null, d.name),
        h('td', null, d.total ? d.correct + '/' + d.total + ' (' + pctText(d.percent) + ')' : 'no cards'), h('td', null, d.total ? String(d.partly) : ''), h('td', { style: 'width:160px' }, d.total ? bar(d.percent) : null)))))));
    root.appendChild(h('h2', null, 'By topic'));
    root.appendChild(h('div', { class: 'card' }, h('table', null, h('thead', null, h('tr', null, ['Topic (weakest first)', 'Got it', 'Partly', ''].map((x) => h('th', null, x)))),
      h('tbody', null, s.perTopic.map((t) => h('tr', null, h('td', null, t.topic), h('td', null, t.correct + '/' + t.total + ' (' + pctText(t.percent) + ')'), h('td', null, String(t.partly)), h('td', { style: 'width:160px' }, bar(t.percent))))))));

    const missed = peer && C.peerBasis(a) === 'none' ? [] : C.missedQuestionIds(s);
    root.appendChild(h('div', { class: 'row', style: 'margin:14px 0' },
      h('button', { class: 'primary', id: 'retakeBtn', disabled: !missed.length, onclick: () => retake(a, p, missed) }, 'Practice the cards I missed or got partly (' + missed.length + ')'),
      h('button', { disabled: !missed.length, onclick: () => download('missed-' + p.id + '-' + stamp() + '.md', C.exportMissedMarkdown(va, p, Date.now()), 'text/markdown') }, 'Export missed cards'),
      h('button', { onclick: () => download('result-' + p.id + '-' + stamp() + '.json', JSON.stringify({ track: p.id, set: a.setId, mode: a.mode, startedAt: new Date(a.startedAt).toISOString(), summary: Object.assign({}, s, { items: undefined }, peer ? { peer: C.peerSummary(a) } : {}) }, null, 2), 'application/json') }, 'Export result summary')));

    if (a.kind === 'mock' && !peer) root.appendChild(feedbackCard(p, a));

    const filter = view.filter || 'all';
    const sel = h('select', { 'aria-label': 'Filter', onchange: (e) => { view.filter = e.target.value; render(true); } },
      [['all', 'All cards'], ['missed', 'Missed, partly or unanswered'], ['incorrect', 'Missed or wrong only'], ['partly', 'Partly only'], ['unanswered', 'Unanswered'], ['flagged', 'Flagged']].map(([v, t]) => h('option', { value: v, selected: v === filter }, t)));
    sel.value = filter;
    root.appendChild(h('h2', null, 'Review'));
    const items = C.filterItems(s.items, filter);
    const resKey = 'r:' + a.id;
    root.appendChild(h('div', { class: 'row', style: 'margin-bottom:10px' }, sel, items.some((x) => C.briefOf(a.questions[x.index])) ? fullAnswerButton(resKey, ansIsFull(resKey), true) : null));
    if (!items.length) root.appendChild(h('p', { class: 'muted' }, 'Nothing in this filter.'));
    items.forEach((it) => {
      const q = a.questions[it.index];
      const card = h('div', { class: 'card' },
        h('div', { class: 'row' }, h('strong', null, 'Card ' + (it.index + 1)), kindPill(it.kind),
          peer ? null : h('span', { class: 'pill ' + statusClass(it) }, statusText(it)),
          it.flagged ? h('span', { class: 'pill' }, 'flagged') : null,
          C.isKept(db, a, q) ? h('span', { class: 'pill good' }, 'in rotation') : null,
          h('span', { class: 'muted small' }, areaName(p, q.area) + (q.topic && q.topic !== areaName(p, q.area) ? ' / ' + q.topic : ''))),
        h('div', { class: 'qtext' }, q.text),
        C.isVoiceAttempt(a) ? voiceInfo(a, q) : null,
        peer ? h('div', { class: 'row small peerinfo', style: 'margin:6px 0' }, peerFeedbackPills(a, q, true)) : null,
        h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { class: 'keepResultBtn', 'data-i': String(it.index), onclick: () => { const r = C.toggleKept(db, a, q, Date.now()); if (r === null) toast('This card is not in your library any more (or was edited), so it cannot be kept.'); else { save(); render(true); } } }, C.isKept(db, a, q) ? 'Remove from rotation' : 'Keep in rotation')));
      if (it.kind === 'mc') {
        q.options.forEach((o, oi) => {
          const isC = q.correct.includes(o.id);
          const isS = it.selected.includes(o.id);
          card.appendChild(h('div', { class: 'opt ' + (isC ? 'good' : isS ? 'bad' : '') },
            h('span', { class: 'key' }, C.optionLabel(oi) + '.'), h('span', null, o.text + (isS ? '   (your answer)' : '') + (isC ? '   (correct)' : ''))));
        });
        card.appendChild(explainBlock(q, resKey, true));
      } else {
        const av = C.answerView(q, ansIsFull(resKey));
        const list = av.list;
        const walk = it.kind === 'walkthrough';
        if (!walk && av.answer) card.appendChild(h('div', { class: 'explain' }, av.answer));
        if (list.length) card.appendChild(h(walk ? 'ol' : 'ul', { class: 'checklist small' }, list.map((t, i) => h('li', { class: it.ticks.indexOf(i) >= 0 ? 'ticked' : '' }, (it.ticks.indexOf(i) >= 0 ? '[x] ' : '[ ] ') + t))));
        if (walk && av.answer) card.appendChild(h('div', { class: 'explain' }, av.answer));
        if (av.fullList.length) card.appendChild(fullListBlock(it.kind, av.fullList));
      }
      root.appendChild(card);
    });
    return root;
  };

  // Optional feedback pasted back from a chat with Claude, kept with a mock interview.
  function feedbackCard(p, a) {
    const logged = Object.values(db.sessions).filter((x) => x.attemptId === a.id).sort((x, y) => y.createdAt - x.createdAt);
    const card = h('div', { class: 'card', id: 'feedbackCard' }, h('h3', { style: 'margin-top:0' }, 'Feedback from Claude (optional)'),
      h('p', { class: 'small muted' }, 'If you also practiced this in a chat with Claude, paste its feedback summary here to keep it with this mock interview. The app stores it as a note and does not read it. Use "Practice with Claude" on the track page to get a prompt.'));
    logged.forEach((x) => card.appendChild(h('div', { class: 'explain', style: 'margin-bottom:8px' }, h('div', { class: 'small muted' }, dateText(x.createdAt)), x.feedback)));
    const ta = h('textarea', { id: 'resultFeedback', 'aria-label': 'Feedback from Claude', placeholder: 'Paste the feedback summary here.', style: 'min-height:90px' });
    card.appendChild(ta);
    card.appendChild(h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { id: 'resultLogBtn', onclick: () => {
      const r = C.addSession(db, { trackId: p.id, feedback: ta.value, attemptId: a.id }, Date.now());
      if (!r.ok) return toast(r.errors[0]);
      saveNow(); render(true);
    } }, 'Save feedback')));
    return card;
  }

  function retake(a, p, ids) {
    const set = { id: a.setId, title: a.setTitle + ' (missed)', questions: a.questions };
    start(p, set, a.mode, { questionIds: ids, retakeOf: a.id });
  }

  // ---------- banner ----------
  function readOnlyBanner() {
    return h('div', { class: 'card', style: 'border-color:var(--bad)' },
      h('strong', null, 'Saving is off.'), h('p', null, 'Your saved data could not be read (or was made by a newer app), so Interview Prep will not write over it. You can restore a backup file, or start fresh (this replaces the unreadable data).'),
      h('div', { class: 'row' },
        h('button', { onclick: openImport }, 'Restore from backup file...'),
        h('button', { class: 'danger', onclick: async () => {
          if (!(await confirmBox('Start fresh?', 'This replaces the saved data that could not be read. Automatic snapshots kept on this phone are not deleted.', 'Start fresh', 'danger'))) return;
          readOnly = false; db = C.createEmptyDb(); C.seedFresh(db, window.SEED || { tracks: [], sets: [] }, window.MINE);
          saveNow(); go({ name: 'home' });
        } }, 'Start fresh')));
  }

  // ---------- charts (plain SVG) ----------
  const SVGNS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attrs, ...kids) {
    const el = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach((k) => el.setAttribute(k, String(attrs[k])));
    kids.forEach((k) => { if (k != null) el.appendChild(typeof k === 'string' ? document.createTextNode(k) : k); });
    return el;
  }

  function scoreChart(points) {
    const W = 680, H = 250, L = 40, R = 14, T = 14, B = 30;
    const y = (v) => T + (1 - v / 100) * (H - T - B);
    const x = (i) => (points.length === 1 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (points.length - 1));
    const svg = svgEl('svg', { class: 'chart', viewBox: '0 0 ' + W + ' ' + H, width: '100%', role: 'img' });
    svg.appendChild(svgEl('title', {}, 'Share of cards you got, by attempt, oldest to newest. ' + points.map((p) => p.percent.toFixed(0) + '%').join(', ') + '.'));
    [0, 25, 50, 75, 100].forEach((v) => {
      svg.appendChild(svgEl('line', { class: 'grid', x1: L, x2: W - R, y1: y(v), y2: y(v) }));
      svg.appendChild(svgEl('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }, v + '%'));
    });
    if (points.length > 1) svg.appendChild(svgEl('polyline', { class: 'line', points: points.map((p, i) => x(i) + ',' + y(p.percent)).join(' ') }));
    points.forEach((p, i) => {
      svg.appendChild(svgEl('circle', { class: 'pt', cx: x(i), cy: y(p.percent), r: 5 },
        svgEl('title', {}, dateText(p.startedAt) + ' - ' + p.setTitle + ': ' + p.percent.toFixed(1) + '% got it')));
      if (points.length <= 14 || i % Math.ceil(points.length / 14) === 0) svg.appendChild(svgEl('text', { x: x(i), y: H - 10, 'text-anchor': 'middle' }, String(i + 1)));
    });
    return svg;
  }

  function sparkline(series) {
    const W = 120, Hh = 28;
    const vals = series.filter((v) => v != null);
    const svg = svgEl('svg', { class: 'spark', viewBox: '0 0 ' + W + ' ' + Hh, width: W, height: Hh, role: 'img' },
      svgEl('title', {}, vals.length ? 'Trend: ' + vals.map((v) => v.toFixed(0) + '%').join(', ') : 'No data'));
    const n = series.length;
    const x = (i) => (n === 1 ? W / 2 : 3 + (i * (W - 6)) / (n - 1));
    const y = (v) => 3 + (1 - v / 100) * (Hh - 6);
    let seg = [];
    const flush = () => { if (seg.length > 1) svg.appendChild(svgEl('polyline', { class: 'line', points: seg.join(' ') })); seg = []; };
    series.forEach((v, i) => { if (v == null) flush(); else seg.push(x(i) + ',' + y(v)); });
    flush();
    for (let i = n - 1; i >= 0; i--) if (series[i] != null) { svg.appendChild(svgEl('circle', { class: 'pt', cx: x(i), cy: y(series[i]), r: 3 })); break; }
    return svg;
  }

  // ---------- history and trends ----------
  VIEWS.history = function renderHistory() {
    const p = db.tracks[view.trackId];
    if (!p) return h('p', null, 'This track no longer exists.');
    $('crumb').textContent = '/ ' + p.name + ' / history';
    const prefs = C.getTrackPrefs(db, p.id);
    const root = h('div');
    root.appendChild(h('div', { class: 'row between' }, h('h1', null, 'History and trends'),
      h('button', { onclick: () => go({ name: 'track', trackId: p.id }) }, 'Back to ' + p.name)));

    const finished = C.attemptsForTrack(db, p.id).filter((a) => a.status === 'finished' && (a.kind || (a.retakeOf ? 'retake' : 'normal')) === 'normal');
    const setMap = {};
    finished.forEach((a) => { setMap[a.setId] = a.setTitle; });
    const setSel = h('select', { 'aria-label': 'Set', onchange: (e) => { view.setId = e.target.value; render(true); } },
      [h('option', { value: 'all' }, 'All sets')].concat(Object.keys(setMap).map((id) => h('option', { value: id }, setMap[id]))));
    setSel.value = setMap[view.setId] ? view.setId : 'all';
    if (setSel.value === 'all') view.setId = 'all';
    root.appendChild(h('div', { class: 'row', style: 'margin:8px 0' }, setSel,
      h('span', { class: 'muted small' }, 'The trend counts full set runs only. Quick, topic, retake, "keep missing" and mock runs are left out so they do not inflate it. Mock interviews are listed below.')));

    const st = C.historyStats(db, p.id, { setId: view.setId || 'all' });
    const tile = (label, value) => h('div', { class: 'card tile' }, h('div', { class: 'muted small' }, label), h('div', { class: 'big', style: 'font-size:24px' }, value));
    root.appendChild(h('div', { class: 'tiles' },
      tile('Attempts', String(st.count)),
      tile('Latest', st.count ? pctText(st.latestPercent) : '-'),
      tile('Average', st.count ? pctText(st.averagePercent) : '-'),
      tile('Best', st.count ? pctText(st.bestPercent) : '-'),
      tile('Avg time used', st.count ? C.formatDuration(st.averageTimeMs) : '-')));

    root.appendChild(h('h2', null, 'Share of cards you got, over time'));
    if (!st.count) root.appendChild(h('p', { class: 'muted' }, 'No finished set runs match these filters yet.'));
    else {
      root.appendChild(h('div', { class: 'card' }, scoreChart(st.points), h('div', { class: 'small muted' }, 'Numbers along the bottom are attempt numbers (oldest first). Partly counts as not got.')));
      const tb = h('tbody');
      st.points.slice().reverse().forEach((pt, i) => tb.appendChild(h('tr', null,
        h('td', null, String(st.points.length - i)), h('td', null, dateText(pt.startedAt)), h('td', null, pt.setTitle),
        h('td', null, pctText(pt.percent) + ' (' + pt.correct + '/' + pt.total + ')'), h('td', null, String(pt.partly)),
        h('td', null, C.formatDuration(pt.timeUsedMs)), h('td', null, h('button', { onclick: () => go({ name: 'results', attemptId: pt.id }) }, 'View')))));
      root.appendChild(h('table', null, h('thead', null, h('tr', null, ['#', 'Date', 'Set', 'Got it', 'Partly', 'Time', ''].map((x) => h('th', null, x)))), tb));

      root.appendChild(h('h2', null, 'Areas'));
      root.appendChild(h('div', { class: 'card' }, h('table', null,
        h('thead', null, h('tr', null, ['Area', 'Latest', 'Average', 'Trend'].map((x) => h('th', null, x)))),
        h('tbody', null, st.areas.map((d) => {
          const vals = d.series.filter((v) => v != null);
          return h('tr', null, h('td', null, d.name),
            h('td', null, vals.length ? pctText(vals[vals.length - 1]) : '-'),
            h('td', null, vals.length ? pctText(vals.reduce((x, y) => x + y, 0) / vals.length) : '-'),
            h('td', null, sparkline(d.series)));
        })))));

      root.appendChild(h('h2', null, 'Weakest topics (all these attempts combined)'));
      root.appendChild(h('div', { class: 'card' }, h('table', null,
        h('thead', null, h('tr', null, ['Topic', 'Got it', ''].map((x) => h('th', null, x)))),
        h('tbody', null, st.topics.slice(0, 15).map((t) => h('tr', null, h('td', null, t.topic), h('td', null, t.correct + '/' + t.total + ' (' + pctText(t.percent) + ')'), h('td', { style: 'width:160px' }, bar(t.percent))))))));
    }

    // mock interviews and logged Claude sessions
    root.appendChild(h('h2', null, 'Mock interviews'));
    const mocks = C.mockHistory(db, p.id);
    if (!mocks.length) root.appendChild(h('p', { class: 'muted' }, 'No finished mock interviews yet.'));
    else root.appendChild(h('table', { id: 'mockTable' }, h('thead', null, h('tr', null, ['Date', 'Cards', 'Got it', 'Partly', 'Time', 'Claude feedback', ''].map((x) => h('th', null, x)))),
      h('tbody', null, mocks.map((m) => h('tr', null, h('td', null, dateText(m.startedAt) + (m.peer ? ' (with a person)' : '')), h('td', null, String(m.total)), h('td', null, m.peer && m.basis === 'none' ? 'not rated' : m.correct + ' (' + pctText(m.percent) + ')' + (m.peer && m.basis === 'friend' ? ' by your friend' : '')), h('td', null, String(m.partly)),
        h('td', null, C.formatDuration(m.timeUsedMs) + (m.timedOut ? ' (timed out)' : '')), h('td', null, m.hasFeedback ? 'saved' : '-'), h('td', null, h('button', { onclick: () => go({ name: 'results', attemptId: m.id }) }, 'View')))))));
    root.appendChild(h('h2', null, 'Saved feedback from Claude'));
    const sessions = C.sessionsForTrack(db, p.id);
    if (!sessions.length) root.appendChild(h('p', { class: 'muted' }, 'Nothing saved. This is optional: it is for feedback you paste back after practicing in a chat with Claude.'));
    sessions.forEach((x) => root.appendChild(h('div', { class: 'card' },
      h('div', { class: 'row between' }, h('span', { class: 'small muted' }, dateText(x.createdAt) + (x.attemptId ? ' (from a mock interview)' : '')),
        h('button', { class: 'danger', onclick: async () => { if (await confirmBox('Delete this feedback?', 'It will be removed from your history.', 'Delete', 'danger')) { C.deleteSession(db, x.id); save(); render(true); } } }, 'Delete')),
      h('div', { class: 'qtext' }, x.feedback))));
    root.appendChild(h('div', { class: 'row', style: 'margin-bottom:8px' }, h('button', { onclick: () => openPromptPack(p) }, 'Practice with Claude (optional)')));

    // kept cards (Keep in rotation)
    const kept = C.keptCards(db, p.id);
    const autoSel = h('select', { id: 'rotationAuto', 'aria-label': 'Remove automatically', onchange: (e) => { C.setTrackPref(db, p.id, 'rotationAutoRemove', Number(e.target.value)); save(); render(true); } },
      C.ROTATION_AUTO_CHOICES.map((n) => h('option', { value: String(n) }, n === 0 ? 'Never remove automatically' : 'Remove after ' + n + ' Got-its in a row')));
    autoSel.value = String(prefs.rotationAutoRemove);
    const rotSection = h('div', { id: 'rotationSection' }, h('h2', null, 'Cards I\'m keeping'),
      h('div', { class: 'row', style: 'margin-bottom:8px' }, autoSel, h('span', { class: 'muted small' }, 'Tap Keep in rotation on a card to keep it, whatever you rate it. Partly or Missed starts the count over.')));
    if (!kept.length) rotSection.appendChild(h('p', { class: 'muted' }, 'Nothing right now. Tap "Keep in rotation" on a card while you practice to keep it here.'));
    else {
      const rotCount = h('input', { type: 'number', min: '1', max: String(kept.length), value: String(Math.min(20, kept.length)), 'aria-label': 'How many', id: 'rotCount', style: 'width:70px' });
      const goRot = (mode) => {
        const n = Math.max(1, Math.min(kept.length, Math.floor(Number(rotCount.value)) || 1));
        start(p, C.buildRotationSet(kept.slice(0, n)), mode, { kind: 'rotation' });
      };
      rotSection.appendChild(h('div', { class: 'row', style: 'margin-bottom:8px' }, h('span', null, 'Practice the first'), rotCount, h('span', null, 'of ' + kept.length + ':'),
        h('button', { class: 'primary', id: 'rotStudyBtn', onclick: () => goRot('study') }, 'Study mode'), h('button', { id: 'rotMockBtn', onclick: () => goRot('mock') }, 'Mock mode')));
      kept.slice(0, 50).forEach((r) => rotSection.appendChild(h('div', { class: 'card rotItem', 'data-key': r.key },
        h('div', { class: 'qtext' }, r.question.text.length > 160 ? r.question.text.slice(0, 160) + '...' : r.question.text),
        h('div', { class: 'row small muted' }, h('span', null, KIND_LABEL[C.kindOf(r.question)]), h('span', null, areaName(p, r.area) + (r.topic ? ' / ' + r.topic : '')), h('span', null, 'Got it in a row: ' + r.gots)),
        h('div', { class: 'row', style: 'margin-top:6px' }, h('button', { class: 'rotRemove', onclick: () => { C.removeKept(db, r.key); save(); render(true); } }, 'Remove')))));
      if (kept.length > 50) rotSection.appendChild(h('p', { class: 'muted small' }, 'Showing 50 of ' + kept.length + '.'));
    }
    root.appendChild(rotSection);
    if (view.focus === 'rotation') { view.focus = null; setTimeout(() => { if (rotSection.scrollIntoView) rotSection.scrollIntoView(); }, 0); }

    // keep missing (uses every finished attempt, including retakes)
    const minSel = h('select', { 'aria-label': 'Minimum misses', onchange: (e) => { C.setTrackPref(db, p.id, 'keepMissingMinMisses', Number(e.target.value)); save(); render(true); } },
      [1, 2, 3].map((n) => h('option', { value: String(n) }, 'missed at least ' + n + ' of the last 3 times')));
    minSel.value = String(prefs.keepMissingMinMisses);
    const km = C.keepMissing(db, p.id, { minMisses: prefs.keepMissingMinMisses });
    const kmSection = h('div', { id: 'keepSection' }, h('h2', null, 'Cards I keep missing'),
      h('div', { class: 'row', style: 'margin-bottom:8px' }, minSel, h('span', { class: 'muted small' }, 'Wrong, partly, missed or unanswered all count as a miss.')));
    if (!km.length) kmSection.appendChild(h('p', { class: 'muted' }, 'Nothing right now. Cards show up here when you miss them repeatedly.'));
    else {
      const countInput = h('input', { type: 'number', min: '1', max: String(km.length), value: String(Math.min(20, km.length)), 'aria-label': 'How many', style: 'width:70px' });
      const go2 = (mode) => {
        const n = Math.max(1, Math.min(km.length, Math.floor(Number(countInput.value)) || 1));
        start(p, C.buildKeepMissingSet(km.slice(0, n)), mode, { kind: 'keep-missing' });
      };
      kmSection.appendChild(h('div', { class: 'row', style: 'margin-bottom:8px' }, h('span', null, 'Practice the top'), countInput, h('span', null, 'of ' + km.length + ':'),
        h('button', { class: 'primary', id: 'kmStudyBtn', onclick: () => go2('study') }, 'Study mode'), h('button', { onclick: () => go2('mock') }, 'Mock mode')));
      kmSection.appendChild(h('table', null, h('thead', null, h('tr', null, ['Card', 'Type', 'Area', 'Topic', 'Missed'].map((x) => h('th', null, x)))),
        h('tbody', null, km.slice(0, 50).map((r) => h('tr', null, h('td', null, r.question.text.length > 120 ? r.question.text.slice(0, 120) + '...' : r.question.text), h('td', null, KIND_LABEL[C.kindOf(r.question)]), h('td', null, areaName(p, r.area)), h('td', null, r.topic || '-'), h('td', null, r.misses + ' of ' + r.seen))))));
      if (km.length > 50) kmSection.appendChild(h('p', { class: 'muted small' }, 'Showing 50 of ' + km.length + '.'));
    }
    root.appendChild(kmSection);
    if (view.focus === 'keep') { view.focus = null; setTimeout(() => { if (kmSection.scrollIntoView) kmSection.scrollIntoView(); }, 0); }
    return root;
  };

  // ---------- story bank ----------
  const storyText = (s) => (s.short.trim() ? s.short : [s.situation, s.task, s.action, s.result].filter((t) => t.trim()).join('\n\n'));

  function storyEditor(draft) {
    const isNew = !db.stories[draft.id];
    const title = h('input', { type: 'text', id: 'storyTitle', value: draft.title, 'aria-label': 'Story title', style: 'width:100%', placeholder: 'A short name you will recognize, for example "Database cutover"' });
    const parts = [['situation', 'Situation', 'Where and when? What was going on?'], ['task', 'Task', 'What were you responsible for?'], ['action', 'Action', 'What did you do yourself, step by step? Say "I".'], ['result', 'Result', 'What happened? Add a number if you can.'], ['short', 'The 60-second version', 'How you would actually say it out loud (about 150 words at most).']];
    const areas = {};
    parts.forEach(([k, label, hint]) => { areas[k] = h('textarea', { id: 'story_' + k, 'aria-label': label, placeholder: hint, style: 'min-height:' + (k === 'short' ? 100 : 70) + 'px;font:inherit' }); areas[k].value = draft[k]; });
    const themeBoxes = C.STORY_THEMES.map((t) => ({ id: t.id, box: h('input', { type: 'checkbox', 'data-theme': t.id, checked: draft.themes.indexOf(t.id) >= 0 }) }));
    const cue = h('input', { type: 'text', id: 'storyCue', value: draft.cue || '', maxlength: String(C.CUE_MAX), 'aria-label': 'Cue line', style: 'width:100%', placeholder: 'Three to six words that bring the story back, for example "Calm under pressure, fixed it fast"' });
    const star = h('input', { type: 'checkbox', id: 'storyStar', checked: !!draft.top });
    const checksEl = h('ul', { id: 'storyChecks', class: 'checks' });
    const sync = () => {
      draft.title = title.value;
      parts.forEach(([k]) => { draft[k] = areas[k].value; });
      draft.themes = themeBoxes.filter((x) => x.box.checked).map((x) => x.id);
      draft.top = star.checked;
      draft.cue = cue.value;
      const r = C.storyCompleteness(draft);
      checksEl.replaceChildren(...r.checks.map((c) => h('li', { class: c.ok ? 'ok' : 'flag' }, (c.ok ? 'OK: ' : 'Look at: ') + c.message)));
    };
    title.addEventListener('input', sync);
    cue.addEventListener('input', sync);
    parts.forEach(([k]) => areas[k].addEventListener('input', sync));
    themeBoxes.forEach((x) => x.box.addEventListener('change', sync));
    star.addEventListener('change', sync);
    sync();
    const card = h('div', { class: 'card', id: 'storyEditor' },
      h('h3', { style: 'margin-top:0' }, isNew ? 'New story' : 'Edit story'),
      h('p', { class: 'small muted' }, 'Write it from your real experience. The app cannot make up stories for you, and the checks below are quick prompts, not a grade.'),
      h('label', null, 'Title', title),
      h('label', { style: 'display:block;margin-top:8px' }, 'Cue line (shown on the Live interview page)', cue),
      h('div', { class: 'row', style: 'margin:8px 0' }, h('span', null, 'Themes:'), themeBoxes.map((x, i) => h('label', { class: 'chip' }, x.box, ' ' + C.STORY_THEMES[i].name))),
      parts.map(([k, label]) => h('div', { style: 'margin:8px 0' }, h('label', null, label, areas[k]))),
      h('div', null, h('label', null, star, ' Star this story (listed first, and shown in the night-before review)')),
      h('h4', { style: 'margin:12px 0 4px' }, 'Quick checks'), checksEl,
      h('div', { class: 'row', style: 'margin-top:10px' },
        h('button', { class: 'primary', id: 'saveStoryBtn', onclick: () => {
          sync();
          const r = C.saveStory(db, draft, Date.now());
          if (!r.ok) return toast(r.errors[0]);
          storyDraft = null; saveNow(); toast('Story saved.'); render(true);
        } }, 'Save story'),
        h('button', { id: 'cancelStoryBtn', onclick: () => { storyDraft = null; render(true); } }, 'Cancel')));
    return card;
  }

  VIEWS.stories = function renderStories() {
    const root = h('div');
    root.appendChild(h('div', { class: 'row between' }, h('h1', null, 'My story bank'),
      h('button', { class: 'primary', id: 'newStoryBtn', onclick: () => { storyDraft = C.newStory(Date.now()); render(true); } }, 'New story')));
    root.appendChild(h('p', { class: 'muted' }, 'Behavioral questions ("Tell me about a time...") are answered with real stories from your own experience. Write each one in four parts (Situation, Task, Action, Result), then a version you can say in about 60 seconds. Tag the themes it fits so the app can suggest it when a matching question comes up.'));
    if (storyDraft) root.appendChild(storyEditor(storyDraft));
    const list = C.storiesList(db);
    const usage = C.pickUsage(db);
    const useOf = (id) => usage[id] || { pick: 0, backup: 0 };
    if (!list.length && !storyDraft && ML.needsImport(C, db)) root.appendChild(importNeededNote('storiesImportNote'));
    if (!list.length && !storyDraft) root.appendChild(h('p', { class: 'muted', id: 'noStories' }, 'No stories yet. Two or three good ones cover most behavioral questions.'));
    list.forEach((s) => {
      if (storyDraft && storyDraft.id === s.id) return; // being edited above
      const r = C.storyCompleteness(s);
      root.appendChild(h('div', { class: 'card story', 'data-story': s.id },
        h('div', { class: 'row between' },
          h('div', null, h('strong', null, (s.top ? '★ ' : '') + s.title), s.cue ? h('div', { class: 'small muted', 'data-cue': s.id }, 'Cue: ' + s.cue) : null,
            useOf(s.id).pick || useOf(s.id).backup ? h('div', { class: 'small muted', 'data-uses': s.id }, [useOf(s.id).pick ? 'Your pick for ' + useOf(s.id).pick + ' question' + (useOf(s.id).pick === 1 ? '' : 's') : '', useOf(s.id).backup ? 'backup for ' + useOf(s.id).backup : ''].filter(Boolean).join(', ')) : null,
            h('div', { class: 'row', style: 'margin-top:4px' }, s.themes.map((t) => h('span', { class: 'pill' }, themeName(t))), h('span', { class: 'pill ' + (r.flags ? 'warn' : 'good') }, r.flags ? r.flags + ' to look at' : 'checks pass'), h('span', { class: 'small muted' }, 'about ' + r.seconds + ' seconds spoken'))),
          h('div', { class: 'row' },
            h('button', { 'data-act': 'star', onclick: () => { s.top = !s.top; s.updatedAt = Date.now(); save(); render(true); } }, s.top ? 'Unstar' : 'Star'),
            h('button', { 'data-act': 'edit', onclick: () => { storyDraft = JSON.parse(JSON.stringify(s)); render(true); } }, 'Edit'),
            h('button', { class: 'danger', 'data-act': 'delete', onclick: async () => { if (await confirmBox('Delete story?', 'Delete "' + s.title + '"? ' + ((useOf(s.id).pick || useOf(s.id).backup) ? 'It is your pick for ' + useOf(s.id).pick + ' and your backup for ' + useOf(s.id).backup + ' question(s); those picks will be cleared (a backup becomes the pick). ' : '') + 'This cannot be undone (a backup file can restore it).', 'Delete', 'danger')) { C.deleteStory(db, s.id); save(); render(true); } } }, 'Delete'))),
        h('details', { style: 'margin-top:6px' }, h('summary', null, 'Read it'),
          h('div', { class: 'explain' }, [['Situation', s.situation], ['Task', s.task], ['Action', s.action], ['Result', s.result], ['60-second version', s.short]].filter(([, t]) => t.trim()).map(([k, t]) => h('p', null, h('strong', null, k + ': '), t))))));
    });

    // which story fits this question?
    const bq = C.behavioralQuestions(db);
    const out = h('div', { id: 'fitResult' });
    const qSel = h('select', { id: 'fitQuestion', 'aria-label': 'A question from your tracks' }, h('option', { value: '' }, bq.length ? 'Pick a question...' : '(no behavioral questions imported yet)'),
      bq.map((x, i) => h('option', { value: String(i) }, x.text.length > 90 ? x.text.slice(0, 90) + '...' : x.text)));
    const tSel = h('select', { id: 'fitTheme', 'aria-label': 'A theme' }, h('option', { value: '' }, 'Pick a theme...'), C.STORY_THEMES.map((t) => h('option', { value: t.id }, t.name)));
    const showFit = (themes) => {
      if (!themes.length) { out.replaceChildren(); return; }
      const m = C.matchStories(db, themes);
      out.replaceChildren(h('div', { class: 'small muted' }, 'Themes: ' + themes.map(themeName).join(', ')),
        ...(m.length ? [h('div', { class: 'small muted storycaption' }, 'Best fit first.'),
          h('ol', { id: 'fitList' }, m.map((x) => h('li', { 'data-story': x.story.id }, h('strong', null, x.story.title), ' ', ...x.shared.map((t) => h('span', { class: 'pill theme' }, themeName(t))), x.story.top ? ' starred' : '')))]
          : [h('p', { class: 'small' }, 'None of your stories has these themes yet.')]));
    };
    qSel.addEventListener('change', () => { tSel.value = ''; showFit(qSel.value === '' ? [] : bq[Number(qSel.value)].themes); });
    tSel.addEventListener('change', () => { qSel.value = ''; showFit(tSel.value ? [tSel.value] : []); });
    root.appendChild(h('h2', null, 'Find a story: by question or by theme'));
    root.appendChild(h('div', { class: 'card' }, h('p', { class: 'small muted', id: 'fitHint', style: 'margin-top:0' }, 'Pick a question or a theme, not both. Choosing one clears the other.'),
      h('div', { class: 'row' }, qSel, h('span', { class: 'muted' }, 'or, instead,'), tSel), out));
    return root;
  };

  // ---------- my answers ----------
  function answerCard(item) {
    const ta = h('textarea', { id: 'answer_' + item.id, 'aria-label': item.title, style: 'min-height:110px;font:inherit' });
    ta.value = item.text;
    const meta = h('span', { class: 'small muted', 'data-meta': item.id });
    const saved = h('span', { class: 'small muted', 'data-saved': item.id });
    const refreshMeta = () => { const w = C.wordCount(ta.value); meta.textContent = w ? w + ' words, about ' + C.spokenSeconds(w) + ' seconds spoken' : 'Not written yet'; };
    // Optional hint lines for the Hint on practice cards (empty first line = your first sentence; empty summary = the card's key points)
    const startIn = h('input', { type: 'text', id: 'hintStart_' + item.id, maxlength: String(C.START_MAX), 'aria-label': 'Hint start line for ' + item.title, placeholder: 'Empty: the first sentence of your answer', style: 'width:100%;min-width:0' });
    startIn.value = item.start || '';
    const hintIn = h('textarea', { id: 'hintSummary_' + item.id, maxlength: String(C.HINT_MAX), 'aria-label': 'Hint summary for ' + item.title, placeholder: 'Empty: the key points of the card', style: 'min-height:56px;font:inherit' });
    hintIn.value = item.hint || '';
    const hintState = h('span', { class: 'small muted' });
    const refreshHint = () => { hintState.textContent = startIn.value.trim() || hintIn.value.trim() ? 'written' : 'none'; };
    const saveIt = () => { const r = C.saveAnswer(db, { id: item.id, title: item.title, text: ta.value, start: startIn.value, hint: hintIn.value }, Date.now()); if (r.ok) { save(); saved.textContent = 'Saved.'; } };
    ta.addEventListener('input', () => { refreshMeta(); saved.textContent = ''; });
    ta.addEventListener('change', saveIt);
    [startIn, hintIn].forEach((el) => { el.addEventListener('input', () => { refreshHint(); saved.textContent = ''; }); el.addEventListener('change', saveIt); });
    refreshMeta();
    refreshHint();
    const card = h('div', { class: 'card', 'data-answer': item.id },
      h('div', { class: 'row between' }, h('strong', null, item.title),
        item.custom ? h('button', { class: 'danger', 'data-act': 'delete', onclick: async () => { if (await confirmBox('Delete this answer?', 'Delete "' + item.title + '"?', 'Delete', 'danger')) { C.deleteAnswer(db, item.id); save(); render(true); } } }, 'Delete') : null),
      item.template ? h('details', null, h('summary', null, 'A guide for this answer'), h('ul', { class: 'small' }, item.template.guide.map((g) => h('li', null, g)))) : null,
      ta,
      h('div', { class: 'row', style: 'margin-top:6px' }, meta, saved,
        item.template ? h('button', { 'data-act': 'template', onclick: async () => {
          if (ta.value.trim() && !(await confirmBox('Replace your text?', 'Your current text will be replaced by the fill-in starter. You cannot undo this.', 'Replace', 'danger'))) return;
          ta.value = item.template.template; refreshMeta(); saveIt(); ta.focus();
        } }, 'Start from a fill-in template') : null,
        h('button', { 'data-act': 'save', onclick: saveIt }, 'Save')),
      h('details', { id: 'hintLines_' + item.id, style: 'margin-top:8px' }, h('summary', null, 'Hint lines for practice (optional): ', hintState),
        h('p', { class: 'small muted', style: 'margin:6px 0' }, 'The Hint on the opening, screening and closing cards shows the first line, and "More help" shows the summary. Leave them empty and the Hint uses the first sentence of your answer, then the key points of the card.'),
        h('label', { for: 'hintStart_' + item.id }, 'First line (up to ' + C.START_MAX + ' characters)'), startIn,
        h('label', { for: 'hintSummary_' + item.id, style: 'margin-top:6px;display:block' }, 'Short summary (one or two sentences, up to ' + C.HINT_MAX + ' characters)'), hintIn));
    return card;
  }

  VIEWS.answers = function renderAnswers() {
    const root = h('div');
    root.appendChild(h('h1', null, 'My answers'));
    root.appendChild(h('p', { class: 'muted' }, 'Your own words for the questions you can predict. The guides and fill-in starters only help you begin; they are not answers, and they do not know your situation. Say each one out loud and check how long it takes. Changes save when you click away.'));
    if (ML.needsImport(C, db)) root.appendChild(importNeededNote('answersImportNote'));
    C.answersList(db).forEach((item) => root.appendChild(answerCard(item)));
    const title = h('input', { type: 'text', id: 'newAnswerTitle', 'aria-label': 'Title for a new answer', placeholder: 'For example: Why are you leaving your current job?', style: 'flex:1 1 220px;min-width:0' });
    root.appendChild(h('h2', null, 'Add your own'));
    root.appendChild(h('div', { class: 'row' }, title, h('button', { id: 'addAnswerBtn', onclick: () => {
      if (!title.value.trim()) return toast('Give it a title first.');
      const r = C.saveAnswer(db, { id: 'custom-' + Date.now().toString(36), title: title.value, text: '' }, Date.now());
      if (r.ok) { save(); render(true); }
    } }, 'Add')));
    return root;
  };

  // ---------- Overview videos (1.7.0) ----------
  // This whole region is the same text in the Windows app and the phone app (a test compares them). Windows has window.AppVideo (the folder with the person's own
  // saved copies, see videofiles.js); the phone has not. The phone plays a video in YouTube's own player, created only when Play is tapped; Windows opens the video on
  // YouTube (in the browser) or plays the saved copy here. No YouTube script is loaded, so the app cannot know how far a video was watched: the person sets
  // Watched and Stopped at themselves. Every address below is built from an id that Core.parseVideoLink has checked, never from typed text.
  const VID_EMBED = 'https://www.youtube-nocookie.com/embed/';
  const VID_WATCH = 'https://www.youtube.com/watch?v=';
  const VID_PLAYLIST = 'https://www.youtube.com/playlist?list=';
  const VID_BEAT_MS = 30000;
  let vid = { id: '', mode: '' }; // the open video page; mode: '' (nothing playing), 'frame' (YouTube's player is in the page) or 'file' (a saved copy plays)
  let vidUi = { adding: false, matching: false };
  let vidFiles = { dir: '', files: [], more: false, error: '', loaded: false }; // the saved files in this computer's folder (Windows)
  const vidFlat = () => [].concat(...C.videosList(db).map((g) => g.items));
  const vidWatchUrl = (id, sec) => VID_WATCH + id + (sec > 0 ? '&t=' + sec + 's' : '');
  const vidFrameUrl = (id, sec) => VID_EMBED + id + '?autoplay=1&playsinline=1&rel=0' + (sec > 0 ? '&start=' + sec : '');
  const vidPlaylistId = () => { const v = window.SEED && window.SEED.videos; return v && C.VIDEO_PLAYLIST_RE.test(String(v.playlist)) ? v.playlist : ''; };
  const vidStopped = (id) => { const s = db.videos.state[id]; return s && s.stoppedAt > 0 ? s.stoppedAt : 0; };
  function vidStop() { vid = { id: '', mode: '' }; vidUi = { adding: false, matching: false }; } // called by go(): leaving the page ends the player (the page is rebuilt)

  // While a video page is open with something playing and the window is showing, the study timer (if it is running) is kept from pausing as "away":
  // taps inside YouTube's player never reach this page.
  function vidBeat() {
    if (view.name === 'video' && vid.mode && document.visibilityState === 'visible' && study && document.querySelector('#vidPlayer iframe, #vidPlayer video')) study.touch();
  }
  setInterval(vidBeat, VID_BEAT_MS);

  // ----- Windows: the saved copies -----
  function vidSavedMap() {
    const m = getSettings().videoFiles;
    const out = {};
    if (m && typeof m === 'object' && !Array.isArray(m)) Object.keys(m).forEach((k) => { if (typeof m[k] === 'string') out[k] = m[k]; }); // '' = the person chose "no saved copy"
    return out;
  }
  // The saved copy of a video: the one the person chose (and is still in the folder), or one with exactly the same title or the video's id in its name.
  function vidSavedFile(id) {
    if (!window.AppVideo || !vidFiles.files.length) return null;
    const r = C.matchVideoFiles(vidFlat(), vidFiles.files, vidSavedMap()).find((x) => x.id === id);
    return r && (r.status === 'saved' || r.status === 'matched') ? vidFiles.files.find((f) => f.name === r.file) || null : null;
  }
  function vidApplyList(r) {
    vidFiles = r && r.ok ? { dir: r.dir, files: r.files, more: !!r.more, error: '', loaded: true } : { dir: (r && r.dir) || '', files: [], more: false, error: (r && r.error) || 'unreadable', loaded: true };
  }
  function vidLoadFiles() {
    if (!window.AppVideo) return Promise.resolve();
    const info = window.AppVideo.folderSync();
    if (!(info && info.dir)) { vidFiles = { dir: '', files: [], more: false, error: 'none', loaded: true }; return Promise.resolve(); }
    return window.AppVideo.list().then(vidApplyList).catch(() => vidApplyList({ ok: false, dir: info.dir, error: 'unreadable' }));
  }
  const vidFolderProblem = (code) => (code === 'none' ? 'No folder is chosen yet.' : code === 'missing' ? 'That folder is not there any more. Choose the folder again.' : code === 'unsaved' ? 'The folder could not be remembered. Try again.' : 'That folder could not be read.');
  function vidChoose() {
    window.AppVideo.pick().then((r) => {
      if (r && r.canceled) return;
      vidApplyList(r);
      vidUi.matching = vidFiles.error === '' && vidFiles.files.length > 0;
      if (view.name === 'videos') render(true);
      if (r && !r.ok) toast(vidFolderProblem(r.error));
    }).catch(() => toast('The folder could not be opened.'));
  }
  function vidForget() {
    window.AppVideo.forget().then(() => { vidFiles = { dir: '', files: [], more: false, error: 'none', loaded: true }; vidUi.matching = false; setSettings({ videoFiles: {} }); if (view.name === 'videos') render(true); }).catch(() => toast('The folder could not be forgotten.'));
  }
  function vidLookAgain() {
    vidLoadFiles().then(() => { if (view.name === 'videos') render(true); });
  }
  // Opens the list: on Windows the folder is read again first, so a file saved a moment ago is there.
  function vidEnter() {
    go({ name: 'videos' });
    if (window.AppVideo) vidLoadFiles().then(() => { if (view.name === 'videos' && !vidUi.adding && !vidUi.matching) render(true); });
  }

  function vidFolderBox() {
    const box = h('div', { class: 'card', id: 'vidFolderBox' }, h('h3', { style: 'margin-top:0' }, 'Your saved copies on this computer'));
    if (!vidFiles.loaded) { box.appendChild(h('p', { class: 'small muted' }, 'Looking at your folder…')); return box; }
    if (!vidFiles.dir) {
      box.appendChild(h('p', { class: 'small muted' }, 'If you keep your own copy of a video, you can play it here without the internet. Choose the folder that has your saved video files. The app only reads the list of files in that folder; it never copies, moves or changes them.'));
      box.appendChild(h('button', { id: 'vidChooseBtn', class: 'primary', onclick: vidChoose }, 'Choose folder'));
      return box;
    }
    box.appendChild(h('p', { class: 'small', style: 'word-break:break-all;margin:4px 0' }, vidFiles.dir));
    if (vidFiles.error) box.appendChild(h('p', { class: 'small', role: 'alert', style: 'color:var(--bad)' }, vidFolderProblem(vidFiles.error)));
    else {
      const all = vidFlat();
      const have = all.filter((x) => vidSavedFile(x.id)).length;
      box.appendChild(h('p', { class: 'small muted', id: 'vidFolderStatus' }, vidFiles.files.length + ' video ' + (vidFiles.files.length === 1 ? 'file' : 'files') + ' found. ' + have + ' of ' + all.length + ' videos have a saved copy.' + (vidFiles.more ? ' (Only the first part of a very large folder is used.)' : '')));
    }
    box.appendChild(h('div', { class: 'row' },
      h('button', { id: 'vidMatchBtn', disabled: !vidFiles.files.length, onclick: () => { vidUi.matching = !vidUi.matching; vidUi.adding = false; render(true); } }, 'Check these matches'),
      h('button', { id: 'vidAgainBtn', onclick: vidLookAgain }, 'Look again'),
      h('button', { id: 'vidChooseBtn', onclick: vidChoose }, 'Choose another folder'),
      h('button', { id: 'vidForgetBtn', onclick: vidForget }, 'Forget this folder')));
    return box;
  }

  // "Check these matches": for each video, which saved file is its copy. A close name is suggested but only counts once the person saves.
  const VID_STATUS = { saved: 'Your choice', matched: 'Same name', check: 'Please check', none: 'No saved copy' };
  function vidMatchPanel() {
    const files = vidFiles.files;
    const items = vidFlat();
    const res = C.matchVideoFiles(items, files, vidSavedMap());
    const panel = h('div', { class: 'card', id: 'vidMatchPanel' }, h('h3', { style: 'margin-top:0' }, 'Check these matches'),
      h('p', { class: 'small muted' }, 'For each video, choose which of your saved files is its copy (or "No saved copy"). A name that only looks close is marked "Please check": it counts once you press Save.'));
    const msg = h('div', { class: 'small', id: 'vidMatchMsg', role: 'alert', style: 'color:var(--bad);min-height:1.2em' });
    const selects = [];
    items.forEach((it, i) => {
      const sel = h('select', { 'aria-label': 'Saved copy of ' + it.title, 'data-video': it.id, style: 'max-width:100%' }, h('option', { value: '' }, '(no saved copy)'), files.map((f) => h('option', { value: f.name }, f.name)));
      sel.value = res[i].file || '';
      const pill = h('span', { class: 'pill ' + (res[i].status === 'matched' || res[i].status === 'saved' ? 'good' : res[i].status === 'check' ? 'warn' : '') }, VID_STATUS[res[i].status]);
      sel.addEventListener('change', () => { pill.textContent = sel.value ? VID_STATUS.saved : VID_STATUS.none; pill.className = 'pill ' + (sel.value ? 'good' : ''); msg.textContent = ''; });
      selects.push(sel);
      panel.appendChild(h('div', { class: 'card', style: 'margin:6px 0;padding:8px 10px' }, h('div', { class: 'row between' }, h('strong', null, it.title), pill), h('div', { style: 'margin-top:6px' }, sel)));
    });
    panel.appendChild(msg);
    panel.appendChild(h('div', { class: 'row' },
      h('button', { id: 'vidMatchSave', class: 'primary', onclick: () => {
        const chosen = selects.filter((s) => s.value);
        const names = chosen.map((s) => s.value);
        if (new Set(names).size !== names.length) { msg.textContent = 'The same file is chosen for two videos. Change one of them.'; return; }
        const map = {};
        selects.forEach((s) => { map[s.getAttribute('data-video')] = s.value; }); // '' for a video the person said has no saved copy
        setSettings({ videoFiles: map });
        vidUi.matching = false;
        toast(chosen.length + ' of ' + items.length + ' videos have a saved copy.');
        render(true);
      } }, 'Save'),
      h('button', { id: 'vidMatchCancel', onclick: () => { vidUi.matching = false; render(true); } }, 'Cancel')));
    return panel;
  }

  // ----- the add form -----
  function vidAddPanel() {
    const link = h('input', { type: 'text', id: 'vidLink', 'aria-label': 'YouTube link', placeholder: 'Paste the YouTube link', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', style: 'width:100%' });
    const title = h('input', { type: 'text', id: 'vidTitle', 'aria-label': 'Video title', placeholder: 'Type the video title (the app cannot look it up)', maxlength: String(C.VIDEO_TITLE_MAX), autocomplete: 'off', style: 'width:100%' });
    const groups = db.videos.groups;
    const sel = h('select', { id: 'vidGroup', 'aria-label': 'Group' }, groups.map((g) => h('option', { value: g }, g)), h('option', { value: '__new' }, 'A new group…'));
    const newName = h('input', { type: 'text', id: 'vidNewGroup', 'aria-label': 'New group name', placeholder: 'New group name', maxlength: '40', autocomplete: 'off' });
    const syncGroup = () => { newName.hidden = sel.value !== '__new'; };
    if (!groups.length) sel.value = '__new';
    sel.addEventListener('change', syncGroup);
    syncGroup();
    const msg = h('div', { class: 'small', id: 'vidAddMsg', role: 'alert', style: 'color:var(--bad);min-height:1.2em' });
    const add = () => {
      const r = C.videoAdd(db, { link: link.value, title: title.value, group: sel.value === '__new' ? newName.value : sel.value }, Date.now());
      if (!r.ok) { msg.textContent = r.error; return; }
      save();
      vidUi.adding = false;
      toast('Added: ' + db.videos.items[r.id].title);
      render(true);
    };
    [link, title, newName].forEach((el) => el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }));
    return h('div', { class: 'card', id: 'vidAddPanel' }, h('h3', { style: 'margin-top:0' }, 'Add a video'),
      h('p', { class: 'small muted' }, 'In YouTube choose Share, then Copy link, and paste it here. Only YouTube links work.'),
      h('div', { style: 'margin:6px 0' }, link), h('div', { style: 'margin:6px 0' }, title),
      h('div', { class: 'row', style: 'margin:6px 0' }, sel, newName), msg,
      h('div', { class: 'row' }, h('button', { id: 'vidAddSubmit', class: 'primary', onclick: add }, 'Add'), h('button', { id: 'vidAddCancel', onclick: () => { vidUi.adding = false; render(true); } }, 'Cancel')));
  }

  // ---------- Images page (1.13.0) ----------
  // The Home card and the page that lists every picture of the app, grouped by track (see Core.imagesByTrack). The pictures are starter content: not in the library, in backups or in the sync file.
  const imagesHomeCard = () => {
    const n = C.imageCount(C.imagesByTrack(window.SEED && window.SEED.images, db));
    if (!n) return null;
    return h('div', { class: 'card', id: 'imagesCard' },
      h('h3', { style: 'margin-top:0' }, 'Images'),
      h('div', { class: 'muted small' }, 'Cheat sheets and charts that come with the app, grouped by track. Tap one to open it at the full size.'),
      h('div', { class: 'small', id: 'imagesCount', style: 'margin:8px 0 10px' }, n + ' ' + (n === 1 ? 'picture' : 'pictures')),
      h('button', { class: 'primary', id: 'imagesBtn', onclick: () => go({ name: 'images' }) }, 'Open'));
  };
  VIEWS.images = function renderImages() {
    $('crumb').textContent = '/ images';
    const root = h('div', { id: 'imagesPage' });
    root.appendChild(h('h1', null, 'Images'));
    const groups = C.imagesByTrack(window.SEED && window.SEED.images, db);
    if (!groups.length) { root.appendChild(h('p', { class: 'muted', id: 'imagesEmpty' }, 'There are no pictures to show.')); return root; }
    root.appendChild(h('p', { class: 'muted' }, 'Pictures that come with the app, grouped by track. They work offline and are not part of your library or your backups. Tap one to open it at the full width of the screen.'));
    groups.forEach((g) => {
      root.appendChild(h('h2', { class: 'imgTrackHead', 'data-track': g.trackId }, g.name));
      const grid = h('div', { class: 'imgGrid', 'data-track': g.trackId });
      g.items.forEach((it) => grid.appendChild(imageTile(it)));
      root.appendChild(grid);
    });
    return root;
  };

  // ----- the Home card (1.7.1): the Overview videos entry sits among the track cards -----
  const vidHomeCard = () => {
    const c = C.videoCounts(db);
    return h('div', { class: 'card', id: 'videosCard' },
      h('h3', { style: 'margin-top:0' }, 'Overview videos'),
      h('div', { class: 'muted small' }, 'Overview videos made by other people, kept as links. Watch them, tick them off and keep your own notes.'),
      h('div', { class: 'small', style: 'margin:8px 0 10px' }, c.total + ' ' + (c.total === 1 ? 'video' : 'videos') + ', ' + c.watched + ' watched'),
      h('button', { class: 'primary', id: 'videosBtn', onclick: vidEnter }, 'Open'));
  };

  // ----- the list -----
  VIEWS.videos = function renderVideos() {
    $('crumb').textContent = '/ overview videos';
    const root = h('div');
    const counts = C.videoCounts(db);
    root.appendChild(h('h1', null, 'Overview videos'));
    root.appendChild(h('p', { class: 'muted' }, window.AppVideo
      ? 'Short overview videos by other people, kept here as links. Each one opens on YouTube in your browser; if you keep your own saved copy, you can play it here without the internet.'
      : 'Short overview videos by other people, kept here as links. A video plays here in YouTube\'s own player, and loads from YouTube only when you tap Play. Your progress and notes stay on this phone.'));
    const pl = vidPlaylistId();
    root.appendChild(h('div', { class: 'row', style: 'margin-bottom:10px' },
      h('span', { class: 'small muted', id: 'vidCounts' }, counts.watched + ' of ' + counts.total + ' watched'),
      h('span', { style: 'flex:1' }),
      pl ? h('a', { class: 'btn', id: 'vidPlaylistLink', href: VID_PLAYLIST + pl, target: '_blank', rel: 'noopener noreferrer' }, 'Watch the whole playlist on YouTube') : null,
      h('button', { id: 'vidAddBtn', onclick: () => { vidUi.adding = !vidUi.adding; vidUi.matching = false; render(true); } }, 'Add a video')));
    if (vidUi.adding) root.appendChild(vidAddPanel());
    if (window.AppVideo) { root.appendChild(vidFolderBox()); if (vidUi.matching && vidFiles.files.length) root.appendChild(vidMatchPanel()); }
    const list = C.videosList(db);
    if (!list.length) root.appendChild(h('p', { class: 'muted', id: 'vidEmpty' }, 'No videos yet. Tap "Add a video" and paste a YouTube link.'));
    list.forEach((g) => {
      root.appendChild(h('h2', null, g.group));
      g.items.forEach((it) => {
        const pills = [it.watched ? h('span', { class: 'pill good' }, 'Watched') : null, it.stoppedAt > 0 ? h('span', { class: 'pill warn' }, 'Stopped at ' + C.formatVideoTime(it.stoppedAt)) : null,
          it.note ? h('span', { class: 'pill' }, 'Has notes') : null, window.AppVideo && vidSavedFile(it.id) ? h('span', { class: 'pill' }, 'Saved copy') : null];
        root.appendChild(h('div', { class: 'card vidrow', 'data-video': it.id }, h('div', { class: 'row between' },
          h('div', { style: 'flex:1;min-width:200px' }, h('strong', null, it.title), h('div', { class: 'row', style: 'margin-top:4px;gap:6px' }, pills)),
          h('button', { class: 'primary', onclick: () => go({ name: 'video', id: it.id }) }, 'Open'))));
      });
    });
    root.appendChild(h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { onclick: () => go({ name: 'home' }) }, 'Done')));
    return root;
  };

  // ----- one video -----
  function vidPlayFrame(id, sec) {
    const box = $('vidPlayer');
    if (!box) return;
    const title = db.videos.items[id] ? db.videos.items[id].title : 'video';
    box.replaceChildren(h('iframe', { src: vidFrameUrl(id, sec), title: 'YouTube player: ' + title, allow: 'autoplay; encrypted-media; fullscreen; picture-in-picture', allowfullscreen: true, referrerpolicy: 'strict-origin-when-cross-origin' }));
    vid = { id, mode: 'frame' };
  }
  function vidPlayFile(id, sec) {
    const box = $('vidPlayer');
    const f = vidSavedFile(id);
    if (!box || !f) return;
    const el = h('video', { controls: true, preload: 'metadata', 'aria-label': 'Saved copy: ' + f.name });
    const warn = h('p', { class: 'small', role: 'alert', style: 'color:var(--bad);padding:8px', id: 'vidFileError' });
    el.addEventListener('loadedmetadata', () => { if (sec > 0 && el.duration > sec) el.currentTime = sec; });
    el.addEventListener('error', () => { warn.textContent = 'This file could not be played here (' + f.name + '). It may be in a format this app cannot play. Use Watch on YouTube instead.'; });
    el.setAttribute('src', f.url);
    box.replaceChildren(el, warn);
    vid = { id, mode: 'file' };
    const p = el.play && el.play(); // started by the tap on Play; a refusal just leaves the player paused
    if (p && p.catch) p.catch(() => {});
  }
  // The "Stopped at" field: a time like 32:10 -> saved. Returns the seconds, or null when the text is not a time (the message says so).
  function vidSaveStop(id, input, note) {
    const r = C.parseVideoTime(input.value);
    if (!r.ok) { note.textContent = r.error; return null; }
    C.videoSetState(db, id, { stoppedAt: r.seconds }, Date.now());
    save();
    input.value = r.seconds > 0 ? C.formatVideoTime(r.seconds) : '';
    note.textContent = r.seconds > 0 ? 'Saved: stopped at ' + C.formatVideoTime(r.seconds) + '.' : 'Cleared.';
    const link = $('vidYT'); if (link) link.setAttribute('href', vidWatchUrl(id, r.seconds));
    return r.seconds;
  }

  VIEWS.video = function renderVideo() {
    const it = db.videos.items[view.id];
    if (!it) return h('div', null, h('p', null, 'This video is not in your list any more.'), h('button', { onclick: () => go({ name: 'videos' }) }, 'Back to the list'));
    $('crumb').textContent = '/ ' + it.group;
    const id = it.id;
    const st = db.videos.state[id] || { watched: false, stoppedAt: 0, note: '' };
    const saved = window.AppVideo ? vidSavedFile(id) : null;
    const root = h('div');
    root.appendChild(h('h1', null, it.title));
    root.appendChild(h('div', { class: 'row', style: 'margin-bottom:8px;gap:6px' }, h('span', { class: 'pill' }, it.group)));
    // the player area and the ways to watch
    const player = h('div', { id: 'vidPlayer', class: 'vidplayer' });
    const ytLink = h('a', { class: 'btn', id: 'vidYT', href: vidWatchUrl(id, st.stoppedAt), target: '_blank', rel: 'noopener noreferrer' }, window.AppVideo ? 'Watch on YouTube' : 'Open in YouTube');
    if (window.AppVideo) {
      player.appendChild(h('div', { class: 'vidplaceholder' }, saved
        ? [h('p', { class: 'small muted' }, 'Your saved copy: ' + saved.name), h('button', { id: 'vidPlay', class: 'primary', onclick: () => vidPlayFile(id, 0) }, 'Play my saved copy')]
        : h('p', { class: 'small muted' }, 'No saved copy of this video was found in your folder. Use Watch on YouTube, or choose the folder on the list page.')));
    } else {
      player.appendChild(h('div', { class: 'vidplaceholder' }, h('p', { class: 'small muted' }, 'The video loads from YouTube when you tap Play.'), h('button', { id: 'vidPlay', class: 'primary', onclick: () => vidPlayFrame(id, 0) }, 'Play')));
    }
    root.appendChild(player);
    root.appendChild(h('div', { class: 'row', style: 'margin:8px 0' }, ytLink,
      window.AppVideo ? null : h('span', { class: 'small muted' }, 'If the player shows an error or says the video is unavailable, use Open in YouTube.')));
    // progress
    const stopInput = h('input', { type: 'text', id: 'vidStopped', 'aria-label': 'Stopped at (for example 32:10)', placeholder: '32:10', value: st.stoppedAt > 0 ? C.formatVideoTime(st.stoppedAt) : '', autocomplete: 'off', inputmode: 'numeric', style: 'width:8em' });
    const stopNote = h('div', { class: 'small muted', id: 'vidStopNote', role: 'status', style: 'min-height:1.2em' });
    stopInput.addEventListener('change', () => { vidSaveStop(id, stopInput, stopNote); });
    stopInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); vidSaveStop(id, stopInput, stopNote); } });
    const canFrom = !window.AppVideo || !!saved;
    const from = canFrom ? h('button', { id: 'vidFrom', onclick: () => {
      const sec = vidSaveStop(id, stopInput, stopNote);
      if (sec === null) return;
      if (!sec) { stopNote.textContent = 'Type a time first, for example 32:10.'; return; }
      if (window.AppVideo) { const v = document.querySelector('#vidPlayer video'); if (v && vid.mode === 'file') { try { v.currentTime = sec; } catch (e) { /* not ready yet */ } const p = v.play && v.play(); if (p && p.catch) p.catch(() => {}); } else vidPlayFile(id, sec); }
      else vidPlayFrame(id, sec);
    } }, 'Play from there') : null;
    const watched = h('input', { type: 'checkbox', id: 'vidWatched', checked: !!st.watched });
    watched.addEventListener('change', () => { C.videoSetState(db, id, { watched: watched.checked }, Date.now()); save(); });
    const note = h('textarea', { id: 'vidNote', 'aria-label': 'My notes on this video', maxlength: String(C.VIDEO_NOTE_MAX), placeholder: 'A few words of your own: what to remember or review', style: 'min-height:90px;font-family:inherit' });
    note.value = st.note || '';
    const count = h('span', { class: 'small muted', id: 'vidNoteCount' }, note.value.length + ' / ' + C.VIDEO_NOTE_MAX);
    note.addEventListener('input', () => { C.videoSetState(db, id, { note: note.value }, Date.now()); save(); count.textContent = (db.videos.state[id] ? db.videos.state[id].note.length : 0) + ' / ' + C.VIDEO_NOTE_MAX; });
    root.appendChild(h('div', { class: 'card' },
      h('label', { class: 'row', style: 'gap:8px;margin-bottom:8px' }, watched, h('span', null, 'I have watched this video')),
      h('div', { class: 'row' }, h('label', { for: 'vidStopped' }, 'Stopped at'), stopInput, from),
      stopNote,
      h('h3', null, 'My notes'), note, h('div', { style: 'text-align:right' }, count)));
    root.appendChild(h('div', { class: 'row', style: 'margin-top:8px' },
      h('button', { id: 'vidBack', onclick: () => go({ name: 'videos' }) }, 'Back to the list'),
      h('span', { style: 'flex:1' }),
      h('button', { id: 'vidRemove', class: 'danger', onclick: async () => {
        if (!(await confirmBox('Remove this video?', 'It is taken out of your list together with your notes and where you stopped. You can add it again later with its YouTube link.', 'Remove', 'danger'))) return;
        C.videoRemove(db, id); save(); toast('Removed.'); go({ name: 'videos' });
      } }, 'Remove this video')));
    return root;
  };
  // ----- end Overview videos -----

  // ---------- night-before review ----------
  function cardAnswerBlock(q) {
    const kind = C.kindOf(q);
    const box = h('div');
    const av = C.answerView(q, ansIsFull('review'));
    if (kind === 'mc') {
      box.appendChild(h('p', null, h('strong', null, 'Correct: '), q.options.filter((o) => q.correct.includes(o.id)).map((o) => o.text).join('; ')));
      if (av.explanation) box.appendChild(h('div', { class: 'explain' }, av.explanation));
    } else {
      const list = av.list;
      if (kind === 'recall') box.appendChild(h('div', { class: 'explain' }, av.answer));
      if (list.length) box.appendChild(h(kind === 'walkthrough' ? 'ol' : 'ul', { class: 'small' }, list.map((t) => h('li', null, t))));
      if (kind === 'walkthrough' && av.answer) box.appendChild(h('div', { class: 'explain' }, av.answer));
      if (av.fullList.length) box.appendChild(fullListBlock(kind, av.fullList));
    }
    return box;
  }

  VIEWS.review = function renderReview() {
    const p = db.tracks[view.trackId];
    if (!p) return h('p', null, 'This track no longer exists.');
    $('crumb').textContent = '/ night-before review';
    const root = h('div');
    const ids = C.homeTrackOrder(db);
    const trackSel = ids.length > 1 ? h('select', { id: 'reviewTrack', 'aria-label': 'Track', onchange: (e) => { view.trackId = e.target.value; render(); } }, ids.map((id) => h('option', { value: id }, db.tracks[id].name))) : null;
    if (trackSel) trackSel.value = p.id;
    root.appendChild(h('div', { class: 'row between' }, h('h1', null, 'Night-before review'), trackSel));
    root.appendChild(h('p', { class: 'muted' }, 'One quiet read-through: your top stories, your prepared answers and the cards you miss most. Read them out loud once, then stop and sleep.'));
    const d = C.reviewData(db, p.id);

    root.appendChild(h('h2', null, d.usedStars ? 'Your starred stories' : 'Your stories'));
    if (!d.stories.length) root.appendChild(h('p', { class: 'muted' }, 'No stories yet. Add them in your story bank.'));
    d.stories.forEach((s) => root.appendChild(h('div', { class: 'card', 'data-story': s.id },
      h('strong', null, s.title), h('div', { class: 'row', style: 'margin:4px 0' }, s.themes.map((t) => h('span', { class: 'pill' }, themeName(t)))),
      h('div', { class: 'qtext' }, storyText(s) || '(This story has no text yet.)'))));
    if (!d.usedStars && d.stories.length) root.appendChild(h('p', { class: 'small muted' }, 'Star a story in your story bank to choose which ones appear here.'));

    root.appendChild(h('h2', null, 'Your prepared answers'));
    if (!d.answers.length) root.appendChild(h('p', { class: 'muted' }, 'You have not written any answers yet.'));
    d.answers.forEach((a) => root.appendChild(h('div', { class: 'card', 'data-answer': a.id }, h('strong', null, a.title), h('div', { class: 'qtext' }, ...filledNodes(a.text)))));

    root.appendChild(h('h2', null, 'Cards you miss most'));
    const weak = C.keepMissing(db, p.id, { window: 3, minMisses: 1 }).slice(0, 10);
    if (weak.some((w) => C.briefOf(w.question))) root.appendChild(fullAnswerButton('review', ansIsFull('review'), true));
    if (!weak.length) root.appendChild(h('p', { class: 'muted' }, 'Nothing yet. Cards you miss, or get only partly, will show up here.'));
    else {
      weak.forEach((w) => root.appendChild(h('details', { class: 'card', 'data-weak': '1' }, h('summary', null, w.question.text.replace(/\s+/g, ' ').slice(0, 140) + '  (' + w.misses + ' of ' + w.seen + ' missed)'), cardAnswerBlock(w.question))));
      root.appendChild(h('button', { class: 'primary', id: 'practiceWeakBtn', onclick: () => start(p, C.buildKeepMissingSet(weak), 'study', { kind: 'keep-missing' }) }, 'Practice these ' + weak.length + ' cards'));
    }
    return root;
  };

  // ---------- this interview ----------
  // The details you type once; your written answers fill them in wherever they are shown (card, Live, night-before review). Nothing saved in My answers is changed.
  VIEWS.interview = function renderInterview() {
    $('crumb').textContent = '/ this interview';
    const root = h('div');
    const cur = C.getInterview(db);
    root.appendChild(h('h1', null, 'This interview'));
    root.appendChild(h('p', { class: 'muted' }, 'Type the details once. Your written answers fill them in wherever they show: on the card after you reveal it, on the Live page and in the night-before review. Your saved answers are never changed, and you can change a detail here at any time.'));

    const fields = {};
    const mk = (key, label, hint, ph) => {
      const input = h('input', { type: 'text', id: 'itv_' + key, 'aria-label': label, maxlength: String(C.INTERVIEW_MAX_LEN), placeholder: ph || '', autocomplete: 'off', style: 'width:100%;max-width:520px' });
      input.value = cur[key];
      fields[key] = input;
      return h('div', { class: 'card' }, h('label', { for: 'itv_' + key }, h('strong', null, label)), hint ? h('div', { class: 'small muted', style: 'margin:2px 0 6px' }, hint) : null, input);
    };
    const typeSel = h('select', { id: 'itv_roleType', 'aria-label': 'Role type' },
      h('option', { value: '' }, 'Not chosen'), C.ROLE_TYPES.map((r) => h('option', { value: r.id }, r.name)));
    typeSel.value = cur.roleType;
    const offerRows = h('div', { id: 'itvOffers' });
    const status = h('p', { class: 'small', id: 'itvBlanks' });

    // What the page holds now, read from the screen.
    const read = () => {
      const o = {};
      ['company', 'role', 'want', 'reason', 'needs'].forEach((k) => { o[k] = fields[k].value; });
      o.roleType = typeSel.value;
      o.offers = Array.from(offerRows.querySelectorAll('.itv-offer')).map((row) => ({ company: row.querySelector('.itv-ocompany').value, by: row.querySelector('.itv-oby').value }));
      const pick = offerRows.querySelector('input[type=radio]:checked');
      o.offerPick = pick ? Number(pick.value) : 0;
      return o;
    };
    // Blanks in your answers that this page has not filled yet (a reminder of what is still missing).
    const refreshBlanks = () => {
      const names = [];
      C.answersList(db).filter((a) => a.text.trim()).forEach((a) => C.fillParts(a.text, db.interview).forEach((x) => { if (x.kind === 'blank' && names.indexOf(x.text) < 0) names.push(x.text); }));
      status.textContent = names.length ? 'Not filled yet in your answers: ' + names.join(' ') : 'Every blank in your written answers is filled in.';
    };
    const commit = (now) => { C.saveInterview(db, read()); if (now) saveNow(); else save(); refreshBlanks(); };
    const wire = (el) => { el.addEventListener('input', () => commit(false)); el.addEventListener('change', () => commit(true)); };

    root.appendChild(h('h2', null, 'About this interview'));
    root.appendChild(mk('company', 'Company', 'The company you are interviewing with.'));
    root.appendChild(mk('role', 'Role', 'The job title.'));
    root.appendChild(h('div', { class: 'card' }, h('label', { for: 'itv_roleType' }, h('strong', null, 'Role type')), h('div', { class: 'small muted', style: 'margin:2px 0 6px' }, 'Picks the certification line in "Why should we hire you?".'), typeSel));
    root.appendChild(mk('want', 'What I want to do in this role', 'It finishes the sentence "... where I can ___". Start with a verb.'));
    root.appendChild(mk('reason', 'My reason for this role', 'It finishes "... because ___". Use your real reason for this role.'));
    root.appendChild(mk('needs', 'What this role needs', 'It starts the sentence "___ is what I have done for years". Use a noun phrase.'));
    Object.keys(fields).forEach((k) => wire(fields[k]));
    wire(typeSel);

    const drawOffers = () => {
      const offers = C.getInterview(db).offers;
      const pick = C.getInterview(db).offerPick;
      offerRows.replaceChildren(...(offers.length ? offers.map((o, i) => {
        const radio = h('input', { type: 'radio', name: 'offerPick', value: String(i), id: 'itv_opick' + i, 'aria-label': 'Mention offer ' + (i + 1) + ' in my answers' });
        radio.checked = i === pick;
        const company = h('input', { type: 'text', class: 'itv-ocompany', 'aria-label': 'Offer ' + (i + 1) + ' company', placeholder: 'Company', maxlength: String(C.INTERVIEW_MAX_LEN), autocomplete: 'off' });
        company.value = o.company;
        const by = h('input', { type: 'text', class: 'itv-oby', 'aria-label': 'Offer ' + (i + 1) + ' answer-by date', placeholder: 'Answer by (for example: Friday)', maxlength: String(C.INTERVIEW_MAX_LEN), autocomplete: 'off' });
        by.value = o.by;
        [company, by].forEach(wire);
        radio.addEventListener('change', () => commit(true));
        return h('div', { class: 'row itv-offer', 'data-offer': String(i) }, h('label', { class: 'small', for: 'itv_opick' + i }, radio, ' Mention this one'), company, by,
          h('button', { class: 'danger', 'data-act': 'remove-offer', 'aria-label': 'Remove offer ' + (i + 1), onclick: () => {
            C.saveInterview(db, read());
            const all = C.getInterview(db); all.offers.splice(i, 1);
            all.offerPick = all.offerPick > i ? all.offerPick - 1 : all.offerPick;
            C.saveInterview(db, all); saveNow(); drawOffers(); refreshBlanks();
          } }, 'Remove'));
      }) : [h('p', { class: 'small muted', id: 'itvNoOffers' }, 'No offers listed. If you have none, the answer "Another offer" uses its "no other offer" version.')]));
    };
    root.appendChild(h('h2', null, 'Offers I already have'));
    root.appendChild(h('p', { class: 'small muted' }, 'These stay when you start a new interview, because an offer you hold applies to every interview until you decide. Your answers use the one marked "Mention this one".'));
    root.appendChild(offerRows);
    root.appendChild(h('div', { class: 'row' }, h('button', { id: 'addOfferBtn', onclick: () => {
      C.saveInterview(db, read());
      const all = C.getInterview(db);
      if (all.offers.length >= C.MAX_OFFERS) return toast('You can list up to ' + C.MAX_OFFERS + ' offers.');
      all.offers.push({ company: '', by: '' });
      C.saveInterview(db, all); saveNow(); drawOffers(); refreshBlanks();
      const rows = offerRows.querySelectorAll('.itv-ocompany'); if (rows.length) rows[rows.length - 1].focus();
    } }, 'Add an offer')));
    drawOffers();

    root.appendChild(h('h2', null, 'Check'));
    root.appendChild(status);
    refreshBlanks();
    root.appendChild(h('div', { class: 'row' },
      h('button', { id: 'newInterviewBtn', class: 'danger', onclick: async () => {
        if (!(await confirmBox('Start a new interview?', 'This clears the company, role, reason and the other details above. The offers you listed stay. Your saved answers are not changed.', 'Start new', 'danger'))) return;
        C.clearInterview(db); saveNow(); render(true);
      } }, 'Start a new interview'),
      h('button', { id: 'itvHomeBtn', onclick: () => go({ name: 'home' }) }, 'Done')));
    return root;
  };

  // ---------- live interview ----------
  // A read-only page to glance at during a live video or phone interview: your answers, your stories (cue line first) and the likely
  // questions, with search, theme chips and tap-to-open rows. Nothing here is saved or edited. Keys: / search, Esc close, B blank the screen.
  VIEWS.live = function renderLive() {
    $('crumb').textContent = '/ live interview';
    const root = h('div', { class: 'live' });
    if (ML.needsImport(C, db)) root.appendChild(importNeededNote('liveImportNote'));
    const search = h('input', { type: 'text', id: 'liveSearch', 'aria-label': 'Search everything', placeholder: 'Search everything' + kbd(' (press /)'), value: liveState.query, autocomplete: 'off' });
    const chips = h('div', { class: 'row live-chips', id: 'liveChips' });
    const results = h('div', { id: 'liveResults' });
    const pickPrint = h('div', { class: 'live-pickprint', id: 'livePickPrint' });
    const storyBody = (st) => (st.short.trim() ? st.short : [st.situation, st.task, st.action, st.result].filter((t) => t.trim()).join('\n\n')) || '(This story has no text yet.)';
    const item = (key, head, panel, cls) => {
      const open = liveState.open === key;
      return h('div', { class: 'live-item' + (cls ? ' ' + cls : '') + (open ? ' open' : ''), 'data-key': key },
        h('button', { class: 'live-row', 'aria-expanded': open ? 'true' : 'false', onclick: () => { liveState.open = liveState.open === key ? '' : key; renderResults(); } }, head),
        h('div', { class: 'live-panel' }, panel));
    };
    function renderChips() {
      chips.replaceChildren(h('span', { class: 'small muted' }, 'Themes:'),
        ...C.STORY_THEMES.map((t) => h('button', { class: 'chipbtn' + (liveState.theme === t.id ? ' on' : ''), 'data-theme': t.id, 'aria-pressed': liveState.theme === t.id ? 'true' : 'false',
          onclick: () => { liveState.theme = liveState.theme === t.id ? '' : t.id; liveState.open = ''; renderChips(); renderResults(); } }, t.name)),
        ...(liveState.theme || liveState.query ? [h('button', { class: 'link', id: 'liveClear', onclick: () => { liveState.theme = ''; liveState.query = ''; search.value = ''; liveState.open = ''; renderChips(); renderResults(); } }, 'Clear')] : []));
    }
    function renderResults() {
      const d = C.liveData(db, { query: liveState.query, theme: liveState.theme });
      const out = [];
      if (!d.counts.openers && !d.counts.stories && !d.counts.questions) {
        out.push(h('p', { class: 'muted', id: 'liveNone' }, liveState.query || liveState.theme ? 'Nothing matches. Clear the search or the theme.' : 'Nothing here yet. Write your answers in My answers and your stories in My story bank, and they will show up on this page.'));
      }
      if (d.openers.length) {
        out.push(h('h2', null, 'Openers and facts'));
        d.openers.forEach((a) => out.push(item('o:' + a.id, [h('strong', null, a.title), h('span', { class: 'live-first' }, ...filledNodes(a.first))], h('div', { class: 'qtext live-text' }, ...filledNodes(a.text)), 'live-opener')));
      }
      if (d.stories.length) {
        out.push(h('h2', null, 'Stories'));
        d.stories.forEach((st) => {
          const full = !!liveState.full[st.id];
          const fullParts = [['Situation', st.situation], ['Task', st.task], ['Action', st.action], ['Result', st.result]].filter(([, t]) => t.trim());
          out.push(item('s:' + st.id, [h('strong', null, (st.top ? '★ ' : '') + (st.cue || st.title)), st.cue ? h('span', { class: 'live-first' }, st.title) : null,
            h('span', { class: 'row live-pills' }, st.themeNames.map((n) => h('span', { class: 'pill' }, n)))],
          [h('div', { class: 'small muted live-title' }, st.title + (st.short.trim() && st.seconds ? '  (60-second version, ' + st.seconds + ')' : '')), h('div', { class: 'qtext live-short' }, storyBody(st)),
            fullParts.length ? h('button', { class: 'link live-fullbtn', 'data-full': st.id, onclick: () => { liveState.full[st.id] = !full; renderResults(); } }, full ? 'Hide the full story' : 'Full story (Situation, Task, Action, Result)') : null,
            full ? h('div', { class: 'explain live-full' }, fullParts.map(([k, t]) => h('p', { style: 'margin:0 0 8px' }, h('strong', null, k + ': '), t))) : null], 'live-story'));
        });
      }
      if (d.questions.length) {
        out.push(h('h2', { class: 'live-questions' }, 'Likely questions'));
        d.questions.forEach((q) => {
          const panel = [];
          if (q.answer) panel.push(h('div', { class: 'small muted' }, 'Your answer: ' + q.answer.title), h('div', { class: 'qtext live-text' }, ...filledNodes(q.answer.text)));
          else if (q.stories.length) {
            const qkey = 'q:' + q.trackId + '/' + q.setId + '/' + q.id;
            const expanded = !!liveState.all[qkey];
            const pickedRows = q.stories.filter((x) => x.role); // with a pick or a backup only those show, the rest are behind "Show other fits"
            const baseRows = pickedRows.length ? pickedRows : q.stories.slice(0, STORY_ROWS_SHOWN);
            const shown = expanded ? q.stories : baseRows;
            panel.push(h('div', { class: 'small muted storycaption' }, pickedRows.length && !expanded ? 'Your pick first, then your backup.' : (q.stories.some((x) => x.role) ? 'Your pick first, then your backup, then best fits.' : 'Best fit first.')),
              shown.map((x, i) => h('details', { class: 'live-fit', 'data-role': x.role, 'data-story': x.id },
                h('summary', null, h('span', { class: 'rownum' }, (i + 1) + '. '), x.role === 'pick' ? h('span', { class: 'pill good' }, 'My pick') : null, x.role === 'backup' ? h('span', { class: 'pill' }, 'Backup') : null,
                  (x.role ? ' ' : '') + (x.cue || x.title), x.cue ? h('span', { class: 'small muted' }, '  (' + x.title + ')') : null, ...x.themeNames.map((n) => h('span', { class: 'pill theme' }, n))),
                h('div', { class: 'explain' }, x.seconds ? h('div', { class: 'small muted' }, '60-second version, ' + x.seconds) : null, x.short.trim() || '(No 60-second version yet. Open the story in My story bank.)'))));
            if (q.stories.length > baseRows.length) panel.push(h('div', { class: 'row storycount', style: 'margin-top:6px' },
              h('span', { class: 'small muted live-count' }, expanded ? 'Showing all ' + q.stories.length + ' stories.' : 'Showing ' + shown.length + ' of ' + q.stories.length + ' stories.'),
              h('button', { class: 'live-more', 'data-q': q.id, 'aria-expanded': expanded ? 'true' : 'false', onclick: () => { liveState.all[qkey] = !expanded; renderResults(); } }, pickedRows.length ? (expanded ? 'Hide other fits' : 'Show other fits') : (expanded ? 'Show fewer' : 'Show all'))));
          }
          else if (q.themes.length) panel.push(h('p', { class: 'small muted' }, 'No story of yours has these themes yet. Tick the themes on a story in My story bank.'));
          else if (q.answerRef) panel.push(h('p', { class: 'small muted' }, 'You have not written your answer to this one yet. Write it in My answers.'));
          if (q.keyPoints.length) panel.push(h('div', { class: 'small muted' }, 'Key points:'), h('ul', { class: 'small' }, q.keyPoints.map((t) => h('li', null, t))));
          out.push(item('q:' + q.trackId + '/' + q.setId + '/' + q.id, [h('strong', null, q.text), h('span', { class: 'live-first' }, (C.PHASE_LABEL[q.phase] || q.phase) + (q.group ? ', ' + q.group : ''))], panel, 'live-question'));
        });
      }
      results.replaceChildren(...out);
      const pp = pickPrint;
      const picked = d.questions.filter((q) => q.pick);
      if (pp) pp.replaceChildren(...(picked.length ? [h('h2', null, 'Question to story'),
        h('table', { class: 'pickprint' }, picked.map((q) => { const st = q.stories.find((x) => x.role === 'pick'); const bk = q.stories.find((x) => x.role === 'backup');
          return h('tr', null, h('td', null, q.text), h('td', null, h('strong', null, st.cue || st.title), bk ? '  (backup: ' + (bk.cue || bk.title) + ')' : '')); }))] : []));
    }
    search.addEventListener('input', () => { liveState.query = search.value; liveState.open = ''; renderChips(); renderResults(); });
    root.appendChild(h('div', { class: 'row between live-tools' }, h('h1', { style: 'margin:0' }, 'Live interview'),
      h('div', { class: 'row' },
        h('button', { id: 'liveBlankBtn', title: 'Cover the screen. Tap it to bring it back.', onclick: () => { liveState.blank = true; render(true); } }, 'Blank screen' + kbd(' (B)')))));
    const liveItv = C.getInterview(db);
    if (liveItv.company || liveItv.role) root.appendChild(h('p', { class: 'small live-interview', id: 'liveInterview' }, 'Interviewing: ' + [liveItv.role, liveItv.company].filter(Boolean).join(' at ') + '. ',
      h('button', { class: 'link', id: 'liveInterviewBtn', onclick: () => go({ name: 'interview' }) }, 'Change')));
    root.appendChild(h('p', { class: 'small muted live-note', id: 'liveNote' }, 'Check whether the interviewer allows notes. If you share your screen, share only the call window, or look at this on a second screen or on paper.' + kbd(' Keys: / search, Esc close, B blank the screen.')));
    root.appendChild(h('div', { class: 'live-tools' }, search));
    root.appendChild(chips);
    root.appendChild(results);
    root.appendChild(pickPrint);
    renderChips();
    renderResults();
    if (liveState.blank) {
      const cover = h('div', { class: 'live-blank', id: 'liveBlank', role: 'button', tabindex: '0', 'aria-label': 'Screen covered. Tap to bring it back.', onclick: () => { liveState.blank = false; render(true); } }, h('span', null, TOUCH ? 'Tap to bring it back' : 'Press any key'));
      root.appendChild(cover);
    }
    return root;
  };

  document.addEventListener('keydown', (e) => {
    if (view.name !== 'live' || document.querySelector('.modal-back')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (liveState.blank) {
      if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].indexOf(e.key) >= 0) return;
      liveState.blank = false; e.preventDefault(); render(true); return;
    }
    const tag = (e.target && e.target.tagName) || '';
    const typing = tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT';
    if (e.key === 'Escape') {
      if (typing && e.target.blur) e.target.blur();
      if (liveState.open) { liveState.open = ''; render(true); }
      return;
    }
    if (typing) return;
    if (e.key === '/') { e.preventDefault(); const f = $('liveSearch'); if (f) f.focus(); }
    else if (e.key === 'b' || e.key === 'B') { liveState.blank = true; render(true); }
  });

  // ---------- story picks ----------
  // For each question that has themes: the one story you will tell (and an optional backup). Suggestions are only a proposal until you apply them.
  VIEWS.picks = function renderPicks() {
    $('crumb').textContent = '/ story picks';
    const root = h('div', { id: 'picksPage' });
    const qs = C.themedQuestions(db);
    const stories = C.storiesList(db);
    const usage = C.pickUsage(db);
    const proposal = C.suggestPicks(db);
    const without = C.questionsWithoutStory(db);
    root.appendChild(h('h1', null, 'Story picks'));
    root.appendChild(h('p', { class: 'muted' }, 'For each behavioral question, choose the one story you will tell, and a backup for when the interviewer has already heard it. Your pick shows first in the Hint during practice, on the card after you reveal it, and on the Live interview page.'));
    const suggest = async () => {
      const list = h('ul', { id: 'suggestList' }, proposal.map((x) => h('li', { 'data-q': x.id }, h('strong', null, x.text.length > 80 ? x.text.slice(0, 80) + '...' : x.text), ' \u2192 ' + x.title + ' (' + x.sharedNames.join(', ') + ')' + (x.over ? ' (also your pick for another question)' : ''))));
      const ok = await modal('Suggested picks', h('div', null, h('p', { class: 'small muted' }, 'These are only suggestions, spread so one story is not used for everything. Nothing changes until you apply them, and you can change any pick afterwards. Questions that already have a pick are not touched.'), list),
        [{ label: 'Cancel', value: false }, { label: 'Apply these picks', value: true, kind: 'primary' }]);
      if (!ok) return;
      const n = C.applyPicks(db, proposal);
      save(); toast(n + ' pick' + (n === 1 ? '' : 's') + ' set.'); render(true);
    };
    root.appendChild(h('div', { class: 'row' },
      h('button', { class: 'primary', id: 'suggestBtn', disabled: !proposal.length, onclick: suggest }, 'Suggest picks for me' + (proposal.length ? ' (' + proposal.length + ')' : '')),
      h('button', { id: 'picksStoriesBtn', onclick: () => go({ name: 'stories' }) }, 'My story bank')));
    if (!stories.length) root.appendChild(h('p', { class: 'muted', id: 'picksNoStories' }, 'You have no stories yet. Write them in My story bank first, then come back to choose which one to tell for each question.'));

    root.appendChild(h('h2', null, 'Your pick for each question'));
    if (!qs.length) root.appendChild(h('p', { class: 'muted' }, 'No questions with themes are in your library.'));
    qs.forEach((q) => {
      const cur = C.getPick(db, q.trackId, q.setId, q.id) || { story: '', backup: '' };
      const fits = C.matchStories(db, q.themes).map((m) => m.story);
      const others = stories.filter((st) => !fits.some((f) => f.id === st.id));
      const sel = (role, label) => {
        const el = h('select', { 'data-role': role, 'aria-label': label + ' for: ' + q.text, disabled: role === 'backup' && !cur.story },
          h('option', { value: '' }, '(none)'),
          fits.length ? h('optgroup', { label: 'Fits this question' }, fits.map((st, i) => h('option', { value: st.id }, (i + 1) + '. ' + st.title))) : null,
          others.length ? h('optgroup', { label: 'Other stories' }, others.map((st) => h('option', { value: st.id }, st.title))) : null);
        el.value = (role === 'story' ? cur.story : cur.backup) || '';
        el.addEventListener('change', () => {
          if (el.value) C.setPick(db, q.trackId, q.setId, q.id, role, el.value); else C.clearPick(db, q.trackId, q.setId, q.id, role);
          save(); render(true);
        });
        return h('label', { class: 'pickfield' }, label, el);
      };
      const off = cur.story && fits.every((f) => f.id !== cur.story);
      root.appendChild(h('div', { class: 'card pickcard', 'data-q': q.id },
        h('div', null, h('strong', null, q.text)),
        h('div', { class: 'row', style: 'margin:4px 0' }, q.themes.map((t) => h('span', { class: 'pill' }, themeName(t)))),
        h('div', { class: 'row' }, sel('story', 'My pick'), sel('backup', 'Backup')),
        off ? h('div', { class: 'small muted' }, 'Your pick does not have this question\'s themes. That is fine if you chose it on purpose.') : null));
    });

    if (stories.length) {
      root.appendChild(h('h2', null, 'How often each story is your pick'));
      const rows = stories.slice().sort((a, b) => usage[b.id].pick - usage[a.id].pick || a.title.localeCompare(b.title));
      root.appendChild(h('div', { class: 'card', id: 'usageList' }, rows.map((st) => {
        const u = usage[st.id];
        return h('div', { class: 'row between usage-row', 'data-story': st.id }, h('span', null, st.title, st.cue ? h('span', { class: 'small muted' }, '  (' + st.cue + ')') : null),
          h('span', { class: 'row' }, h('span', { class: 'pill ' + (u.pick >= 3 ? 'warn' : '') }, u.pick + ' pick' + (u.pick === 1 ? '' : 's')), u.backup ? h('span', { class: 'pill' }, u.backup + ' backup') : null,
            u.pick >= 3 ? h('span', { class: 'small muted' }, 'Used a lot. Consider another story for one.') : null));
      })));
    }

    root.appendChild(h('h2', null, 'Questions with no story yet'));
    root.appendChild(without.length
      ? h('div', { class: 'card', id: 'noStoryList' }, h('p', { class: 'small muted', style: 'margin-top:0' }, 'None of your stories has these themes. Tick a theme on a story that fits, or write a new story.'),
        h('ul', null, without.map((q) => h('li', { 'data-q': q.id }, q.text + ' (' + q.themeNames.join(', ') + ')'))))
      : h('p', { class: 'muted', id: 'noStoryNone' }, stories.length ? 'Every question has at least one story that fits.' : 'None yet.'));

    return root;
  };

  // ---------- import ----------
  function openImport(initialFiles) {
    const ta = h('textarea', { placeholder: 'Paste JSON here, or choose files below.', 'aria-label': 'Paste JSON' });
    const out = h('div');
    const file = h('input', { type: 'file', accept: '.txt,.json,application/json,text/plain', multiple: true, 'aria-label': 'Choose files' });
    const drop = h('div', { class: 'dropzone nodrop', id: 'dropzone' }, 'You can choose several files at once with the button above. Files are imported in name order (part2 before part10), tracks first.');
    const body = h('div', null,
      h('p', { class: 'muted small' }, 'Import tracks, interview sets, or a backup (.txt or .json). You can import many files at once.'),
      h('div', { class: 'row' }, file), drop, h('p', { class: 'muted small' }, 'or paste:'), ta, out);
    file.addEventListener('change', async () => {
      const files = Array.from(file.files);
      file.value = '';
      await importFiles(files, out);
    });
    ['dragenter', 'dragover'].forEach((ev) => body.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
    body.addEventListener('dragleave', (e) => { if (!e.relatedTarget || !body.contains(e.relatedTarget)) drop.classList.remove('over'); });
    body.addEventListener('drop', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      drop.classList.remove('over');
      const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
      if (files.length) await importFiles(files, out);
    });
    const pasteBtn = h('button', { class: 'primary', onclick: async () => { out.replaceChildren(); await importTexts([{ name: 'pasted text', text: ta.value }], out); } }, 'Import pasted text');
    body.insertBefore(pasteBtn, out);
    const shown = modal('Import', body, [{ label: 'Close', value: true }]);
    if (initialFiles && initialFiles.length) importFiles(initialFiles, out);
    return shown;
  }

  // Read the chosen files (in natural name order), then import them as one batch.
  async function importFiles(files, out) {
    out.replaceChildren();
    const sorted = files.slice().sort((x, y) => C.naturalCompare(x.name, y.name));
    const items = [];
    for (const f of sorted) {
      try { items.push({ name: f.name, text: await f.text() }); }
      catch (e) { items.push({ name: f.name, text: null, readError: true }); }
    }
    await importTexts(items, out);
  }

  // What kind of thing is this text, without importing it? Used to order a batch and to find duplicates.
  function peekImport(text) {
    try {
      const d = JSON.parse(String(text).replace(/^﻿/, ''));
      if (d && d.format === 'track') return { kind: 'track', key: d.id };
      if (d && d.format === 'interview-set') return { kind: 'questions', key: C.setKey(d.trackId, d.id), id: d.id };
      if (d && d.format === 'interview-backup') return { kind: 'backup' };
    } catch (e) { /* handleText shows the real error */ }
    return { kind: 'unknown' };
  }

  // Import several texts: tracks first, then everything else in the order given.
  async function importTexts(items, out) {
    const rank = { track: 0, questions: 1, unknown: 1, backup: 2 };
    const list = items.map((it, i) => Object.assign({ i, peek: it.text == null ? { kind: 'unknown' } : peekImport(it.text) }, it))
      .sort((x, y) => (rank[x.peek.kind] - rank[y.peek.kind]) || (x.i - y.i));
    let policy = 'ask';
    if (list.length > 1) {
      const dup = list.filter((it) => (it.peek.kind === 'track' && db.tracks[it.peek.key]) || (it.peek.kind === 'questions' && db.sets[it.peek.key]));
      if (dup.length) {
        const names = dup.slice(0, 8).map((it) => h('li', null, it.name));
        const choice = await modal('Some of these already exist', h('div', null,
          h('p', null, dup.length + ' of ' + list.length + ' files have an id that is already in your library:'), h('ul', null, names), dup.length > 8 ? h('p', { class: 'small muted' }, 'and ' + (dup.length - 8) + ' more.') : null,
          h('p', null, 'Replacing keeps your past results.')),
          [{ label: 'Cancel import', value: null }, { label: 'Skip those', value: 'skip' }, { label: 'Decide one by one', value: 'ask' }, { label: 'Replace all', value: 'replace', kind: 'primary' }]);
        if (!choice) { out.appendChild(h('p', { class: 'note' }, 'Import cancelled. Nothing was changed.')); return; }
        policy = choice;
      }
    }
    const results = [];
    const addedKeys = {};
    const holder = h('div');
    out.appendChild(holder);
    for (const it of list) {
      if (it.text == null) { const r = { label: it.name, status: 'failed' }; out.appendChild(h('p', { class: 'note' }, it.name + ': could not be read.')); results.push(r); continue; }
      const r = await handleText(it.text, it.name, out, policy);
      results.push(r);
      if (r.setKey) addedKeys[r.trackId] = (addedKeys[r.trackId] || []).concat(r.setKey);
    }
    if (list.length > 1) holder.replaceChildren(importSummary(results));
    Object.keys(addedKeys).forEach((trackId) => offerMerges(trackId, addedKeys[trackId], out));
  }

  function importSummary(results) {
    const n = (st) => results.filter((r) => r.status === st).length;
    const bits = [n('added') + ' added', n('replaced') + ' replaced', n('skipped') + ' skipped', n('failed') + ' failed'];
    const failed = results.filter((r) => r.status === 'failed');
    return h('div', { class: 'card', id: 'importSummary' },
      h('strong', null, results.length + ' files: ' + bits.join(', ')),
      failed.length ? h('div', { class: 'small' }, 'Failed: ' + failed.map((r) => r.label).join(', ') + '. Details are below.') : null);
  }

  // After an import, if some of the new sets look like parts of one set, offer to merge them.
  function offerMerges(trackId, keys, out) {
    C.findPartGroups(db, trackId, keys).forEach((g) => {
      const nums = g.parts.join(', ');
      const problems = []
        .concat(g.missing.length ? ['Part ' + g.missing.join(', ') + ' is missing.'] : [])
        .concat(g.duplicates.length ? ['Two files have part number ' + g.duplicates.join(', ') + '.'] : []);
      const card = h('div', { class: 'card mergecard' },
        h('strong', null, 'These look like parts of one set: ' + g.base),
        h('div', { class: 'small muted' }, g.sets.length + ' parts (' + nums + '), ' + g.questionCount + ' cards in total. Merging makes one set; history of the old parts stays, but the merged cards start fresh in "keep missing".'),
        problems.length ? h('div', { class: 'small', style: 'color:var(--warn)' }, problems.join(' ')) : null);
      const status = h('p', { class: 'small' });
      const run = async (removeParts) => {
        let res = C.mergePartGroup(db, g, { removeParts });
        if (res.conflict) {
          if (await confirmBox('Replace merged set?', 'A set with id "' + g.base + '" already exists. Replace it with the merged set?', 'Replace')) res = C.mergePartGroup(db, g, { removeParts, overwrite: true });
          else res = { ok: false, message: 'Skipped.' };
        }
        if (res.ok) { saveNow(); renderKeepModal(); }
        status.textContent = res.message;
        status.className = res.ok ? 'pill good' : 'note';
        if (res.ok) card.querySelectorAll('button').forEach((b) => b.remove());
      };
      card.appendChild(h('div', { class: 'row' },
        h('button', { class: 'primary', disabled: g.duplicates.length > 0, onclick: () => run(false) }, 'Merge and keep the parts'),
        h('button', { disabled: g.duplicates.length > 0, onclick: () => run(true) }, 'Merge and remove the parts'),
        h('button', { onclick: () => card.remove() }, 'Keep separate')));
      card.appendChild(status);
      out.appendChild(card);
    });
  }

  // Import one text. policy for a duplicate id: 'ask' (default), 'replace' or 'skip'.
  // Returns { label, status: 'added'|'replaced'|'skipped'|'failed', kind, trackId, setKey }.
  async function handleText(text, label, out, policy) {
    const pol = policy || 'ask';
    const r = C.parseImport(text, db);
    if (!r.ok) {
      out.appendChild(h('div', { class: 'card' }, h('strong', null, label + ': cannot import'), h('ul', { class: 'errs' }, r.errors.map((e) => h('li', null, e)))));
      return { label, status: 'failed' };
    }
    if (r.warnings && r.warnings.length) out.appendChild(h('ul', { class: 'warns' }, r.warnings.map((w) => h('li', null, label + ': ' + w))));
    let res;
    const decide = async (title, msg) => (pol === 'replace' ? true : pol === 'skip' ? false : await confirmBox(title, msg, 'Replace'));
    if (r.kind === 'track') {
      res = C.addTrack(db, r.data);
      if (res.conflict) {
        if (await decide('Replace track?', 'A track with id "' + r.data.id + '" already exists. Replace its settings? Sets and history are kept.')) res = C.addTrack(db, r.data, { overwrite: true });
        else res = { ok: false, skipped: true, message: 'Skipped.' };
      }
    } else if (r.kind === 'questions') {
      res = C.addQuestionSet(db, r.data);
      if (res.conflict) {
        if (await decide('Replace set?', 'A set with id "' + r.data.id + '" already exists. Replace it? Past results stay.')) res = C.addQuestionSet(db, r.data, { overwrite: true });
        else res = { ok: false, skipped: true, message: 'Skipped.' };
      }
    } else {
      const adv = ML.restoreAdvice(C, db);
      const mode = await modal('Restore backup', h('div', null,
        h('p', null, adv.firstRestore ? 'This phone has none of your own stories, answers or practice yet, so Replace is the right choice: your library becomes exactly the backup.' : 'Choose how to bring the backup in.'),
        h('ul', { class: 'small' },
          h('li', null, 'Replace: your library on this phone becomes exactly the backup. Practice on this phone that is not in the backup is lost, so save a backup of this phone first if you want to keep it.'),
          h('li', null, 'Merge: adds the backup. Items with the same id (stories, answers, sets, results) are overwritten by the backup, items only on this phone stay, and deleted items are not removed. Your story picks and This interview details stay as they are on this phone unless empty.'))),
        [{ label: 'Cancel', value: null }, { label: 'Merge', value: 'merge', kind: adv.recommended === 'merge' ? 'primary' : '' }, { label: 'Replace', value: 'replace', kind: adv.recommended === 'replace' ? 'primary' : 'danger' }]);
      if (!mode) return { label, status: 'skipped', kind: 'backup' };
      const rb = C.restoreBackup(db, r.data, mode);
      if (rb.ok) { db = rb.db; if (!ML.needsImport(C, db)) setMeta({ importBannerOff: false }); noteSeedUpdate(C.applySeedUpdates(db, window.SEED || { tracks: [], sets: [] }, window.MINE)); res = { ok: true, message: 'Backup restored.' + (rb.warnings.length ? ' ' + rb.warnings.length + ' item(s) skipped.' : '') }; rb.warnings.forEach((w) => out.appendChild(h('p', { class: 'note' }, w))); }
      else res = { ok: false, message: rb.errors.join(' ') };
    }
    if (res.ok) saveNow();
    out.appendChild(h('p', { class: res.ok ? 'pill good' : 'note' }, label + ': ' + res.message));
    if (res.ok) renderKeepModal();
    const out2 = { label, kind: r.kind, status: res.ok ? (res.replaced ? 'replaced' : 'added') : res.skipped ? 'skipped' : 'failed' };
    if (res.ok && r.kind === 'questions') { out2.trackId = r.data.trackId; out2.setKey = C.setKey(r.data.trackId, r.data.id); }
    return out2;
  }

  function renderKeepModal() {
    // Re-render the page behind the dialog without touching an attempt in progress.
    if (view.name !== 'take') { const main = $('main'); main.replaceChildren(); main.appendChild(VIEWS[view.name]()); }
  }

  // ---------- backup / restore ----------
  // 1.10.0: which answer a card shows first. Saved on this phone only, like Text size.
  function answerSizeBox() {
    const cb = h('input', { type: 'checkbox', id: 'fullAnswersCheck', checked: getSettings().fullAnswers === true, onchange: (e) => {
      setSettings({ fullAnswers: !!e.target.checked });
      Object.keys(ansFull).forEach((k) => { delete ansFull[k]; });
    } });
    return h('div', null, h('h3', null, 'Answers'), h('label', null, cb, ' Show the full answer first'),
      h('p', { class: 'small muted' }, 'A card that has a short answer shows it first, with a button for the full one. Turn this on to see the full answer first. Saved on this phone only, not in backups.'));
  }

  function textSizeBox() {
    const current = QL.cleanTextSize(getSettings().textSize);
    const row = h('div', { class: 'row', id: 'textSizeRow' });
    QL.TEXT_SIZES.forEach((t) => row.appendChild(h('button', { 'data-size': t.id, 'aria-pressed': t.id === current ? 'true' : 'false', class: t.id === current ? 'primary' : '', onclick: () => {
      applyTextSize(t.id); setSettings({ textSize: t.id });
      row.querySelectorAll('button').forEach((b) => { const on = b.getAttribute('data-size') === t.id; b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.className = on ? 'primary' : ''; });
    } }, t.label)));
    return h('div', null, h('h3', null, 'Text size'), row, h('p', { class: 'small muted' }, 'Changes the size of everything in the app. Saved on this phone only, not in backups.'));
  }

  // Quick Tips: a fixed short list (C.INTERVIEW_TIPS), reachable from the top bar on every screen, including the Live interview page.
  function openTips() {
    if (document.getElementById('tipsModal')) return;
    const body = h('div', { id: 'tipsModal' }, h('ol', { class: 'tips-list' }, C.INTERVIEW_TIPS.map((t) => h('li', null, t))));
    modal('Quick Tips', body, [{ label: 'Close', value: true, kind: 'primary' }]);
  }

  // ---------- sync file (1.3.8) ----------
  function fmtWhen(ms) { return ms ? new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'never'; }
  function syncBox() {
    const s = getSettings();
    const last = h('p', { class: 'small muted', id: 'syncLast' }, 'Last saved: ' + fmtWhen(s.syncSavedAt) + '. Last loaded: ' + fmtWhen(s.syncLoadedAt) + (s.syncLoadedFrom ? ' (from the ' + s.syncLoadedFrom + ')' : '') + '.');
    return h('div', { id: 'syncBox', style: 'margin:10px 0' }, h('h3', { style: 'margin:8px 0 4px' }, 'Sync with your other device'),
      h('p', { class: 'small muted', style: 'margin:0 0 6px' }, 'A sync file carries only practice data: your results, the cards you keep, and study time. It does not carry your stories or answers (use Save backup file for those). Save one here, open it on the other device with Load sync file, and do the same the other way. Loading always merges and is safe to repeat.'),
      h('div', { class: 'row' }, h('button', { id: 'saveSyncBtn', onclick: saveSyncFile }, 'Save sync file'), h('button', { id: 'loadSyncBtn', onclick: loadSyncFile }, 'Load sync file...')), last);
  }
  function saveSyncFile() {
    if (study) study.flush();
    saveNow();
    download('InterviewPrep-sync-phone-' + stamp() + '.json', JSON.stringify(C.buildSyncFile(db, Date.now(), 'phone')), 'application/json', () => {
      setSettings({ syncSavedAt: Date.now() });
      const el = $('syncLast'); if (el) { const s = getSettings(); el.textContent = 'Last saved: ' + fmtWhen(s.syncSavedAt) + '. Last loaded: ' + fmtWhen(s.syncLoadedAt) + (s.syncLoadedFrom ? ' (from the ' + s.syncLoadedFrom + ')' : '') + '.'; }
      toast('Sync file saved. Put it where your other device can open it (Files, iCloud Drive, OneDrive...), then use Load sync file there.');
    });
  }
  function loadSyncFile() {
    if (view.name === 'take') return toast('Finish or pause the attempt before loading a sync file.');
    if (readOnly) return toast('Saving is OFF. Restore a backup first.');
    const inp = h('input', { type: 'file', accept: '.json,application/json' });
    inp.addEventListener('change', () => {
      const f = inp.files && inp.files[0];
      if (!f) return;
      const fr = new FileReader();
      fr.onload = () => { let obj = null; try { obj = JSON.parse(String(fr.result)); } catch (e) { /* handled below */ } applySync(obj); };
      fr.onerror = () => applySync(null);
      fr.readAsText(f);
    });
    inp.click();
  }
  // Merges a sync file (already parsed) into the library and tells the person what changed. Returns the result (also used by the tests).
  async function applySync(obj) {
    document.querySelectorAll('.modal-back').forEach((m) => m.remove());
    if (study) study.flush();
    const r = obj ? C.applySyncFile(db, obj) : { ok: false, errors: ['That file could not be read. Pick a sync file made by Interview Prep.'] };
    if (!r.ok) { await modal('Sync file not loaded', h('p', null, r.errors.join(' ')), [{ label: 'OK', value: true, kind: 'primary' }]); return r; }
    db = r.db; saveNow();
    setSettings({ syncLoadedAt: Date.now(), syncLoadedFrom: r.summary.from });
    if (view.name !== 'take') render(true);
    await modal('Sync file loaded', h('div', null, C.syncSummaryText(r.summary).map((t) => h('p', { class: 'syncline' }, t)), r.warnings.map((w) => h('p', { class: 'small muted' }, w))), [{ label: 'OK', value: true, kind: 'primary' }]);
    return r;
  }

  function openData() {
    const body = h('div', null,
      h('p', null, 'Everything (tracks, interview sets, results, unfinished attempts, your stories, your answers and any saved Claude feedback) is stored on this phone by the app. Save a backup file now and then.'),
      h('div', { class: 'row' },
        h('button', { class: 'primary', id: 'saveBackupBtn', onclick: () => { download('interview-prep-backup-' + stamp() + '.json', JSON.stringify(C.makeBackup(db, Date.now()), null, 1), 'application/json', () => { setMeta({ lastBackupAt: Date.now() }); const l = $('lastBackupLine'); if (l) l.textContent = 'Last backup: ' + dateText(Date.now()) + '.'; renderKeepModal(); }); } }, 'Save backup file'),
        h('button', { onclick: () => { document.querySelectorAll('.modal-back').forEach((m) => m.remove()); openImport(); } }, 'Restore from file...')),
      h('p', { class: 'small', id: 'lastBackupLine' }, getMeta().lastBackupAt ? 'Last backup: ' + dateText(getMeta().lastBackupAt) + '.' : 'No backup saved yet.'),
      h('p', { class: 'small muted', id: 'versionLine' }, 'Interview Prep v1.13 Mobile (build ' + APP_BUILD + ', app logic ' + C.APP_VERSION + ', data format ' + C.DB_VERSION + '). ' + (adapter.kind === 'phone' ? 'Saved on this phone, with automatic snapshots.' : 'Saved in browser storage.')),
      Nat.available() ? h('p', { class: 'small muted', id: 'voiceCredit' }, 'Natural voices (Voice practice): spoken once, before this app was built, with the Kokoro 82M model (Apache 2.0 licence). Nothing is made or sent from this device.') : null,
      syncBox(),
      textSizeBox(),
      answerSizeBox(),
      h('p', { class: 'small ' + (storageOk && !readOnly ? 'muted' : ''), style: storageOk && !readOnly ? '' : 'color:var(--bad)' }, readOnly ? 'Saving is OFF because your saved data could not be used. Choose Start fresh or restore a backup.' : storageOk ? 'Storage: working.' : 'Storage: NOT working. Progress may be lost when the app closes. Save a backup.'));
    modal('Backup / Restore', body, [{ label: 'Close', value: true }]);
  }

  // ---------- drag and drop ----------
  // Never let the window navigate to a dropped file. Files dropped outside the Import dialog open it and import them.
  ['dragover', 'dragenter'].forEach((ev) => document.addEventListener(ev, (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).indexOf('Files') >= 0) e.preventDefault(); }));
  document.addEventListener('drop', (e) => {
    if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
    e.preventDefault();
    if (e.target && e.target.closest && e.target.closest('.modal')) return; // the Import dialog handles its own drops
    if (view.name === 'take') return toast('Finish or pause the attempt before importing.');
    if (readOnly) return toast('Saving is OFF. Restore a backup first.');
    document.querySelectorAll('.modal-back').forEach((m) => m.remove());
    openImport(Array.from(e.dataTransfer.files));
  });

  // ---------- keyboard ----------
  document.addEventListener('keydown', (e) => {
    if (view.name !== 'take' || !attempt || document.querySelector('.modal-back')) return;
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT') return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (!attempt.clock.running) { if (k === 'enter' || k === ' ') { doResume(); e.preventDefault(); } return; }
    const q = C.currentQuestion(attempt);
    const kind = C.kindOf(q);
    if (C.isPeerAttempt(attempt) && peerKey(e, k, q)) return;
    if (C.isVoiceAttempt(attempt) && voiceKey(e, k, q, kind)) return;
    if (k === 'arrowright') { move(1); e.preventDefault(); }
    else if (k === 'arrowleft') { move(-1); e.preventDefault(); }
    else if (k === 'f') { C.toggleFlag(attempt, q); persist(); render(true); }
    else if (k === 'k') { keepToggle(attempt, q); startTimerKeep(); }
    else if (k === 'p' && attempt.pauseAllowed) doPause();
    else if (k === 's' && kind !== 'mc' && !attempt.checked[q.id]) swToggle(q);
    else if (k === 'h' && kind !== 'mc' && !attempt.checked[q.id] && ((Array.isArray(q.themes) && q.themes.length) || C.hintCardKind(q))) {
      const hk = attempt.id + ':' + q.id;
      if (Array.isArray(q.themes) && q.themes.length) hintFor = hintFor === hk ? '' : hk;
      else if (hintFor !== hk) { hintFor = hk; hintLevel = 1; } // a card without a story: H goes from closed to start line to more help and back to closed
      else if (hintLevel < 2) hintLevel = 2;
      else { hintFor = ''; hintLevel = 1; }
      render(true); startTimerKeep();
    }
    else if (k === 'enter') {
      if (kind === 'mc') { if (attempt.mode === 'study' && !attempt.checked[q.id] && C.checkQuestion(attempt, q)) { persist(); render(true); } }
      else if (!attempt.checked[q.id]) { e.preventDefault(); reveal(q); }
    } else if (kind !== 'mc' && attempt.checked[q.id] && /^[1-3]$/.test(k)) rate(q, C.RATINGS[Number(k) - 1]);
    else if (kind === 'mc' && k.length === 1) {
      let idx = -1;
      if (/[a-h]/.test(k)) idx = k.charCodeAt(0) - 97;
      else if (/[1-8]/.test(k)) idx = Number(k) - 1;
      const opt = q.options[idx];
      if (opt) pick(q, opt.id);
    }
  });

  function flushAll() { if (attempt && attempt.status === 'in-progress') { C.tick(attempt, Date.now()); C.saveAttempt(db, attempt); } if (study) study.flush(); saveNow(); }
  window.addEventListener('beforeunload', flushAll);
  window.addEventListener('pagehide', flushAll);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { vzStopAll(); if (isVoiceRun() && view.name === 'take') render(true); if (study) study.hidden(); flushAll(); } else if (study) study.tick(); });

  $('homeBtn').addEventListener('click', async () => {
    if (view.name === 'take' && attempt && attempt.status === 'in-progress') {
      if (!(await confirmBox('Leave this attempt?', 'Your progress is saved and you can resume it from the home screen. The clock stays stopped while you are away.', 'Leave'))) return;
    }
    go({ name: 'home' });
  });
  $('backBtn').addEventListener('click', goBack);
  $('tipsBtn').addEventListener('click', openTips);
  $('importBtn').addEventListener('click', openImport);
  $('dataBtn').addEventListener('click', openData);

  load();

  // ---------- the study timer (1.3.8): a strip under the top bar; the logic is in core.js (createStudyController) ----------
  let devId = null;
  function deviceId() {
    if (devId) return devId;
    const s = getSettings().deviceId;
    if (typeof s === 'string' && /^[a-z0-9]{6,20}$/.test(s)) devId = s;
    else { devId = 'd' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); setSettings({ deviceId: devId }); }
    return devId;
  }
  (function buildStudyStrip() {
    const strip = $('studyStrip');
    const clock = h('span', { class: 'studyclock', id: 'studyClock' }, '0:00:00');
    const toggle = h('button', { class: 'primary', id: 'studyToggle', onclick: () => study.toggle() }, 'Start');
    const stop = h('button', { id: 'studyStop', onclick: () => study.stop() }, 'Stop');
    const note = h('span', { class: 'small muted', id: 'studyNote' });
    const today = h('span', { class: 'small muted grow', id: 'studyToday', style: 'text-align:right' });
    [h('span', { class: 'label' }, 'Study timer'), clock, toggle, stop, note, today].forEach((el) => strip.appendChild(el));
    function paint() {
      if (!study) return;
      const s = study.state();
      clock.textContent = C.formatClock(s.elapsedMs);
      toggle.textContent = s.status === 'running' ? 'Pause' : s.status === 'paused' ? 'Resume' : 'Start';
      toggle.setAttribute('aria-label', s.status === 'running' ? 'Pause the study timer' : s.status === 'paused' ? 'Resume the study timer' : 'Start the study timer');
      stop.hidden = s.status === 'stopped';
      note.textContent = s.status !== 'paused' ? '' : s.reason === 'run' ? 'Paused with your run' : s.reason === 'idle' ? 'Paused: you were away' : 'Paused';
      today.textContent = 'Today ' + C.formatStudyTime(s.todayMs);
      strip.setAttribute('data-status', s.status);
    }
    study = C.createStudyController({
      now: () => Date.now(), db: () => db, saveSoon: save, deviceId,
      get: (k) => getSettings()[k], set: (k, v) => setSettings({ [k]: v }), onChange: paint
    });
    paint();
    setInterval(() => study.tick(), 1000);
    const touch = () => { if (study) study.touch(); };
    ['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach((ev) => document.addEventListener(ev, touch, { capture: true, passive: true }));
    document.addEventListener('scroll', touch, { capture: true, passive: true });
    // T starts or pauses the timer when a keyboard is attached (not while typing, and not with a dialog open)
    document.addEventListener('keydown', (e) => {
      if (e.key.toLowerCase() !== 't' || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('.modal-back')) return;
      const el = e.target || {};
      if (el.isContentEditable || /^(TEXTAREA|INPUT|SELECT)$/.test(el.tagName || '')) return;
      study.toggle();
    });
  })();
  render();

  // test hook
  window.__app = { vidBeat, vidEnter, get vid() { return vid; }, get vidFiles() { return vidFiles; }, openVoice, openListen, vzStopAll, get vz() { return vz; }, get ls() { return ls; }, V, Rec, Nat, recKey, recKeyF, playToggle, applySync, get study() { return study; },  get db() { return db; }, get attempt() { return attempt; }, get view() { return view; }, get readOnly() { return readOnly; }, go, start, finish, resume, reveal, rate, handleText, importTexts, importFiles, openImport, openTopicStudy, openQuickStudy, openMock, openPromptPack, practiceArea, goBack, applyTextSize, getSettings, save, saveNow, load };
})();
