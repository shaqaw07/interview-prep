'use strict';
/*
 * Interview Prep core logic. Pure functions only (no DOM, no Electron), so it runs in the
 * app and in Node tests. Every time-dependent function takes `now` (ms) as an argument.
 *
 * Vocabulary: a TRACK is what you prepare for (for example "AWS Cloud Engineer Full"). A track has AREAS (topic groups).
 * An interview SET is a group of cards. A card (also called a question) has a KIND:
 *   mc           multiple choice (graded automatically)
 *   recall       "say it, then reveal": you answer out loud, reveal the model answer, and rate yourself
 *   walkthrough  an ordered troubleshooting checklist: you say your steps, reveal the list, tick what you named, rate yourself
 * Outcomes are "got it", "partly" and "missed". Partly counts as missed for the "keep missing" loop but is shown separately.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const APP_VERSION = '1.13.1';
  const FORMAT_VERSION = 1; // file format of tracks, interview sets and backups
  const DB_VERSION = 1; // format of the saved library (data.json)
  const SEED_LEVEL = 33; // bump when the starter content changes in a way that existing libraries need updated (see applySeedUpdates)
  // Cards added to a starter set after the first release. Existing libraries get each one once, when their seedLevel is below `since`.
  const SEED_ADDED_CARDS = [
    { since: 2, trackId: 'general', setId: 'general-interview', id: 'gen-why-hire' },
    { since: 4, trackId: 'general', setId: 'general-interview', id: 'beh-teamwork' },
    { since: 5, trackId: 'general', setId: 'general-interview', id: 'beh-leadership' },
    { since: 9, trackId: 'general', setId: 'general-gap', id: 'gap-clearance' },
    { since: 12, trackId: 'general', setId: 'general-interview', id: 'gen-dont-know' },
    { since: 12, trackId: 'general', setId: 'general-interview', id: 'gen-vague-question' },
    { since: 12, trackId: 'general', setId: 'general-interview', id: 'gen-part-answer' },
    { since: 12, trackId: 'general', setId: 'general-interview', id: 'gen-unused-tool' },
    { since: 12, trackId: 'general', setId: 'general-interview', id: 'gen-troubleshoot' },
    { since: 12, trackId: 'general', setId: 'general-interview', id: 'gen-why-cloud' },
    { since: 12, trackId: 'general', setId: 'general-interview', id: 'gen-five-years' },
    { since: 12, trackId: 'general', setId: 'general-interview', id: 'gen-pressure' },
    { since: 13, trackId: 'general', setId: 'general-interview', id: 'beh-cross-team', after: 'beh-teamwork' },
    { since: 20, trackId: 'general', setId: 'general-salary', id: 'sal-has-offer', after: 'sal-other-offer' },
    // 1.10.0: one more card in each of the six sets of the job-position track (a library that has the track gets them once; a library that does not gets the track whole)
    { since: 26, trackId: 'job-sysadmin2-atg', setId: 'jsa-itsm', id: 'jsa-sla', after: 'jsa-change-types' },
    { since: 26, trackId: 'job-sysadmin2-atg', setId: 'jsa-appsupport', id: 'jsa-handoff', after: 'jsa-app-database' },
    { since: 26, trackId: 'job-sysadmin2-atg', setId: 'jsa-monitoring', id: 'jsa-baseline', after: 'jsa-cloudwatch-default' },
    { since: 26, trackId: 'job-sysadmin2-atg', setId: 'jsa-awsops', id: 'jsa-cw-ct', after: 'jsa-aws-unreachable' },
    { since: 26, trackId: 'job-sysadmin2-atg', setId: 'jsa-release', id: 'jsa-rollback', after: 'jsa-service-validation' },
    { since: 26, trackId: 'job-sysadmin2-atg', setId: 'jsa-secureops', id: 'jsa-poam', after: 'jsa-rmf-ato' },
    // 1.11.1: one more card in Network Interview Essentials (set 1: the three-tier hierarchical model)
    { since: 28, trackId: 'network-essentials', setId: 'ne-fundamentals', id: 'ne-hierarchy', after: 'ne-ports-mc' }
  ];
  // Links added to cards that already exist in an installed library (the seed otherwise only adds cards). A link is set once, only if the card has none.
  const SEED_CARD_LINKS = [
    { since: 7, trackId: 'general', setId: 'general-salary', id: 'sal-other-offer', answerRef: 'other-offer' }
  ];
  // Starter cards whose wording changed after the first release (1.3.10: the Teamwork card now asks about your own team). The question, the guidance and the key points are replaced
  // by the starter's current wording, once, in a library whose seedLevel is below `since`. Nothing else on the card is touched (not its story themes, picks, ratings or history).
  const SEED_CARD_REWORDS = [
    { since: 13, trackId: 'general', setId: 'general-interview', id: 'beh-teamwork', note: 'Reworded the "Teamwork" card: it now asks about a time you worked with your own team (the new "Working with another team" card covers the other side).' },
    { since: 20, trackId: 'general', setId: 'general-interview', id: 'gen-why-role', note: 'Changed the advice on the "Why do you want this role" card: it now leads with how your experience fits the role and how you would help the team.' }
  ];
  // Follow-up questions on starter cards whose wording was corrected after the first release (1.3.17: "A on-premises site" became "An on-premises site"). The follow-up is replaced, once, in a library
  // whose seedLevel is below `since`, and only while the card still has the old wording, so a follow-up the person edited is left alone. The key points of the follow-up are not touched.
  const SEED_FOLLOWUP_FIXES = [
    { since: 18, trackId: 'azure-essentials', setId: 'az-networking', id: 'az-net-connect', from: 'A on-premises site reaches the hub but not a spoke. What do you check?', to: 'An on-premises site reaches the hub but not a spoke. What do you check?' }
  ];
  // Whole tracks added to the starter content after the first release (1.3.6: Network Engineer, now "Network Engineer Full"; 1.3.11: System Administrator Interview Essentials; 1.3.12: Microsoft Azure Interview Essentials; 1.3.13: AWS Interview Essentials; 1.3.14: Network Interview Essentials; 1.8.0: Linux Interview Essentials and PowerShell Interview Essentials; 1.9.0: the first job-posting track, "(Job Position) Systems Administrator II ATG Interview"; 1.12.0: Automation and DevOps). Each is added once, only to a library whose seedLevel is below `since`
  // and that has no track with that id, together with every starter set of that track. A track you delete later does not come back.
  const SEED_ADDED_TRACKS = [
    { since: 11, trackId: 'network-engineer' },
    { since: 14, trackId: 'sysadmin-essentials' },
    { since: 15, trackId: 'azure-essentials' },
    { since: 16, trackId: 'aws-essentials' },
    { since: 17, trackId: 'network-essentials' },
    { since: 23, trackId: 'linux-essentials' },
    { since: 23, trackId: 'powershell-essentials' },
    { since: 25, trackId: 'job-sysadmin2-atg' },
    { since: 26, trackId: 'compliance-essentials' },
    { since: 27, trackId: 'job-it-systems-engineer' },
    { since: 29, trackId: 'automation-devops' }
  ];
  // 1.11.0: the full answer for the cards that 1.10.0 wrote short only (the six cards added to the job-position track, and the 24 Compliance cards). In 1.11.0 the card's own text is the
  // full answer and the 1.10.0 text is its short version (`brief`). A library that already has such a card gets the full answer once (see applySeedUpdates, level 27), but only where the
  // card still holds exactly the 1.10.0 text, so a card you reworded is left alone. A card that comes whole from the starter (a library older than 1.10.0) already has both.
  const SEED_FULL_ANSWERS = [
    { since: 27, trackId: 'job-sysadmin2-atg', setId: 'jsa-itsm', ids: ['jsa-sla'] },
    { since: 27, trackId: 'job-sysadmin2-atg', setId: 'jsa-appsupport', ids: ['jsa-handoff'] },
    { since: 27, trackId: 'job-sysadmin2-atg', setId: 'jsa-monitoring', ids: ['jsa-baseline'] },
    { since: 27, trackId: 'job-sysadmin2-atg', setId: 'jsa-awsops', ids: ['jsa-cw-ct'] },
    { since: 27, trackId: 'job-sysadmin2-atg', setId: 'jsa-release', ids: ['jsa-rollback'] },
    { since: 27, trackId: 'job-sysadmin2-atg', setId: 'jsa-secureops', ids: ['jsa-poam'] },
    { since: 27, trackId: 'compliance-essentials', setId: 'cmp-frameworks', ids: ['cmp-rmf-ato', 'cmp-poam', 'cmp-ssp', 'cmp-poam-deadline'] },
    { since: 27, trackId: 'compliance-essentials', setId: 'cmp-hardening', ids: ['cmp-stig', 'cmp-baseline-config', 'cmp-cat', 'cmp-stig-breaks'] },
    { since: 27, trackId: 'compliance-essentials', setId: 'cmp-vulns', ids: ['cmp-patch-cycle', 'cmp-patch-priority', 'cmp-scan-types', 'cmp-false-positive'] },
    { since: 27, trackId: 'compliance-essentials', setId: 'cmp-access', ids: ['cmp-least-privilege', 'cmp-joiners-leavers', 'cmp-admin-accounts', 'cmp-admin-request'] },
    { since: 27, trackId: 'compliance-essentials', setId: 'cmp-logging', ids: ['cmp-what-to-log', 'cmp-assessor-asks', 'cmp-log-protect', 'cmp-prove-patched'] },
    { since: 27, trackId: 'compliance-essentials', setId: 'cmp-change', ids: ['cmp-change-control', 'cmp-incident-first', 'cmp-phish-report', 'cmp-unapproved-change'] }
  ];
  // Level 22 (1.7.1): the two longer starter tracks got "Full" in their names, and the last set (number 12) was taken out of the Network Engineer Full track.
  // Both are done once per library by retireStarterItems (a name you changed yourself is left alone).
  const TRACK_RENAMES = [
    { id: 'cloud-engineer', from: 'AWS Cloud Engineer', to: 'AWS Cloud Engineer Full' },
    { id: 'network-engineer', from: 'Network Engineer', to: 'Network Engineer Full' }
  ];
  // The set taken out in 1.7.1 is recognised by these ids only (its title for the notice is read from the library itself). The old starter description of the Network Engineer track is
  // recognised by a hash of its text, so an edited description is never replaced.
  const RETIRED_SET = { trackId: 'network-engineer', setId: 'net-nightwatch', areaId: 'nightwatch' };
  const OLD_NETWORK_DESCRIPTION_HASH = 'c3d99124';
  // Tracks that are always last on Home, in this order (1.7.1). Everything else keeps the library's own order.
  const TRACKS_LAST = ['cloud-engineer', 'network-engineer'];
  const MAX_ERRORS = 40;
  const KINDS = ['mc', 'recall', 'walkthrough'];
  // Stages of a real interview, in order. A card's stage is its "phase"; without one, cards with story themes are behavioral
  // and everything else is technical. "screen" cards (group "gap" or "salary") appear in phone screens and, when chosen, full loops.
  const PHASES = ['opening', 'screen', 'behavioral', 'technical', 'closing'];
  const PHASE_LABEL = { opening: 'Opening', screen: 'Screening questions', behavioral: 'Behavioral', technical: 'Technical', closing: 'Closing' };
  const MOCK_FORMATS = [
    { id: 'full', name: 'Full loop (opening, behavioral, technical, closing)' },
    { id: 'phone', name: 'Phone screen (opening, screening questions, technical)' },
    { id: 'behavioral', name: 'Behavioral round' },
    { id: 'technical', name: 'Technical round' },
    { id: 'random', name: 'Random order' }
  ];
  const RATINGS = ['got', 'partly', 'missed'];
  const RATING_LABEL = { got: 'Got it', partly: 'Partly', missed: 'Missed' };
  const WORDS_PER_SECOND = 2.5; // about 150 spoken words a minute

  const STORY_THEMES = [
    { id: 'leadership', name: 'Leadership' },
    { id: 'teamwork', name: 'Teamwork' },
    { id: 'crossteam', name: 'Working with another team' },
    { id: 'conflict', name: 'Conflict or disagreement' },
    { id: 'failure', name: 'Failure or mistake' },
    { id: 'ownership', name: 'Ownership' },
    { id: 'ambiguity', name: 'Ambiguity' },
    { id: 'deadline', name: 'Deadline pressure' },
    { id: 'customer', name: 'Customer focus' },
    { id: 'learning', name: 'Learning something new' },
    { id: 'improvement', name: 'Improving a process' }
  ];

  // Prepared-answer prompts. The app never writes your answers for you; these are guides and fill-in starters only.
  const ANSWER_TEMPLATES = [
    {
      id: 'tell-me', title: 'Tell me about yourself',
      guide: ['Present: what you do now, in one or two sentences.', 'Past: the one or two experiences that matter most for this role.', 'Future: why this role is the next step.', 'Keep it to about 60 to 90 seconds. It is a pitch, not your life story.'],
      template: 'Right now I am ___.\nBefore that, I ___. The part that matters most for this role is ___.\nI am looking for ___, which is why this role interests me.'
    },
    {
      id: 'why-role', title: 'Why this role and this company',
      guide: ['Say how your experience fits what the role needs.', 'Say how you would help the team: the value you bring.', 'Say what you want to learn or do there.', 'Keep it true and short.'],
      template: 'The role needs ___, and I have done ___ that is relevant.\nI would help the team by ___.\nI also want to ___.'
    },
    {
      id: 'strengths-weaknesses', title: 'Strengths and weaknesses',
      guide: ['Pick 2 or 3 strengths and give a short real example for each.', 'Pick a real weakness that is not central to the job, and say what you are doing about it.', 'Avoid a fake weakness such as "I work too hard".'],
      template: 'Strengths:\n1. ___ (example: ___)\n2. ___ (example: ___)\nA weakness I am working on: ___. What I am doing about it: ___.'
    },
    {
      id: 'why-hire', title: 'Why should we hire you?',
      guide: ['Match what you have really done to what this role needs. Read the posting first and use its words.', 'Give one short proof from your own experience, not a list of adjectives.', 'Name the role and the company, so it does not sound like a general speech.', 'Keep it to about 60 seconds, and only say what is true.'],
      template: 'The role needs ___, and I have done ___ for ___.\nOne example: ___.\nWhat I would bring to ___ is ___.'
    },
    {
      id: 'why-left', title: 'Why I left my last job',
      guide: ['Give the real reason in one or two neutral sentences. Do not blame the company or the people.', 'If it was your own decision, say so, and say what you were looking for.', 'Then move forward to what you want next. Do not over-explain or apologize.', 'Practice saying it calmly. A short, steady answer sounds confident.'],
      template: 'I decided to leave ___ because ___ (one neutral reason).\nI was looking for ___.\nWhat I want next is ___, which is why this role interests me.'
    },
    {
      id: 'gap-since', title: 'What I have done since (my gap)',
      guide: ['Be matter-of-fact: say how long you have been out of work, in one sentence.', 'Name only things you actually did, such as study, certifications, labs, projects, volunteering, caring for family, rest or travel. Do not invent or inflate anything.', 'Connect what you did to the role only if it honestly connects.', 'End with why you are ready to come back now.'],
      template: 'I have been out of work for about ___. Since leaving my last role I have ___.\nSomething real I did that is relevant: ___.\nI am ready to come back because ___.'
    },
    {
      id: 'clearance', title: 'My clearance',
      guide: ['Say the level first, then the status in the exact word: active or current.', 'Keep it to one sentence. Employers who hire for cleared roles know the difference, so add nothing unless they ask.', 'Say only what is true.'],
      template: 'I hold a ___ (active or current) ___ (level, for example Secret) clearance.'
    },
    {
      id: 'why-cloud', title: 'Why cloud',
      guide: ['Say why cloud matters to you, in your own words.', 'Say what you already know from your IT background that carries over.', 'Say what you have really done toward it (study, certification, hands-on work) and be honest about what you have not done.', 'Say what you want to do next.'],
      template: 'Cloud matters to me because ___. From my IT background I already know ___. So far toward cloud I have ___. Next I want to ___.'
    },
    {
      id: 'five-years', title: 'Where I see myself in five years',
      guide: ['Name a direction that fits the role: more skill, more responsibility, helping others.', 'Give a reason to stay: you want to grow here, not just pass through.', 'Do not name a job title that is not at this company.'],
      template: 'In five years I want to be ___ in this area. I want to ___ here and not just pass through.'
    },
    {
      id: 'pressure', title: 'How I handle pressure',
      guide: ['Say what you do first: get organized, split the work, tell the right person early, keep working the list.', 'Give one short real example from your own work, with the result.', 'Say only what is true.'],
      template: 'When there is pressure, I ___. For example, ___ (what happened, what you did, the result).'
    },
    {
      id: 'salary', title: 'Salary expectations',
      guide: ['Research the range for the role, level and location before the interview. This app does not know market rates, so check current salary data yourself.', 'Say a range rather than one number, and say it depends on the whole package.', 'If asked first, you can ask what range the company has budgeted.'],
      template: 'Based on my research for this kind of role in ___, I am looking at ___ to ___, depending on the full package. What range have you budgeted for the role?'
    },
    {
      id: 'questions-to-ask', title: 'Questions to ask them',
      guide: ['Prepare 4 to 6. You may only get time for 2 or 3.', 'Ask about the work (the first 90 days), the team, how success is measured, and next steps.', 'Do not ask what the job posting already answers.'],
      template: '1. What does success look like in the first 90 days?\n2. How is the team organized, and who would I work with most?\n3. What are the biggest technical challenges right now?\n4. What are the next steps in the process?'
    },
    {
      id: 'other-offer', title: 'Another offer',
      guide: ['Only mention an offer you really have, and say it factually. Never bluff.', 'Say you are very interested in this role and why, then be clear about your timeline.', 'Ask where they are in their process and whether there is any flexibility in the package.', 'If you have no other offer, say so plainly and ask about their timeline.'],
      template: 'If I have another offer: I do have another offer, from ___. I am very interested in this role because ___. I need to answer them by ___. Where are you in your process, and is there any flexibility in the package?\n\nIf I do not have another offer: I do not have another offer right now. I am very interested in this role because ___. What does your timeline look like?'
    }
  ];

  // ---------- small helpers ----------
  const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  const nonEmpty = (s) => typeof s === 'string' && s.trim().length > 0;
  const isId = (s) => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(s);
  const isPosInt = (n) => Number.isInteger(n) && n > 0;
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const uniq = (arr) => Array.from(new Set(arr));
  const kindOf = (q) => (q && q.kind) || 'mc';
  function phaseOf(q) {
    if (q && PHASES.indexOf(q.phase) >= 0) return q.phase;
    return q && Array.isArray(q.themes) && q.themes.length ? 'behavioral' : 'technical';
  }
  const themeIds = STORY_THEMES.map((t) => t.id);
  const CUE_MAX = 60;
  // Quick Tips (v1.3.4): the short reminders shown by the "Quick Tips" button in the top bar. A fixed list, not part of the library or a backup.
  const INTERVIEW_TIPS = [
    'End cleanly. If you\'ve covered it, stop instead of trailing off. They can ask a follow-up, and that\'s a good sign.',
    'If you\'re reading your answers during the interview, add a few "um"s and "uh"s so it sounds natural, like you\'re thinking of what to say next.',
    'Roleplay. Have a real person act as the interviewer, asking the questions from this app, and treat it as a real interview.',
    'If you don\'t know something, say how you\'d find out.',
    'Don\'t criticize past employers or coworkers.',
    'For technical questions: keep an AI chatbot at the ready to ask it the questions you don\'t know, or to explain how you\'d figure it out.'
  ];
  // Optional hint lines on a prepared answer, used by the two-step Hint on the opening, screening and closing cards that have no story:
  // `start` (step 1; empty means the first sentence of the answer) and `hint` (step 2, a short summary; empty means the card's key points).
  const START_MAX = 140;
  const HINT_MAX = 280;
  // 1.4.0: an optional `nudge` on a say-it card (recall or walkthrough): one short written pointer, shown as step 1 of the Hint. It points at where
  // to start thinking and never states a key point or the answer. The starter cards all have one; a card you add yourself does not need one.
  const NUDGE_MAX = 140;
  const BRIEF_TEXT_MAX = 1500; // longest text inside a short version (characters)
  function validNudge(v) { return typeof v === 'string' && v.trim().length > 0 && v.length <= NUDGE_MAX && !/[\r\n]/.test(v); }
  const HINT_PHASES = ['opening', 'screen', 'behavioral', 'closing'];
  function cleanHintLine(v, max) { return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : ''; }

  function pushErr(errors, msg) {
    if (errors.length < MAX_ERRORS) errors.push(msg);
    else if (errors.length === MAX_ERRORS) errors.push('More errors were found but are not shown. Fix these first and import again.');
  }

  function checkVersion(obj, errors) {
    if (typeof obj.formatVersion !== 'number' || !Number.isInteger(obj.formatVersion)) {
      pushErr(errors, '"formatVersion" is required and must be a whole number (use ' + FORMAT_VERSION + ').');
    } else if (obj.formatVersion > FORMAT_VERSION) {
      pushErr(errors, 'This file uses format version ' + obj.formatVersion + ', which is newer than this app supports (' + FORMAT_VERSION + '). Update the app.');
    } else if (obj.formatVersion < 1) {
      pushErr(errors, '"formatVersion" must be 1 or higher.');
    }
  }

  // ---------- validation ----------
  function validateTrack(p) {
    const errors = [];
    const warnings = [];
    if (!isObj(p)) return { ok: false, errors: ['The track must be a JSON object.'], warnings };
    if (p.format !== 'track') pushErr(errors, '"format" must be "track".');
    checkVersion(p, errors);
    if (!isId(p.id)) pushErr(errors, '"id" is required and may use letters, numbers, dots, dashes and underscores only (for example "cloud-engineer").');
    if (!nonEmpty(p.name)) pushErr(errors, '"name" is required.');
    if (p.shortName !== undefined && typeof p.shortName !== 'string') pushErr(errors, '"shortName" must be text.');
    if (p.description !== undefined && typeof p.description !== 'string') pushErr(errors, '"description" must be text.');
    if (p.job !== undefined && typeof p.job !== 'boolean') pushErr(errors, '"job" must be true or false (true marks a track made for one real job posting; Home lists these under "Job positions").');
    if (p.shared !== undefined && typeof p.shared !== 'boolean') pushErr(errors, '"shared" must be true or false (true marks a track that applies to every role, such as general and behavioral questions).');
    if (!Array.isArray(p.areas) || p.areas.length === 0) {
      pushErr(errors, '"areas" must be a list with at least one area (a topic group such as "Networking").');
    } else if (p.areas.length > 40) {
      pushErr(errors, '"areas" can have at most 40 entries.');
    } else {
      const seen = new Set();
      p.areas.forEach((d, i) => {
        const label = 'Area ' + (i + 1);
        if (!isObj(d)) return pushErr(errors, label + ': must be an object.');
        if (!isId(d.id)) pushErr(errors, label + ': "id" is required (letters, numbers, dots, dashes, underscores).');
        else if (seen.has(d.id)) pushErr(errors, label + ': duplicate id "' + d.id + '".');
        else seen.add(d.id);
        if (!nonEmpty(d.name)) pushErr(errors, label + ': "name" is required.');
      });
    }
    return { ok: errors.length === 0, errors, warnings };
  }

  // 1.10.0: an optional short version of a card's answer, kept BESIDE the full text (see briefOf). `for` is the hash of the full text it was written from.
  // recall: answer (required) and keyPoints; walkthrough: steps (required) and answer (the one-line summary); multiple choice: explanation (required).
  const BRIEF_KEYS = ['for', 'answer', 'keyPoints', 'steps', 'explanation'];
  function validateBrief(q, kind, label, errors, warnings) {
    if (q.brief === undefined) return;
    const b = q.brief;
    if (!isObj(b)) { pushErr(errors, label + ': "brief" must be an object (the short version of the answer).'); return; }
    if (typeof b.for !== 'string' || !/^[0-9a-f]{8}$/.test(b.for)) pushErr(errors, label + ': "brief.for" must be the 8-character code of the full text the short version belongs to.');
    Object.keys(b).filter((k) => BRIEF_KEYS.indexOf(k) < 0).forEach((k) => warnings.push(label + ': brief has an unknown part "' + k + '"; it is ignored.'));
    const text = (k, need) => {
      if (b[k] === undefined) { if (need) pushErr(errors, label + ': "brief.' + k + '" is required for ' + kind + ' cards.'); return; }
      if (typeof b[k] !== 'string' || !b[k].trim() || b[k].length > BRIEF_TEXT_MAX) pushErr(errors, label + ': "brief.' + k + '" must be text of at most ' + BRIEF_TEXT_MAX + ' characters.');
    };
    const list = (k, need, min, max) => {
      if (b[k] === undefined) { if (need) pushErr(errors, label + ': "brief.' + k + '" is required for ' + kind + ' cards.'); return; }
      if (!Array.isArray(b[k]) || b[k].length < min || b[k].length > max || b[k].some((x) => !nonEmpty(x) || String(x).length > BRIEF_TEXT_MAX)) pushErr(errors, label + ': "brief.' + k + '" must be a list of ' + min + ' to ' + max + ' non-empty texts.');
    };
    const unused = (ks) => ks.forEach((k) => { if (b[k] !== undefined) warnings.push(label + ': brief.' + k + ' is not used on ' + kind + ' cards; it is ignored.'); });
    if (kind === 'mc') { text('explanation', true); unused(['answer', 'keyPoints', 'steps']); }
    else if (kind === 'recall') { text('answer', true); list('keyPoints', false, 1, 12); unused(['steps', 'explanation']); }
    else { list('steps', true, 2, 16); text('answer', false); unused(['keyPoints', 'explanation']); }
  }

  function validateFollowUps(q, label, errors) {
    if (q.followUps === undefined) return;
    if (!Array.isArray(q.followUps) || q.followUps.length > 6) return pushErr(errors, label + ': "followUps" must be a list of at most 6 follow-up questions.');
    q.followUps.forEach((f, i) => {
      if (!isObj(f) || !nonEmpty(f.text)) return pushErr(errors, label + ': follow-up ' + (i + 1) + ' needs non-empty "text".');
      if (f.keyPoints !== undefined && (!Array.isArray(f.keyPoints) || f.keyPoints.some((k) => !nonEmpty(k)))) pushErr(errors, label + ': follow-up ' + (i + 1) + ': "keyPoints" must be a list of non-empty text.');
    });
  }

  function validateQuestionSet(s, track) {
    const errors = [];
    const warnings = [];
    if (!isObj(s)) return { ok: false, errors: ['The interview set must be a JSON object.'], warnings };
    if (s.format !== 'interview-set') pushErr(errors, '"format" must be "interview-set".');
    checkVersion(s, errors);
    if (!isId(s.trackId)) pushErr(errors, '"trackId" is required and must match the id of a track.');
    if (!isId(s.id)) pushErr(errors, '"id" is required (letters, numbers, dots, dashes, underscores).');
    if (!nonEmpty(s.title)) pushErr(errors, '"title" is required.');
    if (!Array.isArray(s.questions) || s.questions.length === 0) {
      pushErr(errors, '"questions" must be a list with at least one question.');
      return { ok: false, errors, warnings };
    }
    const areaIds = track ? new Set(track.areas.map((d) => d.id)) : null;
    const seenIds = new Set();
    const seenText = new Set();
    s.questions.forEach((q, i) => {
      const label = 'Question ' + (i + 1) + (isObj(q) && q.id ? ' ("' + q.id + '")' : '');
      if (!isObj(q)) return pushErr(errors, label + ': must be an object.');
      if (!isId(q.id)) pushErr(errors, label + ': "id" is required (letters, numbers, dots, dashes, underscores).');
      else if (seenIds.has(q.id)) pushErr(errors, label + ': duplicate question id "' + q.id + '".');
      else seenIds.add(q.id);
      if (q.kind !== undefined && KINDS.indexOf(q.kind) < 0) pushErr(errors, label + ': "kind" must be "mc", "recall" or "walkthrough".');
      const kind = KINDS.indexOf(q.kind) >= 0 ? q.kind : 'mc';
      if (!nonEmpty(q.text)) pushErr(errors, label + ': "text" is required.');
      else {
        const key = q.text.trim().toLowerCase();
        if (seenText.has(key)) warnings.push(label + ': same text as an earlier question.');
        seenText.add(key);
      }
      if (!nonEmpty(q.area)) pushErr(errors, label + ': "area" is required.');
      else if (areaIds && !areaIds.has(q.area)) {
        pushErr(errors, label + ': area "' + q.area + '" is not in the track (' + Array.from(areaIds).join(', ') + ').');
      }
      if (q.topic !== undefined && typeof q.topic !== 'string') pushErr(errors, label + ': "topic" must be text.');
      if (q.difficulty !== undefined && !['easy', 'medium', 'hard'].includes(q.difficulty)) {
        pushErr(errors, label + ': "difficulty" must be "easy", "medium" or "hard".');
      }
      if (q.themes !== undefined) {
        if (!Array.isArray(q.themes) || q.themes.some((t) => themeIds.indexOf(t) < 0)) pushErr(errors, label + ': "themes" must be a list of story themes (' + themeIds.join(', ') + ').');
      }
      if (q.phase !== undefined && PHASES.indexOf(q.phase) < 0) pushErr(errors, label + ': "phase" must be one of ' + PHASES.join(', ') + '.');
      if (q.group !== undefined && (typeof q.group !== 'string' || !q.group.trim() || q.group.length > 40)) pushErr(errors, label + ': "group" must be short text (use "gap" or "salary" for screening questions).');
      if (q.phase === 'screen' && q.group !== 'gap' && q.group !== 'salary') warnings.push(label + ': screening cards need "group" set to "gap" or "salary" to be used in a mock interview.');
      if (q.answerRef !== undefined && !isId(q.answerRef)) pushErr(errors, label + ': "answerRef" must be the id of one of your prepared answers (for example "tell-me").');
      if (q.targetSeconds !== undefined) {
        const t = q.targetSeconds;
        if (!Array.isArray(t) || t.length !== 2 || t.some((n) => typeof n !== 'number' || !isFinite(n) || n < 5 || n > 600) || t[0] > t[1]) pushErr(errors, label + ': "targetSeconds" must be [min, max] in seconds, from 5 to 600 (for example [60, 90]).');
      }
      validateFollowUps(q, label, errors);
      validateBrief(q, kind, label, errors, warnings);

      if (kind === 'mc') {
        if (q.nudge !== undefined) warnings.push(label + ': multiple-choice cards do not use "nudge"; it is ignored.');
        if (q.fixedOrder !== undefined && typeof q.fixedOrder !== 'boolean') pushErr(errors, label + ': "fixedOrder" must be true or false.');
        if (q.explanation !== undefined && typeof q.explanation !== 'string') pushErr(errors, label + ': "explanation" must be text.');
        else if (!nonEmpty(q.explanation)) warnings.push(label + ': has no explanation.');
        const optIds = [];
        if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 8) {
          pushErr(errors, label + ': "options" must be a list of 2 to 8 options.');
        } else {
          q.options.forEach((o, j) => {
            if (!isObj(o) || !isId(o.id) || !nonEmpty(o.text)) {
              pushErr(errors, label + ': option ' + (j + 1) + ' needs an "id" and non-empty "text".');
            } else if (optIds.includes(o.id)) {
              pushErr(errors, label + ': duplicate option id "' + o.id + '".');
            } else optIds.push(o.id);
          });
        }
        if (!Array.isArray(q.correct) || q.correct.length === 0) {
          pushErr(errors, label + ': "correct" must list at least one correct option id.');
        } else {
          const bad = q.correct.filter((c) => !optIds.includes(c));
          if (bad.length) pushErr(errors, label + ': correct answer "' + bad.join('", "') + '" is not one of the option ids.');
          else if (uniq(q.correct).length !== q.correct.length) pushErr(errors, label + ': "correct" lists the same option twice.');
          else if (q.correct.length >= optIds.length) pushErr(errors, label + ': every option is marked correct.');
          if (q.selectCount !== undefined && q.selectCount !== q.correct.length) {
            pushErr(errors, label + ': "selectCount" (' + q.selectCount + ') does not match the number of correct answers (' + q.correct.length + ').');
          }
        }
        if (q.optionNotes !== undefined) {
          if (!isObj(q.optionNotes)) pushErr(errors, label + ': "optionNotes" must be an object keyed by option id.');
          else {
            const badKeys = Object.keys(q.optionNotes).filter((k) => !optIds.includes(k));
            if (badKeys.length) warnings.push(label + ': optionNotes has keys that are not option ids (' + badKeys.join(', ') + ').');
          }
        }
      } else {
        if (q.options !== undefined || q.correct !== undefined) warnings.push(label + ': ' + kind + ' cards do not use "options" or "correct"; they are ignored.');
        if (!nonEmpty(q.answer)) pushErr(errors, label + ': "answer" is required for ' + kind + ' cards (the model answer, or what a strong answer covers).');
        if (q.nudge !== undefined && !validNudge(q.nudge)) pushErr(errors, label + ': "nudge" must be one line of text, at most ' + NUDGE_MAX + ' characters (a short pointer for the Hint that does not give the answer away).');
        if (kind === 'recall') {
          if (q.keyPoints === undefined) warnings.push(label + ': has no "keyPoints", so there is no checklist to tick.');
          else if (!Array.isArray(q.keyPoints) || q.keyPoints.length === 0 || q.keyPoints.length > 12 || q.keyPoints.some((k) => !nonEmpty(k))) pushErr(errors, label + ': "keyPoints" must be a list of 1 to 12 non-empty texts.');
        } else {
          if (!Array.isArray(q.steps) || q.steps.length < 2 || q.steps.length > 16 || q.steps.some((k) => !nonEmpty(k))) pushErr(errors, label + ': "steps" must be a list of 2 to 16 non-empty texts, in the order you would check them.');
        }
      }
    });
    if (!errors.length) {
      s.questions.forEach((q, i) => {
        if (kindOf(q) !== 'mc') return;
        const why = fixedOrderReason(q);
        if (why && q.fixedOrder !== true) warnings.push('Question ' + (i + 1) + ' ("' + q.id + '"): answer order will stay fixed (' + why + '). Add "fixedOrder": false to shuffle it anyway.');
      });
    }
    return { ok: errors.length === 0, errors, warnings };
  }

  // Decide what kind of file the text is, then validate it. `db` is optional and is used to find the track.
  function parseImport(text, db) {
    if (typeof text !== 'string' || !text.trim()) return { ok: false, errors: ['The file is empty.'], warnings: [] };
    let obj;
    try {
      obj = JSON.parse(text.replace(/^﻿/, ''));
    } catch (e) {
      return { ok: false, errors: ['The file is not valid JSON: ' + e.message], warnings: [] };
    }
    if (!isObj(obj)) return { ok: false, errors: ['The file must contain one JSON object.'], warnings: [] };
    if (obj.format === 'track') {
      const v = validateTrack(obj);
      return { ok: v.ok, kind: 'track', data: obj, errors: v.errors, warnings: v.warnings };
    }
    if (obj.format === 'interview-set') {
      const track = db && db.tracks ? db.tracks[obj.trackId] : null;
      if (!track) {
        const known = db && db.tracks ? Object.keys(db.tracks) : [];
        return {
          ok: false,
          kind: 'questions',
          errors: [
            'This interview set is for track "' + obj.trackId + '", which is not in your library. Import its track file first.' +
              (known.length ? ' Tracks in your library: ' + known.join(', ') + '.' : '')
          ],
          warnings: []
        };
      }
      const v = validateQuestionSet(obj, track);
      return { ok: v.ok, kind: 'questions', data: obj, errors: v.errors, warnings: v.warnings };
    }
    if (obj.format === 'interview-backup') {
      const v = validateBackup(obj);
      return { ok: v.ok, kind: 'backup', data: obj, errors: v.errors, warnings: [] };
    }
    if (obj.format === 'interview-sync') {
      return { ok: false, errors: ['This is a sync file. Use "Load sync file" in Backup / Restore: it merges your practice data between your computer and your phone. Import and Restore are for other file types.'], warnings: [] };
    }
    if (obj.format === 'exam-profile' || obj.format === 'question-set' || obj.format === 'backup') {
      return { ok: false, errors: ['This is an Exam Prep file ("' + obj.format + '"). Interview Prep uses its own file types ("track", "interview-set" and "interview-backup") and a separate library, so it cannot import Exam Prep files.'], warnings: [] };
    }
    return {
      ok: false,
      errors: ['Unrecognized file. The top level needs "format" set to "track", "interview-set" or "interview-backup".'],
      warnings: []
    };
  }

  // ---------- shuffling ----------
  // Why a multiple-choice question's answer order must not be shuffled (or null). Explicit "fixedOrder" wins either way.
  function fixedOrderReason(q) {
    if (kindOf(q) !== 'mc') return null;
    if (q.fixedOrder === true) return 'marked fixedOrder';
    if (q.fixedOrder === false) return null;
    const opts = Array.isArray(q.options) ? q.options : [];
    for (const o of opts) {
      const t = String((o && o.text) || '').trim();
      if (/^(all|none|both|neither) of (the above|these|them)\b/i.test(t) || /^(all|none) of the (above|options|answers)\b/i.test(t)) return 'an option says "' + t.slice(0, 30) + '"';
      if (/\b(both|either|neither)\s+(option\s+)?[A-H]\s+(and|or|nor)\s+[A-H]\b/i.test(t)) return 'an option refers to other options by letter';
      if (/^(options?\s+)?[A-H](\s*(,|and|&|or)\s*[A-H])+\.?$/i.test(t)) return 'an option is a combination of letters';
      if (/\b(option|answer|choice)s?\s+[A-H]\b/i.test(t)) return 'an option refers to another option by letter';
    }
    if (/\b(option|answer|choice)s?\s+[A-H]\b/i.test(String(q.explanation || ''))) return 'the explanation refers to options by letter';
    return null;
  }

  // Fisher-Yates. rng returns a number in [0,1).
  function shuffleCopy(arr, rng) {
    const a = arr.slice();
    const r = rng || Math.random;
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.min(i, Math.floor(r() * (i + 1)));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  // Small stable hash (FNV-1a) of what the card asks, so edited cards do not inherit old history.
  function fingerprint(q) {
    const parts = [kindOf(q), String(q.text || '').trim(), (q.options || []).slice().sort((a, b) => (a.id < b.id ? -1 : 1)).map((o) => o.id + '=' + String(o.text || '').trim()).join('|'), (q.correct || []).slice().sort().join(','), (q.steps || []).map((s) => String(s).trim()).join('|')];
    const str = parts.join('\u0001');
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, '0');
  }

  // A short hash of a text (the same arithmetic as fingerprint).
  function textHash(str) {
    let h = 0x811c9dc5;
    str = String(str);
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, '0');
  }

  const optionLabel = (i) => String.fromCharCode(65 + i);
  const correctLabels = (q) => (q.options || []).map((o, i) => (q.correct.includes(o.id) ? optionLabel(i) : null)).filter(Boolean);

  // History key of a question inside an attempt (stable across shuffles and across sets that reuse ids).
  // The track a card really belongs to. A mock interview can mix cards from a role track and a shared track.
  function cardTrackId(attempt, q) {
    return (q && q.origin && q.origin.trackId) || attempt.trackId;
  }

  function questionKey(attempt, q) {
    const setId = q.origin ? q.origin.setId : attempt.setId;
    const qid = q.origin ? q.origin.qid : q.id;
    return cardTrackId(attempt, q) + '::' + setId + '::' + qid + '::' + (q.fp || fingerprint(q));
  }

  // ---------- scoring ----------
  function sameSet(a, b) {
    if (a.length !== b.length) return false;
    const s = new Set(a);
    return b.every((x) => s.has(x));
  }

  // outcome: 'got' | 'partly' | 'missed' | 'unanswered'. `correct` is true only for "got". Partly is not correct.
  function gradeQuestion(q, selected) {
    const sel = Array.isArray(selected) ? selected : [];
    if (kindOf(q) === 'mc') {
      const answered = sel.length > 0;
      const correct = answered && sameSet(sel, q.correct || []);
      return { answered, correct, partly: false, outcome: !answered ? 'unanswered' : correct ? 'got' : 'missed' };
    }
    const r = sel[0];
    if (RATINGS.indexOf(r) < 0) return { answered: false, correct: false, partly: false, outcome: 'unanswered' };
    return { answered: true, correct: r === 'got', partly: r === 'partly', outcome: r };
  }

  // ---------- attempts and the clock ----------
  function makeId(prefix, now) {
    return prefix + '_' + now.toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  // mode "study": feedback after each multiple-choice question. mode "mock": no feedback on multiple choice until the end,
  // optional countdown (opts.secondsPerQuestion; 0 or missing means no limit).
  function createAttempt(opts) {
    const { track, set, mode, now } = opts;
    if (mode !== 'mock' && mode !== 'study') throw new Error('mode must be "mock" or "study"');
    const byId = {};
    set.questions.forEach((q) => (byId[q.id] = q));
    const ids = opts.questionIds && opts.questionIds.length ? opts.questionIds : set.questions.map((q) => q.id);
    let questions = ids.map((id) => byId[id]).filter(Boolean).map(clone);
    if (!questions.length) throw new Error('No questions selected.');
    const rng = opts.rng || Math.random;
    const shuffleQuestions = !!opts.shuffleQuestions;
    const shuffleOptions = !!opts.shuffleOptions;
    questions.forEach((q) => {
      if (!q.fp) q.fp = fingerprint(q); // computed before any shuffle
      if (shuffleOptions && kindOf(q) === 'mc' && !fixedOrderReason(q)) q.options = shuffleCopy(q.options, rng);
    });
    if (shuffleQuestions) questions = shuffleCopy(questions, rng);
    const spq = Number(opts.secondsPerQuestion);
    const limitMs = mode === 'mock' && spq > 0 ? Math.round(spq * 1000 * questions.length) : null;
    const kind = opts.kind || (opts.retakeOf ? 'retake' : 'normal');
    return {
      id: opts.id || makeId('a', now),
      appVersion: APP_VERSION,
      kind,
      trackId: track.id,
      setId: set.id,
      setTitle: set.title || set.id,
      mode,
      status: 'in-progress',
      questions,
      shuffle: { questions: shuffleQuestions, options: shuffleOptions },
      answers: {},
      flagged: {},
      checked: {},
      ticks: {},
      currentIndex: 0,
      startedAt: now,
      finishedAt: null,
      limitMs,
      pauseAllowed: mode === 'mock' ? !!opts.pauseAllowed : true,
      showTimer: mode === 'study' ? !!opts.showTimer : true,
      clock: { activeMs: 0, pausedMs: 0, lastTick: now, running: true },
      timedOut: false,
      retakeOf: opts.retakeOf || null
    };
  }

  function tick(attempt, now) {
    const c = attempt.clock;
    const dt = Math.max(0, now - c.lastTick);
    if (attempt.status === 'in-progress') {
      if (c.running) c.activeMs += dt;
      else c.pausedMs += dt;
    }
    c.lastTick = now;
    return attempt;
  }

  function pauseAttempt(attempt, now) {
    if (attempt.status !== 'in-progress' || !attempt.pauseAllowed || !attempt.clock.running) return false;
    tick(attempt, now);
    attempt.clock.running = false;
    return true;
  }

  function resumeAttempt(attempt, now) {
    if (attempt.status !== 'in-progress' || attempt.clock.running) return false;
    tick(attempt, now);
    attempt.clock.running = true;
    return true;
  }

  function activeMs(attempt, now) {
    const c = attempt.clock;
    return c.activeMs + (c.running && attempt.status === 'in-progress' ? Math.max(0, now - c.lastTick) : 0);
  }

  function remainingMs(attempt, now) {
    if (attempt.limitMs == null) return null;
    return Math.max(0, attempt.limitMs - activeMs(attempt, now));
  }

  function isExpired(attempt, now) {
    return attempt.status === 'in-progress' && attempt.limitMs != null && remainingMs(attempt, now) <= 0;
  }

  function finishAttempt(attempt, now, timedOut) {
    if (attempt.status === 'finished') return attempt;
    tick(attempt, now);
    attempt.status = 'finished';
    attempt.finishedAt = now;
    attempt.timedOut = !!timedOut;
    attempt.clock.running = false;
    return attempt;
  }

  // Called when an unfinished attempt is loaded from storage: closed-app time is not counted.
  function restoreAttempt(attempt, now) {
    if (attempt.status === 'in-progress') {
      attempt.clock.running = false;
      attempt.clock.lastTick = now;
    }
    return attempt;
  }

  function currentQuestion(attempt) {
    return attempt.questions[attempt.currentIndex];
  }

  function goTo(attempt, index) {
    if (index < 0 || index >= attempt.questions.length) return false;
    attempt.currentIndex = index;
    return true;
  }

  // Multiple choice only.
  function toggleOption(attempt, q, optionId) {
    if (attempt.status !== 'in-progress' || attempt.checked[q.id] || kindOf(q) !== 'mc') return false;
    if (!q.options.some((o) => o.id === optionId)) return false;
    const n = q.selectCount || q.correct.length;
    if (n === 1) {
      attempt.answers[q.id] = [optionId];
      return true;
    }
    const cur = (attempt.answers[q.id] || []).slice();
    const i = cur.indexOf(optionId);
    if (i >= 0) cur.splice(i, 1);
    else {
      if (cur.length >= n) return false;
      cur.push(optionId);
    }
    const order = q.options.map((o) => o.id);
    cur.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    if (cur.length) attempt.answers[q.id] = cur;
    else delete attempt.answers[q.id];
    return true;
  }

  // Multiple choice: clears the chosen options (not after the answer was checked). Other kinds: clears the self-rating.
  function clearAnswer(attempt, q) {
    if (attempt.status !== 'in-progress') return false;
    if (kindOf(q) === 'mc' && attempt.checked[q.id]) return false;
    delete attempt.answers[q.id];
    return true;
  }

  function toggleFlag(attempt, q) {
    if (attempt.status !== 'in-progress') return false;
    if (attempt.flagged[q.id]) delete attempt.flagged[q.id];
    else attempt.flagged[q.id] = true;
    return true;
  }

  // Study mode, multiple choice: lock in the answer and reveal the explanation.
  function checkQuestion(attempt, q) {
    if (attempt.status !== 'in-progress' || attempt.mode !== 'study' || kindOf(q) !== 'mc') return false;
    if (!attempt.answers[q.id] || !attempt.answers[q.id].length) return false;
    attempt.checked[q.id] = true;
    return true;
  }

  // Recall and walkthrough cards: show the answer (and checklist). Needed before rating.
  function revealCard(attempt, q) {
    if (attempt.status !== 'in-progress' || kindOf(q) === 'mc') return false;
    attempt.checked[q.id] = true;
    return true;
  }

  function rateCard(attempt, q, rating) {
    if (attempt.status !== 'in-progress' || kindOf(q) === 'mc' || RATINGS.indexOf(rating) < 0 || !attempt.checked[q.id]) return false;
    attempt.answers[q.id] = [rating];
    return true;
  }

  // The full checklist of a card, as the starter wrote it: key points (recall) or ordered steps (walkthrough).
  function fullChecklistOf(q) {
    const k = kindOf(q);
    if (k === 'recall') return Array.isArray(q.keyPoints) ? q.keyPoints : [];
    if (k === 'walkthrough') return Array.isArray(q.steps) ? q.steps : [];
    return [];
  }

  // 1.10.0: short answers. A starter card keeps its full text exactly as it was (its history key depends on it) and may carry a `brief` beside it: the short answer,
  // and where the full list was long a short checklist. The code that belongs to a brief is the hash of the full text it was written from; when the person has changed
  // that text the brief no longer matches and is ignored, so a card you edited shows your words.
  function briefKey(q) {
    const k = kindOf(q);
    if (k === 'recall') return String(q.answer || '');
    if (k === 'walkthrough') return (Array.isArray(q.steps) ? q.steps.join('|') : '') + '\u0001' + String(q.answer || '');
    return String(q.explanation || '');
  }
  function briefOf(q) {
    if (!isObj(q) || !isObj(q.brief) || q.brief.for !== textHash(briefKey(q))) return null;
    const b = q.brief;
    const k = kindOf(q);
    const text = (x) => typeof x === 'string' && x.trim() !== '';
    const list = (x) => Array.isArray(x) && x.length > 0 && x.every((y) => typeof y === 'string' && y.trim() !== '');
    if (k === 'recall') return text(b.answer) ? b : null;
    if (k === 'walkthrough') return list(b.steps) ? b : null;
    return text(b.explanation) ? b : null;
  }

  // The checklist of a card (the one that is ticked): key points (recall) or ordered steps (walkthrough). When the card has a short version of it, that one.
  function checklistOf(q) {
    const b = briefOf(q);
    if (b) {
      const k = kindOf(q);
      if (k === 'recall' && list0(b.keyPoints)) return b.keyPoints;
      if (k === 'walkthrough') return b.steps;
    }
    return fullChecklistOf(q);
  }
  function list0(x) { return Array.isArray(x) && x.length > 0 && x.every((y) => typeof y === 'string' && y.trim() !== ''); }

  // What a card shows as its answer. `full` asks for the full text; a card without a (valid) short version always shows its own text.
  // answer / explanation: the text to show; list: the checklist that is ticked; fullList: the full key points or steps when `full` is asked for and they differ from the
  // ticked list (shown as plain text, not ticked), else []; hasBrief: whether the card has a short version (so a "Show full answer" button makes sense).
  function answerView(q, full) {
    const b = briefOf(q);
    const showFull = !!full || !b;
    const list = checklistOf(q);
    const fl = fullChecklistOf(q);
    const same = list.length === fl.length && list.every((t, i) => t === fl[i]);
    return {
      hasBrief: !!b,
      full: !!b && !!full,
      answer: !showFull && b && typeof b.answer === 'string' && b.answer.trim() ? b.answer : String((q && q.answer) || ''),
      explanation: !showFull && b && typeof b.explanation === 'string' && b.explanation.trim() ? b.explanation : String((q && q.explanation) || ''),
      list,
      fullList: b && full && !same ? fl : []
    };
  }

  function toggleTick(attempt, q, index) {
    if (attempt.status !== 'in-progress' || !attempt.checked[q.id]) return false;
    const n = checklistOf(q).length;
    if (!Number.isInteger(index) || index < 0 || index >= n) return false;
    if (!attempt.ticks) attempt.ticks = {};
    const cur = (attempt.ticks[q.id] || []).slice();
    const at = cur.indexOf(index);
    if (at >= 0) cur.splice(at, 1);
    else cur.push(index);
    cur.sort((a, b) => a - b);
    if (cur.length) attempt.ticks[q.id] = cur;
    else delete attempt.ticks[q.id];
    return true;
  }

  // A hint for the self-rating from the ticks: 80% or more "got", 50% or more "partly", else "missed". null when there is no checklist.
  function suggestedRating(attempt, q) {
    const n = checklistOf(q).length;
    if (!n) return null;
    const ticked = ((attempt.ticks && attempt.ticks[q.id]) || []).length;
    const r = ticked / n;
    return r >= 0.8 ? 'got' : r >= 0.5 ? 'partly' : 'missed';
  }

  function progressCounts(attempt) {
    let answered = 0;
    let flagged = 0;
    attempt.questions.forEach((q) => {
      if (attempt.answers[q.id] && attempt.answers[q.id].length) answered++;
      if (attempt.flagged[q.id]) flagged++;
    });
    return { total: attempt.questions.length, answered, unanswered: attempt.questions.length - answered, flagged };
  }

  // ---------- results ----------
  // status of an item: 'correct' (got it), 'partly', 'incorrect' (wrong, or rated missed), 'unanswered'.
  function summarize(attempt, track, moreAreas) {
    const total = attempt.questions.length;
    let correctCount = 0;
    let partlyCount = 0;
    let answeredCount = 0;
    let flaggedCount = 0;
    const areaMap = {};
    const topicMap = {};
    const kindMap = {};
    const phaseMap = {};
    const bump = (m, key, init, g) => {
      m[key] = m[key] || Object.assign({ total: 0, correct: 0, partly: 0 }, init);
      m[key].total++;
      if (g.correct) m[key].correct++;
      if (g.partly) m[key].partly++;
    };
    const items = attempt.questions.map((q, index) => {
      const selected = attempt.answers[q.id] || [];
      const g = gradeQuestion(q, selected);
      const status = g.correct ? 'correct' : g.partly ? 'partly' : g.answered ? 'incorrect' : 'unanswered';
      if (g.correct) correctCount++;
      if (g.partly) partlyCount++;
      if (g.answered) answeredCount++;
      const flagged = !!attempt.flagged[q.id];
      if (flagged) flaggedCount++;
      bump(areaMap, q.area, { id: q.area }, g);
      const tKey = q.topic && q.topic.trim() ? q.topic.trim() : '(no topic)';
      bump(topicMap, tKey, { topic: tKey }, g);
      bump(kindMap, kindOf(q), { kind: kindOf(q) }, g);
      bump(phaseMap, phaseOf(q), { phase: phaseOf(q) }, g);
      return { id: q.id, index, kind: kindOf(q), status, flagged, selected, correct: q.correct, ticks: (attempt.ticks && attempt.ticks[q.id]) || [] };
    });
    const pct = (c, t) => (t ? (c / t) * 100 : null);
    const perArea = track.areas.map((d) => {
      const m = areaMap[d.id] || { total: 0, correct: 0, partly: 0 };
      return { id: d.id, name: d.name, total: m.total, correct: m.correct, partly: m.partly, percent: pct(m.correct, m.total) };
    });
    Object.keys(areaMap).forEach((k) => {
      if (!track.areas.some((d) => d.id === k)) {
        const m = areaMap[k];
        const known = (moreAreas || []).find((d) => d.id === k);
        perArea.push({ id: k, name: known ? known.name : k, total: m.total, correct: m.correct, partly: m.partly, percent: pct(m.correct, m.total) });
      }
    });
    const perTopic = Object.values(topicMap)
      .map((t) => ({ topic: t.topic, total: t.total, correct: t.correct, partly: t.partly, percent: pct(t.correct, t.total) }))
      .sort((a, b) => a.percent - b.percent || b.total - a.total || a.topic.localeCompare(b.topic));
    const perPhase = PHASES.filter((ph) => phaseMap[ph]).map((ph) => ({ phase: ph, name: PHASE_LABEL[ph], total: phaseMap[ph].total, correct: phaseMap[ph].correct, partly: phaseMap[ph].partly, percent: pct(phaseMap[ph].correct, phaseMap[ph].total) }));
    const perKind = Object.values(kindMap).map((k) => ({ kind: k.kind, total: k.total, correct: k.correct, partly: k.partly, percent: pct(k.correct, k.total) }));
    return {
      total,
      answeredCount,
      unansweredCount: total - answeredCount,
      correctCount,
      partlyCount,
      incorrectCount: answeredCount - correctCount - partlyCount,
      missedCount: total - correctCount,
      flaggedCount,
      percent: pct(correctCount, total),
      percentWithPartly: pct(correctCount + partlyCount, total),
      perArea,
      perTopic,
      perKind,
      perPhase,
      items,
      timeUsedMs: attempt.clock.activeMs,
      pausedMs: attempt.clock.pausedMs,
      timedOut: !!attempt.timedOut
    };
  }

  // "missed" means anything that is not "got it": wrong, rated missed, rated partly, or unanswered.
  function filterItems(items, filter) {
    switch (filter) {
      case 'missed': return items.filter((i) => i.status !== 'correct');
      case 'incorrect': return items.filter((i) => i.status === 'incorrect');
      case 'partly': return items.filter((i) => i.status === 'partly');
      case 'unanswered': return items.filter((i) => i.status === 'unanswered');
      case 'flagged': return items.filter((i) => i.flagged);
      default: return items.slice();
    }
  }

  function missedQuestionIds(summary) {
    return summary.items.filter((i) => i.status !== 'correct').map((i) => i.id);
  }

  function formatDuration(ms) {
    const total = Math.max(0, Math.round(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? h + ':' + pad(m) + ':' + pad(s) : m + ':' + pad(s);
  }

  const statusWord = (item) => {
    if (item.kind === 'mc') return item.status === 'correct' ? 'correct' : item.status === 'incorrect' ? 'wrong' : item.status;
    return item.status === 'correct' ? 'got it' : item.status === 'incorrect' ? 'missed' : item.status;
  };

  function exportMissedMarkdown(attempt, track, now) {
    const sum = summarize(attempt, track);
    const missed = sum.items.filter((i) => i.status !== 'correct');
    const lines = [];
    lines.push('# Missed cards: ' + track.name);
    lines.push('');
    lines.push('Set: ' + attempt.setTitle + ' (' + attempt.mode + ' mode)');
    lines.push('Exported: ' + new Date(now).toISOString().slice(0, 10));
    lines.push('Got it: ' + sum.correctCount + ' of ' + sum.total + ' (' + (sum.percent == null ? 0 : sum.percent).toFixed(1) + '%), partly: ' + sum.partlyCount);
    lines.push('');
    if (!missed.length) {
      lines.push('No missed cards.');
      return lines.join('\n') + '\n';
    }
    const areaName = (id) => (track.areas.find((d) => d.id === id) || { name: id }).name;
    missed.forEach((item, n) => {
      const q = attempt.questions[item.index];
      lines.push('## ' + (n + 1) + '. ' + areaName(q.area) + (q.topic ? ' / ' + q.topic : '') + ' (card ' + (item.index + 1) + ', ' + statusWord(item) + ')');
      lines.push('');
      lines.push(q.text);
      lines.push('');
      if (kindOf(q) === 'mc') {
        q.options.forEach((o, oi) => {
          const marks = [];
          if (item.selected.includes(o.id)) marks.push('your answer');
          if (q.correct.includes(o.id)) marks.push('correct');
          lines.push('- ' + optionLabel(oi) + '. ' + o.text + (marks.length ? '  [' + marks.join(', ') + ']' : ''));
        });
        lines.push('');
        if (q.explanation) lines.push('Explanation: ' + q.explanation);
        if (q.optionNotes) {
          Object.keys(q.optionNotes).forEach((k) => {
            const oi = q.options.findIndex((o) => o.id === k);
            if (oi >= 0) lines.push('- Note on "' + q.options[oi].text.slice(0, 50) + (q.options[oi].text.length > 50 ? '...' : '') + '" (' + optionLabel(oi) + '): ' + q.optionNotes[k]);
          });
        }
      } else {
        if (q.answer) lines.push('Answer: ' + q.answer);
        const list = fullChecklistOf(q); // the text for Claude keeps the full key points or steps
        if (list.length) {
          lines.push('');
          lines.push(kindOf(q) === 'walkthrough' ? 'Steps:' : 'Key points:');
          list.forEach((k, i) => lines.push((kindOf(q) === 'walkthrough' ? (i + 1) + '. ' : '- ') + k));
        }
      }
      lines.push('');
    });
    return lines.join('\n');
  }

  // ---------- library (db) ----------
  const DEFAULT_TRACK_PREFS = { pauseAllowed: true, showStudyTimer: false, shuffleQuestions: true, shuffleOptions: true, keepMissingMinMisses: 2, rotationAutoRemove: 3 };

  function createEmptyDb() {
    return { dbVersion: DB_VERSION, appVersion: APP_VERSION, seeded: false, seedLevel: 0, tracks: {}, sets: {}, attempts: {}, prefs: {}, trackPrefs: {}, stories: {}, answers: {}, sessions: {}, picks: {}, rotation: {}, rotationGone: {}, study: { log: {} }, interview: emptyInterview(), videos: emptyVideos() };
  }

  function normalizeDb(db) {
    const base = createEmptyDb();
    if (!isObj(db)) return base;
    base.dbVersion = typeof db.dbVersion === 'number' ? db.dbVersion : 1;
    base.seeded = !!db.seeded;
    base.seedLevel = typeof db.seedLevel === 'number' ? db.seedLevel : 0;
    ['tracks', 'sets', 'attempts', 'prefs', 'trackPrefs', 'stories', 'answers', 'sessions', 'picks'].forEach((k) => { if (isObj(db[k])) base[k] = db[k]; });
    base.rotation = cleanRotation(db.rotation);
    base.rotationGone = cleanGone(db.rotationGone);
    base.study = cleanStudy(db.study);
    pruneStoryPicks(base);
    pruneRotation(base);
    base.interview = cleanInterview(db.interview);
    base.videos = cleanVideos(db.videos);
    return base;
  }

  // Upgrades older data in place to the current version. Safe to run more than once. (Version 1 is the first version.)
  function migrateDb(db) {
    return false;
  }

  function getTrackPrefs(db, trackId) {
    return Object.assign({}, DEFAULT_TRACK_PREFS, (db.trackPrefs && db.trackPrefs[trackId]) || {});
  }

  function setTrackPref(db, trackId, key, value) {
    if (!(key in DEFAULT_TRACK_PREFS)) return false;
    db.trackPrefs[trackId] = Object.assign(getTrackPrefs(db, trackId), { [key]: value });
    return true;
  }

  function seedDb(db, seedTracks) {
    if (db.seeded) return db;
    seedTracks.forEach((p) => {
      if (!db.tracks[p.id]) db.tracks[p.id] = clone(p);
    });
    db.seeded = true;
    return db;
  }

  // First run: add the starter tracks and sets and mark the library as up to date.
  function seedFresh(db, seed, mine, now) {
    seedDb(db, (seed && seed.tracks) || []);
    ((seed && seed.sets) || []).forEach((x) => { if (db.tracks[x.trackId]) addQuestionSet(db, x); });
    applyPersonalSeed(db, mine, now);
    applySeedVideos(db, seed && seed.videos, null);
    db.seedLevel = SEED_LEVEL;
    return db;
  }

  // The person's own stories and prepared answers that ship with the app (from app/mine.js). Adds only what is missing:
  // a story that is already there is left alone, and an answer that already has text is never overwritten.
  // opts.cuesOnly: for a library that already received the stories and answers (seedLevel 2 or more), only fill missing cue lines, so nothing the person deleted comes back.
  // The one exception: a story marked `since: N` (the seed level that first delivers it) is added once to a library whose seedLevel (opts.level) is below N, if it is missing.
  function applyPersonalSeed(db, mine, now, opts) {
    const notes = [];
    if (!isObj(mine)) return notes;
    const t = typeof now === 'number' ? now : Date.now();
    let ns = 0;
    let na = 0;
    let nc = 0;
    let nh = 0;
    const kept = [];
    const addedTitles = [];
    (Array.isArray(mine.stories) ? mine.stories : []).forEach((s) => {
      if (!isObj(s)) return;
      const cur = db.stories[s.id];
      if (!cur) {
        const newer = typeof s.since === 'number' && opts && typeof opts.level === 'number' && s.since > opts.level;
        if ((!(opts && opts.cuesOnly) || newer) && saveStory(db, Object.assign({}, s, { createdAt: t, updatedAt: t }), t).ok) { ns += 1; addedTitles.push(s.title); }
        return;
      }
      // An existing story is left alone, except that a missing cue line is filled in (never replaced).
      const cue = typeof s.cue === 'string' ? s.cue.replace(/\s+/g, ' ').trim().slice(0, CUE_MAX) : '';
      if (cue && !(typeof cur.cue === 'string' && cur.cue.trim())) { cur.cue = cue; nc += 1; }
    });
    const addedAnswers = [];
    const replacedAnswers = [];
    (Array.isArray(mine.answers) ? mine.answers : []).forEach((a) => {
      if (!isObj(a)) return;
      // An existing answer keeps its wording, but a missing hint line is filled in (never replaced), like the story cue lines.
      // Only while the answer still says what the app shipped: a hint line describes that wording, so it is not added to an answer you rewrote.
      const have = db.answers[a.id];
      if (have && typeof have.text === 'string' && have.text.trim() && have.text.trim() === String(a.text || '').trim()) {
        const st = cleanHintLine(a.start, START_MAX);
        const hn = cleanHintLine(a.hint, HINT_MAX);
        let add = false;
        if (st && !cleanHintLine(have.start, START_MAX)) { have.start = st; add = true; }
        if (hn && !cleanHintLine(have.hint, HINT_MAX)) { have.hint = hn; add = true; }
        if (add) nh += 1;
      }
      // Same rule as for stories: a library that already received the answers (cuesOnly) only gets an answer marked `since: N` (N above the library's level), once.
      const newer = typeof a.since === 'number' && opts && typeof opts.level === 'number' && a.since > opts.level;
      if (opts && opts.cuesOnly && !newer) return;
      const cur = db.answers[a.id];
      if (cur && typeof cur.text === 'string' && cur.text.trim()) {
        const same = cur.text.trim() === String(a.text || '').trim();
        // 1.6.1: an answer that still says exactly what an earlier version shipped (`replaces`) gets the new wording, once (and the hint line that goes with it). One you changed is kept.
        if (!same && newer && Array.isArray(a.replaces) && a.replaces.some((r) => String(r || '').trim() === cur.text.trim())) {
          if (saveAnswer(db, { id: a.id, title: cur.title, text: a.text, start: a.start || '', hint: a.hint || '' }, t).ok) replacedAnswers.push(cur.title);
          return;
        }
        if (!same) kept.push(cur.title);
        return;
      }
      if (saveAnswer(db, { id: a.id, title: a.title, text: a.text, start: a.start, hint: a.hint }, t).ok) { na += 1; addedAnswers.push(a.title); }
    });
    // Version 1.3.5. Everything below is "due" for a new library (no opts.level) and, for an existing one, only when its entry says `since: N` with N above the library's level.
    const due = (x) => !(opts && typeof opts.level === 'number') || (isObj(x) && typeof x.since === 'number' && x.since > opts.level);
    // Themes added to a story that already exists (only the listed ones, only if missing; nothing is removed).
    let ntag = 0;
    const tagNames = [];
    (Array.isArray(mine.themeTags) ? mine.themeTags : []).forEach((x) => {
      if (!isObj(x) || !due(x) || !Array.isArray(x.add)) return;
      const st = db.stories[x.story];
      if (!st) return;
      if (!Array.isArray(st.themes)) st.themes = [];
      const before = st.themes.length;
      x.add.forEach((t) => {
        const th = STORY_THEMES.find((y) => y.id === t);
        if (th && st.themes.indexOf(t) < 0) { st.themes.push(t); if (tagNames.indexOf(th.name) < 0) tagNames.push(th.name); }
      });
      if (st.themes.length > before) ntag += 1;
    });
    // A starter card that becomes a "your written answer" card. Only while the card still has exactly the starter's themes and no link, so a card you changed is left alone.
    const changedCards = [];
    (Array.isArray(mine.cards) ? mine.cards : []).forEach((x) => {
      if (!isObj(x) || !due(x) || !isObj(x.set) || !Array.isArray(x.ifThemes)) return;
      const q = findQuestion(db, x.trackId, x.setId, x.id);
      if (!q || q.answerRef || !Array.isArray(q.themes) || q.themes.length !== x.ifThemes.length || !x.ifThemes.every((t) => q.themes.indexOf(t) >= 0)) return;
      Object.keys(x.set).forEach((k) => { if (k === 'themes' && !x.set.themes.length) delete q.themes; else q[k] = clone(x.set[k]); });
      if (isObj(db.picks)) delete db.picks[pickKey(x.trackId, x.setId, x.id)]; // a question that is no longer a story question cannot keep a story pick
      changedCards.push(q.topic || q.id);
    });
    // Favorite stories (My pick, Backup). Only for a question that has no pick yet, never over one you set; the story (and the backup) must exist.
    let npick = 0;
    let nback = 0;
    (Array.isArray(mine.picks) ? mine.picks : []).forEach((x) => {
      if (!isObj(x) || !due(x)) return;
      const q = findQuestion(db, x.trackId, x.setId, x.qid);
      if (!q || !Array.isArray(q.themes) || !q.themes.length || !db.stories[x.story]) return;
      const cur = getPick(db, x.trackId, x.setId, x.qid);
      if (cur && cur.story) return;
      if (!setPick(db, x.trackId, x.setId, x.qid, 'story', x.story).ok) return;
      npick += 1;
      if (x.backup && x.backup !== x.story && db.stories[x.backup] && setPick(db, x.trackId, x.setId, x.qid, 'backup', x.backup).ok) nback += 1;
    });
    // Level 25 (1.9.0): a pick and its backup swapped once. Only while the library's pick for that question is still exactly the old pair (the pick and the backup), so a pick you changed yourself is
    // left alone; both stories of the new pair must exist. A new library already starts with the new pair (the picks above), so nothing is swapped there.
    const swappedNames = [];
    (Array.isArray(mine.pickSwaps) ? mine.pickSwaps : []).forEach((x) => {
      if (!isObj(x) || !due(x) || !isObj(x.from) || !isObj(x.to)) return;
      const q = findQuestion(db, x.trackId, x.setId, x.qid);
      if (!q || !db.stories[x.to.story] || (x.to.backup && !db.stories[x.to.backup])) return;
      const cur = getPick(db, x.trackId, x.setId, x.qid);
      if (!cur || cur.story !== x.from.story || (cur.backup || '') !== (x.from.backup || '')) return;
      if (!isObj(db.picks)) db.picks = {};
      db.picks[pickKey(x.trackId, x.setId, x.qid)] = x.to.backup ? { story: x.to.story, backup: x.to.backup } : { story: x.to.story };
      swappedNames.push(q.topic || q.id);
    });
    const storiesNote = 'Added ' + ns + ' new ' + (ns === 1 ? 'story' : 'stories') + ' to My story bank: ' + addedTitles.join('; ') + '.';
    const answersNote = 'Added ' + na + ' new prepared ' + (na === 1 ? 'answer' : 'answers') + ' to My answers: ' + addedAnswers.join('; ') + '.';
    if (opts && opts.cuesOnly) { // an update to a library that already has the rest: say exactly what arrived
      if (ns) notes.push(storiesNote);
      if (na) notes.push(answersNote);
    } else if (ns && na) notes.push('Added your ' + ns + ' ' + (ns === 1 ? 'story' : 'stories') + ' and ' + na + ' prepared ' + (na === 1 ? 'answer' : 'answers') + ' (see My story bank and My answers).');
    else if (ns) notes.push(storiesNote);
    else if (na) notes.push(answersNote);
    if (replacedAnswers.length) notes.push('Updated ' + replacedAnswers.length + ' prepared ' + (replacedAnswers.length === 1 ? 'answer' : 'answers') + ' that still had the earlier wording: ' + replacedAnswers.join('; ') + '.');
    if (npick) notes.push('Set your favorite story (My pick) for ' + npick + ' ' + (npick === 1 ? 'question' : 'questions') + (nback ? ', with a backup for ' + nback : '') + ' (see Story picks on the Home page).');
    if (swappedNames.length) notes.push('Swapped your pick and backup for the "' + swappedNames.join('", "') + '" ' + (swappedNames.length === 1 ? 'question' : 'questions') + ' (see Story picks on the Home page).');
    const updating = !!(opts && typeof opts.level === 'number'); // a new library is not told about tags and card edits (it simply starts that way)
    if (ntag && updating) notes.push('Added a theme to ' + ntag + ' ' + (ntag === 1 ? 'story' : 'stories') + ' so it also fits the ' + tagNames.join(' and ') + (tagNames.length === 1 ? ' question.' : ' questions.'));
    if (changedCards.length && updating) notes.push('Changed the "' + changedCards.join('", "') + '" card to use your written answer instead of a story.');
    if (nc) notes.push('Added a short cue line to ' + nc + ' ' + (nc === 1 ? 'story' : 'stories') + ' (shown on the new Live interview page).');
    if (nh) notes.push('Added hint lines to ' + nh + ' prepared ' + (nh === 1 ? 'answer' : 'answers') + ' (used by the new two-step Hint on the opening, screening and closing cards).');
    if (kept.length) notes.push('Kept your own wording for: ' + kept.join('; ') + '.');
    return notes;
  }

  function applySeedUpdates(db, seed, mine, now) {
    const notes = [];
    if (!db.seeded || (db.seedLevel || 0) >= SEED_LEVEL) return { changed: false, notes };
    const level = db.seedLevel || 0;
    // Level 1 (v1.1.0): the rename, the General track and its sets. Only for libraries older than that, so nothing the person deleted comes back.
    if (level < 1) {
      const find = (id) => ((seed && seed.tracks) || []).find((t) => t.id === id);
      const newCloud = find('cloud-engineer');
      const cloud = db.tracks['cloud-engineer'];
      if (cloud && newCloud && cloud.name === 'Cloud Engineer') {
        const oldKey = setKey('cloud-engineer', 'cloud-behavioral');
        const areas = clone(newCloud.areas);
        if (db.sets[oldKey]) {
          const used = Object.values(db.attempts).some((a) => a.trackId === 'cloud-engineer' && (a.setId === 'cloud-behavioral' ||
            (Array.isArray(a.questions) && a.questions.some((q) => q.origin && q.origin.setId === 'cloud-behavioral' && (!q.origin.trackId || q.origin.trackId === 'cloud-engineer')))));
          if (used) {
            const old = (cloud.areas || []).find((d) => d.id === 'behavioral');
            areas.push({ id: 'behavioral', name: old ? old.name : 'Behavioral' });
            notes.push('Your old "Behavioral questions" set was kept because it has history. The same questions are now in the General interview track, so you can delete the old set from the track page.');
          } else {
            delete db.sets[oldKey];
            notes.push('The behavioral questions moved to the new General interview track.');
          }
        }
        db.tracks['cloud-engineer'] = Object.assign(clone(newCloud), { areas });
        notes.unshift('"Cloud Engineer" is now "' + newCloud.name + '".');
      }
      const gen = find('general');
      if (gen && !db.tracks[gen.id]) { db.tracks[gen.id] = clone(gen); notes.push('Added the "' + gen.name + '" track (opening, behavioral, salary and gap questions).'); }
      ((seed && seed.sets) || []).filter((x) => gen && x.trackId === gen.id).forEach((x) => {
        if (db.tracks[x.trackId] && !db.sets[setKey(x.trackId, x.id)]) db.sets[setKey(x.trackId, x.id)] = clone(x);
      });
    }
    SEED_ADDED_CARDS.filter((c) => level < c.since).forEach((c) => {
      const set = db.sets[setKey(c.trackId, c.setId)];
      const fromSeed = ((seed && seed.sets) || []).find((x) => x.trackId === c.trackId && x.id === c.setId);
      const card = fromSeed && fromSeed.questions.find((q) => q.id === c.id);
      if (!set || !card || set.questions.some((q) => q.id === c.id)) return;
      const afterAt = c.after ? set.questions.findIndex((q) => q.id === c.after) : -1; // right after a named card when the library has it, else before the closing cards
      const closeAt = set.questions.findIndex((q) => q.phase === 'closing');
      set.questions.splice(afterAt >= 0 ? afterAt + 1 : (closeAt >= 0 ? closeAt : set.questions.length), 0, clone(card));
      const label = card.text && card.text.length <= 60 ? card.text : (card.topic || (card.text || c.id).slice(0, 60));
      notes.push('Added a "' + label + '" card to "' + set.title + '".');
    });
    SEED_CARD_REWORDS.filter((c) => level < c.since).forEach((c) => {
      const set = db.sets[setKey(c.trackId, c.setId)];
      const card = set && Array.isArray(set.questions) ? set.questions.find((q) => q.id === c.id) : null;
      const fromSeed = ((seed && seed.sets) || []).find((x) => x.trackId === c.trackId && x.id === c.setId);
      const fresh = fromSeed && fromSeed.questions.find((q) => q.id === c.id);
      if (!card || !fresh || card.text === fresh.text) return;
      card.text = fresh.text;
      card.answer = fresh.answer;
      card.keyPoints = clone(fresh.keyPoints);
      notes.push(c.note);
    });
    SEED_CARD_LINKS.filter((c) => level < c.since).forEach((c) => {
      const set = db.sets[setKey(c.trackId, c.setId)];
      const card = set && Array.isArray(set.questions) ? set.questions.find((q) => q.id === c.id) : null;
      if (card && !card.answerRef) card.answerRef = c.answerRef;
    });
    SEED_FOLLOWUP_FIXES.filter((c) => level < c.since).forEach((c) => {
      const set = db.sets[setKey(c.trackId, c.setId)];
      const card = set && Array.isArray(set.questions) ? set.questions.find((q) => q.id === c.id) : null;
      const fu = card && Array.isArray(card.followUps) ? card.followUps.find((f) => isObj(f) && f.text === c.from) : null;
      if (fu) fu.text = c.to;
    });
    // The tracks made for one real job posting (job: true) are added, and announced, last, so they stay the last line whatever the level they came in at (1.10.0: Compliance came after it).
    const addedTracks = SEED_ADDED_TRACKS.filter((x) => level < x.since);
    const isJobTrack = (x) => { const t = ((seed && seed.tracks) || []).find((y) => y.id === x.trackId); return !!(t && t.job === true); };
    addedTracks.filter((x) => !isJobTrack(x)).concat(addedTracks.filter(isJobTrack)).forEach((x) => {
      const tr = ((seed && seed.tracks) || []).find((t) => t.id === x.trackId);
      if (!tr || db.tracks[tr.id]) return; // not in the seed, or the library already has a track with this id: leave it alone
      db.tracks[tr.id] = clone(tr);
      let added = 0;
      ((seed && seed.sets) || []).filter((st) => st.trackId === tr.id).forEach((st) => {
        if (!db.sets[setKey(tr.id, st.id)]) { db.sets[setKey(tr.id, st.id)] = clone(st); added += 1; }
      });
      notes.push('Added the "' + tr.name + '" track with ' + added + ' study sets (see Home page).');
    });
    // Level 26 (1.10.0): the short versions of the answers. Added to a starter card only where the library still has the card with the same question and the same full text
    // and no short version yet, so a card you reworded is left alone. Cards of a track that is added in this same update already have theirs.
    if (level < 26) {
      let shortened = 0;
      ((seed && seed.sets) || []).forEach((st) => {
        const set = db.sets[setKey(st.trackId, st.id)];
        if (!set || !Array.isArray(set.questions)) return;
        (st.questions || []).forEach((fresh) => {
          if (!isObj(fresh) || !isObj(fresh.brief)) return;
          const card = set.questions.find((q) => isObj(q) && q.id === fresh.id);
          if (!card || card.brief !== undefined || card.text !== fresh.text || briefKey(card) !== briefKey(fresh)) return;
          card.brief = clone(fresh.brief);
          shortened += 1;
        });
      });
      if (shortened) notes.push('Added short versions of the answers on ' + shortened + (shortened === 1 ? ' card' : ' cards') + ' (each has a "Show full answer" button; Settings can show the full answer first).');
    }
    // Level 27 (1.11.0): the full answer for the 30 cards that had only the short one. Done only where the library still has the card with the same question, no short version yet, and
    // its own text is exactly the short text that 1.10.0 shipped (the starter card's short version now), so a card you reworded is left alone. The card gets the starter's full text and
    // keeps the short text as its short version. Follow-ups, nudge, target time, notes and options are not touched. A walkthrough card's practice history is tied to its steps, so the six
    // Compliance walkthrough cards start a new history.
    if (level < 27) {
      const sameList = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]);
      let filled = 0;
      SEED_FULL_ANSWERS.filter((c) => level < c.since).forEach((c) => {
        const set = db.sets[setKey(c.trackId, c.setId)];
        const fromSeed = ((seed && seed.sets) || []).find((x) => x.trackId === c.trackId && x.id === c.setId);
        if (!set || !Array.isArray(set.questions) || !fromSeed) return;
        c.ids.forEach((id) => {
          const fresh = fromSeed.questions.find((q) => isObj(q) && q.id === id);
          const card = set.questions.find((q) => isObj(q) && q.id === id);
          if (!fresh || !card || !isObj(fresh.brief) || card.brief !== undefined || card.text !== fresh.text || kindOf(card) !== kindOf(fresh)) return;
          const b = fresh.brief;
          const k = kindOf(card);
          if (k === 'recall') {
            if (card.answer !== b.answer || !sameList(card.keyPoints, b.keyPoints)) return;
            card.answer = fresh.answer;
            card.keyPoints = clone(fresh.keyPoints);
          } else if (k === 'walkthrough') {
            if (!sameList(card.steps, b.steps) || card.answer !== b.answer) return;
            card.steps = clone(fresh.steps);
            card.answer = fresh.answer;
          } else {
            if (card.explanation !== b.explanation) return;
            card.explanation = fresh.explanation;
          }
          card.brief = clone(b);
          filled += 1;
        });
      });
      if (filled) notes.push('Added the full answer to ' + filled + (filled === 1 ? ' card that had' : ' cards that had') + ' only the short one (each has a "Show full answer" button).');
    }
    // Level 19 (1.4.0): the written nudge for the say-it cards (the first line of the Hint). Added silently, with no note, and only where the library
    // still has the starter card (same question text) and the card has no nudge yet, so a card you reworded or deleted, or a nudge you already have, is left alone.
    if (level < 19) {
      ((seed && seed.sets) || []).forEach((st) => {
        const set = db.sets[setKey(st.trackId, st.id)];
        if (!set || !Array.isArray(set.questions)) return;
        (st.questions || []).forEach((fresh) => {
          if (!fresh || typeof fresh.nudge !== 'string' || !fresh.nudge) return;
          const card = set.questions.find((q) => isObj(q) && q.id === fresh.id);
          if (card && card.nudge === undefined && card.text === fresh.text) card.nudge = fresh.nudge;
        });
      });
    }
    // Level 21 (1.7.0): the Overview videos section with its starter videos (only the ones the person has not removed). Level 23 (1.8.0): nine more starter videos (Linux and PowerShell). Level 24 (1.8.1): three more (two in System Admin, one in Networking). Level 25 (1.9.0): one more (AWS).
    // A library that already has the section is told how many videos were added to it; only a library that did not have the section is told that the section was added.
    const videosAdded = applySeedVideos(db, seed && seed.videos, { level });
    if (videosAdded.length) {
      const n = videosAdded.length;
      if (level >= 21) notes.push('Added ' + n + ' ' + (n === 1 ? 'video' : 'videos') + ' to the Overview videos section (see Home page).');
      else notes.push('Added the Overview videos section with ' + n + ' ' + (n === 1 ? 'video' : 'videos') + ' (see Home page).');
    }
    // Level 23 (1.8.0): the starter groups of the Overview videos are shown in a new order (AWS, Azure, System Admin, Networking, Linux, PowerShell). Silent, once per library.
    if (level < 23) reorderStarterVideoGroups(db, seed && seed.videos);
    // Level 22 (1.7.1): the two tracks get "Full" in their names; the 12th set is taken out of the Network Engineer Full track.
    if (level < 22) retireStarterItems(db, seed).forEach((n) => notes.push(n));
    applyPersonalSeed(db, mine, now, { cuesOnly: level >= 2, level }).forEach((n) => notes.push(n));
    db.seedLevel = SEED_LEVEL;
    return { changed: true, notes };
  }

  // Level 23 (1.8.0). Puts the starter groups of the Overview videos that the library has into the starter's order, using the places those groups already take in the list,
  // so a group you made yourself keeps its place and the groups of your own are not moved. The videos inside a group, and your ticks, notes and stopped-at times, are not touched.
  // Done once per run of applySeedUpdates (and again after a restore of an older backup). Returns true when the order changed.
  function reorderStarterVideoGroups(db, seedVideos) {
    const v = db && db.videos;
    if (!isObj(v) || !Array.isArray(v.groups) || !isObj(seedVideos) || !Array.isArray(seedVideos.groups)) return false;
    const order = seedVideos.groups.map(videoGroupKey);
    const isStarter = (g) => order.indexOf(videoGroupKey(g)) >= 0;
    const places = [];
    v.groups.forEach((g, i) => { if (isStarter(g)) places.push(i); });
    const starters = v.groups.filter(isStarter).sort((a, b) => order.indexOf(videoGroupKey(a)) - order.indexOf(videoGroupKey(b)));
    const next = v.groups.slice();
    places.forEach((place, i) => { next[place] = starters[i]; });
    const changed = next.some((g, i) => g !== v.groups[i]);
    if (changed) v.groups = next;
    return changed;
  }

  // Level 22 (1.7.1). Changes one library, once per run of applySeedUpdates (and again after a restore of an older backup, which brings the old names and the old set back).
  // 1. A track still carrying its starter name gets the new one (a name you typed yourself is left alone). 2. The set with the retired id (the 12th set of the Network Engineer track) is deleted with
  // its area, its kept-in-rotation cards, and the attempts that were made only on that set (rounds that mixed several sets are left as they are: their cards are copies).
  // 3. The AWS Interview Essentials description names the longer track by its new name. Returns the lines for the "Your library was updated" box.
  function retireStarterItems(db, seed) {
    const notes = [];
    const done = [];
    TRACK_RENAMES.forEach((r) => {
      const t = db.tracks && db.tracks[r.id];
      if (!isObj(t) || t.name !== r.from) return;
      t.name = r.to;
      if (t.shortName === r.from) t.shortName = r.to;
      done.push('"' + r.from + '" to "' + r.to + '"');
    });
    if (done.length) notes.push('Renamed ' + done.join(' and ') + '.');
    const key = setKey(RETIRED_SET.trackId, RETIRED_SET.setId);
    const net = db.tracks && db.tracks[RETIRED_SET.trackId];
    if (isObj(db.sets) && isObj(db.sets[key])) {
      const title = String(db.sets[key].title || '').trim() || RETIRED_SET.setId;
      deleteSet(db, RETIRED_SET.trackId, RETIRED_SET.setId);
      Object.keys(db.attempts || {}).forEach((id) => { const a = db.attempts[id]; if (isObj(a) && a.trackId === RETIRED_SET.trackId && a.setId === RETIRED_SET.setId) delete db.attempts[id]; });
      pruneRotation(db);
      notes.push('Removed the "' + title + '" set from the ' + (isObj(net) && net.name ? net.name : 'Network Engineer Full') + ' track.');
    }
    if (isObj(net)) {
      if (Array.isArray(net.areas) && net.areas.some((d) => d && d.id === RETIRED_SET.areaId)) {
        const inUse = Object.keys(db.sets || {}).some((k) => isObj(db.sets[k]) && db.sets[k].trackId === RETIRED_SET.trackId && Array.isArray(db.sets[k].questions) && db.sets[k].questions.some((q) => q && q.area === RETIRED_SET.areaId));
        if (!inUse) net.areas = net.areas.filter((d) => !(d && d.id === RETIRED_SET.areaId));
      }
      if (typeof net.description === 'string' && textHash(net.description) === OLD_NETWORK_DESCRIPTION_HASH) {
        const st = ((seed && seed.tracks) || []).find((t) => t.id === RETIRED_SET.trackId);
        if (st && typeof st.description === 'string' && st.description) net.description = st.description;
      }
    }
    const aws = db.tracks && db.tracks['aws-essentials'];
    if (isObj(aws) && typeof aws.description === 'string') aws.description = aws.description.replace('alongside the larger AWS Cloud Engineer track.', 'alongside the larger AWS Cloud Engineer Full track.');
    return notes;
  }

  // The order of the track cards on Home (and in the Night-before review drop-down): shared tracks (General) first, then every other track in the library's own order,
  // then the two longer starter tracks, then the tracks made for one real job posting (job: true, in the library's order). A display rule only: nothing in the library is moved. Returns track ids.
  function homeTrackOrder(db) {
    const ids = Object.keys((db && db.tracks) || {});
    const rank = (id) => {
      const t = db.tracks[id];
      if (t && t.shared) return 0;
      if (t && t.job === true) return 10; // 1.9.0: tracks made for one real job posting come last, after the two longer starter tracks (Home shows them under "Job positions")
      const last = TRACKS_LAST.indexOf(id);
      return last >= 0 ? 2 + last : 1;
    };
    return ids.map((id, i) => ({ id, i, r: rank(id) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.id);
  }

  function setKey(trackId, setId) {
    return trackId + '::' + setId;
  }

  function addTrack(db, track, opts) {
    const exists = !!db.tracks[track.id];
    if (exists && !(opts && opts.overwrite)) return { ok: false, conflict: true, message: 'A track with id "' + track.id + '" already exists.' };
    db.tracks[track.id] = clone(track);
    return { ok: true, replaced: exists, message: (exists ? 'Replaced track "' : 'Added track "') + track.name + '".' };
  }

  function addQuestionSet(db, set, opts) {
    if (!db.tracks[set.trackId]) return { ok: false, message: 'Track "' + set.trackId + '" is not in your library.' };
    const key = setKey(set.trackId, set.id);
    const exists = !!db.sets[key];
    if (exists && !(opts && opts.overwrite)) return { ok: false, conflict: true, message: 'A set with id "' + set.id + '" already exists for this track.' };
    db.sets[key] = clone(set);
    return { ok: true, replaced: exists, message: (exists ? 'Replaced "' : 'Added "') + set.title + '" (' + set.questions.length + ' cards).' };
  }

  function setsForTrack(db, trackId) {
    return Object.values(db.sets).filter((s) => s.trackId === trackId).sort((a, b) => a.title.localeCompare(b.title));
  }

  function attemptsForTrack(db, trackId) {
    return Object.values(db.attempts).filter((a) => a.trackId === trackId).sort((a, b) => b.startedAt - a.startedAt);
  }

  function inProgressAttempts(db) {
    return Object.values(db.attempts).filter((a) => a.status === 'in-progress').sort((a, b) => b.startedAt - a.startedAt);
  }

  function saveAttempt(db, attempt) {
    db.attempts[attempt.id] = attempt;
    if (attempt.status === 'finished' && !attempt.rotationDone) recordRotation(db, attempt); // once per finished attempt
  }

  function deleteAttempt(db, id) {
    delete db.attempts[id];
  }

  function deleteSet(db, trackId, setId) {
    delete db.sets[setKey(trackId, setId)];
    pruneStoryPicks(db);
  }

  // Removes the track, its sets, attempts and logged sessions. Stories and prepared answers are yours and are kept.
  function deleteTrack(db, trackId) {
    delete db.tracks[trackId];
    delete db.trackPrefs[trackId];
    Object.keys(db.sets).forEach((k) => db.sets[k].trackId === trackId && delete db.sets[k]);
    Object.keys(db.attempts).forEach((k) => db.attempts[k].trackId === trackId && delete db.attempts[k]);
    Object.keys(db.sessions).forEach((k) => db.sessions[k].trackId === trackId && delete db.sessions[k]);
    pruneStoryPicks(db);
  }

  // ---------- words and spoken length ----------
  function wordCount(text) {
    const m = String(text || '').trim().match(/\S+/g);
    return m ? m.length : 0;
  }
  const spokenSeconds = (words) => Math.round(words / WORDS_PER_SECOND);

  // ---------- story bank ----------
  const STAR_PARTS = ['situation', 'task', 'action', 'result'];

  function newStory(now) {
    return { id: makeId('s', now), title: '', themes: [], situation: '', task: '', action: '', result: '', short: '', top: false, createdAt: now, updatedAt: now };
  }

  // Returns { ok, story } with a cleaned copy, or { ok:false, errors }. Does not touch the db.
  function cleanStory(s) {
    const errors = [];
    if (!isObj(s)) return { ok: false, errors: ['The story must be an object.'] };
    if (!isId(s.id)) errors.push('The story needs an id.');
    if (!nonEmpty(s.title)) errors.push('Give the story a title.');
    if (errors.length) return { ok: false, errors };
    const str = (v) => (typeof v === 'string' ? v : '');
    const story = {
      id: s.id, title: s.title.trim(), themes: uniq((Array.isArray(s.themes) ? s.themes : []).filter((t) => themeIds.indexOf(t) >= 0)),
      situation: str(s.situation), task: str(s.task), action: str(s.action), result: str(s.result), short: str(s.short),
      top: !!s.top, createdAt: typeof s.createdAt === 'number' ? s.createdAt : 0, updatedAt: typeof s.updatedAt === 'number' ? s.updatedAt : 0
    };
    // Optional short cue line (3 to 6 words) shown on the Live interview page. Kept only when there is one.
    const cue = str(s.cue).replace(/\s+/g, ' ').trim().slice(0, CUE_MAX);
    if (cue) story.cue = cue;
    return { ok: true, story };
  }

  function saveStory(db, story, now) {
    const r = cleanStory(story);
    if (!r.ok) return r;
    const prev = db.stories[r.story.id];
    r.story.createdAt = prev ? prev.createdAt : (r.story.createdAt || now);
    r.story.updatedAt = now;
    db.stories[r.story.id] = r.story;
    return { ok: true, story: r.story };
  }

  function deleteStory(db, id) { delete db.stories[id]; pruneStoryPicks(db); }

  // Starred stories first, then the most recently changed.
  function storiesList(db) {
    return Object.values(db.stories).sort((a, b) => (b.top ? 1 : 0) - (a.top ? 1 : 0) || b.updatedAt - a.updatedAt || a.title.localeCompare(b.title));
  }

  // Quick checks, not a judgment: parts filled, a measurable result, enough "I", a 60-second version, a sensible length, themes.
  function storyCompleteness(s) {
    const checks = [];
    const missing = STAR_PARTS.filter((k) => !nonEmpty(s[k]));
    checks.push({ id: 'parts', ok: !missing.length, message: missing.length ? 'Not filled in yet: ' + missing.join(', ') + '.' : 'All four parts are filled in.' });
    const result = String(s.result || '');
    const hasNumber = /\d|%|\b(twice|half|double|doubled|triple|tripled)\b/i.test(result);
    checks.push({ id: 'result', ok: nonEmpty(result) && hasNumber, message: !nonEmpty(result) ? 'No result yet.' : hasNumber ? 'The result includes a number.' : 'The result has no number or measurable outcome. Add one if you can (time saved, cost, error rate, people affected).' });
    const action = String(s.action || '');
    const iCount = (action.match(/\bI\b/g) || []).length;
    const weCount = (action.match(/\b(we|our|us)\b/gi) || []).length;
    let ownMsg = 'The action says what you did yourself.';
    if (!nonEmpty(action)) ownMsg = 'No action yet.';
    else if (iCount === 0) ownMsg = 'The action never says "I". Say what you personally did.';
    else if (iCount < 2) ownMsg = 'The action says "I" only once. Say more about your own part.';
    else if (weCount > iCount) ownMsg = 'The action says "we" more than "I". Say what you did yourself.';
    checks.push({ id: 'own', ok: nonEmpty(action) && iCount >= 2 && iCount >= weCount, message: ownMsg });
    const star = STAR_PARTS.map((k) => String(s[k] || '')).join(' ');
    const shortWords = wordCount(s.short);
    checks.push({ id: 'short', ok: shortWords > 0 && shortWords <= 150, message: shortWords === 0 ? 'No 60-second version yet.' : shortWords <= 150 ? 'The 60-second version is about ' + spokenSeconds(shortWords) + ' seconds spoken.' : 'The 60-second version is about ' + spokenSeconds(shortWords) + ' seconds spoken. Trim it toward 60.' });
    const spoken = shortWords > 0 ? shortWords : wordCount(star);
    checks.push({ id: 'length', ok: spoken <= 225, message: spoken <= 225 ? 'Spoken length is about ' + spokenSeconds(spoken) + ' seconds.' : 'Spoken length is about ' + spokenSeconds(spoken) + ' seconds. Aim for 90 or less.' });
    const themes = Array.isArray(s.themes) ? s.themes.length : 0;
    checks.push({ id: 'themes', ok: themes > 0, message: themes > 0 ? 'Tagged with ' + themes + ' theme' + (themes === 1 ? '' : 's') + '.' : 'Pick at least one theme so the app can match this story to questions.' });
    return { checks, flags: checks.filter((c) => !c.ok).length, words: spoken, seconds: spokenSeconds(spoken) };
  }

  // Stories that share a theme with the given list, best match first (more shared themes, then starred, then fewer flags).
  // Stories that fit a list of themes, best first. The FIRST theme is the main one (a question's main theme, or the one theme chosen in the finder):
  // 1) a story that has the main theme comes first; 2) the earlier the main theme sits in the story's own list (its first theme is its main one), the better;
  // 3) more shared themes; 4) a starred story; 5) fewer flags; 6) title.
  function matchStories(db, themes) {
    const list = Array.isArray(themes) ? themes : [];
    const want = new Set(list);
    if (!want.size) return [];
    const primary = list[0];
    return storiesList(db)
      .map((s) => ({ story: s, shared: s.themes.filter((t) => want.has(t)), flags: storyCompleteness(s).flags, at: s.themes.indexOf(primary) }))
      .filter((m) => m.shared.length)
      .sort((a, b) => (a.at < 0 ? 1 : 0) - (b.at < 0 ? 1 : 0) || (a.at < 0 ? 0 : a.at - b.at) || b.shared.length - a.shared.length || (b.story.top ? 1 : 0) - (a.story.top ? 1 : 0) || a.flags - b.flags || a.story.title.localeCompare(b.story.title))
      .map((m) => ({ story: m.story, shared: m.shared, flags: m.flags }));
  }

  // Behavioral cards (cards with themes) across a track's sets, for the "which story fits" view.
  // ---------- Live interview page ----------
  // Everything the page needs, in one pure function. opts: { query, theme }. Read-only: nothing here changes the library.
  // openers: the person's written answers; stories: with cue line, themes, 60-second version and STAR parts;
  // questions: the likely questions from the shared (General) tracks, in interview order, each with the person's own answer or the stories that fit.
  const LIVE_PHASE_ORDER = ['opening', 'screen', 'behavioral', 'closing'];
  function firstLine(text, max) {
    const t = String(text || '').trim();
    if (!t) return '';
    const first = t.split(/\n/)[0].split(/(?<=[.!?])\s+/)[0];
    return first.length > max ? first.slice(0, max - 1).trim() + '...' : first;
  }
  function liveData(db, opts) {
    const o = opts || {};
    const query = String(o.query || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const theme = themeIds.indexOf(o.theme) >= 0 ? o.theme : '';
    const themeNames = {};
    STORY_THEMES.forEach((t) => { themeNames[t.id] = t.name; });
    const has = (...parts) => !query || parts.some((p) => String(p || '').toLowerCase().includes(query));
    const stories = storiesList(db).map((st) => ({
      id: st.id, title: st.title, cue: typeof st.cue === 'string' ? st.cue : '', themes: st.themes.slice(), top: !!st.top,
      short: st.short, situation: st.situation, task: st.task, action: st.action, result: st.result,
      themeNames: st.themes.map((t) => themeNames[t] || t), seconds: spokenLabel(st.short)
    })).filter((st) => (!theme || st.themes.indexOf(theme) >= 0) && has(st.title, st.cue, st.short, st.situation, st.task, st.action, st.result, st.themeNames.join(' ')));
    const openers = theme ? [] : answersList(db).filter((a) => a.text.trim()).map((a) => ({ id: a.id, title: a.title, text: a.text, first: firstLine(a.text, 140) }))
      .filter((a) => has(a.title, a.text));
    const answerById = {};
    answersList(db).forEach((a) => { answerById[a.id] = a; });
    const questions = [];
    Object.keys(db.tracks).filter((id) => db.tracks[id].shared).sort().forEach((tid) => {
      setsForTrack(db, tid).forEach((set) => {
        set.questions.forEach((q) => {
          const ph = phaseOf(q);
          if (LIVE_PHASE_ORDER.indexOf(ph) < 0) return;
          if (theme && !(Array.isArray(q.themes) && q.themes.indexOf(theme) >= 0)) return;
          const ref = q.answerRef && answerById[q.answerRef] && answerById[q.answerRef].text.trim() ? answerById[q.answerRef] : null;
          const themed = Array.isArray(q.themes) && q.themes.length;
          const pk = themed ? getPick(db, tid, set.id, q.id) : null;
          const fit = themed ? storyChoices(db, tid, set.id, q.id, q.themes, Infinity).map((c) => ({ id: c.story.id, title: c.story.title, cue: c.story.cue || '', role: c.role,
            themeNames: c.shared.map(themeNameOf), short: c.story.short || '', seconds: spokenLabel(c.story.short) })) : [];
          if (!has(q.text, q.topic, ref && ref.text, fit.map((f) => f.title + ' ' + f.cue).join(' '))) return;
          questions.push({ trackId: tid, setId: set.id, id: q.id, text: q.text, topic: q.topic || '', phase: ph, group: q.group || '', themes: Array.isArray(q.themes) ? q.themes.slice() : [],
            keyPoints: checklistOf(q), answerRef: q.answerRef || '', answer: ref ? { id: ref.id, title: ref.title, text: ref.text } : null, stories: fit, pick: pk && pk.story ? pk.story : '', backup: pk && pk.backup ? pk.backup : '', order: LIVE_PHASE_ORDER.indexOf(ph) });
        });
      });
    });
    questions.sort((a, b) => a.order - b.order);
    return { query, theme, openers, stories, questions, counts: { openers: openers.length, stories: stories.length, questions: questions.length } };
  }

  // ---------- story picks (which story you will tell for a question) ----------
  // db.picks: { "trackId::setId::questionId": { story: storyId, backup?: storyId } }. Ids, not titles, so renaming a story keeps its picks.
  const PICK_ROLES = ['story', 'backup'];
  const pickKey = (trackId, setId, qid) => trackId + '::' + setId + '::' + qid;

  // Every question (in any set) that has themes: the only ones that can have a pick, in track, set and question order.
  function themedQuestions(db) {
    const out = [];
    Object.keys(db.tracks).sort((a, b) => (db.tracks[b].shared ? 1 : 0) - (db.tracks[a].shared ? 1 : 0) || a.localeCompare(b)).forEach((tid) => {
      setsForTrack(db, tid).forEach((set) => {
        set.questions.forEach((q) => {
          if (Array.isArray(q.themes) && q.themes.length) out.push({ trackId: tid, setId: set.id, id: q.id, text: q.text, topic: q.topic || '', themes: q.themes.slice(), phase: phaseOf(q) });
        });
      });
    });
    return out;
  }

  function findQuestion(db, trackId, setId, qid) {
    const set = db.sets[setKey(trackId, setId)];
    return set && Array.isArray(set.questions) ? set.questions.find((q) => q.id === qid) || null : null;
  }

  // The person's pick and backup for a question: { story, backup } with ids of stories that still exist, or null when there is none.
  function getPick(db, trackId, setId, qid) {
    const e = db.picks && db.picks[pickKey(trackId, setId, qid)];
    if (!isObj(e)) return null;
    const story = typeof e.story === 'string' && db.stories[e.story] ? e.story : '';
    const backup = typeof e.backup === 'string' && db.stories[e.backup] && e.backup !== story ? e.backup : '';
    return story || backup ? { story, backup } : null;
  }

  // role: 'story' (the pick) or 'backup'. Choosing the same story for both roles moves it. Only questions with themes can have a pick.
  function setPick(db, trackId, setId, qid, role, storyId) {
    if (PICK_ROLES.indexOf(role) < 0) return { ok: false, error: 'Unknown role.' };
    const q = findQuestion(db, trackId, setId, qid);
    if (!isObj(db.picks)) db.picks = {};
    if (!q || !Array.isArray(q.themes) || !q.themes.length) return { ok: false, error: 'That question cannot have a story pick.' };
    if (!db.stories[storyId]) return { ok: false, error: 'That story no longer exists.' };
    const key = pickKey(trackId, setId, qid);
    const cur = getPick(db, trackId, setId, qid) || { story: '', backup: '' };
    if (role === 'backup' && !cur.story) return { ok: false, error: 'Choose your pick first.' };
    if (role === 'backup' && cur.story === storyId) return { ok: false, error: 'That story is already your pick.' };
    const next = { story: cur.story, backup: cur.backup };
    const other = role === 'story' ? 'backup' : 'story';
    next[role] = storyId;
    if (next[other] === storyId) next[other] = '';
    db.picks[key] = next.backup ? { story: next.story, backup: next.backup } : { story: next.story };
    return { ok: true };
  }

  // role omitted: clears both. Clearing the pick while a backup exists makes the backup the pick.
  function clearPick(db, trackId, setId, qid, role) {
    const key = pickKey(trackId, setId, qid);
    const cur = getPick(db, trackId, setId, qid);
    if (!cur) { delete db.picks[key]; return; }
    if (role === 'backup') cur.backup = '';
    else if (role === 'story') { cur.story = cur.backup; cur.backup = ''; }
    else { cur.story = ''; cur.backup = ''; }
    if (!cur.story) delete db.picks[key];
    else db.picks[key] = cur.backup ? { story: cur.story, backup: cur.backup } : { story: cur.story };
  }

  // Removes picks whose set, question or story is gone. If only the pick's story is gone, the backup becomes the pick. Returns how many entries changed or were removed.
  function pruneStoryPicks(db) {
    if (!db || !isObj(db.picks)) return 0;
    let n = 0;
    Object.keys(db.picks).forEach((key) => {
      const e = db.picks[key];
      const parts = key.split('::');
      const q = parts.length === 3 && isObj(e) ? findQuestion(db, parts[0], parts[1], parts[2]) : null;
      if (!q) { delete db.picks[key]; n += 1; return; }
      const story = typeof e.story === 'string' && db.stories[e.story] ? e.story : '';
      const backup = typeof e.backup === 'string' && db.stories[e.backup] && e.backup !== story ? e.backup : '';
      const keep = story || backup;
      if (!keep) { delete db.picks[key]; n += 1; return; }
      const clean = story && backup ? { story, backup } : { story: keep };
      if (clean.story !== e.story || (clean.backup || '') !== (e.backup || '') || Object.keys(e).length !== Object.keys(clean).length) { db.picks[key] = clean; n += 1; }
    });
    return n;
  }

  // storyId -> { pick: number of questions it is the pick for, backup: number where it is the backup }
  function pickUsage(db) {
    const use = {};
    Object.keys(db.stories).forEach((id) => { use[id] = { pick: 0, backup: 0 }; });
    themedQuestions(db).forEach((q) => {
      const p = getPick(db, q.trackId, q.setId, q.id);
      if (!p) return;
      if (p.story) use[p.story].pick += 1;
      if (p.backup) use[p.backup].backup += 1;
    });
    return use;
  }

  // The questions (other than `except`, a { trackId, setId, qid } home) where this story is the PICK (a backup does not count), in the same order as themedQuestions.
  // Each: { trackId, setId, id, label } where label is the question's topic, or its text cut short.
  function pickedFor(db, storyId, except) {
    const out = [];
    themedQuestions(db).forEach((q) => {
      if (except && except.trackId === q.trackId && except.setId === q.setId && except.qid === q.id) return;
      const p = getPick(db, q.trackId, q.setId, q.id);
      if (!p || p.story !== storyId) return;
      const text = String(q.text || '').trim();
      out.push({ trackId: q.trackId, setId: q.setId, id: q.id, label: q.topic || (text.length > 40 ? text.slice(0, 39).trim() + '...' : text) });
    });
    return out;
  }

  // Themed questions that no story of yours fits yet (a story fits when it shares at least one theme).
  function questionsWithoutStory(db) {
    return themedQuestions(db).filter((q) => matchStories(db, q.themes).length === 0)
      .map((q) => Object.assign({}, q, { themeNames: q.themes.map((t) => themeNameOf(t)) }));
  }

  function themeNameOf(id) {
    const t = STORY_THEMES.find((x) => x.id === id);
    return t ? t.name : id;
  }

  // Where a card in an attempt really lives: { trackId, setId, qid }. A mock interview mixes cards from several sets.
  function cardHome(attempt, q) {
    return { trackId: cardTrackId(attempt, q), setId: q && q.origin ? q.origin.setId : attempt.setId, qid: q && q.origin ? q.origin.qid : q.id };
  }

  // The stories to show for a question: your pick first, then your backup, then the best fits, at most `limit` (default 3) beyond the pick and backup.
  // Each: { story, role: 'pick' | 'backup' | '', shared: theme ids both the question and the story have }.
  function storyChoices(db, trackId, setId, qid, themes, limit) {
    const list = Array.isArray(themes) ? themes : [];
    const out = [];
    const add = (id, role, shared) => {
      const st = db.stories[id];
      if (!st || out.some((x) => x.story.id === id)) return;
      out.push({ story: st, role, shared: shared || (st.themes || []).filter((t) => list.indexOf(t) >= 0) });
    };
    const pk = getPick(db, trackId, setId, qid);
    if (pk && pk.story) add(pk.story, 'pick');
    if (pk && pk.backup) add(pk.backup, 'backup');
    const max = Math.max(out.length, typeof limit === 'number' ? limit : 3);
    matchStories(db, list).forEach((m) => { if (out.length < max) add(m.story.id, '', m.shared); });
    return out;
  }

  // A proposal only: for each themed question that has no pick yet, the best story that fits, spread so no story is suggested for more than
  // `cap` questions where another fits (cap 2). The most constrained questions are placed first. Changes nothing; the person applies it.
  function suggestPicks(db, cap) {
    const limit = typeof cap === 'number' && cap > 0 ? cap : 2;
    const used = {};
    const todo = [];
    themedQuestions(db).forEach((q, i) => {
      const p = getPick(db, q.trackId, q.setId, q.id);
      if (p && p.story) { used[p.story] = (used[p.story] || 0) + 1; return; }
      const fits = matchStories(db, q.themes);
      if (fits.length) todo.push({ q, fits, i });
    });
    const chosen = {};
    todo.slice().sort((a, b) => a.fits.length - b.fits.length || a.i - b.i).forEach(({ q, fits }) => {
      const free = fits.find((m) => (used[m.story.id] || 0) < limit);
      const m = free || fits[0];
      used[m.story.id] = (used[m.story.id] || 0) + 1;
      chosen[pickKey(q.trackId, q.setId, q.id)] = { storyId: m.story.id, shared: m.shared, over: !free };
    });
    return todo.map(({ q }) => {
      const c = chosen[pickKey(q.trackId, q.setId, q.id)];
      return { trackId: q.trackId, setId: q.setId, id: q.id, text: q.text, themes: q.themes, storyId: c.storyId, title: db.stories[c.storyId].title, sharedNames: c.shared.map(themeNameOf), over: c.over };
    });
  }

  // Applies a proposal from suggestPicks. Never replaces an existing pick. Returns how many picks were set.
  function applyPicks(db, proposal) {
    let n = 0;
    (Array.isArray(proposal) ? proposal : []).forEach((x) => {
      if (!isObj(x) || getPick(db, x.trackId, x.setId, x.id)) return;
      if (setPick(db, x.trackId, x.setId, x.id, 'story', x.storyId).ok) n += 1;
    });
    return n;
  }

  // "about 45 seconds" for a piece of text, rounded to 5 seconds, or '' when there is no text.
  function spokenLabel(text) {
    const w = wordCount(text);
    if (!w) return '';
    return 'about ' + Math.max(5, Math.round(w / WORDS_PER_SECOND / 5) * 5) + ' seconds';
  }

  function behavioralQuestions(db, trackId) {
    const out = [];
    Object.values(db.sets).filter((s) => !trackId || s.trackId === trackId).forEach((s) => {
      s.questions.forEach((q) => { if (Array.isArray(q.themes) && q.themes.length) out.push({ trackId: s.trackId, setId: s.id, id: q.id, text: q.text, themes: q.themes }); });
    });
    return out;
  }

  // ---------- prepared answers ----------
  function saveAnswer(db, answer, now) {
    if (!isObj(answer) || !isId(answer.id) || !nonEmpty(answer.title)) return { ok: false, errors: ['An answer needs an id and a title.'] };
    const prev = db.answers[answer.id];
    const a = { id: answer.id, title: answer.title.trim(), text: typeof answer.text === 'string' ? answer.text : '', createdAt: prev ? prev.createdAt : now, updatedAt: now };
    // The hint lines are optional: left out of the call they are kept as they were; an empty line clears one; the key is only stored when there is text.
    const start = answer.start === undefined ? cleanHintLine(prev && prev.start, START_MAX) : cleanHintLine(answer.start, START_MAX);
    const hint = answer.hint === undefined ? cleanHintLine(prev && prev.hint, HINT_MAX) : cleanHintLine(answer.hint, HINT_MAX);
    if (start) a.start = start;
    if (hint) a.hint = hint;
    db.answers[a.id] = a;
    return { ok: true, answer: a };
  }

  function deleteAnswer(db, id) { delete db.answers[id]; }

  // The five templated answers first (empty when not written yet), then your own, newest first.
  function answersList(db) {
    const list = ANSWER_TEMPLATES.map((t) => {
      const a = db.answers[t.id];
      return { id: t.id, title: t.title, text: a ? a.text : '', start: a && a.start ? a.start : '', hint: a && a.hint ? a.hint : '', updatedAt: a ? a.updatedAt : 0, template: t, custom: false };
    });
    Object.values(db.answers).filter((a) => !ANSWER_TEMPLATES.some((t) => t.id === a.id)).sort((a, b) => b.updatedAt - a.updatedAt)
      .forEach((a) => list.push({ id: a.id, title: a.title, text: a.text, start: a.start || '', hint: a.hint || '', updatedAt: a.updatedAt, template: null, custom: true }));
    return list;
  }

  // ---------- the two-step Hint for cards without a story ----------
  // Null for a multiple-choice card and for a story card (story cards keep their own Hint). Every other say-it card has the two-step Hint:
  // the General opening, screening and closing cards (step 1 comes from your written answer), and every other recall or walkthrough card
  // (step 1 is the card's written nudge; step 2 lists its key points, or its steps in order). hintFor returns step1 (a start line), step2 (a short
  // summary or, when none is written, the card's key points as a list), `walk` (true for a walkthrough card: the points are ordered steps) and the
  // state: 'written' (your answer is there), 'empty' (the card points to an answer you have not written) or 'none' (the card has no answer to write).
  // Display only: nothing here changes the library.
  function hintCardKind(q) {
    if (!q || kindOf(q) === 'mc') return false;
    if (Array.isArray(q.themes) && q.themes.length) return false;
    if (kindOf(q) === 'recall' && HINT_PHASES.indexOf(q.phase) >= 0) return true;
    return checklistOf(q).length > 0;
  }
  function hintFor(db, q) {
    if (!hintCardKind(q)) return null;
    const fill = (t) => fillText(t, db.interview);
    const points = checklistOf(q).map((x) => String(x));
    const entry = q.answerRef ? answersList(db).find((x) => x.id === q.answerRef) : null;
    const written = !!(entry && entry.text.trim());
    const state = written ? 'written' : (q.answerRef ? 'empty' : 'none');
    let step1 = '';
    let step1From = 'keypoint';
    let step2 = '';
    if (written) {
      if (entry.start) { step1 = fill(entry.start); step1From = 'start'; }
      // (firstLine adds three dots to what it cuts, so START_MAX - 2 keeps the line within START_MAX)
      else { step1 = firstLine(fill(entry.text), START_MAX - 2); step1From = 'sentence'; }
      if (entry.hint) step2 = fill(entry.hint);
    }
    if (!step1) {
      const nudge = cleanHintLine(q.nudge, NUDGE_MAX);
      if (nudge) { step1 = nudge; step1From = 'nudge'; } else { step1 = points[0] || ''; step1From = 'keypoint'; }
    }
    return { state, answerRef: q.answerRef || '', title: entry ? entry.title : '', step1, step1From, step2, points, walk: kindOf(q) === 'walkthrough' };
  }

  // ---------- "This interview": details you type once, and the written answers fill in ----------
  // db.interview = { company, role, roleType, want, reason, needs, offers: [{ company, by }], offerPick }. It is DISPLAY ONLY: the answers you saved are never rewritten.
  // A blank in an answer such as [company] is shown filled in; a blank you have not filled in stays visible so you can see what is missing.
  const INTERVIEW_FIELDS = ['company', 'role', 'want', 'reason', 'needs'];
  const ROLE_TYPES = [
    { id: 'cloud', name: 'Cloud', menu: 'Cloud roles' },
    { id: 'sysadmin', name: 'Sysadmin', menu: 'Sysadmin roles' },
    { id: 'network', name: 'Network', menu: 'Network roles' },
    { id: 'other', name: 'Other', menu: '' }
  ];
  const INTERVIEW_MAX_LEN = 300;
  const MAX_OFFERS = 10;
  // Which blank names mean which field (matching ignores case, extra spaces and a trailing period).
  const BLANK_FIELDS = {
    'company': 'company', 'role': 'role', 'what you want to do': 'want', 'your reason': 'reason', 'your reason for this role': 'reason',
    'what this role needs': 'needs', 'offer company': 'offerCompany', 'answer-by date': 'offerBy',
    'certification line': 'certLine', 'role ending': 'roleEnding'
  };

  function emptyInterview() {
    return { company: '', role: '', roleType: '', want: '', reason: '', needs: '', offers: [], offerPick: 0 };
  }

  function cleanInterviewText(v) {
    return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, INTERVIEW_MAX_LEN) : '';
  }

  // Always returns a complete, safe object; unknown keys are dropped.
  function cleanInterview(raw) {
    const out = emptyInterview();
    if (!isObj(raw)) return out;
    INTERVIEW_FIELDS.forEach((k) => { out[k] = cleanInterviewText(raw[k]); });
    out.roleType = ROLE_TYPES.some((r) => r.id === raw.roleType) ? raw.roleType : '';
    if (Array.isArray(raw.offers)) out.offers = raw.offers.filter(isObj).slice(0, MAX_OFFERS).map((o) => ({ company: cleanInterviewText(o.company), by: cleanInterviewText(o.by) }));
    out.offerPick = Number.isInteger(raw.offerPick) && raw.offerPick >= 0 && raw.offerPick < out.offers.length ? raw.offerPick : 0;
    return out;
  }

  function getInterview(db) {
    return cleanInterview(db && db.interview);
  }

  function saveInterview(db, fields) {
    db.interview = cleanInterview(fields);
    return db.interview;
  }

  // Starts a new interview: clears the interview details and keeps the offers you hold (they apply to every interview).
  function clearInterview(db) {
    const cur = getInterview(db);
    db.interview = Object.assign(emptyInterview(), { offers: cur.offers, offerPick: cur.offerPick });
    return db.interview;
  }

  function interviewHasData(itv) {
    const i = cleanInterview(itv);
    return INTERVIEW_FIELDS.some((k) => !!i[k]) || !!i.roleType || i.offers.some((o) => o.company || o.by);
  }

  // The offer the answers use: the one marked "Mention this one".
  function pickedOffer(itv) {
    const i = cleanInterview(itv);
    return i.offers[i.offerPick] || { company: '', by: '' };
  }

  function blankKey(label) {
    return String(label).toLowerCase().replace(/\s+/g, ' ').replace(/[.:]+$/, '').trim();
  }

  // Splits text into parts: { kind: 'text' | 'filled' | 'blank', text }. Blanks are [like this] (no line break inside).
  // Two blanks are worked out from the answer's own lines: the certification line (the "- Cloud roles: ..." line that matches the role type)
  // and the role ending (the sentence after "Role ending ...:"). If a line cannot be found, the blank simply stays visible.
  function fillParts(text, interview, depth) {
    const itv = cleanInterview(interview);
    const src = typeof text === 'string' ? text : '';
    const level = depth || 0;
    const parts = [];
    const push = (kind, t) => {
      if (!t) return;
      const last = parts[parts.length - 1];
      if (last && last.kind === kind && kind === 'text') last.text += t; else parts.push({ kind, text: t });
    };
    const lineAfter = (re) => { const m = re.exec(src); return m ? m[1].trim() : ''; };
    const offer = pickedOffer(itv);
    let last = 0;
    const re = /\[([^\[\]\n]{1,80})\]/g;
    let m;
    while ((m = re.exec(src)) !== null) {
      push('text', src.slice(last, m.index));
      last = m.index + m[0].length;
      const field = BLANK_FIELDS[blankKey(m[1])];
      let value = '';
      let nested = null;
      if (field === 'offerCompany') value = offer.company;
      else if (field === 'offerBy') value = offer.by;
      else if (field === 'certLine') {
        const rt = ROLE_TYPES.find((r) => r.id === itv.roleType);
        if (rt && rt.menu) value = lineAfter(new RegExp('^[ \\t]*[-*][ \\t]*' + rt.menu + '[ \\t]*:[ \\t]*(.+)$', 'im'));
      } else if (field === 'roleEnding') {
        if (level < 1) {
          const sentence = lineAfter(/^[ \t]*Role ending[^:\n]*:[ \t]*(.+)$/im);
          if (sentence) nested = fillParts(sentence, itv, level + 1);
        }
      } else if (field) value = itv[field];
      if (nested) nested.forEach((p) => push(p.kind, p.text));
      else if (value) push('filled', value);
      else push('blank', m[0]);
    }
    push('text', src.slice(last));
    return parts;
  }

  // The same, as one plain string (blanks that are still empty keep their brackets).
  function fillText(text, interview) {
    return fillParts(text, interview).map((p) => p.text).join('');
  }

  // ---------- logged Claude practice sessions (optional) ----------
  function addSession(db, fields, now) {
    if (!isObj(fields) || !db.tracks[fields.trackId]) return { ok: false, errors: ['Pick a track for this session.'] };
    if (!nonEmpty(fields.feedback)) return { ok: false, errors: ['Paste the feedback first.'] };
    const s = { id: makeId('c', now), trackId: fields.trackId, attemptId: typeof fields.attemptId === 'string' ? fields.attemptId : null, feedback: fields.feedback.trim(), createdAt: now };
    db.sessions[s.id] = s;
    return { ok: true, session: s };
  }

  function deleteSession(db, id) { delete db.sessions[id]; }

  function sessionsForTrack(db, trackId) {
    return Object.values(db.sessions).filter((s) => s.trackId === trackId).sort((a, b) => b.createdAt - a.createdAt);
  }

  // ---------- backup ----------
  function makeBackup(db, now) {
    return { format: 'interview-backup', formatVersion: FORMAT_VERSION, appVersion: APP_VERSION, createdAt: new Date(now).toISOString(), data: clone(db) };
  }

  function validateBackup(b) {
    const errors = [];
    if (!isObj(b) || b.format !== 'interview-backup') pushErr(errors, '"format" must be "interview-backup".');
    if (isObj(b)) checkVersion(b, errors);
    if (!isObj(b) || !isObj(b.data) || !isObj(b.data.tracks) || !isObj(b.data.sets) || !isObj(b.data.attempts)) {
      pushErr(errors, 'The backup is missing its "data" (tracks, sets, attempts).');
    } else if (typeof b.data.dbVersion === 'number' && b.data.dbVersion > DB_VERSION) {
      pushErr(errors, 'This backup was made by a newer version of the app. Update the app.');
    }
    return { ok: errors.length === 0, errors };
  }

  // mode "merge": incoming items win on matching ids; "replace": library becomes the backup.
  function restoreBackup(db, backup, mode) {
    const v = validateBackup(backup);
    if (!v.ok) return { ok: false, errors: v.errors, db };
    const incoming = normalizeDb(backup.data);
    migrateDb(incoming);
    const out = mode === 'replace' ? createEmptyDb() : normalizeDb(clone(db));
    const warnings = [];
    Object.keys(incoming.tracks).forEach((id) => {
      const r = validateTrack(incoming.tracks[id]);
      if (r.ok) out.tracks[id] = clone(incoming.tracks[id]);
      else warnings.push('Skipped track "' + id + '": ' + r.errors[0]);
    });
    Object.keys(incoming.sets).forEach((k) => {
      const s = incoming.sets[k];
      const p = isObj(s) ? out.tracks[s.trackId] : null;
      const r = p ? validateQuestionSet(s, p) : { ok: false, errors: ['its track is missing'] };
      if (r.ok) out.sets[k] = clone(s);
      else warnings.push('Skipped set "' + k + '": ' + r.errors[0]);
    });
    Object.keys(incoming.attempts).forEach((id) => {
      const a = incoming.attempts[id];
      if (isObj(a) && Array.isArray(a.questions) && isObj(a.clock) && out.tracks[a.trackId]) out.attempts[id] = clone(a);
      else warnings.push('Skipped attempt "' + id + '".');
    });
    Object.keys(incoming.trackPrefs).forEach((id) => { if (out.tracks[id]) out.trackPrefs[id] = clone(incoming.trackPrefs[id]); });
    Object.keys(incoming.stories).forEach((id) => {
      const r = cleanStory(incoming.stories[id]);
      if (r.ok && r.story.id === id) out.stories[id] = r.story;
      else warnings.push('Skipped story "' + id + '".');
    });
    Object.keys(incoming.answers).forEach((id) => {
      const a = incoming.answers[id];
      if (isObj(a) && a.id === id && nonEmpty(a.title) && typeof a.text === 'string') {
        // hint lines: the backup's win; a backup made before they existed leaves the ones already here alone (merge)
        const have = mode === 'replace' ? null : out.answers[id];
        const start = cleanHintLine(a.start, START_MAX) || cleanHintLine(have && have.start, START_MAX);
        const hint = cleanHintLine(a.hint, HINT_MAX) || cleanHintLine(have && have.hint, HINT_MAX);
        out.answers[id] = { id, title: a.title.trim(), text: a.text, createdAt: typeof a.createdAt === 'number' ? a.createdAt : 0, updatedAt: typeof a.updatedAt === 'number' ? a.updatedAt : 0 };
        if (start) out.answers[id].start = start;
        if (hint) out.answers[id].hint = hint;
      }
      else warnings.push('Skipped prepared answer "' + id + '".');
    });
    // picks are the person's own choices: restore replaces them with the backup's, merge keeps yours and adds the backup's for questions you have no pick for
    Object.keys(incoming.picks).forEach((key) => { if (mode === 'replace' || !out.picks[key]) out.picks[key] = clone(incoming.picks[key]); });
    // kept cards are the person's own choices too: restore replaces them with the backup's, merge keeps yours and adds the backup's
    if (mode === 'replace') { out.rotation = clone(incoming.rotation); out.rotationGone = clone(incoming.rotationGone); out.study = clone(incoming.study); }
    else { mergeRotation(out, incoming.rotation, incoming.rotationGone); mergeStudy(out, incoming.study); }
    Object.keys(incoming.sessions).forEach((id) => {
      const s = incoming.sessions[id];
      if (isObj(s) && s.id === id && nonEmpty(s.feedback) && out.tracks[s.trackId]) out.sessions[id] = clone(s);
      else warnings.push('Skipped logged session "' + id + '".');
    });
    out.seeded = true;
    out.seedLevel = mode === 'replace' ? (incoming.seedLevel || 0) : Math.min(out.seedLevel || 0, incoming.seedLevel || 0);
    out.dbVersion = DB_VERSION;
    out.prefs = Object.assign(out.prefs, incoming.prefs);
    // "This interview": a restore replaces it with the backup's; a merge keeps yours and only fills what you left empty.
    const inc = cleanInterview(incoming.interview);
    if (mode === 'replace') out.interview = inc;
    else {
      const cur = cleanInterview(out.interview);
      INTERVIEW_FIELDS.concat(['roleType']).forEach((k) => { if (!cur[k]) cur[k] = inc[k]; });
      if (!cur.offers.some((o) => o.company || o.by)) { cur.offers = inc.offers; cur.offerPick = inc.offerPick; }
      out.interview = cur;
    }
    // Overview videos (1.7.0): a restore replaces the list and the progress with the backup's; a merge only adds (see mergeVideos).
    out.videos = mode === 'replace' ? cleanVideos(incoming.videos) : mergeVideos(out.videos, incoming.videos);
    pruneStoryPicks(out);
    pruneRotation(out);
    migrateDb(out);
    return { ok: true, db: out, warnings };
  }

  // ---------- storage text <-> db ----------
  // Returns { db, corrupt, tooNew, migrated }. A file from a newer app is never loaded or overwritten.
  function parseDbText(text) {
    if (text == null || text === '') return { db: createEmptyDb(), corrupt: false, tooNew: false, migrated: false };
    let raw;
    try {
      raw = JSON.parse(text);
    } catch (e) {
      return { db: createEmptyDb(), corrupt: true, tooNew: false, migrated: false };
    }
    if (!isObj(raw)) return { db: createEmptyDb(), corrupt: true, tooNew: false, migrated: false };
    if (typeof raw.dbVersion === 'number' && raw.dbVersion > DB_VERSION) return { db: createEmptyDb(), corrupt: false, tooNew: true, migrated: false };
    const db = normalizeDb(raw);
    const migrated = migrateDb(db);
    return { db, corrupt: false, tooNew: false, migrated };
  }

  function serializeDb(db) {
    return JSON.stringify(db);
  }

  // ---------- history and trends ----------
  const finishedOf = (db, trackId) => attemptsForTrack(db, trackId).filter((a) => a.status === 'finished');

  // filter: { setId: 'all'|<set id> }. Only normal attempts (full set runs). Retakes, quick runs, topic runs, "keep missing" runs
  // and mock interviews are left out so they do not inflate the trend.
  function historyStats(db, trackId, filter) {
    const track = db.tracks[trackId];
    const f = Object.assign({ setId: 'all' }, filter || {});
    const attempts = finishedOf(db, trackId)
      .filter((a) => (a.kind || (a.retakeOf ? 'retake' : 'normal')) === 'normal')
      .filter((a) => f.setId === 'all' || a.setId === f.setId)
      .reverse(); // oldest first
    const points = attempts.map((a) => {
      const s = summarize(a, track);
      return { id: a.id, startedAt: a.startedAt, mode: a.mode, setId: a.setId, setTitle: a.setTitle, percent: s.percent, partly: s.partlyCount, correct: s.correctCount, total: s.total, timeUsedMs: s.timeUsedMs, pausedMs: s.pausedMs, perArea: s.perArea, perTopic: s.perTopic };
    });
    const areas = track.areas.map((d) => ({
      id: d.id, name: d.name,
      series: points.map((pt) => { const x = pt.perArea.find((y) => y.id === d.id); return x && x.total ? x.percent : null; })
    }));
    const topicMap = {};
    points.forEach((pt) => pt.perTopic.forEach((t) => {
      topicMap[t.topic] = topicMap[t.topic] || { topic: t.topic, total: 0, correct: 0 };
      topicMap[t.topic].total += t.total;
      topicMap[t.topic].correct += t.correct;
    }));
    const topics = Object.values(topicMap).map((t) => ({ topic: t.topic, total: t.total, correct: t.correct, percent: t.total ? (t.correct / t.total) * 100 : null }))
      .sort((a, b) => a.percent - b.percent || b.total - a.total || a.topic.localeCompare(b.topic));
    const n = points.length;
    const sum = (arr) => arr.reduce((x, y) => x + y, 0);
    return {
      points, areas, topics,
      count: n,
      averagePercent: n ? sum(points.map((x) => x.percent)) / n : null,
      bestPercent: n ? Math.max.apply(null, points.map((x) => x.percent)) : null,
      latestPercent: n ? points[n - 1].percent : null,
      averageTimeMs: n ? sum(points.map((x) => x.timeUsedMs)) / n : null
    };
  }

  // Finished mock interviews, newest first, with a note when feedback from Claude was logged for them.
  function mockHistory(db, trackId) {
    const track = db.tracks[trackId];
    if (!track) return [];
    return finishedOf(db, trackId).filter((a) => a.kind === 'mock').map((a) => {
      const peer = isPeerAttempt(a);
      const s = summarize(peer ? peerViewAttempt(a) : a, track);
      return { id: a.id, startedAt: a.startedAt, total: s.total, correct: s.correctCount, partly: s.partlyCount, percent: s.percent, timeUsedMs: peer && peerData(a).roundMs != null ? peerData(a).roundMs : s.timeUsedMs, timedOut: !!a.timedOut,
        peer, basis: peer ? peerBasis(a) : null, hasFeedback: Object.values(db.sessions).some((x) => x.attemptId === a.id) };
    });
  }

  // Questions missed (wrong, rated partly or missed, or unanswered) in at least `minMisses` of the last `window` times they were asked.
  // Tracks whose cards a track's history covers: a role track covers itself and every shared track (general questions);
  // a shared track covers only itself.
  function scopeTrackIds(db, trackId) {
    const t = db.tracks[trackId];
    if (!t || t.shared) return [trackId];
    return [trackId].concat(Object.keys(db.tracks).filter((id) => id !== trackId && db.tracks[id].shared).sort());
  }

  function keepMissing(db, trackId, opts) {
    const o = Object.assign({ window: 3, minMisses: 2 }, opts || {});
    const track = db.tracks[trackId];
    const scope = scopeTrackIds(db, trackId);
    const seen = {};
    Object.values(db.attempts).filter((a) => a.status === 'finished').sort((a, b) => b.startedAt - a.startedAt).forEach((a) => { // newest first
      a.questions.forEach((q) => {
        const eff = cardTrackId(a, q);
        if (scope.indexOf(eff) < 0) return;
        if ((isObj(a.peer) || isObj(a.voice)) && !(a.answers[q.id] && a.answers[q.id].length)) return; // a run with a person or a voice run: a card the person did not rate is unrated, not missed
        const key = questionKey(a, q);
        const base = q.origin || { setId: a.setId, qid: q.id };
        const rec = (seen[key] = seen[key] || { key, question: q, origin: { trackId: eff, setId: base.setId, qid: base.qid }, outcomes: [], lastMissedAt: 0 });
        if (rec.outcomes.length >= o.window) return;
        const missed = !gradeQuestion(q, a.answers[q.id]).correct;
        rec.outcomes.push(missed);
        if (missed && !rec.lastMissedAt) rec.lastMissedAt = a.finishedAt || a.startedAt;
      });
    });
    return Object.values(seen)
      .map((r) => ({ key: r.key, question: r.question, origin: r.origin, misses: r.outcomes.filter(Boolean).length, seen: r.outcomes.length, lastMissedAt: r.lastMissedAt, area: r.question.area, topic: r.question.topic || '' }))
      .filter((r) => r.misses >= o.minMisses && !!track)
      .sort((a, b) => b.misses - a.misses || b.lastMissedAt - a.lastMissedAt);
  }

  // 1.4.0: a practice set made from the copies of cards kept in past runs ("Cards I keep missing", "Practice the cards I missed or got partly") holds each card as it was when that run
  // started, which may be from before the written nudges. This returns the set with each such card given the library's nudge, when the library still has
  // the card (same set, same id) with the same question text. It never changes the set it is given or the stored run, and returns the same set when nothing is added.
  function withNudges(db, trackId, set) {
    if (!db || !set || !Array.isArray(set.questions)) return set;
    let changed = false;
    const questions = set.questions.map((q) => {
      if (!isObj(q) || q.nudge !== undefined || kindOf(q) === 'mc') return q;
      const o = isObj(q.origin) ? q.origin : { trackId, setId: set.id, qid: q.id };
      const card = findQuestion(db, o.trackId, o.setId, o.qid);
      if (!card || typeof card.nudge !== 'string' || !card.nudge || card.text !== q.text) return q;
      changed = true;
      return Object.assign({}, q, { nudge: card.nudge });
    });
    return changed ? Object.assign({}, set, { questions }) : set;
  }

  // A synthetic set holding copies of the given keepMissing entries (ids are renumbered; origin keeps history keys).
  function buildKeepMissingSet(list) {
    return {
      id: 'keep-missing',
      title: 'Cards I keep missing',
      questions: list.map((r, i) => Object.assign(clone(r.question), { id: 'km' + (i + 1), origin: r.origin, fp: r.question.fp || fingerprint(r.question) }))
    };
  }

  // ---------- keep in rotation ----------
  // db.rotation: { "trackId::setId::qid::fingerprint": { addedAt, gots } }. The same key a card has in history (questionKey), so an edited card
  // starts fresh. gots = Got-its in a row since the card was added (or since it was last rated partly or missed).
  // A kept card is the person's own choice; it is separate from the rating, from flags and from "Cards I keep missing".
  const ROTATION_AUTO_CHOICES = [0, 2, 3, 4, 5]; // 0 = never remove automatically

  function cleanRotation(raw) {
    const out = {};
    if (!isObj(raw)) return out;
    Object.keys(raw).forEach((k) => {
      const e = raw[k];
      if (k.split('::').length !== 4 || !isObj(e)) return;
      out[k] = { addedAt: typeof e.addedAt === 'number' && isFinite(e.addedAt) ? e.addedAt : 0, gots: Number.isInteger(e.gots) && e.gots > 0 ? e.gots : 0 };
    });
    return out;
  }

  // The current card for a rotation key, or null when its set or card is gone or the card was edited since.
  function rotationCard(db, key) {
    const parts = String(key).split('::');
    if (parts.length !== 4) return null;
    const q = findQuestion(db, parts[0], parts[1], parts[2]);
    return q && fingerprint(q) === parts[3] ? q : null;
  }

  // Removes entries whose card no longer exists (deleted set, edited card). Returns how many were removed.
  function pruneRotation(db) {
    if (!db || !isObj(db.rotation)) return 0;
    let n = 0;
    Object.keys(db.rotation).forEach((key) => { if (!rotationCard(db, key)) { delete db.rotation[key]; n += 1; } });
    return n;
  }

  function isKept(db, attempt, q) {
    return !!(db.rotation && db.rotation[questionKey(attempt, q)]);
  }

  // Adds the card to rotation, or takes it out. Returns true when it is now kept, false when it is not, null when it cannot be kept
  // (the card is no longer in your library, or was edited). Works in an attempt and on the results screen.
  function toggleKept(db, attempt, q, now) {
    if (!isObj(db.rotation)) db.rotation = {};
    const key = questionKey(attempt, q);
    const at = typeof now === 'number' ? now : Date.now();
    if (db.rotation[key]) { delete db.rotation[key]; noteGone(db, key, at); return false; }
    if (!rotationCard(db, key)) return null;
    db.rotation[key] = { addedAt: at, gots: 0 };
    return true;
  }

  function removeKept(db, key, now) {
    if (!db.rotation || !db.rotation[key]) return false;
    delete db.rotation[key];
    noteGone(db, key, typeof now === 'number' ? now : Date.now());
    return true;
  }

  // Removal records: { key: removedAt }. They let a removal travel in a sync file or a merged backup, so a card you took out on one device does not come
  // back from the other device's older copy. A card is kept after a merge only if it was added after its newest removal.
  const GONE_MAX = 500;
  function noteGone(db, key, at) {
    if (!isObj(db.rotationGone)) db.rotationGone = {};
    if (!(db.rotationGone[key] >= at)) db.rotationGone[key] = at;
    const keys = Object.keys(db.rotationGone);
    if (keys.length > GONE_MAX) keys.sort((a, b) => db.rotationGone[b] - db.rotationGone[a]).slice(GONE_MAX).forEach((k) => { delete db.rotationGone[k]; });
  }

  function cleanGone(raw) {
    const out = {};
    if (!isObj(raw)) return out;
    Object.keys(raw).forEach((k) => { if (k.split('::').length === 4 && typeof raw[k] === 'number' && isFinite(raw[k])) out[k] = raw[k]; });
    Object.keys(out).sort((a, b) => out[b] - out[a]).slice(GONE_MAX).forEach((k) => { delete out[k]; });
    return out;
  }

  // Merges another copy's kept cards and removal records into out (used by sync files and by Restore > Merge). Same card kept twice: the later
  // keep wins (same keep on both devices: the larger Got-it count). Removal records: the later one wins. Kept only if added after its removal.
  function mergeRotation(out, inRot, inGone) {
    if (!isObj(out.rotation)) out.rotation = {};
    if (!isObj(out.rotationGone)) out.rotationGone = {};
    const rot = isObj(inRot) ? inRot : {};
    Object.keys(isObj(inGone) ? inGone : {}).forEach((k) => { if (!(out.rotationGone[k] >= inGone[k])) out.rotationGone[k] = inGone[k]; });
    const keys = {};
    Object.keys(out.rotation).concat(Object.keys(rot)).forEach((k) => { keys[k] = true; });
    Object.keys(keys).forEach((k) => {
      const a = out.rotation[k], b = rot[k];
      let e = a || b;
      if (a && b) e = b.addedAt > a.addedAt ? b : a.addedAt > b.addedAt ? a : { addedAt: a.addedAt, gots: Math.max(a.gots, b.gots) };
      const gone = out.rotationGone[k];
      if (typeof gone === 'number' && e.addedAt <= gone) delete out.rotation[k];
      else out.rotation[k] = { addedAt: e.addedAt, gots: e.gots };
    });
    Object.keys(out.rotationGone).sort((x, y) => out.rotationGone[y] - out.rotationGone[x]).slice(GONE_MAX).forEach((k) => { delete out.rotationGone[k]; });
    return out;
  }

  // Kept cards a track covers (a role track covers itself plus shared tracks), fewest Got-its in a row first, then newest first.
  function keptCards(db, trackId) {
    const scope = scopeTrackIds(db, trackId);
    const out = [];
    Object.keys(db.rotation || {}).forEach((key) => {
      const q = rotationCard(db, key);
      const parts = key.split('::');
      if (!q || scope.indexOf(parts[0]) < 0) return;
      const e = db.rotation[key];
      out.push({ key, question: q, origin: { trackId: parts[0], setId: parts[1], qid: parts[2] }, addedAt: e.addedAt, gots: e.gots, area: q.area, topic: q.topic || '' });
    });
    return out.sort((a, b) => a.gots - b.gots || b.addedAt - a.addedAt);
  }

  // A synthetic set of copies of the given keptCards entries (ids renumbered; origin keeps the history keys).
  function buildRotationSet(list) {
    return {
      id: 'rotation',
      title: 'Cards I\'m keeping',
      questions: list.map((r, i) => Object.assign(clone(r.question), { id: 'kr' + (i + 1), origin: r.origin, fp: fingerprint(r.question) }))
    };
  }

  // Called once when an attempt is finished. For each kept card in it: a Got it adds one to the count, partly or missed starts the count over,
  // unanswered changes nothing. A card reaching the track's "remove after" number leaves rotation. Stores what left on the attempt (rotationOut).
  function recordRotation(db, attempt) {
    if (!attempt || attempt.status !== 'finished' || attempt.rotationDone) return [];
    attempt.rotationDone = true;
    attempt.rotationOut = [];
    if (!isObj(db.rotation) || !Object.keys(db.rotation).length) return [];
    attempt.questions.forEach((q) => {
      const key = questionKey(attempt, q);
      const e = db.rotation[key];
      if (!e) return;
      const o = gradeQuestion(q, attempt.answers[q.id]).outcome;
      if (o === 'got') e.gots += 1;
      else if (o === 'partly' || o === 'missed') e.gots = 0;
      else return;
      const after = Number(getTrackPrefs(db, cardTrackId(attempt, q)).rotationAutoRemove);
      if (after > 0 && e.gots >= after) {
        delete db.rotation[key];
        noteGone(db, key, attempt.finishedAt || Date.now());
        attempt.rotationOut.push({ key, text: String(q.text || '').slice(0, 160) });
      }
    });
    return attempt.rotationOut;
  }

  // ---------- study time (1.3.8) ----------
  // db.study.log: { 'YYYY-MM-DD' (local date): { <deviceId>: { ms, at } } }. One entry per device per day, so merging two copies never counts the
  // same time twice; the entry with the later `at` wins (so removing a day also travels). The running timer itself is NOT in the library (it is
  // per install, in the app's settings); only finished minutes are written here.
  const DAY_MS = 86400000;
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  function cleanStudy(raw) {
    const out = { log: {} };
    const log = isObj(raw) && isObj(raw.log) ? raw.log : {};
    Object.keys(log).forEach((d) => {
      if (!DATE_RE.test(d) || !isObj(log[d])) return;
      Object.keys(log[d]).forEach((dev) => {
        const e = log[d][dev];
        if (!dev || dev.length > 40 || !isObj(e) || typeof e.ms !== 'number' || !isFinite(e.ms)) return;
        if (!out.log[d]) out.log[d] = {};
        out.log[d][dev] = { ms: Math.max(0, Math.min(DAY_MS, Math.round(e.ms))), at: typeof e.at === 'number' && isFinite(e.at) ? e.at : 0 };
      });
    });
    return out;
  }

  function dateKey(ms) {
    const d = new Date(ms);
    const p = (n) => (n < 10 ? '0' : '') + n;
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function nextLocalMidnight(ms) { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime(); }

  // Adds the span [from, to] (ms) to this device's log, split at local midnights. Returns the ms added.
  function addStudySpan(db, deviceId, from, to, now) {
    if (!isObj(db.study) || !isObj(db.study.log)) db.study = { log: {} };
    let added = 0, t = from;
    while (t < to) {
      const end = Math.min(to, nextLocalMidnight(t));
      const k = dateKey(t);
      if (!db.study.log[k]) db.study.log[k] = {};
      const e = db.study.log[k][deviceId] || { ms: 0, at: 0 };
      const room = Math.max(0, DAY_MS - e.ms);
      const add = Math.min(end - t, room);
      db.study.log[k][deviceId] = { ms: e.ms + add, at: typeof now === 'number' ? now : to };
      added += add;
      t = end;
    }
    return added;
  }

  function dayMs(db, date) {
    const d = db.study && db.study.log && db.study.log[date];
    return d ? Object.keys(d).reduce((n, dev) => n + d[dev].ms, 0) : 0;
  }

  // Study time for the Home card: today, the last 7 days (today and the 6 before), the total, and the days that have time, newest first.
  function studyTotals(db, now) {
    const log = (db.study && db.study.log) || {};
    const today = dateKey(now);
    // walk local days (a day can be 23 or 25 hours around daylight saving time)
    let probe = new Date(now); const wk = {};
    for (let i = 0; i < 7; i++) { wk[dateKey(probe.getTime())] = true; probe = new Date(probe.getFullYear(), probe.getMonth(), probe.getDate() - 1, 12); }
    let total = 0, last7 = 0;
    const days = [];
    Object.keys(log).sort().reverse().forEach((d) => {
      const ms = dayMs(db, d);
      if (ms <= 0) return;
      total += ms;
      if (wk[d]) last7 += ms;
      days.push({ date: d, ms });
    });
    return { today: dayMs(db, today), last7, total, days };
  }

  // Removes a whole day (every device's entry for it is set to 0, newer than before, so the removal also travels in a sync file).
  function removeStudyDay(db, date, now) {
    const d = db.study && db.study.log && db.study.log[date];
    if (!d) return false;
    Object.keys(d).forEach((dev) => { d[dev] = { ms: 0, at: typeof now === 'number' ? now : Date.now() }; });
    return true;
  }

  function mergeStudy(out, inStudy) {
    if (!isObj(out.study) || !isObj(out.study.log)) out.study = { log: {} };
    const inc = cleanStudy(inStudy).log;
    Object.keys(inc).forEach((d) => {
      Object.keys(inc[d]).forEach((dev) => {
        if (!out.study.log[d]) out.study.log[d] = {};
        const a = out.study.log[d][dev], b = inc[d][dev];
        if (!a || b.at > a.at || (b.at === a.at && b.ms > a.ms)) out.study.log[d][dev] = { ms: b.ms, at: b.at };
      });
    });
    return out;
  }

  // ---------- the study timer: a plain state object, saved per install (not in the library) ----------
  // status: 'stopped' | 'running' | 'paused'; reason (when paused): 'manual' | 'run' | 'idle'.
  // accMs: time counted this session. lastActivity: the last tap or key (or start/resume). Time between two activities counts only when the gap
  // is within the idle limit (idleMs; 0 = no limit); the time since lastActivity is shown while it runs but is only counted when the next activity
  // proves the person was there. spans: counted time not yet written to the library (written by timerCommit).
  const IDLE_CHOICES = [0, 5, 10, 15, 30]; // minutes; 0 = Off
  function timerNew() { return { status: 'stopped', reason: null, accMs: 0, lastActivity: 0, spans: [] }; }

  function timerCredit(t, from, to) {
    if (!(to > from)) return;
    t.accMs += to - from;
    const last = t.spans[t.spans.length - 1];
    if (last && last[1] === from) last[1] = to; else t.spans.push([from, to]);
  }

  // Something happened (a tap, a key, the page being hidden, or an explicit action). Returns true if the timer was running and is still running.
  function timerTouch(t, now, idleMs) {
    if (t.status !== 'running') return false;
    const gap = now - t.lastActivity;
    if (idleMs > 0 && gap > idleMs) { t.status = 'paused'; t.reason = 'idle'; return false; }
    timerCredit(t, t.lastActivity, now);
    t.lastActivity = now;
    return true;
  }

  // Called about once a second and when the app comes back: pauses (without counting the away time) once the idle limit has passed.
  function timerTick(t, now, idleMs) {
    if (t.status === 'running' && idleMs > 0 && now - t.lastActivity > idleMs) { t.status = 'paused'; t.reason = 'idle'; }
    return t;
  }

  function timerStart(t, now) {
    if (t.status === 'running') return t;
    if (t.status === 'stopped') { t.accMs = 0; t.spans = []; }
    t.status = 'running'; t.reason = null; t.lastActivity = now;
    return t;
  }

  function timerPause(t, now, idleMs, reason) {
    if (t.status !== 'running') return false;
    if (timerTouch(t, now, idleMs)) { t.status = 'paused'; t.reason = reason || 'manual'; }
    return true;
  }

  function timerResume(t, now) {
    if (t.status !== 'paused') return false;
    t.status = 'running'; t.reason = null; t.lastActivity = now;
    return true;
  }

  // The run's own Pause: pauses a running timer (reason 'run'). Resuming the run resumes the timer only if the run paused it.
  function timerRunPaused(t, now, idleMs) { return timerPause(t, now, idleMs, 'run'); }
  function timerRunResumed(t, now) { return t.status === 'paused' && t.reason === 'run' ? timerResume(t, now) : false; }

  function timerStop(t, now, idleMs) {
    timerTouch(t, now, idleMs);
    t.status = 'stopped'; t.reason = null;
    return t;
  }

  // Time to show: what is counted plus, while it runs, the time since the last activity (up to the idle limit).
  function timerElapsed(t, now, idleMs) {
    if (t.status !== 'running') return t.accMs;
    let extra = Math.max(0, now - t.lastActivity);
    if (idleMs > 0) extra = Math.min(extra, idleMs);
    return t.accMs + extra;
  }

  // Writes the counted time that is not in the library yet. Returns the ms written.
  function timerCommit(t, db, deviceId, now) {
    let n = 0;
    t.spans.forEach((s) => { n += addStudySpan(db, deviceId, s[0], s[1], now); });
    t.spans = [];
    return n;
  }

  function cleanTimer(raw) {
    const t = timerNew();
    if (!isObj(raw)) return t;
    if (raw.status === 'running' || raw.status === 'paused') t.status = raw.status;
    if (t.status === 'paused') t.reason = raw.reason === 'run' || raw.reason === 'idle' ? raw.reason : 'manual';
    t.accMs = typeof raw.accMs === 'number' && isFinite(raw.accMs) && raw.accMs > 0 ? raw.accMs : 0;
    t.lastActivity = typeof raw.lastActivity === 'number' && isFinite(raw.lastActivity) ? raw.lastActivity : 0;
    if (Array.isArray(raw.spans)) raw.spans.forEach((s) => { if (Array.isArray(s) && s.length === 2 && isFinite(s[0]) && isFinite(s[1]) && s[1] > s[0]) t.spans.push([s[0], s[1]]); });
    if (t.status !== 'stopped' && !t.lastActivity) { t.status = 'stopped'; t.reason = null; }
    return t;
  }

  // ---------- the timer controller: keeps the timer's state, saves it per install, writes counted time to the library ----------
  // env: { now(), db() (the current library), saveSoon(), get(key), set(key, value), deviceId(), onChange() }. No screen code here.
  function formatClock(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const p = (n) => (n < 10 ? '0' : '') + n;
    return Math.floor(s / 3600) + ':' + p(Math.floor((s % 3600) / 60)) + ':' + p(s % 60);
  }
  function formatStudyTime(ms) {
    const m = Math.round(Math.max(0, ms) / 60000);
    if (m < 1) return ms >= 1000 ? 'under 1 min' : '0 min';
    return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60 < 10 ? '0' : '') + (m % 60) + ' min';
  }

  function createStudyController(env) {
    let t = cleanTimer(env.get('studyTimer'));
    let lastPersist = 0, lastCommit = env.now();
    const idleMin = () => { const m = Number(env.get('studyIdleMin')); return IDLE_CHOICES.indexOf(m) >= 0 && env.get('studyIdleMin') != null ? m : 10; };
    const idleMs = () => idleMin() * 60000;
    function persist(force) { const n = env.now(); if (force || n - lastPersist >= 3000) { env.set('studyTimer', clone(t)); lastPersist = n; } }
    function commit() {
      const n = env.now(), db = env.db();
      lastCommit = n;
      if (!db || !t.spans.length) return 0;
      const ms = timerCommit(t, db, env.deviceId(), n);
      if (ms > 0) env.saveSoon();
      return ms;
    }
    function changed(forcePersist) { persist(forcePersist !== false); if (env.onChange) env.onChange(); }
    function sinceStart() { // after a restart: pause if the idle limit passed while the app was closed; write time counted before the app closed
      timerTick(t, env.now(), idleMs());
      commit();
      persist(true);
    }
    sinceStart();
    const api = {
      timer: () => t,
      idleMin,
      setIdleMin(m) { env.set('studyIdleMin', IDLE_CHOICES.indexOf(Number(m)) >= 0 ? Number(m) : 10); changed(); },
      state() {
        const n = env.now(), db = env.db();
        const elapsedMs = timerElapsed(t, n, idleMs());
        const pendingMs = t.spans.reduce((a, s) => a + (s[1] - s[0]), 0) + (elapsedMs - t.accMs);
        return { status: t.status, reason: t.reason, elapsedMs, todayMs: (db ? dayMs(db, dateKey(n)) : 0) + pendingMs, idleMin: idleMin() };
      },
      start() { timerStart(t, env.now()); changed(); },
      pause() { timerPause(t, env.now(), idleMs(), 'manual'); commit(); changed(); },
      resume() { timerResume(t, env.now()); changed(); },
      stop() { timerStop(t, env.now(), idleMs()); commit(); changed(); },
      toggle() { if (t.status === 'running') api.pause(); else if (t.status === 'paused') api.resume(); else api.start(); },
      // a tap, a key press, or the page being hidden or shown
      touch() {
        if (t.status !== 'running') return;
        const n = env.now();
        if (!timerTouch(t, n, idleMs())) { commit(); changed(); return; }
        if (n - lastCommit >= 60000) commit();
        persist(false);
      },
      tick() {
        const n = env.now();
        const was = t.status;
        timerTick(t, n, idleMs());
        if (was === 'running' && t.status === 'paused') { commit(); persist(true); }
        else if (t.status === 'running' && n - lastCommit >= 60000) commit();
        if (env.onChange) env.onChange();
      },
      runPaused() { if (timerRunPaused(t, env.now(), idleMs())) { commit(); changed(); } },
      runResumed() { if (timerRunResumed(t, env.now())) changed(); },
      hidden() { api.touch(); commit(); persist(true); },
      flush() { commit(); persist(true); }
    };
    return api;
  }

  // ---------- Overview videos (1.7.0) ----------
  // A short list of other people's YouTube videos. The app keeps only each video's 11-character id (from the link), a title and a group, and the
  // person's own progress on it: watched, where they stopped, a short note. The videos themselves are never stored here: the phone plays them in
  // YouTube's own player, and Windows opens them on YouTube or plays the person's own saved copy from a folder on that computer.
  const VIDEO_TITLE_MAX = 200;
  const VIDEO_GROUP_MAX = 40;
  const VIDEO_NOTE_MAX = 500;
  const VIDEO_GROUPS_MAX = 20;
  const VIDEO_ITEMS_MAX = 500;
  const VIDEO_REMOVED_MAX = 500;
  const VIDEO_SECONDS_MAX = 100 * 3600 - 1;
  const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
  const VIDEO_PLAYLIST_RE = /^[A-Za-z0-9_-]{10,64}$/;
  const VIDEO_FILE_RE = /\.(mp4|m4v|webm|mov)$/i;
  const finiteNum = (n) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

  function emptyVideos() { return { items: {}, groups: [], state: {}, removed: [] }; }
  const cleanVideoTitle = (t) => (typeof t === 'string' ? t.replace(/\s+/g, ' ').trim().slice(0, VIDEO_TITLE_MAX) : '');
  const cleanVideoGroup = (g) => (typeof g === 'string' ? g.replace(/\s+/g, ' ').trim().slice(0, VIDEO_GROUP_MAX) : '');
  const videoGroupKey = (g) => String(g).trim().toLowerCase();

  // The 11-character id from a YouTube link: youtu.be/ID, youtube.com/watch?v=ID, /live/ID, /shorts/ID, /embed/ID. Any other site is refused.
  // Returns { ok, id } or { ok: false, error }.
  function parseVideoLink(text) {
    const bad = { ok: false, error: 'I could not find a YouTube video in that. Paste the link you get from YouTube (Share, then Copy link).' };
    let s = typeof text === 'string' ? text.trim() : '';
    if (!s) return { ok: false, error: 'Paste a YouTube link first.' };
    if (/\s/.test(s)) return { ok: false, error: 'That looks like more than one link. Paste just one YouTube link.' };
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s;
    let u;
    try { u = new URL(s); } catch (e) { return bad; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return bad;
    const host = u.hostname.toLowerCase().replace(/^(www|m)\./, '');
    let id = '';
    if (host === 'youtu.be') id = u.pathname.split('/').filter(Boolean)[0] || '';
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      const parts = u.pathname.split('/').filter(Boolean);
      if (parts[0] === 'watch') id = u.searchParams.get('v') || '';
      else if (['live', 'shorts', 'embed', 'v'].indexOf(parts[0]) >= 0) id = parts[1] || '';
    } else return { ok: false, error: 'Only YouTube links can be added (youtu.be or youtube.com).' };
    if (!VIDEO_ID_RE.test(id)) return bad;
    return { ok: true, id };
  }

  // "32:10" or "1:05:30" -> seconds. Blank means "no place" (0). Returns { ok, seconds } or { ok: false, error }.
  function parseVideoTime(text) {
    const s = typeof text === 'string' ? text.trim() : '';
    if (!s) return { ok: true, seconds: 0, blank: true };
    const bad = { ok: false, error: 'Type the time like 32:10 (minutes:seconds) or 1:05:30 (hours:minutes:seconds).' };
    const p = s.split(':');
    if (p.length < 2 || p.length > 3 || !p.every((x) => /^\d+$/.test(x))) return bad;
    const n = p.map(Number);
    let sec;
    if (p.length === 2) { if (p[0].length > 3 || p[1].length !== 2 || n[1] > 59) return bad; sec = n[0] * 60 + n[1]; }
    else { if (p[0].length > 2 || p[1].length !== 2 || p[2].length !== 2 || n[1] > 59 || n[2] > 59) return bad; sec = n[0] * 3600 + n[1] * 60 + n[2]; }
    if (sec > VIDEO_SECONDS_MAX) return bad;
    return { ok: true, seconds: sec };
  }
  function formatVideoTime(sec) {
    const t = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    return h > 0 ? h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') : m + ':' + String(s).padStart(2, '0');
  }

  function cleanVideoState(raw) {
    if (!isObj(raw)) return null;
    const out = { watched: raw.watched === true, stoppedAt: 0, note: '', updatedAt: finiteNum(raw.updatedAt) };
    const n = Number(raw.stoppedAt);
    if (Number.isFinite(n) && n > 0) out.stoppedAt = Math.min(Math.floor(n), VIDEO_SECONDS_MAX);
    if (typeof raw.note === 'string') out.note = raw.note.replace(/\r\n?/g, '\n').slice(0, VIDEO_NOTE_MAX);
    return out;
  }
  // Always returns a clean { items, groups, state, removed }: only valid ids, no state for a video that is not in the list, every group named once.
  function cleanVideos(raw) {
    const out = emptyVideos();
    if (!isObj(raw)) return out;
    if (isObj(raw.items)) {
      Object.keys(raw.items).forEach((id) => {
        const v = raw.items[id];
        if (!VIDEO_ID_RE.test(id) || !isObj(v) || v.id !== id || Object.keys(out.items).length >= VIDEO_ITEMS_MAX) return;
        const title = cleanVideoTitle(v.title), group = cleanVideoGroup(v.group);
        if (title && group) out.items[id] = { id, title, group, seq: Number.isInteger(v.seq) && v.seq >= 0 ? v.seq : 0, added: finiteNum(v.added) };
      });
    }
    const seen = new Set();
    const addGroup = (g) => { const name = cleanVideoGroup(g); const k = videoGroupKey(name); if (name && !seen.has(k) && out.groups.length < VIDEO_GROUPS_MAX) { seen.add(k); out.groups.push(name); } };
    (Array.isArray(raw.groups) ? raw.groups : []).forEach(addGroup);
    Object.keys(out.items).sort((a, b) => out.items[a].seq - out.items[b].seq || out.items[a].added - out.items[b].added).forEach((id) => {
      const k = videoGroupKey(out.items[id].group);
      if (seen.has(k)) { out.items[id].group = out.groups.find((g) => videoGroupKey(g) === k); } else { addGroup(out.items[id].group); if (!seen.has(k)) delete out.items[id]; }
    });
    if (isObj(raw.state)) {
      Object.keys(raw.state).forEach((id) => { const st = out.items[id] ? cleanVideoState(raw.state[id]) : null; if (st) out.state[id] = st; });
    }
    const gone = new Set();
    (Array.isArray(raw.removed) ? raw.removed : []).forEach((id) => { if (typeof id === 'string' && VIDEO_ID_RE.test(id) && !out.items[id] && !gone.has(id) && gone.size < VIDEO_REMOVED_MAX) { gone.add(id); out.removed.push(id); } });
    return out;
  }
  const nextVideoSeq = (v) => Object.keys(v.items).reduce((m, id) => Math.max(m, v.items[id].seq), 0) + 1;

  // fields: { link, title, group }. Returns { ok, id } or { ok: false, error }. A video that is already in the list is refused, whichever link form it came in.
  function videoAdd(db, fields, now) {
    const f = isObj(fields) ? fields : {};
    const v = db.videos;
    const link = parseVideoLink(f.link);
    if (!link.ok) return link;
    const id = link.id;
    if (v.items[id]) return { ok: false, error: 'That video is already in your list: "' + v.items[id].title + '".' };
    const title = cleanVideoTitle(f.title);
    if (!title) return { ok: false, error: 'Type the video\'s title (the app cannot look it up).' };
    let group = cleanVideoGroup(f.group);
    if (!group) return { ok: false, error: 'Choose a group, or type a new group name.' };
    const have = v.groups.find((g) => videoGroupKey(g) === videoGroupKey(group));
    if (have) group = have;
    else if (v.groups.length >= VIDEO_GROUPS_MAX) return { ok: false, error: 'There are already ' + VIDEO_GROUPS_MAX + ' groups. Pick one of them.' };
    if (Object.keys(v.items).length >= VIDEO_ITEMS_MAX) return { ok: false, error: 'The list is full (' + VIDEO_ITEMS_MAX + ' videos).' };
    if (!have) v.groups.push(group);
    v.items[id] = { id, title, group, seq: nextVideoSeq(v), added: typeof now === 'number' ? Math.floor(now) : Date.now() };
    v.removed = v.removed.filter((x) => x !== id); // adding a video again lifts its "removed" mark
    return { ok: true, id };
  }

  // Takes a video out of the list, with its progress and note. The id is remembered so a starter video that was removed does not come back with an update.
  function videoRemove(db, id) {
    const v = db.videos;
    const it = v.items[id];
    if (!it) return false;
    delete v.items[id];
    delete v.state[id];
    v.removed = v.removed.filter((x) => x !== id).concat(id).slice(-VIDEO_REMOVED_MAX);
    if (!Object.keys(v.items).some((x) => videoGroupKey(v.items[x].group) === videoGroupKey(it.group))) v.groups = v.groups.filter((g) => videoGroupKey(g) !== videoGroupKey(it.group));
    return true;
  }

  // patch: any of { watched (true/false), stoppedAt (whole seconds, 0 = none), note (text, at most 500 characters) }. Returns { ok, state }.
  function videoSetState(db, id, patch, now) {
    const v = db.videos;
    if (!v.items[id] || !isObj(patch)) return { ok: false };
    const cur = Object.assign({ watched: false, stoppedAt: 0, note: '', updatedAt: 0 }, v.state[id] || {});
    if ('watched' in patch) cur.watched = patch.watched === true;
    if ('stoppedAt' in patch) { const n = Number(patch.stoppedAt); cur.stoppedAt = Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), VIDEO_SECONDS_MAX) : 0; }
    if ('note' in patch) cur.note = typeof patch.note === 'string' ? patch.note.replace(/\r\n?/g, '\n').slice(0, VIDEO_NOTE_MAX) : '';
    cur.updatedAt = typeof now === 'number' ? Math.max(1, Math.floor(now)) : Date.now();
    v.state[id] = cur;
    return { ok: true, state: cur };
  }

  // The list as the screen shows it: [{ group, items: [{ id, title, group, watched, stoppedAt, note }] }], groups in order, empty groups left out.
  function videosList(db) {
    const v = db.videos;
    return v.groups.map((g) => ({
      group: g,
      items: Object.keys(v.items).map((id) => v.items[id]).filter((it) => videoGroupKey(it.group) === videoGroupKey(g))
        .sort((a, b) => a.seq - b.seq || a.added - b.added || (a.title < b.title ? -1 : 1))
        .map((it) => Object.assign({ watched: false, stoppedAt: 0, note: '' }, v.state[it.id] || {}, { id: it.id, title: it.title, group: it.group }))
    })).filter((x) => x.items.length);
  }
  function videoCounts(db) {
    const ids = Object.keys(db.videos.items);
    return { total: ids.length, watched: ids.filter((id) => db.videos.state[id] && db.videos.state[id].watched).length };
  }

  // The starter images (1.12.0; seed.images: { items: [{ id, track, caption, file, w, h, thumb, tw, th }] }): pictures built into the app, shown in an "Images" section on the page of the
  // track named in `track`. They are static starter content, not part of the library file (nothing to migrate, back up or sync). Files are in the images folder next to the page.
  const IMAGE_FILE_RE = /^[a-z0-9][a-z0-9-]*\.(png|jpg|webp)$/;
  const IMAGE_MAX_PER_TRACK = 12;
  const IMAGE_CAPTION_MIN = 3;
  const IMAGE_CAPTION_MAX = 140;
  const IMAGE_SIDE_MAX = 4000;
  // One item is usable when every field below is right; the list check returns every problem in plain words (tests and the build tool use it).
  function imageProblems(it, label) {
    const errs = [];
    if (!isObj(it)) return [label + ': must be an object.'];
    if (!isId(it.id)) errs.push(label + ': "id" is required (letters, numbers, dots, dashes, underscores).');
    if (!nonEmpty(it.track)) errs.push(label + ': "track" is required.');
    if (typeof it.caption !== 'string' || it.caption.trim().length < IMAGE_CAPTION_MIN || it.caption.length > IMAGE_CAPTION_MAX) errs.push(label + ': "caption" must be ' + IMAGE_CAPTION_MIN + ' to ' + IMAGE_CAPTION_MAX + ' characters.');
    else if (/[\r\n]/.test(it.caption)) errs.push(label + ': "caption" must be one line.');
    if (typeof it.file !== 'string' || !IMAGE_FILE_RE.test(it.file)) errs.push(label + ': "file" must be a lower-case file name ending in .png, .jpg or .webp.');
    if (typeof it.thumb !== 'string' || !IMAGE_FILE_RE.test(it.thumb)) errs.push(label + ': "thumb" must be a lower-case file name ending in .png, .jpg or .webp.');
    ['w', 'h', 'tw', 'th'].forEach((k) => { if (!Number.isInteger(it[k]) || it[k] < 1 || it[k] > IMAGE_SIDE_MAX) errs.push(label + ': "' + k + '" must be a whole number from 1 to ' + IMAGE_SIDE_MAX + '.'); });
    return errs;
  }
  function validateImages(list, trackIds) {
    const errors = [];
    const items = isObj(list) ? list.items : null;
    if (!Array.isArray(items)) return { ok: false, errors: ['"items" must be a list of images.'] };
    const seen = {};
    const perTrack = {};
    items.forEach((it, i) => {
      const label = 'Image ' + (i + 1) + (isObj(it) && it.id ? ' (' + it.id + ')' : '');
      imageProblems(it, label).forEach((m) => errors.push(m));
      if (!isObj(it)) return;
      if (isId(it.id)) { if (seen[it.id]) errors.push(label + ': duplicate id.'); seen[it.id] = true; }
      if (Array.isArray(trackIds) && nonEmpty(it.track) && trackIds.indexOf(it.track) < 0) errors.push(label + ': the track "' + it.track + '" does not exist.');
      if (nonEmpty(it.track)) perTrack[it.track] = (perTrack[it.track] || 0) + 1;
    });
    Object.keys(perTrack).forEach((t) => { if (perTrack[t] > IMAGE_MAX_PER_TRACK) errors.push('The track "' + t + '" has ' + perTrack[t] + ' images (at most ' + IMAGE_MAX_PER_TRACK + ').'); });
    return { ok: errors.length === 0, errors };
  }
  // The images of one track, in list order. An item that fails its check is skipped, so one bad entry can never break the track page.
  function imagesFor(seedImages, trackId) {
    const items = isObj(seedImages) && Array.isArray(seedImages.items) ? seedImages.items : [];
    return items.filter((it, i) => isObj(it) && it.track === trackId && imageProblems(it, 'Image ' + (i + 1)).length === 0).slice(0, IMAGE_MAX_PER_TRACK).map((it) => clone(it));
  }
  // 1.13.0: the Images page. The pictures of every track that is in the library, grouped by track in the order of the Home page (General first, job positions last).
  // A track the person removed is not listed (its pictures are not reachable from a track page either). Returns [{ trackId, name, items }], only tracks that have pictures.
  function imagesByTrack(seedImages, db) {
    const out = [];
    if (!db || !isObj(db.tracks)) return out;
    homeTrackOrder(db).forEach((id) => {
      const items = imagesFor(seedImages, id);
      if (items.length) out.push({ trackId: id, name: (db.tracks[id] && db.tracks[id].name) || id, items });
    });
    return out;
  }
  // The number the Home card shows: the pictures the page shows (a picture that is listed under two tracks counts twice, as it shows twice).
  function imageCount(groups) {
    return Array.isArray(groups) ? groups.reduce((n, g) => n + (g && Array.isArray(g.items) ? g.items.length : 0), 0) : 0;
  }

  // The starter videos (seed.videos: { playlist, groups, items: [{ id, title, group, since }] }). Added only when missing and not removed by the person.
  // A new library gets them all; an older library only the ones marked `since: N` with N above its seed level. Returns the titles added.
  function applySeedVideos(db, seedVideos, opts) {
    const added = [];
    if (!isObj(seedVideos) || !Array.isArray(seedVideos.items)) return added;
    const v = db.videos;
    const level = opts && typeof opts.level === 'number' ? opts.level : null;
    const due = (x) => level === null || (typeof x.since === 'number' && x.since > level);
    const groupsBefore = v.groups.slice();
    const sameGroup = (a, b) => videoGroupKey(a) === videoGroupKey(b);
    seedVideos.items.forEach((x) => {
      if (!isObj(x) || !due(x) || !VIDEO_ID_RE.test(x.id) || v.items[x.id] || v.removed.indexOf(x.id) >= 0) return;
      const title = cleanVideoTitle(x.title);
      const name = cleanVideoGroup(x.group);
      if (!title || !name || Object.keys(v.items).length >= VIDEO_ITEMS_MAX) return;
      let group = v.groups.find((g) => sameGroup(g, name));
      if (!group) { if (v.groups.length >= VIDEO_GROUPS_MAX) return; v.groups.push(name); group = name; }
      v.items[x.id] = { id: x.id, title, group, seq: nextVideoSeq(v), added: 0 };
      added.push(title);
    });
    // groups that are new here go after the person's own, in the starter's order
    const order = (Array.isArray(seedVideos.groups) ? seedVideos.groups : []).map(videoGroupKey);
    const rank = (g) => { const i = order.indexOf(videoGroupKey(g)); return i < 0 ? 999 : i; };
    const fresh = v.groups.filter((g) => !groupsBefore.some((b) => sameGroup(b, g))).sort((a, b) => rank(a) - rank(b));
    v.groups = groupsBefore.concat(fresh);
    return added;
  }

  // A restore in "merge" mode: nothing is taken away. Videos are added (the backup's title and group win on the same video), the newer progress wins, and a video in either list stays.
  function mergeVideos(cur, inc) {
    const out = cleanVideos(cur);
    const add = cleanVideos(inc);
    Object.keys(add.items).sort((a, b) => add.items[a].seq - add.items[b].seq).forEach((id) => {
      const it = add.items[id];
      out.items[id] = out.items[id] ? Object.assign({}, out.items[id], { title: it.title, group: it.group }) : { id, title: it.title, group: it.group, seq: nextVideoSeq(out), added: it.added };
    });
    out.groups = out.groups.concat(add.groups.filter((g) => !out.groups.some((x) => videoGroupKey(x) === videoGroupKey(g))));
    Object.keys(add.state).forEach((id) => { const c = out.state[id]; if (!c || add.state[id].updatedAt > c.updatedAt) out.state[id] = add.state[id]; });
    out.removed = out.removed.concat(add.removed.filter((id) => out.removed.indexOf(id) < 0));
    return cleanVideos(out);
  }

  // ----- matching the person's saved video files (Windows) to the list -----
  // A file name is compared with a video's title: lower case, no extension, punctuation and extra spaces ignored. A name that holds the video's own id
  // (for example "Title [QxsqVuwWrZs].mp4") is an exact match. Each file is used for one video only.
  function videoNameKey(name) {
    return String(name == null ? '' : name).replace(VIDEO_FILE_RE, '').replace(/\[[A-Za-z0-9_-]{11}\]/g, ' ').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  }
  const videoTokens = (k) => (k ? k.split(' ') : []);
  function videoOverlap(a, b) {
    const A = new Set(videoTokens(a)), B = new Set(videoTokens(b));
    let both = 0;
    A.forEach((t) => { if (B.has(t)) both += 1; });
    const all = A.size + B.size - both;
    return { score: all ? both / all : 0, both };
  }
  // items: [{ id, title }]; files: [{ name }]; saved: { videoId: fileName } (earlier choices). Returns [{ id, status, file }] in the items' order;
  // status: "saved" (an earlier choice that is still in the folder), "matched" (same title or the video's id in the name), "check" (a close name: please confirm), "none".
  function matchVideoFiles(items, files, saved) {
    const names = (Array.isArray(files) ? files : []).map((f) => (isObj(f) ? f.name : f)).filter((n) => typeof n === 'string' && n).sort();
    const list = (Array.isArray(items) ? items : []).filter((x) => isObj(x) && typeof x.id === 'string');
    const out = {};
    const used = new Set();
    const pick = (id, status, file) => { out[id] = { id, status, file }; used.add(file); };
    const sv = isObj(saved) ? saved : {};
    list.forEach((it) => { const f = sv[it.id]; if (typeof f === 'string' && names.indexOf(f) >= 0 && !used.has(f)) pick(it.id, 'saved', f); });
    // a saved choice of '' means "this video has no saved copy" (the person said so): it is not matched by name again
    const none = (it) => sv[it.id] === '';
    list.forEach((it) => {
      if (out[it.id] || none(it)) return;
      const key = videoNameKey(it.title);
      const hit = names.find((n) => !used.has(n) && (n.indexOf(it.id) >= 0 || (key && videoNameKey(n) === key)));
      if (hit) pick(it.id, 'matched', hit);
    });
    const pairs = [];
    list.forEach((it) => { if (out[it.id] || none(it)) return; const key = videoNameKey(it.title); names.forEach((n) => { if (used.has(n)) return; const o = videoOverlap(key, videoNameKey(n)); if (o.score >= 0.6 && o.both >= 2) pairs.push({ id: it.id, file: n, score: o.score }); }); });
    pairs.sort((a, b) => b.score - a.score || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
    pairs.forEach((p) => { if (!out[p.id] && !used.has(p.file)) pick(p.id, 'check', p.file); });
    return list.map((it) => out[it.id] || { id: it.id, status: 'none', file: '' });
  }

  // ---------- the sync file (1.3.8) ----------
  // Practice data only: finished attempts, kept cards (with removal records), study time and (1.7.0) your progress on the Overview videos (watched, stopped at,
  // notes; the newest change of each video wins). Never tracks, sets, stories, answers, picks, interview details, the video list itself or settings; the two
  // devices keep their own of those. Loading always merges and can be repeated safely.
  const SYNC_FORMAT = 'interview-sync';
  const SYNC_VERSION = 1;

  function buildSyncFile(db, now, device) {
    const attempts = {};
    Object.keys(db.attempts || {}).forEach((id) => { const a = db.attempts[id]; if (isObj(a) && a.status === 'finished') attempts[id] = clone(a); });
    return {
      format: SYNC_FORMAT, formatVersion: SYNC_VERSION, appVersion: APP_VERSION, createdAt: new Date(now).toISOString(), device: String(device || 'device').slice(0, 20),
      data: { attempts, rotation: clone(db.rotation || {}), rotationGone: clone(db.rotationGone || {}), study: clone(db.study || { log: {} }), videos: { state: clone((db.videos && db.videos.state) || {}) } }
    };
  }

  function validateSyncFile(f) {
    const errors = [];
    if (isObj(f) && f.format === 'interview-backup') errors.push('This is a full backup file, not a sync file. Use "Restore from file" for backups.');
    else if (!isObj(f) || f.format !== SYNC_FORMAT) errors.push('This is not an Interview Prep sync file.');
    else if (typeof f.formatVersion !== 'number' || !Number.isInteger(f.formatVersion) || f.formatVersion < 1) errors.push('The sync file has no valid format number.');
    else if (f.formatVersion > SYNC_VERSION) errors.push('This sync file was made by a newer version of the app (format ' + f.formatVersion + '). Update this app first.');
    else if (!isObj(f.data)) errors.push('The sync file has no data.');
    return { ok: !errors.length, errors };
  }

  // Merges a sync file into a copy of db. Returns { ok, db, summary, warnings } and never changes the db it was given.
  function applySyncFile(db, file) {
    const v = validateSyncFile(file);
    if (!v.ok) return { ok: false, errors: v.errors, db };
    const out = normalizeDb(clone(db));
    const d = file.data;
    const warnings = [];
    const keptBefore = Object.keys(out.rotation);
    const studyBefore = JSON.stringify(out.study.log);
    let added = 0, had = 0, skipped = 0;
    Object.keys(isObj(d.attempts) ? d.attempts : {}).forEach((id) => {
      const a = d.attempts[id];
      if (!(isObj(a) && a.id === id && a.status === 'finished' && Array.isArray(a.questions) && isObj(a.clock) && isObj(a.answers))) { skipped += 1; return; }
      if (out.attempts[id]) { had += 1; return; }
      if (!out.tracks[a.trackId]) { skipped += 1; return; }
      out.attempts[id] = Object.assign(clone(a), { rotationDone: true }); // its kept-card counts were applied on the device that made it
      added += 1;
    });
    mergeRotation(out, cleanRotation(d.rotation), cleanGone(d.rotationGone));
    mergeStudy(out, d.study);
    pruneRotation(out);
    // video progress: the newest change of each video wins; a video this library does not have is skipped
    let videosUpdated = 0, videosSkipped = 0;
    const vstate = isObj(d.videos) && isObj(d.videos.state) ? d.videos.state : {};
    Object.keys(vstate).forEach((id) => {
      const inc = VIDEO_ID_RE.test(id) ? cleanVideoState(vstate[id]) : null;
      if (!inc) { videosSkipped += 1; return; }
      if (!out.videos.items[id]) { videosSkipped += 1; return; }
      const cur = out.videos.state[id];
      if ((!cur || inc.updatedAt > cur.updatedAt) && JSON.stringify(cur) !== JSON.stringify(inc)) { out.videos.state[id] = inc; videosUpdated += 1; }
    });
    const keptAfter = Object.keys(out.rotation);
    const logA = out.study.log, logB = JSON.parse(studyBefore);
    const studyDays = Object.keys(logA).filter((k) => JSON.stringify(logA[k]) !== JSON.stringify(logB[k])).length;
    if (skipped) warnings.push(skipped + ' attempt(s) were skipped (not finished, damaged, or for a track this library does not have).');
    return {
      ok: true, db: out, warnings,
      summary: {
        attemptsAdded: added, attemptsAlreadyHere: had,
        keptAdded: keptAfter.filter((k) => keptBefore.indexOf(k) < 0).length,
        keptRemoved: keptBefore.filter((k) => keptAfter.indexOf(k) < 0).length,
        studyDays, videosUpdated, from: typeof file.device === 'string' ? file.device : '', createdAt: file.createdAt || ''
      }
    };
  }

  // What a loaded sync file changed, as short lines for the person (nothing is changed beyond practice data).
  function syncSummaryText(sm) {
    const n = (c, one, many) => c + ' ' + (c === 1 ? one : many);
    const out = [];
    if (sm.attemptsAdded) out.push('Added ' + n(sm.attemptsAdded, 'finished practice run', 'finished practice runs') + ' to your history.');
    if (sm.keptAdded) out.push(n(sm.keptAdded, 'card', 'cards') + ' added to Cards I\'m keeping.');
    if (sm.keptRemoved) out.push(n(sm.keptRemoved, 'card was', 'cards were') + ' taken out of Cards I\'m keeping (removed on the other device).');
    if (sm.studyDays) out.push('Study time updated for ' + n(sm.studyDays, 'day', 'days') + '.');
    if (sm.videosUpdated) out.push('Overview video progress (watched, stopped at, notes) updated for ' + n(sm.videosUpdated, 'video', 'videos') + '.');
    if (!out.length) out.push('Everything in this file was already here, so nothing changed.');
    out.push('Your stories, answers, tracks and settings were not touched.');
    return out;
  }

  // ---------- batch import helpers ----------
  // Natural order: "part2" sorts before "part10".
  function naturalCompare(a, b) {
    return String(a).localeCompare(String(b), 'en', { numeric: true, sensitivity: 'base' });
  }

  // "cloud-set-02-part3" -> { base: "cloud-set-02", part: 3 }, otherwise null.
  function partInfo(setId) {
    const m = /^(.+?)[-_ ]?part[-_ ]?(\d+)$/i.exec(String(setId));
    return m ? { base: m[1], part: Number(m[2]) } : null;
  }

  // Groups of sets (same track) whose ids look like parts of one set. Only groups with at least 2 parts.
  // `onlyKeys` (optional): keep only groups that include at least one of these set keys.
  function findPartGroups(db, trackId, onlyKeys) {
    const groups = {};
    Object.values(db.sets).filter((s) => s.trackId === trackId).forEach((s) => {
      const pi = partInfo(s.id);
      if (!pi) return;
      const g = (groups[pi.base.toLowerCase()] = groups[pi.base.toLowerCase()] || { base: pi.base, trackId, sets: [] });
      g.sets.push({ part: pi.part, set: s });
    });
    return Object.values(groups)
      .filter((g) => g.sets.length >= 2)
      .filter((g) => !onlyKeys || g.sets.some((x) => onlyKeys.indexOf(setKey(trackId, x.set.id)) >= 0))
      .map((g) => {
        g.sets.sort((a, b) => a.part - b.part);
        const nums = g.sets.map((x) => x.part);
        const dupes = nums.filter((n, i) => nums.indexOf(n) !== i);
        const missing = [];
        for (let n = 1; n <= Math.max.apply(null, nums); n++) if (nums.indexOf(n) < 0) missing.push(n);
        return { base: g.base, trackId, sets: g.sets.map((x) => x.set), parts: nums, missing, duplicates: dupes, questionCount: g.sets.reduce((a, x) => a + x.set.questions.length, 0) };
      });
  }

  function mergedTitle(group) {
    const t = group.sets[0].title || group.base;
    const cleaned = t.replace(/[\s\-:,(]*\bpart[\s\-]*\d+\)?\s*$/i, '').trim();
    return cleaned || group.base;
  }

  // Build one set from a group. Ids become q1..qN in part order; nothing else about the cards changes.
  function buildMergedSet(db, group) {
    const track = db.tracks[group.trackId];
    if (!track) return { ok: false, errors: ['Track "' + group.trackId + '" is not in your library.'] };
    if (group.duplicates && group.duplicates.length) return { ok: false, errors: ['Two parts have the same number (' + group.duplicates.join(', ') + '). Fix or delete one first.'] };
    const questions = [];
    group.sets.forEach((s) => s.questions.forEach((q) => questions.push(clone(q))));
    questions.forEach((q, i) => { q.id = 'q' + (i + 1); });
    const set = { format: 'interview-set', formatVersion: FORMAT_VERSION, trackId: group.trackId, id: group.base, title: mergedTitle(group), questions };
    const descs = group.sets.map((s) => s.description).filter(Boolean);
    if (descs.length) set.description = descs[0];
    const v = validateQuestionSet(set, track);
    if (!v.ok) return { ok: false, errors: v.errors };
    return { ok: true, set };
  }

  // Merge a group into the library. opts.removeParts deletes the part sets afterwards (past results stay).
  function mergePartGroup(db, group, opts) {
    const o = opts || {};
    const key = setKey(group.trackId, group.base);
    if (db.sets[key] && !o.overwrite) return { ok: false, conflict: true, message: 'A set with id "' + group.base + '" already exists.' };
    const b = buildMergedSet(db, group);
    if (!b.ok) return { ok: false, message: b.errors.join(' ') };
    db.sets[key] = b.set;
    if (o.removeParts) group.sets.forEach((s) => { if (setKey(s.trackId, s.id) !== key) delete db.sets[setKey(s.trackId, s.id)]; });
    return { ok: true, message: 'Merged ' + group.sets.length + ' parts into "' + b.set.title + '" (' + b.set.questions.length + ' cards).' + (o.removeParts ? ' The parts were removed.' : ' The parts were kept.') };
  }

  // ---------- study by topic, weak areas, mock interviews ----------
  function normTopic(t) { return String(t || '').trim().toLowerCase(); }

  // Topics, areas and kinds available across all of a track's sets. Optional setId limits to one set.
  function topicSummary(db, trackId, setId) {
    const track = db.tracks[trackId];
    const topics = {};
    const areas = {};
    const kinds = { mc: 0, recall: 0, walkthrough: 0 };
    let total = 0;
    Object.values(db.sets).filter((s) => s.trackId === trackId && (!setId || setId === 'all' || s.id === setId)).forEach((s) => {
      s.questions.forEach((q) => {
        total++;
        kinds[kindOf(q)]++;
        areas[q.area] = (areas[q.area] || 0) + 1;
        const k = normTopic(q.topic);
        if (!k) return;
        const t = (topics[k] = topics[k] || { key: k, topic: String(q.topic).trim(), count: 0, areas: {} });
        t.count++;
        t.areas[q.area] = (t.areas[q.area] || 0) + 1;
      });
    });
    return {
      total,
      kinds,
      areas: ((track && track.areas) || []).map((d) => ({ id: d.id, name: d.name, count: areas[d.id] || 0 })),
      topics: Object.values(topics).sort((a, b) => a.topic.localeCompare(b.topic))
    };
  }

  // A synthetic set of copies of matching cards. opts: { area, topic (key), kind, setId, count, weakestFirst }.
  // Each copy keeps `origin` and `fp`, so history and "keep missing" still track the original card.
  function buildTopicSet(db, trackId, opts) {
    const o = opts || {};
    const history = {};
    if (o.weakestFirst) keepStats(db, trackId).forEach((r) => { history[r.key] = r; });
    const picked = [];
    Object.values(db.sets).filter((s) => s.trackId === trackId && (!o.setId || o.setId === 'all' || s.id === o.setId))
      .sort((a, b) => naturalCompare(a.id, b.id)).forEach((s) => {
        s.questions.forEach((q) => {
          if (o.area && o.area !== 'all' && q.area !== o.area) return;
          if (o.topic && o.topic !== 'all' && normTopic(q.topic) !== o.topic) return;
          if (o.kind && o.kind !== 'all' && kindOf(q) !== o.kind) return;
          const fp = q.fp || fingerprint(q);
          const h = history[trackId + '::' + s.id + '::' + q.id + '::' + fp];
          picked.push({ q, setId: s.id, fp, rate: h && h.seen ? h.misses / h.seen : -1, seen: h ? h.seen : 0 });
        });
      });
    if (o.weakestFirst) picked.sort((a, b) => (b.rate - a.rate) || (a.seen - b.seen)); // highest recent miss rate first; cards never asked sort last
    const n = Math.max(1, Math.min(picked.length, Math.floor(Number(o.count)) || picked.length));
    const chosen = picked.slice(0, n);
    return {
      id: 'topic-study',
      title: 'Study by topic',
      questions: chosen.map((x, i) => Object.assign(clone(x.q), { id: 't' + (i + 1), origin: { trackId, setId: x.setId, qid: x.q.id }, fp: x.fp }))
    };
  }

  // Per-card recent miss counts for every card that has history (window 3).
  function keepStats(db, trackId) {
    return keepMissing(db, trackId, { window: 3, minMisses: 0 }).map((r) => ({ key: r.key, misses: r.misses, seen: r.seen }));
  }

  // Per-area practice stats from the last 3 finished appearances of each card. `rate` is the share of misses (null when never practiced).
  // Sorted weakest first; areas never practiced go last.
  function areaStats(db, trackId) {
    const track = db.tracks[trackId];
    if (!track) return [];
    const byArea = {};
    track.areas.forEach((d) => { byArea[d.id] = { id: d.id, name: d.name, cards: 0, seen: 0, misses: 0 }; });
    Object.values(db.sets).filter((s) => s.trackId === trackId).forEach((s) => s.questions.forEach((q) => { if (byArea[q.area]) byArea[q.area].cards++; }));
    keepMissing(db, trackId, { window: 3, minMisses: 0 }).forEach((r) => {
      if (!byArea[r.area]) return;
      byArea[r.area].seen += r.seen;
      byArea[r.area].misses += r.misses;
    });
    return Object.values(byArea).filter((a) => a.cards > 0).map((a) => Object.assign(a, { practiced: a.seen > 0, rate: a.seen ? a.misses / a.seen : null }))
      .sort((a, b) => (a.practiced === b.practiced ? 0 : a.practiced ? -1 : 1) || (b.rate || 0) - (a.rate || 0) || a.name.localeCompare(b.name));
  }

  // ---------- mock interview ----------
  // Cards for a mock come from the track and, for a role track, from every shared track (general and behavioral questions).
  function mockPool(db, trackId, o) {
    const stats = {};
    keepMissing(db, trackId, { window: 3, minMisses: 1 }).forEach((r) => { stats[r.key] = r; });
    const kinds = Array.isArray(o.kinds) && o.kinds.length ? o.kinds : ['recall', 'walkthrough'];
    const random = o.format === 'random';
    const pool = [];
    scopeTrackIds(db, trackId).forEach((tid) => {
      Object.values(db.sets).filter((s) => s.trackId === tid).sort((a, b) => naturalCompare(a.id, b.id)).forEach((s) => s.questions.forEach((q) => {
        const phase = phaseOf(q);
        if ((phase === 'technical' || random) && kinds.indexOf(kindOf(q)) < 0) return;
        if (o.area && o.area !== 'all' && (phase === 'technical' || random) && q.area !== o.area) return;
        if (phase === 'screen') {
          if (q.group === 'gap' ? !o.includeGap : q.group === 'salary' ? !o.includeSalary : !random) return;
        }
        const fp = q.fp || fingerprint(q);
        pool.push({ q, trackId: tid, setId: s.id, fp, phase, group: q.group || null, weak: !!stats[tid + '::' + s.id + '::' + q.id + '::' + fp] });
      }));
    });
    return pool;
  }

  // Decides how many cards each stage gets. Returns { counts, available, total, notes }.
  function planMock(db, trackId, opts) {
    const o = Object.assign({ count: 8, format: 'full', kinds: ['recall', 'walkthrough'], area: 'all', focusWeak: false, includeGap: true, includeSalary: false }, opts || {});
    const pool = mockPool(db, trackId, o);
    const n = Math.max(1, Math.floor(Number(o.count)) || 8);
    const has = (pred) => pool.filter(pred).length;
    const available = {
      opening: has((x) => x.phase === 'opening'), gap: has((x) => x.phase === 'screen' && x.group === 'gap'), salary: has((x) => x.phase === 'screen' && x.group === 'salary'),
      behavioral: has((x) => x.phase === 'behavioral'), technical: has((x) => x.phase === 'technical'), closing: has((x) => x.phase === 'closing'), all: pool.length
    };
    const notes = [];
    if (o.format === 'random') {
      const total = Math.min(n, pool.length);
      return { counts: { random: total }, available, total, notes: total ? notes : ['No cards match these choices.'] };
    }
    const f = o.format;
    const want = { opening: 0, gap: 0, salary: 0, behavioral: 0, technical: 0, closing: 0 };
    if (f === 'full') {
      want.opening = n >= 8 ? 2 : 1;
      want.closing = 1;
      want.gap = o.includeGap && n >= 5 ? 1 : 0;
      want.salary = o.includeSalary && n >= 5 ? 1 : 0;
    } else if (f === 'phone') {
      want.opening = 1;
      want.closing = 1;
      want.gap = o.includeGap ? (n >= 8 ? 2 : 1) : 0;
      want.salary = o.includeSalary ? 1 : 0;
    } else if (f === 'behavioral') {
      want.opening = 1;
      want.closing = 1;
    } else {
      want.closing = n >= 5 ? 1 : 0;
    }
    const fixed = want.opening + want.closing + want.gap + want.salary;
    const rest = Math.max(0, n - fixed);
    if (f === 'full') { want.behavioral = rest >= 3 ? Math.max(1, Math.round(rest * 0.4)) : 0; want.technical = rest - want.behavioral; }
    else if (f === 'behavioral') want.behavioral = rest;
    else want.technical = rest;
    const take = {};
    Object.keys(want).forEach((k) => { take[k] = Math.min(want[k], available[k]); });
    let short = Object.keys(want).reduce((t, k) => t + want[k] - take[k], 0);
    // Cards a stage could not supply go to the stage the format is mostly about.
    const fill = f === 'behavioral' ? ['behavioral'] : f === 'full' ? ['technical', 'behavioral'] : ['technical'];
    fill.forEach((k) => { if (short > 0) { const add = Math.min(short, available[k] - take[k]); take[k] += add; short -= add; } });
    const total = Object.keys(take).reduce((t, k) => t + take[k], 0);
    if (want.opening && !available.opening) notes.push('No opening questions found. Import the General interview track.');
    if (want.closing && !available.closing) notes.push('No closing question found. Import the General interview track.');
    if ((f === 'full' || f === 'behavioral') && !available.behavioral) notes.push('No behavioral cards found. Import the General interview track.');
    if (f !== 'behavioral' && !available.technical) notes.push('No technical cards match these choices.');
    if (want.gap && !available.gap) notes.push('No questions about a gap were found in your library.');
    if (want.salary && !available.salary) notes.push('No salary questions were found in your library.');
    return { counts: take, available, total, notes };
  }

  // Cards for a mock interview. opts: { count, format ('full' | 'phone' | 'behavioral' | 'technical' | 'random'), kinds (technical cards;
  // default recall + walkthrough), area (technical cards), focusWeak, includeGap, includeSalary, rng }.
  // Stages come in interview order (opening, screening, behavioral, technical, closing); cards within a stage are random,
  // except opening and closing, which keep their set order. focusWeak puts cards you have been missing first (up to half of a stage).
  function buildMockSet(db, trackId, opts) {
    const o = Object.assign({ count: 8, format: 'full', kinds: ['recall', 'walkthrough'], area: 'all', focusWeak: false, includeGap: true, includeSalary: false }, opts || {});
    const rng = o.rng || Math.random;
    const plan = planMock(db, trackId, o);
    if (!plan.total) return null;
    const pool = mockPool(db, trackId, o);
    const pickFrom = (items, k, ordered) => {
      if (k <= 0) return [];
      if (ordered) return items.slice(0, k);
      let rest = shuffleCopy(items, rng);
      let chosen = [];
      if (o.focusWeak) {
        chosen = rest.filter((x) => x.weak).slice(0, Math.ceil(k / 2));
        rest = rest.filter((x) => chosen.indexOf(x) < 0);
      }
      return shuffleCopy(chosen.concat(rest.slice(0, k - chosen.length)), rng);
    };
    let chosen;
    if (o.format === 'random') {
      chosen = pickFrom(pool, plan.counts.random, false);
    } else {
      const c = plan.counts;
      const ph = (name) => pool.filter((x) => x.phase === name);
      chosen = []
        .concat(pickFrom(ph('opening'), c.opening, true))
        .concat(pickFrom(ph('screen').filter((x) => x.group === 'gap'), c.gap, false))
        .concat(pickFrom(ph('screen').filter((x) => x.group === 'salary'), c.salary, false))
        .concat(pickFrom(ph('behavioral'), c.behavioral, false))
        .concat(pickFrom(ph('technical'), c.technical, false))
        .concat(pickFrom(ph('closing'), c.closing, true));
    }
    return {
      id: 'mock', title: 'Mock interview', plan,
      questions: chosen.map((x, i) => Object.assign(clone(x.q), { id: 'm' + (i + 1), origin: { trackId: x.trackId, setId: x.setId, qid: x.q.id }, fp: x.fp }))
    };
  }

  // ---------- practice with a person (1.3.15) ----------
  // A friend runs a mock interview on the person's own device. It is a normal attempt (kind "mock", so it stays out of the trend) plus
  // `attempt.peer`. The friend's ratings, tags, hints and spoken times live in `peer`; `attempt.answers` holds ONLY the person's own ratings
  // (given afterwards, on the optional "Your turn" screen). A card the person did not rate is unrated: it counts as nothing (see keepMissing).
  // A card is "asked" once "Answer finished" was tapped (attempt.checked); cards that were never asked are removed when the round ends.
  const PEER_TRACK_IDS = ['general']; // tracks that offer the mode; add a role track's id here to offer it there
  const PEER_FORMATS = ['full', 'phone', 'behavioral', 'random']; // "technical" is left out: the General track has no technical cards
  const PEER_TAGS = [
    { id: 'clear-opening', name: 'Clear opening', tone: 'good' },
    { id: 'great-example', name: 'Great example', tone: 'good' },
    { id: 'clear-confident', name: 'Clear and confident', tone: 'good' },
    { id: 'rambled', name: 'Rambled', tone: 'work' },
    { id: 'too-long', name: 'Too long', tone: 'work' },
    { id: 'too-short', name: 'Too short', tone: 'work' },
    { id: 'too-vague', name: 'Too vague', tone: 'work' },
    { id: 'no-result', name: 'No result stated', tone: 'work' },
    { id: 'different-question', name: 'Answered a different question', tone: 'work' },
    { id: 'read-from-notes', name: 'Sounded read from notes', tone: 'work' }
  ];
  const PEER_NOTE_MAX = 2000;
  const PEER_RANK = { got: 2, partly: 1, missed: 0 };
  const isPeerTrack = (trackId) => PEER_TRACK_IDS.indexOf(trackId) >= 0;
  const isPeerAttempt = (a) => isObj(a) && isObj(a.peer);
  const peerTagName = (id) => { const t = PEER_TAGS.find((x) => x.id === id); return t ? t.name : String(id); };

  // How long an answer to this card should take, in seconds: [low, high].
  function peerAim(q) {
    const t = q && q.targetSeconds;
    return Array.isArray(t) && t.length === 2 && t.every((n) => Number.isFinite(n) && n >= 0) ? [t[0], t[1]] : [60, 90];
  }

  function ensurePeer(attempt) {
    const p = attempt.peer;
    ['ratings', 'tags', 'hints', 'spokeMs'].forEach((k) => { if (!isObj(p[k])) p[k] = {}; });
    return p;
  }
  const peerRound = (a) => a && a.status === 'in-progress' && isObj(a.peer) && a.peer.phase === 'round';

  // The peer data of an attempt, cleaned: safe to read even from a damaged file (a backup or sync file is not trusted).
  function peerData(attempt) {
    if (!isPeerAttempt(attempt)) return null;
    const raw = attempt.peer;
    const qs = Array.isArray(attempt.questions) ? attempt.questions : [];
    const ids = {};
    qs.forEach((q) => { if (q && typeof q.id === 'string') ids[q.id] = true; });
    const ratings = {}, tags = {}, hints = {}, spokeMs = {};
    if (isObj(raw.ratings)) Object.keys(raw.ratings).forEach((id) => { if (ids[id] && RATINGS.indexOf(raw.ratings[id]) >= 0) ratings[id] = raw.ratings[id]; });
    if (isObj(raw.tags)) Object.keys(raw.tags).forEach((id) => {
      if (!ids[id] || !Array.isArray(raw.tags[id])) return;
      const list = PEER_TAGS.filter((t) => raw.tags[id].indexOf(t.id) >= 0).map((t) => t.id);
      if (list.length) tags[id] = list;
    });
    if (isObj(raw.hints)) Object.keys(raw.hints).forEach((id) => { if (ids[id] && raw.hints[id]) hints[id] = 1; });
    if (isObj(raw.spokeMs)) Object.keys(raw.spokeMs).forEach((id) => { const n = raw.spokeMs[id]; if (ids[id] && Number.isFinite(n) && n >= 0 && n <= 86400000) spokeMs[id] = Math.round(n); });
    const int = (n, d) => (Number.isInteger(n) && n >= 0 && n <= 1000 ? n : d);
    return {
      phase: raw.phase === 'round' || raw.phase === 'yourTurn' ? raw.phase : 'done',
      ratings, tags, hints, spokeMs,
      note: typeof raw.note === 'string' ? raw.note.slice(0, PEER_NOTE_MAX) : '',
      planned: int(raw.planned, qs.length), asked: int(raw.asked, qs.length),
      roundMs: Number.isFinite(raw.roundMs) && raw.roundMs >= 0 ? Math.round(raw.roundMs) : null
    };
  }

  // The cards for a run (the Mock planner with the technical format left out). Returns null when nothing matches.
  function planPeer(db, trackId, opts) {
    const o = Object.assign({}, opts || {});
    if (PEER_FORMATS.indexOf(o.format) < 0) o.format = 'full';
    return planMock(db, trackId, o);
  }
  function buildPeerSet(db, trackId, opts) {
    const o = Object.assign({}, opts || {});
    if (PEER_FORMATS.indexOf(o.format) < 0) o.format = 'full';
    const set = buildMockSet(db, trackId, o);
    if (!set) return null;
    set.questions = set.questions.filter((q) => kindOf(q) !== 'mc'); // a friend cannot run multiple choice: no card to say out loud
    if (!set.questions.length) return null;
    return Object.assign(set, { id: 'peer', title: 'Practice with a person' });
  }

  function createPeerAttempt(opts) {
    const a = createAttempt(Object.assign({}, opts, { mode: 'mock', kind: 'mock', shuffleQuestions: false, shuffleOptions: false, secondsPerQuestion: 0, pauseAllowed: true }));
    a.showTimer = false;
    a.peer = { v: 1, phase: 'round', ratings: {}, tags: {}, hints: {}, spokeMs: {}, note: '', planned: a.questions.length, asked: 0, roundMs: null };
    return a;
  }

  // "Answer finished": the card was asked. Shows the answer and stores how long it took (ms). Not for multiple-choice cards.
  function peerAnswerDone(attempt, q, spokeMs) {
    if (!peerRound(attempt) || !q || kindOf(q) === 'mc' || attempt.checked[q.id]) return false;
    if (!revealCard(attempt, q)) return false;
    const n = Number(spokeMs);
    ensurePeer(attempt).spokeMs[q.id] = Number.isFinite(n) ? Math.min(86400000, Math.max(0, Math.round(n))) : 0;
    return true;
  }

  // The friend's rating. Tapping the same rating again clears it. Only after "Answer finished".
  function peerRate(attempt, q, rating) {
    if (!peerRound(attempt) || !q || !attempt.checked[q.id] || RATINGS.indexOf(rating) < 0) return false;
    const p = ensurePeer(attempt);
    if (p.ratings[q.id] === rating) delete p.ratings[q.id];
    else p.ratings[q.id] = rating;
    return true;
  }

  function peerToggleTag(attempt, q, tagId) {
    if (!peerRound(attempt) || !q || !attempt.checked[q.id] || !PEER_TAGS.some((t) => t.id === tagId)) return false;
    const p = ensurePeer(attempt);
    const cur = Array.isArray(p.tags[q.id]) ? p.tags[q.id].slice() : [];
    const at = cur.indexOf(tagId);
    if (at >= 0) cur.splice(at, 1); else cur.push(tagId);
    const list = PEER_TAGS.filter((t) => cur.indexOf(t.id) >= 0).map((t) => t.id);
    if (list.length) p.tags[q.id] = list; else delete p.tags[q.id];
    return true;
  }

  // The hint was opened for this card (the friend gave it). Kept even if it is closed again.
  function peerMarkHint(attempt, q) {
    if (!peerRound(attempt) || !q) return false;
    ensurePeer(attempt).hints[q.id] = 1;
    return true;
  }

  function peerAskedCount(attempt) {
    return attempt.questions.filter((q) => attempt.checked[q.id]).length;
  }

  // The round is over: cards that were never asked leave the run (so they can never count as missed) and "Your turn" begins.
  function peerEndRound(attempt, now) {
    if (!peerRound(attempt)) return { ok: false, asked: 0, dropped: 0 };
    tick(attempt, now);
    const p = ensurePeer(attempt);
    const keep = attempt.questions.filter((q) => attempt.checked[q.id]);
    const dropped = attempt.questions.length - keep.length;
    const ids = {};
    keep.forEach((q) => { ids[q.id] = true; });
    ['ratings', 'tags', 'hints', 'spokeMs'].forEach((k) => Object.keys(p[k]).forEach((id) => { if (!ids[id]) delete p[k][id]; }));
    ['answers', 'checked', 'flagged', 'ticks'].forEach((k) => { if (isObj(attempt[k])) Object.keys(attempt[k]).forEach((id) => { if (!ids[id]) delete attempt[k][id]; }); });
    attempt.questions = keep;
    attempt.currentIndex = 0;
    p.asked = keep.length;
    p.phase = 'yourTurn';
    p.roundMs = Math.round(attempt.clock.activeMs);
    return { ok: true, asked: keep.length, dropped };
  }

  // The person's own rating, on "Your turn". Tapping the same rating again clears it (the card is then unrated).
  function peerSelfRate(attempt, q, rating) {
    if (!attempt || attempt.status !== 'in-progress' || !isObj(attempt.peer) || attempt.peer.phase !== 'yourTurn') return false;
    if (!q || !attempt.questions.some((x) => x.id === q.id) || kindOf(q) === 'mc' || RATINGS.indexOf(rating) < 0) return false;
    const cur = attempt.answers[q.id];
    if (cur && cur[0] === rating) delete attempt.answers[q.id];
    else attempt.answers[q.id] = [rating];
    return true;
  }

  // The end: the run is finished (a run still in its round has its round ended first).
  function peerComplete(attempt, now) {
    if (!isPeerAttempt(attempt) || attempt.status !== 'in-progress') return attempt;
    if (attempt.peer.phase === 'round') peerEndRound(attempt, now);
    attempt.peer.phase = 'done';
    return finishAttempt(attempt, now, false);
  }

  // The overall note of a finished run (kept with it). Returns false when there is no such run.
  function peerSaveNote(db, attemptId, text) {
    const a = db.attempts[attemptId];
    if (!isPeerAttempt(a) || a.status !== 'finished') return false;
    a.peer.note = String(text || '').trim().slice(0, PEER_NOTE_MAX);
    return true;
  }

  // Whose ratings a run can be read by: "self" when the person rated at least one card, "friend" when only the friend did, else "none".
  function peerBasis(attempt) {
    const d = peerData(attempt);
    if (!d) return 'self';
    const mine = attempt.questions.some((q) => attempt.answers && attempt.answers[q.id] && attempt.answers[q.id].length);
    return mine ? 'self' : Object.keys(d.ratings).length ? 'friend' : 'none';
  }

  // A copy of the run whose answers are the ratings it is read by (see peerBasis). For display only: tables and percentages in Results.
  function peerViewAttempt(attempt) {
    const d = peerData(attempt);
    if (!d || peerBasis(attempt) !== 'friend') return attempt;
    const v = clone(attempt);
    v.answers = {};
    Object.keys(d.ratings).forEach((id) => { v.answers[id] = [d.ratings[id]]; });
    return v;
  }

  function peerSummary(attempt) {
    const d = peerData(attempt);
    if (!d) return null;
    const count = (get) => {
      const out = { got: 0, partly: 0, missed: 0, unrated: 0, rated: 0 };
      attempt.questions.forEach((q) => { const r = get(q); if (r) { out[r] += 1; out.rated += 1; } else out.unrated += 1; });
      return out;
    };
    const friend = count((q) => d.ratings[q.id]);
    const self = count((q) => { const a = attempt.answers && attempt.answers[q.id]; return a && RATINGS.indexOf(a[0]) >= 0 ? a[0] : null; });
    const tagCounts = {};
    Object.keys(d.tags).forEach((id) => d.tags[id].forEach((t) => { tagCounts[t] = (tagCounts[t] || 0) + 1; }));
    let spokeTotal = 0, spokeN = 0, over = 0, under = 0;
    const gaps = [];
    attempt.questions.forEach((q, index) => {
      if (Object.prototype.hasOwnProperty.call(d.spokeMs, q.id)) {
        const s = d.spokeMs[q.id] / 1000, aim = peerAim(q);
        spokeTotal += d.spokeMs[q.id]; spokeN += 1;
        if (s > aim[1]) over += 1; else if (s < aim[0]) under += 1;
      }
      const f = d.ratings[q.id];
      const sv = attempt.answers && attempt.answers[q.id] && attempt.answers[q.id][0];
      if (f && RATINGS.indexOf(sv) >= 0 && PEER_RANK[f] !== PEER_RANK[sv]) gaps.push({ id: q.id, index, friend: f, self: sv, selfHigher: PEER_RANK[sv] > PEER_RANK[f] });
    });
    return {
      asked: attempt.questions.length, planned: Math.max(d.planned, attempt.questions.length), notAsked: Math.max(0, d.planned - attempt.questions.length),
      friend, self, basis: peerBasis(attempt), hintsUsed: Object.keys(d.hints).length,
      averageSpokeMs: spokeN ? Math.round(spokeTotal / spokeN) : null, overAim: over, underAim: under, tagCounts, gaps, note: d.note, roundMs: d.roundMs
    };
  }

  // How often each feedback tag appeared in the last `lastN` finished runs with a person on this track (a run counts once per tag). Newest runs first.
  function peerTagStats(db, trackId, lastN) {
    const n = Math.max(1, Math.floor(Number(lastN)) || 6);
    const runs = attemptsForTrack(db, trackId).filter((a) => a.status === 'finished' && isPeerAttempt(a)).slice(0, n);
    const out = [];
    PEER_TAGS.forEach((t) => {
      const c = runs.filter((a) => { const d = peerData(a); return Object.keys(d.tags).some((id) => d.tags[id].indexOf(t.id) >= 0); }).length;
      if (c > 0) out.push({ id: t.id, name: t.name, tone: t.tone, runs: c });
    });
    out.sort((a, b) => b.runs - a.runs || PEER_TAGS.findIndex((x) => x.id === a.id) - PEER_TAGS.findIndex((x) => x.id === b.id));
    return { runs: runs.length, tags: out };
  }

  // ---------- night-before review ----------
  // Starred stories (or the newest ones when none are starred), written answers, and the cards you miss most.
  function reviewData(db, trackId) {
    const stories = storiesList(db);
    const starred = stories.filter((s) => s.top);
    const answers = answersList(db).filter((a) => nonEmpty(a.text));
    const weak = keepMissing(db, trackId, { window: 3, minMisses: 1 }).slice(0, 10);
    return { stories: (starred.length ? starred : stories).slice(0, 8), usedStars: starred.length > 0, answers, weakCards: weak.map((r) => ({ key: r.key, question: r.question, misses: r.misses, seen: r.seen })) };
  }

  // ---------- optional: a prompt to paste into a chat with Claude ----------
  // Pure text. Nothing is sent anywhere by the app. opts: { count, includeStories }.
  function buildPromptPack(db, trackId, opts) {
    const o = Object.assign({ count: 8, includeStories: false, includeGap: true }, opts || {});
    const track = db.tracks[trackId];
    if (!track) return '';
    const lines = [];
    lines.push(track.shared
      ? 'I want to practice general and behavioral interview questions (not tied to one role). Please act as the interviewer.'
      : 'I want to practice for an interview. The role is: ' + (TRACKS_LAST.indexOf(track.id) >= 0 ? String(track.name).replace(/ Full$/, '') : String(track.name).replace(/^\(Job Position\) /, '')) + '. Please act as the interviewer.');
    lines.push('');
    lines.push('How to run it:');
    lines.push('- Ask one question at a time and wait for my answer. Do not answer for me.');
    lines.push('- After each answer, give short feedback (2 to 4 sentences): was it clear, specific and technically correct, and was it about the right length (60 to 90 seconds spoken)?');
    lines.push('- Then ask one follow-up that a real interviewer might ask, based on what I said, before moving on.');
    lines.push('- Do not invent experience for me. If I am vague, ask me for specifics.');
    lines.push('- Run it like a real interview: start with an opening question, then behavioral questions, then technical ones, and end by asking whether I have questions for you. Be realistic, not harsh.');
    const set = buildMockSet(db, trackId, { count: o.count, format: 'full', kinds: ['recall', 'walkthrough'], focusWeak: true, includeGap: o.includeGap !== false, includeSalary: false, rng: o.rng });
    if (set && set.questions.length) {
      lines.push('');
      lines.push('Start with these questions, then adapt to my answers (you may add your own):');
      set.questions.forEach((q, i) => lines.push((i + 1) + '. ' + q.text.replace(/\s+/g, ' ').trim()));
    }
    const weak = areaStats(db, trackId).filter((a) => a.practiced && a.misses > 0).slice(0, 3);
    if (weak.length) {
      lines.push('');
      lines.push('Areas where I have been missing cards, so please probe these: ' + weak.map((a) => a.name).join(', ') + '.');
    }
    if (o.includeStories) {
      const stories = storiesList(db);
      if (stories.length) {
        lines.push('');
        lines.push('Stories I have prepared for behavioral questions (titles and themes only):');
        stories.slice(0, 10).forEach((s) => lines.push('- ' + s.title + (s.themes.length ? ' (' + s.themes.map((t) => (STORY_THEMES.find((x) => x.id === t) || { name: t }).name).join(', ') + ')' : '')));
      }
    }
    lines.push('');
    lines.push('When I say "wrap up", end the interview and give me a feedback summary in exactly this format, so I can paste it back into my app:');
    lines.push('Overall: (2 to 3 sentences)');
    lines.push('Strong points: (bullets)');
    lines.push('Work on: (bullets)');
    lines.push('Topics to study: (bullets)');
    return lines.join('\n');
  }


  // ---------- voice (1.3.16) ----------
  // Voice practice: the app reads a card aloud, the person answers out loud, and the normal reveal and self-rating follow. It is a normal
  // study-mode attempt (kind "voice") plus `attempt.voice` (the spoken time per card, the follow-up that was asked, the self-review tags, and which cards have a
  // recording). Nothing is transcribed or scored. The answer can be recorded (1.5.0, "Record my answers"): the audio is kept by rec.js on this device only (the last
  // VOICE_KEEP recordings), never uploaded and not in backups; this file holds no audio. The microphone level also drives auto-finish (the silence rule below).
  // Everything here is pure (no speech, no microphone, no DOM): the browser parts are in voice.js. Settings are per device (localStorage), not in backups.
  const VOICE_GAPS = [0, 3, 5]; // seconds of thinking time between the end of the question and the start of the answer clock
  const VOICE_COUNTS = [5, 8, 10, 15];
  const VOICE_QUIETS = [5, 7, 10, 15]; // seconds of quiet that end an answer by themselves (auto-finish; 1.6.1: a setting, 7 is the default)
  const VOICE_RATE_MIN = 0.7;
  const VOICE_RATE_MAX = 1.3;
  const VOICE_QUIET_MS = 7000; // auto-finish: this much continuous quiet after the person has started speaking ends the answer
  const LISTEN_PAUSES = [5, 10, 20, 30];
  const LISTEN_READS = [{ id: 'points', name: 'The key points (or the steps)' }, { id: 'answer', name: 'The model answer' }, { id: 'prepared', name: 'My prepared answer when I have one' }];
  const SPEECH_CHUNK = 220; // longest piece handed to the voice at one time (characters)
  // Recording (1.5.0): each answer in a Voice round can be recorded ("take"), played back at once, and replaced by recording again. The audio lives only on the device,
  // in the browser storage (rec.js), never in a backup or the sync file, and is deleted automatically (there is no Delete button): the oldest beyond VOICE_KEEP go,
  // and so do a run's recordings when the run is deleted. Nothing is transcribed or scored.
  const VOICE_KEEP = 40; // recordings kept on one device (1.6.1: 40, because a follow-up answer is a recording of its own: key attemptId:qid:f)
  // Natural voices (1.6.0): the questions of the built-in cards can be read by a recorded voice (natural.js and voice.js) instead of the device voice: A (US woman), B (US man),
  // "AB" (A on the 1st, 3rd, ... card of a round and B on the 2nd, 4th, ...) or "off" (device voice only). The choice is per device (a setting, not in backups); the default is A.
  const NATURAL_MODES = ['A', 'B', 'AB', 'off'];
  const TAKE_MAX_MS = 300000; // a take stops by itself after 5 minutes (and is kept)
  const TAKE_MIN_MS = 1000; // a take shorter than this is not kept
  // Spoken follow-ups for the General interview track (Voice practice only). Most General cards have no follow-up written on the card, so each one has 2 or 3 interviewer questions here,
  // written for that card (a general question such as "What was the result?" does not fit most of them). The key is the card's starter id; a Voice round copies cards under new ids (m1, m2, ...)
  // and keeps the starter id in `origin.qid`. A card with its own written follow-up (beh-mistake, beh-conflict, gap-what, sal-expect) uses that one. Technical tracks never use any follow-up in Voice practice.
  const VOICE_FOLLOWUPS = {
    'gen-tell-me': ['Which part of your background is most relevant to this role?', 'What did you enjoy most about your most recent work?', 'What are you looking for in your next role?'],
    'gen-why-role': ['How do you think you would fit in with our team?', 'What would you want to accomplish in your first 90 days?'],
    'beh-learn': ['How did you decide what to learn first?', 'How did you know you had learned it well enough?', 'Where have you used it since?'],
    'beh-improve': ['How did you decide what to improve?', 'How much time or effort did it save?', 'How did you get other people to use it?'],
    'beh-deadline': ['What did you decide not to do, and why?', 'Did you tell anyone the deadline was at risk, and when?', 'What would you change to avoid the rush next time?'],
    'beh-ownership': ['Why did you step in when it was not your job?', 'How did the person who owned it react?', 'Would you do it the same way again?'],
    'beh-ambiguity': ['Who did you ask for more detail?', 'What assumptions did you make, and did you check them?', 'How did you know in the end that you had understood it correctly?'],
    'beh-customer': ['How did you keep them informed while you worked on it?', 'How did you know they were satisfied afterwards?', 'What did you do to stop it happening again?'],
    'beh-teamwork': ['What was your part, compared with the rest of the team?', 'What happened when someone on the team disagreed?', 'What did you learn from working with that team?'],
    'beh-cross-team': ['How did you build trust with the other team?', 'What made it hard to work across two teams?', 'How did you keep both sides informed?'],
    'beh-leadership': ['How did you get other people to go along with it?', 'What did you do when someone did not agree?', 'What would you do differently as a leader?'],
    'gen-strengths': ['Which of those matters most for this role?', 'What are you doing to improve your weakness?', 'Can you give an example of your strength in action?'],
    'gen-why-hire': ['What is the biggest gap between you and this job, and how would you close it?', 'What would you do in your first few weeks?', 'What do you bring that other candidates may not?'],
    'gen-dont-know': ['Has that ever happened to you? What did you do?', 'What if the interviewer pushes you to answer anyway?', 'When do you say you do not know, and when do you try to work it out?'],
    'gen-vague-question': ['What if the interviewer cannot give you more detail?', 'Has that ever happened to you at work? What did you do?', 'Which question would you ask first?'],
    'gen-part-answer': ['How do you tell them which part you are sure of?', 'What if they ask you to guess the rest?', 'How would you find the rest of the answer after the interview?'],
    'gen-unused-tool': ['What is the closest tool you have used, and how is it similar?', 'How would you learn it quickly if you got the job?', 'How do you answer without sounding unprepared?'],
    'gen-troubleshoot': ['What do you check first, and why?', 'What do you do if that fix does not work?', 'When do you decide to escalate?'],
    'gen-why-cloud': ['What have you done so far to prepare for cloud work?', 'Which part of cloud interests you most?', 'What would you want to learn in your first month?'],
    'gen-five-years': ['What would you need from us to get there?', 'What if this role does not lead there?', 'Which skills do you plan to build in the next two years?'],
    'gen-pressure': ['What is the first thing you do when several things go wrong at once?', 'How do you help the people around you when things get tense?', 'What do you do afterwards to reset?'],
    'gen-questions': ['Is there anything you would like to add before we finish?', 'Is there anything about this role that concerns you?'],
    'gap-why-left': ['What did you learn from that job?', 'What are you looking for in your next job?', 'What would your last manager say about your work?'],
    'gap-no-job': ['How did you decide it was the right time to leave?', 'Looking back, would you do it the same way?', 'What would you do differently now?'],
    'gap-skills': ['Which of those skills matters most for this role?', 'What did you learn most recently?', 'How do you decide what to study?'],
    'gap-ready': ['What does your day look like now compared with a full-time job?', 'How would you handle a long shift or an unusual schedule?'],
    'gap-stay': ['What would make you want to stay?', 'What would make you leave?', 'Where do you see this job leading?'],
    'gap-clearance': ['What level is it, and when was it last active?', 'Would you need us to sponsor it before you start?'],
    'sal-current': ['Is that base pay only, or total pay?', 'What would you want to earn in this role?'],
    'sal-low': ['What if they will not move at all?', 'What else besides base pay matters to you?', 'Would you take the job at that number?'],
    'sal-when': ['What if they ask about pay on the first call?', 'What do you say if they ask for a number before you know the job?'],
    'sal-other-offer': ['What if they ask you to name the other company?', 'What if they ask you to decide on the spot?', 'Would you really take the other offer?'],
    'sal-has-offer': ['How soon do you have to answer them?', 'What would make you choose this role over that one?']
  };
  const isVoiceAttempt = (a) => isObj(a) && isObj(a.voice);

  // The device settings, cleaned: any bad or missing value falls back to its default.
  function cleanVoiceSettings(raw) {
    const s = isObj(raw) ? raw : {};
    const pick = (v, list, d) => (list.indexOf(v) >= 0 ? v : d);
    const rate = Number(s.voiceRate);
    return {
      voiceId: typeof s.voiceId === 'string' ? s.voiceId.slice(0, 200) : '',
      rate: Number.isFinite(rate) && rate >= VOICE_RATE_MIN && rate <= VOICE_RATE_MAX ? Math.round(rate * 20) / 20 : 1,
      gap: pick(Number(s.voiceGap), VOICE_GAPS, 3),
      auto: s.voiceAuto !== false,
      quiet: pick(Number(s.voiceQuiet), VOICE_QUIETS, 7), // 1.6.1: how many seconds of quiet end an answer by themselves
      follow: s.voiceFollow !== false,
      hide: s.voiceHide === true,
      count: pick(Number(s.voiceCount), VOICE_COUNTS, 8),
      format: pick(s.voiceFormat, MOCK_FORMATS.map((f) => f.id), 'random'),
      focus: s.voiceFocus === true,
      gapQ: s.voiceGapQ !== false,
      salary: s.voiceSalary === true,
      listenPause: pick(Number(s.listenPause), LISTEN_PAUSES, 10),
      listenRead: pick(s.listenRead, LISTEN_READS.map((r) => r.id), 'points'),
      listenCount: pick(Number(s.listenCount), VOICE_COUNTS, 8),
      natural: pick(s.voiceNatural, NATURAL_MODES, 'A'), // 1.6.0: which natural voice reads the built-in questions (see NATURAL_MODES)
      record: s.voiceRecord !== false, // 1.5.0: record my answers (needs the microphone and a browser that can record)
      roomCeil: level01(s.roomCeil), // 1.5.0: the last "Room check": how loud the room is (0 = never checked)
      roomVoice: level01(s.roomVoice), // and how loud the voice was
      roomAt: Number.isFinite(Number(s.roomAt)) && Number(s.roomAt) > 0 ? Math.floor(Number(s.roomAt)) : 0
    };
  }
  function level01(v) { const n = Number(v); return Number.isFinite(n) && n > 0 && n <= 1 ? Math.round(n * 10000) / 10000 : 0; }

  // Text as it should be spoken: no markup marks, "slash" for /, "plus" for +, dots in addresses read as "dot", and so on.
  function speakable(text) {
    return String(text == null ? '' : text)
      .replace(/\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/g, '$1 dot $2 dot $3 dot $4')
      .replace(/\band\/or\b/gi, 'and or')
      .replace(/\//g, ' slash ')
      .replace(/\+/g, ' plus ')
      .replace(/%/g, ' percent')
      .replace(/&/g, ' and ')
      .replace(/(->|=>|\u2192)/g, ' to ')
      .replace(/:(\s|$)/g, ', ')
      .replace(/[`*_#>~"\u201c\u201d]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\s+([,.?!])/g, '$1');
  }

  // Splits text into pieces of at most `max` characters, at sentence ends where possible (a voice does better with short pieces, and a piece that
  // never finishes cannot hang the whole text).
  function speechChunks(text, max) {
    const limit = Math.max(40, Number(max) || SPEECH_CHUNK);
    const t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    if (!t) return [];
    const sentences = t.match(/[^.!?]+[.!?]*\s*/g) || [t];
    const out = [];
    let cur = '';
    const flush = () => { if (cur.trim()) out.push(cur.trim()); cur = ''; };
    const addLong = (piece) => {
      const words = piece.split(' ');
      words.forEach((w) => { if ((cur + ' ' + w).trim().length > limit) flush(); cur = (cur + ' ' + w).trim(); });
    };
    sentences.forEach((sn) => {
      const x = sn.trim();
      if (!x) return;
      if (x.length > limit) { flush(); addLong(x); flush(); return; }
      if ((cur + ' ' + x).trim().length > limit) flush();
      cur = (cur + ' ' + x).trim();
    });
    flush();
    return out;
  }

  // The voices a person can choose: English ones, without the novelty and robotic voices, in this order: (1) voices the device tags Premium, Enhanced, neural or natural, (2) the plain voices
  // that sound most like a person (Samantha first), (3) every other English voice, (4) the old Eloquence voices last. `list` holds plain objects
  // { name, lang, voiceURI, localService, default } as the browser reports them. An iPhone often does not offer its downloaded Enhanced or Premium voices to a web app, so on a phone the list
  // usually starts with Samantha. Names are matched on the part before the first " (" ("Eddy (English (United States))" is "eddy"), so a tag such as "(Enhanced)" does not matter.
  const VOICE_HIDDEN_NAMES = ['albert', 'bad news', 'bahh', 'bells', 'boing', 'bubbles', 'cellos', 'good news', 'jester', 'organ', 'superstar', 'trinoids', 'whisper', 'wobble', 'zarvox', 'fred', 'junior', 'kathy', 'ralph'];
  const VOICE_PREFERRED_NAMES = ['samantha', 'daniel', 'karen', 'moira', 'tessa', 'rishi'];
  const VOICE_LAST_NAMES = ['eddy', 'flo', 'grandma', 'grandpa', 'reed', 'rocko', 'sandy', 'shelley'];
  function voiceQuality(v) {
    const n = String(v && v.name || '');
    if (/premium/i.test(n)) return 3;
    if (/enhanced|neural|natural/i.test(n)) return 2;
    return v && v.localService ? 1 : 0;
  }
  const voiceBaseName = (v) => String(v && v.name || '').replace(/\s*\(.*$/, '').trim().toLowerCase();
  function voiceRank(v) {
    if (voiceQuality(v) >= 2) return 0;
    const p = VOICE_PREFERRED_NAMES.indexOf(voiceBaseName(v));
    if (p >= 0) return 1 + p;
    return VOICE_LAST_NAMES.indexOf(voiceBaseName(v)) >= 0 ? 20 : 10;
  }
  // The English voices of a list, each once.
  function voiceEnglish(list) {
    const en = (Array.isArray(list) ? list : []).filter((v) => v && typeof v.name === 'string' && /^en([-_]|$)/i.test(String(v.lang || '')));
    const seen = {};
    return en.filter((v) => { const k = v.voiceURI || v.name; if (seen[k]) return false; seen[k] = true; return true; });
  }
  const voiceIsHidden = (v) => VOICE_HIDDEN_NAMES.indexOf(voiceBaseName(v)) >= 0;
  function voiceChoices(list) {
    return voiceEnglish(list).filter((v) => !voiceIsHidden(v))
      .sort((a, b) => voiceRank(a) - voiceRank(b) || voiceQuality(b) - voiceQuality(a) || (/^en[-_]US/i.test(b.lang) ? 1 : 0) - (/^en[-_]US/i.test(a.lang) ? 1 : 0) || a.name.localeCompare(b.name))
      .map((v) => ({ id: v.voiceURI || v.name, name: v.name, lang: v.lang, quality: voiceQuality(v), label: v.name + ' (' + String(v.lang).replace('_', '-') + ')' }));
  }
  // How many English voices of the list are left out of the choices (novelty and robotic ones).
  function voiceHiddenCount(list) { return voiceEnglish(list).filter(voiceIsHidden).length; }
  // The voice to use: the saved one if it is still listed, else the first one, else null (the browser's own default).
  function voiceDefault(list, savedId) {
    const ch = voiceChoices(list);
    return ch.find((v) => v.id === savedId) || ch[0] || null;
  }

  // The cards for a Voice practice or Listen round: the Mock planner with say-it and walkthrough cards only. Returns null when nothing matches.
  function buildVoiceSet(db, trackId, opts) {
    const o = Object.assign({}, opts || {});
    if (!MOCK_FORMATS.some((f) => f.id === o.format)) o.format = 'random';
    o.kinds = ['recall', 'walkthrough'];
    const set = buildMockSet(db, trackId, o);
    if (!set) return null;
    set.questions = set.questions.filter((q) => kindOf(q) !== 'mc'); // no card to say out loud
    if (!set.questions.length) return null;
    return Object.assign(set, { id: 'voice', title: 'Voice practice' });
  }

  function createVoiceAttempt(opts) {
    const a = createAttempt(Object.assign({}, opts, { mode: 'study', kind: 'voice', shuffleQuestions: false, shuffleOptions: false }));
    a.voice = { v: 1, spokeMs: {}, followUp: {}, tags: {}, recorded: {}, recordedF: {} }; // tags: the self-review tags per card; recorded / recordedF: cards whose answer / follow-up answer had a recording made (the audio is not in the run)
    return a;
  }

  // The voice data of a run, cleaned (safe to read from a damaged backup or sync file).
  function voiceData(attempt) {
    if (!isVoiceAttempt(attempt)) return null;
    const raw = attempt.voice;
    const ids = {};
    (Array.isArray(attempt.questions) ? attempt.questions : []).forEach((q) => { if (q && typeof q.id === 'string') ids[q.id] = true; });
    const spokeMs = {}, followUp = {}, tags = {}, recorded = {}, recordedF = {};
    if (isObj(raw.spokeMs)) Object.keys(raw.spokeMs).forEach((id) => { const n = raw.spokeMs[id]; if (ids[id] && Number.isFinite(n) && n >= 0 && n <= 86400000) spokeMs[id] = Math.round(n); });
    if (isObj(raw.followUp)) Object.keys(raw.followUp).forEach((id) => { const t = raw.followUp[id]; if (ids[id] && typeof t === 'string' && t.trim()) followUp[id] = t.trim().slice(0, 300); });
    if (isObj(raw.tags)) Object.keys(raw.tags).forEach((id) => {
      if (!ids[id] || !Array.isArray(raw.tags[id])) return;
      const list = PEER_TAGS.filter((t) => raw.tags[id].indexOf(t.id) >= 0).map((t) => t.id);
      if (list.length) tags[id] = list;
    });
    if (isObj(raw.recorded)) Object.keys(raw.recorded).forEach((id) => { if (ids[id] && raw.recorded[id]) recorded[id] = 1; });
    if (isObj(raw.recordedF)) Object.keys(raw.recordedF).forEach((id) => { if (ids[id] && raw.recordedF[id]) recordedF[id] = 1; });
    return { spokeMs, followUp, tags, recorded, recordedF };
  }

  // How long the person spoke on this card (ms). Only for a run in progress.
  function voiceSetSpoke(attempt, q, ms) {
    if (!isVoiceAttempt(attempt) || attempt.status !== 'in-progress' || !q || kindOf(q) === 'mc') return false;
    if (!isObj(attempt.voice.spokeMs)) attempt.voice.spokeMs = {};
    const n = Number(ms);
    attempt.voice.spokeMs[q.id] = Number.isFinite(n) ? Math.min(86400000, Math.max(0, Math.round(n))) : 0;
    return true;
  }
  // The follow-up that was asked on this card (kept so the results can show it).
  function voiceSetFollowUp(attempt, q, text) {
    if (!isVoiceAttempt(attempt) || attempt.status !== 'in-progress' || !q || kindOf(q) === 'mc') return false;
    if (!isObj(attempt.voice.followUp)) attempt.voice.followUp = {};
    const t = String(text || '').trim().slice(0, 300);
    if (t) attempt.voice.followUp[q.id] = t; else delete attempt.voice.followUp[q.id];
    return true;
  }

  // Self-review tags (the same ten as "Practice with a person"), tapped after the answer is shown. Any number per card; tapping one again removes it.
  function voiceToggleTag(attempt, q, tagId) {
    if (!isVoiceAttempt(attempt) || attempt.status !== 'in-progress' || !q || kindOf(q) === 'mc' || !attempt.checked[q.id] || !PEER_TAGS.some((t) => t.id === tagId)) return false;
    if (!isObj(attempt.voice.tags)) attempt.voice.tags = {};
    const cur = Array.isArray(attempt.voice.tags[q.id]) ? attempt.voice.tags[q.id].slice() : [];
    const at = cur.indexOf(tagId);
    if (at >= 0) cur.splice(at, 1); else cur.push(tagId);
    const list = PEER_TAGS.filter((t) => cur.indexOf(t.id) >= 0).map((t) => t.id);
    if (list.length) attempt.voice.tags[q.id] = list; else delete attempt.voice.tags[q.id];
    return true;
  }
  // A recording was made for this card (kept even if the audio is later deleted automatically, so the screens can say so). `follow` true: it was the follow-up answer (1.6.1).
  function voiceMarkRecorded(attempt, q, follow) {
    if (!isVoiceAttempt(attempt) || attempt.status !== 'in-progress' || !q || kindOf(q) === 'mc') return false;
    const k = follow ? 'recordedF' : 'recorded';
    if (!isObj(attempt.voice[k])) attempt.voice[k] = {};
    attempt.voice[k][q.id] = 1;
    return true;
  }
  // The result of a Room check (the quiet level of the room and the level of the person's voice, both 0 to 1, measured on the voice band):
  // { kind: 'none' | 'quiet' | 'good' | 'borderline' | 'noisy', ratio, text }. Auto-finish needs the voice to be at least about 3 times the room.
  function roomVerdict(roomCeil, roomVoice) {
    const r = level01(roomCeil), v = level01(roomVoice);
    if (!r || !v) return { kind: 'none', ratio: 0, text: '' };
    const ratio = Math.round((v / r) * 10) / 10;
    if (v < 0.02) return { kind: 'quiet', ratio, text: 'Your voice was very quiet. Move closer to the microphone or speak up, then check again.' };
    if (ratio >= 3) return { kind: 'good', ratio, text: 'Good. Auto-finish should work here.' };
    if (ratio >= 2) return { kind: 'borderline', ratio, text: 'Borderline. Auto-finish may end late here. You can always tap Stop yourself.' };
    return { kind: 'noisy', ratio, text: 'The room is too noisy for auto-finish. Tap Stop yourself, or find a quieter spot.' };
  }
  // How often each tag was used in a voice run: { tagId: count }.
  function voiceTagCounts(attempt) {
    const d = voiceData(attempt);
    const out = {};
    if (d) Object.keys(d.tags).forEach((id) => d.tags[id].forEach((t) => { out[t] = (out[t] || 0) + 1; }));
    return out;
  }

  // One spoken follow-up for a card, only in a round on a shared (General interview) track: one of the card's own written follow-ups (chosen at random), else one of the questions written
  // for that card in VOICE_FOLLOWUPS (looked up by the starter id in `origin.qid`, because a round renames its cards m1, m2, ...), else none. A round on a technical track never asks one,
  // not even for the General cards that a mock-style round adds there. Returns { text, keyPoints } or null (the card goes straight to the reveal).
  function voiceFollowUpFor(db, attempt, q, rng) {
    const r = typeof rng === 'function' ? rng : Math.random;
    const roundTrack = db && db.tracks && attempt ? db.tracks[attempt.trackId] : null;
    if (!q || !roundTrack || !roundTrack.shared) return null;
    const own = (Array.isArray(q.followUps) ? q.followUps : []).filter((f) => isObj(f) && typeof f.text === 'string' && f.text.trim());
    if (own.length) { const f = own[Math.floor(r() * own.length) % own.length]; return { text: f.text.trim(), keyPoints: Array.isArray(f.keyPoints) ? f.keyPoints.filter((x) => typeof x === 'string') : [] }; }
    const cardTrack = db.tracks[cardTrackId(attempt, q)];
    const key = q.origin && q.origin.qid ? q.origin.qid : q.id;
    const list = cardTrack && cardTrack.shared && Object.prototype.hasOwnProperty.call(VOICE_FOLLOWUPS, key) ? VOICE_FOLLOWUPS[key] : null;
    if (!list || !list.length) return null;
    return { text: list[Math.floor(r() * list.length) % list.length], keyPoints: [] };
  }

  // The end of a voice run: cards the person never reached (not shown, flagged, rated or answered out loud) leave the run, so they can never count as missed. Returns how many stay.
  // A card was reached when its answer was shown, flagged, rated, or answered out loud (the spoken time is kept even if the round ended during the follow-up).
  function voiceCardReached(attempt, q) {
    if (!isVoiceAttempt(attempt) || !q) return false;
    return !!(attempt.checked[q.id] || attempt.flagged[q.id] || (attempt.answers[q.id] && attempt.answers[q.id].length) || (isObj(attempt.voice.spokeMs) && Number.isFinite(attempt.voice.spokeMs[q.id])));
  }
  function voiceTrim(attempt) {
    if (!isVoiceAttempt(attempt) || attempt.status !== 'in-progress') return { kept: attempt && Array.isArray(attempt.questions) ? attempt.questions.length : 0, dropped: 0 };
    const keep = attempt.questions.filter((q) => voiceCardReached(attempt, q));
    const dropped = attempt.questions.length - keep.length;
    const ids = {};
    keep.forEach((q) => { ids[q.id] = true; });
    ['answers', 'checked', 'flagged', 'ticks'].forEach((k) => { if (isObj(attempt[k])) Object.keys(attempt[k]).forEach((id) => { if (!ids[id]) delete attempt[k][id]; }); });
    ['spokeMs', 'followUp', 'tags', 'recorded', 'recordedF'].forEach((k) => { if (isObj(attempt.voice[k])) Object.keys(attempt.voice[k]).forEach((id) => { if (!ids[id]) delete attempt.voice[k][id]; }); });
    attempt.questions = keep;
    attempt.currentIndex = Math.max(0, Math.min(attempt.currentIndex || 0, keep.length - 1));
    return { kept: keep.length, dropped };
  }
  // True when a voice run has nothing worth saving (no card was reached).
  const voiceIsEmpty = (attempt) => isVoiceAttempt(attempt) && !attempt.questions.some((q) => voiceCardReached(attempt, q));

  // Auto-finish (rewritten in 1.5.0): decides from the sound level (0 to 1, about 10 readings a second; the level is measured on the voice band only, see voice.js) when the
  // person has finished answering. Why it was rewritten: the old rule followed the quietest readings of the room, capped its line at 0.08 and restarted the 7 seconds on
  // any 0.15 s noise, so a room with a fan, a cough or a gain-pumping microphone almost never ended an answer.
  //   - The room's noise CEILING is measured, not guessed: from the thinking gap (silenceCeiling) or the last Room check, else learned from the first readings. It is kept
  //     up to date from the readings that are not speech (their 90th percentile), so a room that slowly gets louder is followed.
  //   - The line is a fixed margin above the ceiling (1.6 times, at least +0.006); once the person has spoken it stays between 0.12 and 0.25 of their own speech level
  //     (the peak of the recent speech readings; 1.6.1: it was 0.3 to 0.55, which counted a soft sentence after a loud one as silence and cut people off).
  //   - The ceiling that follows the readings is kept within 1.6 times the measured one (`driftMax`), unless a steady noise was recognised: soft speech cannot pull it up (1.6.1).
  //   - SPEECH is a loud reading that comes with at least 3 other loud readings among the last 6 (0.4 s of sound): a click or a cough does not restart the count.
  //     Every other reading, even a lone loud one, counts as quiet. The wait (5, 7, 10 or 15 seconds, 7 by default: the setting "voiceQuiet") of that after speech was heard ends the answer.
  //   - WEAK (1.6.1): when the person's voice is under 2 times the room ceiling (`minSnr`) the rule cannot tell them apart, so it never ends the answer and the screen says to tap Stop/Done.
  //   - STEADY sound (loud, but varying less than 18 percent over the last second, as a fan or a hum does; or varying less than 30 percent and clearly quieter than the person's voice) is not speech. It does not count as speech, and after 4 seconds the
  //     ceiling is raised to it (`noisy` is set so the screen can say the room is noisy).
  //   - Time while the voice itself is talking is ignored. Readings that stop (page hidden) are never counted as quiet (a step is at most 0.3 s).
  // A person who never speaks, or a room where voice and noise are about as loud, never ends by itself: Done or Stop ends the answer.
  const SILENCE = { quietMs: VOICE_QUIET_MS, minSpeechMs: 500, minThreshold: 0.012, maxGuess: 0.03, margin: 1.6, add: 0.006, peakShare: 0.25, peakFloor: 0.12, driftMax: 1.6, minSnr: 2, steadyCvQuiet: 0.3, steadyShare: 0.6, denseOf: 6, denseNeed: 4, steadyCv: 0.18, steadyMs: 4000, settleMs: 1500, calMin: 10, calSpread: 6, maxStepMs: 300, hintMs: 4000 };
  const pctOf = (arr, p) => { const a = arr.slice().sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : 0; };
  const cvOf = (arr) => { if (arr.length < 2) return 1; const m = arr.reduce((t, x) => t + x, 0) / arr.length; if (!(m > 0)) return 0; const v = arr.reduce((t, x) => t + (x - m) * (x - m), 0) / arr.length; return Math.sqrt(v) / m; };
  // The noise ceiling from readings taken while the room was quiet (the thinking gap or a Room check): their 90th percentile, or null when there are too few readings or they
  // are not a quiet room (their spread says the person was talking).
  function silenceCeiling(readings, opts) {
    const o = Object.assign({}, SILENCE, opts || {});
    const list = (Array.isArray(readings) ? readings : []).filter((x) => Number.isFinite(x) && x >= 0).map((x) => Math.min(1, x));
    if (list.length < o.calMin) return null;
    const hi = pctOf(list, 0.9), lo = Math.max(pctOf(list, 0.1), 0.0005);
    if (hi / lo > o.calSpread) return null;
    return Math.max(hi, 0.0005);
  }
  // True when the person's voice is hardly louder than the room (their level under minSnr times the room ceiling): the rule cannot tell voice from room then, so it never ends the answer.
  // (Not after a steady noise was recognised: the ceiling then follows it and the answer ends as before, see `noisy`.)
  const silenceWeak = (st) => st.heard && !st.noisy && st.peak < st.o.minSnr * (st.ceil != null ? st.ceil : st.threshold / st.o.margin);
  // opts: the times above, and `ceil` (a measured ceiling, from silenceCeiling or the Room check).
  function silenceNew(opts) {
    const o = Object.assign({}, SILENCE, opts || {});
    const fixed = Number.isFinite(o.ceil) && o.ceil > 0 ? Math.min(1, o.ceil) : null;
    return { o, ceil: fixed, fixed, lastAt: null, recent: [], quiet: [], flags: [], loud: [], peak: 0, speechMs: 0, sinceSpeech: 1e9, steadyFor: 0, noisy: false, weak: false, heard: false, quietMs: 0, ended: false, threshold: o.minThreshold };
  }
  function silenceFeed(st, level, now, ignore) {
    const o = st.o;
    if (st.ended) return st;
    const lv = Number.isFinite(level) && level > 0 ? Math.min(1, level) : 0;
    const dt = st.lastAt == null ? 0 : Math.max(0, Math.min(o.maxStepMs, now - st.lastAt));
    st.lastAt = now;
    if (ignore) { st.flags = []; return st; }
    st.recent.push(lv); if (st.recent.length > 20) st.recent.shift();
    const base = st.ceil != null ? st.ceil : Math.min(o.maxGuess, Math.max(o.minThreshold / o.margin, pctOf(st.recent, 0.3) * 1.5)); // until a ceiling is known: a guess from the quieter readings, never above 0.03
    let thr = Math.max(base * o.margin, base + o.add);
    if (st.peak > 0) thr = Math.min(Math.max(thr, o.peakFloor * st.peak), Math.max(o.peakShare * st.peak, base * 1.25)); // once this person's voice level is known: never below 0.12 of it (room noise well under the voice is not speech), never above 0.25 of it (or 1.25 times the room line)
    st.threshold = thr;
    const loud = lv > thr;
    st.flags.push(loud ? 1 : 0); if (st.flags.length > o.denseOf) st.flags.shift();
    const dense = loud && st.flags.reduce((t, x) => t + x, 0) >= o.denseNeed;
    const cv = st.recent.length >= 10 ? cvOf(st.recent.slice(-10)) : 1;
    const steady = dense && (cv < o.steadyCv || (st.peak > 0 && cv < o.steadyCvQuiet && lv < o.steadyShare * st.peak)); // steady, or only a little uneven and clearly quieter than this person's voice
    if (steady) {
      st.steadyFor += dt;
      if (st.steadyFor >= o.steadyMs) { st.ceil = Math.max(st.ceil || 0, pctOf(st.recent, 0.9)); st.steadyCeil = st.ceil; st.noisy = true; st.flags = []; st.steadyFor = 0; }
      return st; // steady sound is neither speech nor quiet
    }
    st.steadyFor = 0;
    if (dense) {
      st.speechMs += dt;
      st.sinceSpeech = 0;
      st.quietMs = 0;
      st.loud.push(Math.min(lv, 0.4)); if (st.loud.length > 40) st.loud.shift();
      if (st.speechMs >= o.minSpeechMs) { st.heard = true; st.peak = pctOf(st.loud, 0.5); } // the person's own level: the middle of the recent speech readings (one cough cannot move it)
      st.weak = silenceWeak(st);
      return st;
    }
    st.sinceSpeech += dt;
    if (!loud && st.sinceSpeech >= o.settleMs) { // a quiet reading, more than 1.5 s after speech (the dips between words must not raise the ceiling): it keeps the ceiling up to date
      st.quiet.push(lv); if (st.quiet.length > 60) st.quiet.shift();
      if (st.quiet.length >= 20) { const adaptive = pctOf(st.quiet, 0.9); st.ceil = st.fixed != null ? Math.max(Math.min(adaptive, Math.max(st.fixed * o.driftMax, st.steadyCeil || 0)), st.fixed * 0.6) : Math.max(adaptive, 0.0005); }
    }
    if (st.heard) {
      st.weak = silenceWeak(st);
      if (st.weak) { st.quietMs = 0; return st; } // never ends an answer it cannot hear properly (the card says so; the person taps Stop)
      st.quietMs += dt;
      if (st.quietMs >= o.quietMs) st.ended = true;
    }
    return st;
  }

  // The text read in Listen mode after the pause. `prepared` is the person's own prepared answer for the card (or '').
  function listenAnswerText(q, read, prepared, full) {
    const list = (full ? fullChecklistOf(q) : checklistOf(q)).filter((x) => typeof x === 'string' && x.trim()); // the full answer is read with its full list
    const walk = kindOf(q) === 'walkthrough';
    const points = () => (list.length ? (walk ? 'The steps, in order. ' : 'Key points. ') + list.map((t, i) => (walk ? 'Step ' + (i + 1) + '. ' : '') + String(t).trim().replace(/[.!?]+$/, '') + '.').join(' ') : '');
    let text = '';
    if (read === 'answer') text = answerView(q, full).answer.trim();
    else if (read === 'prepared') text = String(prepared || '').trim() || points();
    else text = points();
    return speakable(text || answerView(q, full).answer.trim());
  }

  return {
    APP_VERSION,
    FORMAT_VERSION,
    DB_VERSION,
    KINDS,
    PHASES,
    PHASE_LABEL,
    CUE_MAX,
    INTERVIEW_TIPS,
    MOCK_FORMATS,
    SEED_LEVEL,
    RATINGS,
    RATING_LABEL,
    STORY_THEMES,
    ANSWER_TEMPLATES,
    kindOf,
    fixedOrderReason,
    shuffleCopy,
    fingerprint,
    optionLabel,
    correctLabels,
    questionKey,
    getTrackPrefs,
    setTrackPref,
    migrateDb,
    historyStats,
    mockHistory,
    keepMissing,
    buildKeepMissingSet,
    withNudges,
    naturalCompare,
    partInfo,
    findPartGroups,
    buildMergedSet,
    mergePartGroup,
    topicSummary,
    buildTopicSet,
    areaStats,
    buildMockSet,
    planMock,
    PEER_TRACK_IDS, PEER_FORMATS, PEER_TAGS, PEER_NOTE_MAX, isPeerTrack, isPeerAttempt, peerTagName, peerAim, peerData, planPeer, buildPeerSet, createPeerAttempt,
    peerAnswerDone, peerRate, peerToggleTag, peerMarkHint, peerAskedCount, peerEndRound, peerSelfRate, peerComplete, peerSaveNote, peerBasis, peerViewAttempt, peerSummary, peerTagStats,
    VOICE_GAPS, VOICE_COUNTS, VOICE_QUIETS, NATURAL_MODES, VOICE_RATE_MIN, VOICE_RATE_MAX, VOICE_QUIET_MS, LISTEN_PAUSES, LISTEN_READS, VOICE_FOLLOWUPS, VOICE_HIDDEN_NAMES, VOICE_PREFERRED_NAMES, VOICE_LAST_NAMES, SILENCE, isVoiceAttempt, cleanVoiceSettings, speakable, speechChunks, voiceQuality, voiceChoices, voiceHiddenCount, voiceDefault,
    buildVoiceSet, createVoiceAttempt, voiceData, voiceSetSpoke, voiceSetFollowUp, voiceToggleTag, voiceMarkRecorded, voiceTagCounts, roomVerdict, voiceFollowUpFor, voiceCardReached, voiceTrim, voiceIsEmpty, silenceNew, silenceFeed, silenceCeiling, VOICE_KEEP, TAKE_MAX_MS, TAKE_MIN_MS, listenAnswerText,
    scopeTrackIds,
    phaseOf,
    seedFresh,
    applyPersonalSeed,
    applySeedUpdates,
    reviewData,
    buildPromptPack,
    validateTrack,
    validateQuestionSet,
    parseImport,
    gradeQuestion,
    createAttempt,
    tick,
    pauseAttempt,
    resumeAttempt,
    activeMs,
    remainingMs,
    isExpired,
    finishAttempt,
    restoreAttempt,
    currentQuestion,
    goTo,
    toggleOption,
    clearAnswer,
    toggleFlag,
    checkQuestion,
    revealCard,
    rateCard,
    checklistOf,
    fullChecklistOf,
    briefOf,
    briefKey,
    answerView,
    textHash,
    BRIEF_TEXT_MAX,
    toggleTick,
    suggestedRating,
    progressCounts,
    summarize,
    filterItems,
    missedQuestionIds,
    formatDuration,
    exportMissedMarkdown,
    wordCount,
    spokenSeconds,
    spokenLabel, cardHome, storyChoices,
    pickKey, themedQuestions, getPick, setPick, clearPick, pruneStoryPicks, pickUsage, pickedFor, questionsWithoutStory, suggestPicks, applyPicks, themeNameOf,
    newStory,
    cleanStory,
    saveStory,
    deleteStory,
    storiesList,
    storyCompleteness,
    matchStories,
    liveData,
    behavioralQuestions,
    saveAnswer,
    deleteAnswer,
    answersList, hintFor, hintCardKind, START_MAX, HINT_MAX, NUDGE_MAX,
    getInterview,
    saveInterview,
    clearInterview,
    interviewHasData,
    pickedOffer,
    fillParts,
    fillText,
    ROLE_TYPES,
    INTERVIEW_MAX_LEN,
    MAX_OFFERS,
    addSession,
    deleteSession,
    sessionsForTrack,
    createEmptyDb,
    normalizeDb,
    seedDb,
    setKey,
    addTrack,
    addQuestionSet,
    setsForTrack,
    attemptsForTrack,
    inProgressAttempts,
    saveAttempt,
    ROTATION_AUTO_CHOICES,
    mergeRotation,
    cleanGone,
    noteGone,
    IDLE_CHOICES,
    SYNC_FORMAT,
    SYNC_VERSION,
    cleanStudy,
    dateKey,
    addStudySpan,
    studyTotals,
    removeStudyDay,
    mergeStudy,
    timerNew,
    timerTouch,
    timerTick,
    timerStart,
    timerPause,
    timerResume,
    timerRunPaused,
    timerRunResumed,
    timerStop,
    timerElapsed,
    timerCommit,
    cleanTimer,
    formatClock,
    formatStudyTime,
    createStudyController,
    buildSyncFile,
    validateSyncFile,
    applySyncFile,
    syncSummaryText,
    VIDEO_ID_RE,
    VIDEO_PLAYLIST_RE,
    VIDEO_FILE_RE,
    VIDEO_NOTE_MAX,
    VIDEO_TITLE_MAX,
    parseVideoLink,
    parseVideoTime,
    formatVideoTime,
    emptyVideos,
    cleanVideos,
    videoAdd,
    videoRemove,
    videoSetState,
    videosList,
    videoCounts,
    applySeedVideos,
    validateImages,
    imagesFor,
    imagesByTrack,
    imageCount,
    IMAGE_FILE_RE,
    IMAGE_MAX_PER_TRACK,
    retireStarterItems,
    reorderStarterVideoGroups,
    homeTrackOrder,
    TRACK_RENAMES,
    mergeVideos,
    videoNameKey,
    matchVideoFiles,
    isKept,
    toggleKept,
    removeKept,
    keptCards,
    buildRotationSet,
    recordRotation,
    pruneRotation,
    deleteAttempt,
    deleteSet,
    deleteTrack,
    makeBackup,
    validateBackup,
    restoreBackup,
    parseDbText,
    serializeDb
  };
});
