import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth } from '../middleware/auth.js';
import { ensureCsrfToken } from '../middleware/csrf.js';
import { currentYearMonth } from './params.js';

/** Nur relative, lokale Weiterleitungsziele zulassen (kein Open Redirect). */
function safeNext(next) {
  return typeof next === 'string' && /^\/(?![/\\])/.test(next) ? next : '/';
}

/** Rücksprungziel für "Abbrechen": Pfad aus dem Referer, nur gleiche Seite, sonst "/". */
function backFromReferer(req) {
  try {
    const host = req.get('host');
    const ref = new URL(req.get('referer') || '', `${req.protocol}://${host}`);
    if (ref.host !== host || ref.pathname === '/account/password') return '/';
    return safeNext(ref.pathname + ref.search);
  } catch {
    return '/';
  }
}

export default function authRoutes(ctx) {
  const router = Router();
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: ctx.config.loginRateLimit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    handler: (req, res) => res.status(429).render('login', {
      title: 'Anmelden', error: 'Zu viele Anmeldeversuche. Bitte in 15 Minuten erneut versuchen.', username: req.body?.username || '', next: '/',
    }),
  });

  router.get('/login', (req, res) => {
    if (req.user) return res.redirect('/');
    return res.render('login', { title: 'Anmelden', error: null, username: '', next: safeNext(req.query.next) });
  });

  router.post('/login', loginLimiter, async (req, res, next) => {
    const { username, password } = req.body;
    const user = await ctx.services.users.verifyLogin(username, password);
    if (!user) {
      return res.status(401).render('login', {
        title: 'Anmelden', error: 'Benutzername oder Passwort falsch.', username: username || '', next: safeNext(req.body.next),
      });
    }
    // Session-Fixation verhindern
    return req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.userId = user.id;
      ensureCsrfToken(req);
      return req.session.save((err2) => (err2 ? next(err2) : res.redirect(safeNext(req.body.next))));
    });
  });

  router.post('/logout', (req, res, next) => {
    req.session.destroy((err) => {
      if (err) return next(err);
      res.clearCookie('dp.sid');
      return res.redirect('/login');
    });
  });

  router.get('/', requireAuth, (req, res) => {
    const { year, month } = currentYearMonth();
    res.redirect(`/plan/${req.user.id}/${year}/${String(month).padStart(2, '0')}`);
  });

  router.get('/account/password', requireAuth, (req, res) => {
    res.render('account-password', { title: 'Passwort ändern', error: null, back: backFromReferer(req) });
  });

  router.post('/account/password', requireAuth, async (req, res, next) => {
    const { currentPassword, newPassword, newPassword2 } = req.body;
    try {
      if (newPassword !== newPassword2) throw Object.assign(new Error('Die neuen Passwörter stimmen nicht überein.'), { status: 400 });
      await ctx.services.users.changeOwnPassword(req.user, currentPassword, newPassword);
      req.flash('success', 'Passwort wurde geändert.');
      return res.redirect(safeNext(req.body.back));
    } catch (err) {
      if (err.status === 400) {
        return res.status(400).render('account-password', {
          title: 'Passwort ändern', error: err.message, back: safeNext(req.body.back),
        });
      }
      return next(err);
    }
  });

  return router;
}
