'use strict';
/* Interview Prep: Quick study (5, 10 or 20 cards) and the text size setting. Pure functions, kept apart from core.js. C is the Core module. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.QuickLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const QUICK_SIZES = [5, 10, 20];
  const TEXT_SIZES = [{ id: 'normal', label: 'Normal' }, { id: 'large', label: 'Large' }, { id: 'xlarge', label: 'Extra large' }];
  const cleanQuickSize = (v) => (QUICK_SIZES.indexOf(Number(v)) >= 0 ? Number(v) : 10);
  const cleanTextSize = (v) => (TEXT_SIZES.some((t) => t.id === v) ? v : 'normal');

  function shuffleCopy(arr, rng) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }

  // First the cards you missed recently (worst rate first), then ones you have never been asked (only finished
  // attempts count), then the rest. Returns { set, counts: { missed, unseen, other } } or null when there are no questions.
  function quickStudy(C, db, trackId, opts) {
    const o = opts || {};
    const rng = o.rng || Math.random;
    const size = cleanQuickSize(o.size);
    const stats = {};
    C.keepMissing(db, trackId, { window: 3, minMisses: 0 }).forEach((r) => { stats[r.key] = r; });
    const missed = []; const unseen = []; const other = [];
    Object.values(db.sets).filter((s) => s.trackId === trackId).forEach((s) => {
      s.questions.forEach((q) => {
        const fp = q.fp || C.fingerprint(q);
        const row = stats[trackId + '::' + s.id + '::' + q.id + '::' + fp];
        const item = { q, setId: s.id, fp };
        if (!row || !row.seen) unseen.push(item);
        else if (row.misses > 0) { item.rate = row.misses / row.seen; item.seen = row.seen; missed.push(item); }
        else other.push(item);
      });
    });
    if (!missed.length && !unseen.length && !other.length) return null;
    const missedSorted = shuffleCopy(missed, rng).sort((a, b) => (b.rate - a.rate) || (b.seen - a.seen));
    const chosen = [];
    const counts = { missed: 0, unseen: 0, other: 0 };
    const take = (list, key) => { for (const it of list) { if (chosen.length >= size) break; chosen.push(it); counts[key]++; } };
    take(missedSorted, 'missed');
    take(shuffleCopy(unseen, rng), 'unseen');
    take(shuffleCopy(other, rng), 'other');
    const set = {
      id: 'quick-' + size, title: 'Quick ' + size,
      questions: chosen.map((x, i) => Object.assign(JSON.parse(JSON.stringify(x.q)), { id: 't' + (i + 1), origin: { trackId, setId: x.setId, qid: x.q.id }, fp: x.fp }))
    };
    return { set, counts };
  }

  function quickSummary(counts) {
    const bits = [];
    if (counts.missed) bits.push(counts.missed + ' you missed recently');
    if (counts.unseen) bits.push(counts.unseen + ' you have not seen yet');
    if (counts.other) bits.push(counts.other + ' you got right before');
    return bits.join(', ');
  }

  return { QUICK_SIZES, TEXT_SIZES, cleanQuickSize, cleanTextSize, quickStudy, quickSummary };
});
