// Lädt den angemeldeten Nutzer aus der Session; erzwingt Anmeldung.
import { HttpError } from '../services/errors.js';

export const isApiRequest = (req) => req.originalUrl.startsWith('/api/');

export function loadUser(ctx) {
  return async (req, res, next) => {
    req.user = null;
    const id = req.session?.userId;
    if (id) {
      const user = await ctx.repos.users.findById(id);
      if (user && user.active) {
        req.user = user;
      } else {
        // Nutzer gelöscht/deaktiviert -> Session beenden
        delete req.session.userId;
      }
    }
    res.locals.currentUser = req.user;
    res.locals.isPdl = req.user?.role === 'pdl';
    next();
  };
}

export function requireAuth(req, res, next) {
  if (req.user) return next();
  if (isApiRequest(req)) return next(new HttpError(401, 'Nicht angemeldet.'));
  const target = req.method === 'GET' ? `?next=${encodeURIComponent(req.originalUrl)}` : '';
  return res.redirect(`/login${target}`);
}
