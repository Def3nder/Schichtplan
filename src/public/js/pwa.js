// Meldet den Service Worker an (Voraussetzung für "App installieren" unter Android/Chrome).
(function () {
  'use strict';
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(function () {
      // Ohne Service Worker funktioniert die Seite unverändert, nur nicht als installierbare App.
    });
  });
})();
