// Autorisierung: Mitarbeiter sehen/bearbeiten nur eigene Daten, PDL alles.
import { forbidden, notFound } from '../services/errors.js';

export const isPdl = (user) => user?.role === 'pdl';

export function requireRole(role) {
  return (req, res, next) => {
    if (req.user?.role === role) return next();
    return next(forbidden());
  };
}

/**
 * Erlaubt Zugriff, wenn :param der eigene Nutzer ist oder der Nutzer PDL ist.
 * Lädt den Zielnutzer nach req.target.
 */
export function requireSelfOrPdl(ctx, param = 'userId') {
  return async (req, res, next) => {
    const id = req.params[param];
    if (!isPdl(req.user) && id !== req.user?.id) return next(forbidden());
    const target = id === req.user.id ? req.user : await ctx.repos.users.findById(id);
    if (!target) return next(notFound('Mitarbeiter nicht gefunden.'));
    req.target = target;
    res.locals.target = target;
    return next();
  };
}
