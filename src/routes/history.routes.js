// Änderungshistorie: Mitarbeiter sehen nur Änderungen an ihren eigenen Daten, PDL alles.
import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireSelfOrPdl } from '../middleware/roles.js';
import { isValidMonthKey } from '../domain/calendar.js';

export const FIELD_LABELS = {
  shift: 'Dienst',
  baumschulenEarly: 'Baumschulenstr. früh',
  baumschulenLate: 'Baumschulenstr. spät',
  baumschulen: 'Baumschulenstraße (alt)',
  baumschulenHours: 'Std. Baumschulenstraße',
  kreuzbergEarly: 'Kreuzberg früh',
  kreuzbergLate: 'Kreuzberg spät',
  kreuzberg: 'Kreuzberg (alt)',
  kreuzbergHours: 'Std. Kreuzberg',
  night: 'Nacht',
  overtimeMinutes: 'Mehrarbeit',
  overtime: 'Mehrarbeit (Std., alt)',
  paidOutHours: 'Ausgezahlt',
  weeklyHours: 'Wochenstunden',
  startBalance: 'Startwert Übertrag',
  user: 'Mitarbeiter',
  shiftCode: 'Dienstkürzel',
};

function readFilters(query) {
  const month = isValidMonthKey(query.month) ? query.month : '';
  const field = FIELD_LABELS[query.field] ? query.field : '';
  return { month, field };
}

export default function historyRoutes(ctx) {
  const router = Router();
  router.use('/history', requireAuth);

  async function render(req, res, targetUserId, target) {
    const filters = readFilters(req.query);
    const entries = (await ctx.repos.audit.query({
      targetUserId: targetUserId || undefined, month: filters.month || undefined, field: filters.field || undefined,
    })).slice(0, 1000);
    const users = await ctx.repos.users.list();
    const names = Object.fromEntries(users.map((u) => [u.id, u.displayName]));
    res.render('history', {
      title: 'Änderungshistorie', entries, filters, target, names, FIELD_LABELS,
      basePath: target ? `/history/${target.id}` : '/history',
      users: req.user.role === 'pdl' ? users.sort((a, b) => a.displayName.localeCompare(b.displayName, 'de')) : [],
    });
  }

  // PDL: gesamte Historie (inkl. Dienstkürzel-Änderungen)
  router.get('/history', (req, res) => {
    if (req.user.role !== 'pdl') return res.redirect(`/history/${req.user.id}`);
    if (req.query.user) {
      // Mitarbeiterauswahl im Filterformular -> auf Mitarbeiter-Historie umleiten, Filter beibehalten
      const { month, field } = readFilters(req.query);
      const qs = new URLSearchParams(Object.entries({ month, field }).filter(([, v]) => v)).toString();
      return res.redirect(`/history/${encodeURIComponent(String(req.query.user))}${qs ? `?${qs}` : ''}`);
    }
    return render(req, res, null, null);
  });
  router.get('/history/:userId', requireSelfOrPdl(ctx), (req, res) => render(req, res, req.target.id, req.target));

  return router;
}
