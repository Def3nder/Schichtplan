// Seiten: Monats- und Jahresansicht, Formular-Fallback, PDL-Übersicht.
import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { isPdl, requireRole, requireSelfOrPdl } from '../middleware/roles.js';
import { monthDates, nextMonthKey, prevMonthKey, parseMonthKey, toMonthKey } from '../domain/calendar.js';
import { toApiResult, weeklyHoursForMonth } from '../domain/balance.js';
import { dayHoursSchema, hoursSchema, overtimeMinutesSchema, parseOrThrow } from '../validation.js';
import { z } from 'zod';
import { HOUR_ROWS, SHIFT_FIELDS } from '../domain/shiftRows.js';
import { monthFromParams, parseYear, currentYearMonth, parseMonth } from './params.js';

const monthUrl = (userId, key) => {
  const { year, month } = parseMonthKey(key);
  return `/plan/${userId}/${year}/${String(month).padStart(2, '0')}`;
};

export default function planRoutes(ctx) {
  const router = Router();
  const self = requireSelfOrPdl(ctx);
  router.use(['/plan', '/overview'], requireAuth);

  async function commonLocals(req) {
    const shiftCodes = await ctx.repos.shiftCodes.list();
    const employees = isPdl(req.user)
      ? (await ctx.repos.users.list()).filter((u) => u.active).sort((a, b) => a.displayName.localeCompare(b.displayName, 'de'))
      : [];
    return { shiftCodes, employees, canEditPaidOut: isPdl(req.user) };
  }

  // Mitarbeiterauswahl / Navigation per GET-Formular (funktioniert ohne JS)
  router.get('/plan/go', async (req, res) => {
    const userId = isPdl(req.user) && req.query.userId ? String(req.query.userId) : req.user.id;
    const now = currentYearMonth();
    // Monats-Picker liefert "ym=JJJJ-MM"
    const ym = /^(\d{4})-(\d{2})$/.exec(String(req.query.ym || ''));
    const year = ym ? parseYear(ym[1]) : req.query.year ? parseYear(req.query.year) : now.year;
    if (req.query.view === 'year') return res.redirect(`/plan/${encodeURIComponent(userId)}/${year}`);
    const month = ym ? parseMonth(ym[2]) : req.query.month ? parseMonth(req.query.month) : now.month;
    return res.redirect(`/plan/${encodeURIComponent(userId)}/${year}/${String(month).padStart(2, '0')}`);
  });

  router.get('/plan/:userId/:year', self, async (req, res) => {
    const year = parseYear(req.params.year);
    const months = [];
    for (let m = 1; m <= 12; m++) {
      months.push(await ctx.services.plan.monthPayload(req.target, toMonthKey(year, m)));
    }
    res.render('plan-year', {
      title: `Dienstplan ${year} – ${req.target.displayName}`,
      year, months, target: req.target, ...(await commonLocals(req)),
    });
  });

  router.get('/plan/:userId/:year/:month', self, async (req, res) => {
    const { year, month, monthKey } = monthFromParams(req.params);
    const data = await ctx.services.plan.monthPayload(req.target, monthKey);
    res.render('plan-month', {
      title: `Dienstplan ${req.target.displayName}`,
      year, month, monthKey, data, target: req.target,
      prevUrl: monthUrl(req.target.id, prevMonthKey(monthKey)),
      nextUrl: monthUrl(req.target.id, nextMonthKey(monthKey)),
      todayKey: currentYearMonth().monthKey,
      ...(await commonLocals(req)),
    });
  });

  // Formular-Fallback ohne JavaScript: ganzer Monat auf einmal
  router.post('/plan/:userId/:year/:month', self, async (req, res) => {
    const { year, month, monthKey } = monthFromParams(req.params);
    const back = req.body.returnTo === 'year' ? `/plan/${req.target.id}/${year}` : monthUrl(req.target.id, monthKey);
    try {
      const days = {};
      for (const date of monthDates(year, month)) {
        const v = {};
        for (const f of SHIFT_FIELDS) {
          if (`${f}_${date}` in req.body) v[f] = String(req.body[`${f}_${date}`]).trim() || null;
        }
        if (`ot_${date}` in req.body) v.overtimeMinutes = parseOrThrow(overtimeMinutesSchema, req.body[`ot_${date}`]);
        for (const r of HOUR_ROWS) {
          if (`${r.field}_${date}` in req.body) v[r.field] = parseOrThrow(dayHoursSchema(r.fullLabel), req.body[`${r.field}_${date}`]);
        }
        if (Object.keys(v).length) days[date] = v;
      }
      const paidOutHours = isPdl(req.user) && 'paidOutHours' in req.body
        ? parseOrThrow(hoursSchema('Ausgezahlte Stunden'), req.body.paidOutHours)
        : undefined;
      const version = parseOrThrow(z.coerce.number().int().min(0), req.body.version);
      const reason = String(req.body.reason || '').trim().slice(0, 500) || undefined;
      const result = await ctx.services.plan.updateMonth({
        actor: req.user, target: req.target, month: monthKey, days, paidOutHours, reason, version,
      });
      req.flash('success', result.changes ? `${result.changes} Änderung(en) gespeichert.` : 'Keine Änderungen.');
    } catch (err) {
      if (!err.status || err.status >= 500) throw err;
      req.flash('error', err.message);
    }
    res.redirect(back);
  });

  router.get('/overview/:year/:month', requireRole('pdl'), async (req, res) => {
    const { year, month, monthKey } = monthFromParams(req.params);
    const users = (await ctx.repos.users.list())
      .filter((u) => u.active)
      .sort((a, b) => a.displayName.localeCompare(b.displayName, 'de'));
    const rows = [];
    for (const u of users) {
      const r = toApiResult(await ctx.services.summary.getMonth(u, monthKey));
      rows.push({ user: u, weeklyHours: weeklyHoursForMonth(u, monthKey), ...r });
    }
    res.render('overview', {
      title: 'Übersicht', year, month, monthKey, rows,
      prevKey: prevMonthKey(monthKey), nextKey: nextMonthKey(monthKey),
    });
  });

  router.get('/overview', requireAuth, requireRole('pdl'), (req, res) => {
    const { year, month } = currentYearMonth();
    res.redirect(`/overview/${year}/${String(month).padStart(2, '0')}`);
  });

  return router;
}
