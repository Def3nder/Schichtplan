// Einheitliche Fehlerbehandlung: JSON für /api, sonst Fehlerseite.
import { isApiRequest } from './auth.js';

export function notFoundHandler(req, res) {
  const msg = 'Seite nicht gefunden.';
  if (isApiRequest(req)) return res.status(404).json({ error: msg });
  return res.status(404).render('error', { title: 'Nicht gefunden', status: 404, message: msg });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
  if (status >= 500) {
    // Keine personenbezogenen Daten loggen: nur Methode, Pfad ohne Query und Fehler.
    console.error(`[${new Date().toISOString()}] ${req.method} ${req.path} ->`, err);
  }
  const message = status >= 500 ? 'Interner Fehler. Bitte später erneut versuchen.' : err.message;
  if (isApiRequest(req) || req.get('accept')?.includes('application/json')) {
    return res.status(status).json({ error: message });
  }
  return res.status(status).render('error', { title: `Fehler ${status}`, status, message });
}
