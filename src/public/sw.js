// Service Worker für die Installation als App (Android/Chrome verlangt einen mit fetch-Handler).
// Bewusst OHNE Zwischenspeicher: Pläne und Salden kommen immer frisch vom Server, nie veraltet.
// Ist der Server nicht erreichbar, erscheint eine kurze Offline-Meldung statt der Browser-Fehlerseite.
'use strict';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

const OFFLINE_HTML = '<!DOCTYPE html><html lang="de"><head><meta charset="utf-8">'
  + '<meta name="viewport" content="width=device-width, initial-scale=1"><title>Dienstplan – offline</title>'
  + '<style>body{font-family:system-ui,sans-serif;background:#f4f5f7;color:#1f2933;display:grid;place-items:center;'
  + 'min-height:100vh;margin:0}div{background:#fff;border:1px solid #d5dae0;border-radius:8px;padding:1.5rem;'
  + 'max-width:22rem;text-align:center}h1{color:#1f4e79;font-size:1.2rem}</style></head><body><div>'
  + '<h1>Keine Verbindung</h1><p>Der Dienstplan ist gerade nicht erreichbar. Bitte Verbindung prüfen und '
  + 'die Seite neu laden.</p></div></body></html>';

self.addEventListener('fetch', (event) => {
  // Nur Seitenaufrufe behandeln; alles andere (API, CSS, JS) geht unverändert ans Netz.
  if (event.request.mode !== 'navigate') return;
  event.respondWith(
    fetch(event.request).catch(() => new Response(OFFLINE_HTML, {
      status: 503,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    })),
  );
});
