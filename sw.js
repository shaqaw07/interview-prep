'use strict';
/* Interview Prep v1.13 Mobile: offline worker. The build step stamps the version below with a hash of every file,
   so any change to the app makes browsers fetch and install a new copy. The cache names start with "interviewprep-mobile-"
   so this worker never touches the caches of another app on the same address (for example Exam Prep Mobile). */
const VERSION = 'interviewprep-mobile-bd4cb24d53de';
const FILES = ["./","index.html","style.css","core.js","quick.js","voice.js","rec.js","natural.js","mobile-logic.js","seed.js","storage.js","boot.js","ui.js","manifest.webmanifest","icons/icon-192.png","icons/icon-512.png","icons/apple-touch-icon.png","icons/favicon-32.png","audio/natural-index.js","images/active-directory-cheat-sheet-t.jpg","images/active-directory-cheat-sheet.jpg","images/aws-system-design-map-t.jpg","images/aws-system-design-map.jpg","images/azure-az104-notes-0-t.jpg","images/azure-az104-notes-0.jpg","images/azure-az104-notes-1-t.jpg","images/azure-az104-notes-1.jpg","images/azure-az104-notes-10-t.jpg","images/azure-az104-notes-10.jpg","images/azure-az104-notes-2-t.jpg","images/azure-az104-notes-2.jpg","images/azure-az104-notes-3-t.jpg","images/azure-az104-notes-3.jpg","images/azure-az104-notes-4-t.jpg","images/azure-az104-notes-4.jpg","images/azure-az104-notes-5-t.jpg","images/azure-az104-notes-5.jpg","images/azure-az104-notes-6-t.jpg","images/azure-az104-notes-6.jpg","images/azure-az104-notes-7-t.jpg","images/azure-az104-notes-7.jpg","images/azure-az104-notes-8-t.jpg","images/azure-az104-notes-8.jpg","images/azure-az104-notes-9-t.jpg","images/azure-az104-notes-9.jpg","images/azure-cloud-services-t.jpg","images/azure-cloud-services.jpg","images/ci-cd-pipeline-t.jpg","images/ci-cd-pipeline.png","images/cisco-ios-commands-t.jpg","images/cisco-ios-commands.jpg","images/cloud-comparison-t.jpg","images/cloud-comparison.jpg","images/iac-tools-compared-t.jpg","images/iac-tools-compared.png","images/linux-commands-t.jpg","images/linux-commands.jpg","images/linux-permissions-octal-t.jpg","images/linux-permissions-octal.jpg","images/linux-permissions-terminal-t.jpg","images/linux-permissions-terminal.jpg","images/powershell-commands-t.jpg","images/powershell-commands.jpg","images/subnetting-chart-t.jpg","images/subnetting-chart.jpg"];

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
