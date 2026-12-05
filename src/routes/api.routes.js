// JSON-Endpunkte für das Inline-Editieren.
import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireRole, requireSelfOrPdl } from '../middleware/roles.js';
import { berlinHolidays } from '../domain/holidays.js';
import { toApiResult } from '../domain/balance.js';
import { parseOrThrow, patchDaySchema, paidOutSchema } from '../validation.js';
import { monthFromParams, parseYear } from './params.js';

export default function apiRoutes(ctx) {
  const router = Router();
  const self = requireSelfOrPdl(ctx);

  router.get('/holidays/:year', requireAuth, (req, res) => {
    res.json(berlinHolidays(parseYear(req.params.year)));
  });

  router.use(requireAuth);

  router.get('/plan/:userId/:year/:month', self, async (req, res) => {
    const { monthKey } = monthFromParams(req.params);
    res.json(await ctx.services.plan.monthPayload(req.target, monthKey));
  });

  router.patch('/plan/:userId/:year/:month/days/:date', self, async (req, res) => {
    const { monthKey } = monthFromParams(req.params);
    const body = parseOrThrow(patchDaySchema, req.body || {});
    const result = await ctx.services.plan.updateDay({
      actor: req.user, target: req.target, month: monthKey, date: req.params.date, ...body,
    });
    res.json(result);
  });

  router.put('/plan/:userId/:year/:month/paid-out', requireRole('pdl'), self, async (req, res) => {
    const { monthKey } = monthFromParams(req.params);
    const body = parseOrThrow(paidOutSchema, req.body || {});
    const result = await ctx.services.plan.setPaidOut({
      actor: req.user, target: req.target, month: monthKey, ...body,
    });
    res.json(result);
  });

  router.get('/summary/:userId/:year', self, async (req, res) => {
    const year = parseYear(req.params.year);
    const months = await ctx.services.summary.getYear(req.target, year);
    res.json({
      userId: req.target.id,
      year,
      months: months.map((m) => {
        const { days, ...rest } = toApiResult(m);
        return rest;
      }),
    });
  });

  return router;
}
