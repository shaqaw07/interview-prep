'use strict';
/* Interview Prep v1.12 Mobile: logic that only the phone build uses (kept out of core.js so core.js stays identical to the
   desktop app). Pure functions: when to ask for a backup to be restored, when to remind about a backup, and what the restore
   dialog should advise. C is the Core module. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MobileLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const BACKUP_REMIND_MS = 14 * 24 * 3600 * 1000;

  const storyCount = (db) => Object.keys((db && db.stories) || {}).length;
  const writtenAnswers = (C, db) => C.answersList(db).filter((a) => a.text && a.text.trim()).length;
  const attemptCount = (db) => Object.keys((db && db.attempts) || {}).length;

  // The phone has none of the person's own material (no stories and no written answers): a fresh install, or storage the
  // phone cleared. The site never contains personal text, so this is where the desktop backup has to be restored.
  function needsImport(C, db) {
    return storyCount(db) === 0 && writtenAnswers(C, db) === 0;
  }

  // Show the "restore your backup" banner: needed, not switched off for good (meta.importBannerOff) and not put off for now.
  function showImportBanner(C, db, meta, snoozed) {
    return needsImport(C, db) && !(meta && meta.importBannerOff) && !snoozed;
  }

  // Remind about a backup when there is something worth protecting and the last backup is old (or there is none).
  function backupDue(C, db, meta, now) {
    const has = storyCount(db) > 0 || writtenAnswers(C, db) > 0 || attemptCount(db) > 0;
    if (!has) return { due: false };
    const last = meta && meta.lastBackupAt;
    if (!last) return { due: true, days: null };
    if (now - last > BACKUP_REMIND_MS) return { due: true, days: Math.floor((now - last) / 86400000) };
    return { due: false };
  }

  // What the restore dialog says. firstRestore: this phone holds none of the person's own material and no practice yet,
  // so Replace loses nothing and is the right choice.
  function restoreAdvice(C, db) {
    const firstRestore = needsImport(C, db) && attemptCount(db) === 0;
    return { firstRestore, recommended: firstRestore ? 'replace' : 'merge' };
  }

  return { BACKUP_REMIND_MS, needsImport, showImportBanner, backupDue, restoreAdvice, storyCount, writtenAnswers, attemptCount };
});
