'use strict';
/* Interview Prep v1.12 Mobile: offline worker. The build step stamps the version below with a hash of every file,
   so any change to the app makes browsers fetch and install a new copy. The cache names start with "interviewprep-mobile-"
   so this worker never touches the caches of another app on the same address (for example Exam Prep Mobile). */
const VERSION = 'interviewprep-mobile-a5a581696f51';
const FILES = ["./","index.html","style.css","core.js","quick.js","voice.js","rec.js","natural.js","mobile-logic.js","seed.js","storage.js","boot.js","ui.js","manifest.webmanifest","icons/icon-192.png","icons/icon-512.png","icons/apple-touch-icon.png","icons/favicon-32.png","audio/natural-index.js","images/ci-cd-pipeline-t.jpg","images/ci-cd-pipeline.png","images/iac-tools-compared-t.jpg","images/iac-tools-compared.png","images/linux-commands-t.jpg","images/linux-commands.jpg","images/powershell-commands-t.jpg","images/powershell-commands.jpg"];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)));
});
self.addEventListener('message', (e) => { if (e.data === 'SKIP_WAITING') self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.indexOf('interviewprep-mobile-') === 0 && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).catch(() => (req.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});
