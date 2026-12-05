// CSRF-Schutz (Synchronizer-Token in der Session).
// Formulare senden das Token als Feld "_csrf", fetch-Aufrufe im Header "X-CSRF-Token".
import crypto from 'node:crypto';
import { HttpError } from '../services/errors.js';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

export function ensureCsrfToken(req) {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString('base64url');
  return req.session.csrfToken;
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

export function csrfProtection(req, res, next) {
  if (SAFE.has(req.method)) {
    res.locals.csrfToken = ensureCsrfToken(req);
    return next();
  }
  const expected = req.session?.csrfToken;
  const sent = req.get('x-csrf-token') || req.body?._csrf;
  if (!expected || !sent || !safeEqual(expected, sent)) {
    return next(new HttpError(403, 'Sitzung abgelaufen oder ungültiges Formular. Bitte Seite neu laden.'));
  }
  res.locals.csrfToken = expected;
  return next();
}
