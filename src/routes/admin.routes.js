// Stammdatenverwaltung – nur PDL.
import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireRole } from '../middleware/roles.js';
import { ROLES } from '../services/user.service.js';
import { badRequest, notFound } from '../services/errors.js';
import {
  monthKeySchema, parseDecimal, parseOrThrow, startBalanceHoursSchema, weeklyHoursSchema,
} from '../validation.js';
import { weeklyHoursForMonth } from '../domain/balance.js';
import { currentYearMonth } from './params.js';
import { SHIFT_ROWS } from '../domain/shiftRows.js';

function userFormFromBody(body) {
  return {
    username: String(body.username || '').trim(),
    displayName: String(body.displayName || '').trim(),
    position: String(body.position || '').trim(),
    role: body.role,
    active: body.active === 'on' || body.active === 'true',
    weeklyHours: body.weeklyHours,
    weeklyHoursFrom: body.weeklyHoursFrom,
    startMonth: body.startMonth,
    startHours: body.startHours,
    password: body.password,
  };
}

function parseUserForm(f) {
  return {
    ...f,
    weeklyHours: parseOrThrow(weeklyHoursSchema, f.weeklyHours),
    weeklyHoursFrom: f.weeklyHoursFrom ? parseOrThrow(monthKeySchema, f.weeklyHoursFrom) : undefined,
    startBalance: {
      month: parseOrThrow(monthKeySchema, f.startMonth),
      hours: parseOrThrow(startBalanceHoursSchema, f.startHours),
    },
  };
}

export default function adminRoutes(ctx) {
  const router = Router();
  router.use(requireAuth, requireRole('pdl'));
  const svc = ctx.services.users;

  router.get('/users', async (req, res) => {
    const users = (await ctx.repos.users.list()).sort((a, b) => a.displayName.localeCompare(b.displayName, 'de'));
    const { monthKey } = currentYearMonth();
    res.render('admin/users', {
      title: 'Mitarbeiter', users, ROLES, weeklyHoursNow: (u) => weeklyHoursForMonth(u, monthKey),
    });
  });

  router.get('/users/new', (req, res) => {
    const { monthKey } = currentYearMonth();
    res.render('admin/user-form', {
      title: 'Mitarbeiter anlegen', isNew: true, error: null, ROLES,
      form: {
        username: '', displayName: '', position: '', role: 'employee', active: true,
        weeklyHours: '30', weeklyHoursFrom: monthKey, startMonth: monthKey, startHours: '0', password: '',
      },
    });
  });

  router.post('/users/new', async (req, res, next) => {
    const form = userFormFromBody(req.body);
    try {
      const parsed = parseUserForm(form);
      const user = await svc.createUser(req.user, parsed);
      req.flash('success', `${user.displayName} wurde angelegt.`);
      res.redirect('/admin/users');
    } catch (err) {
      if (err.status !== 400) return next(err);
      res.status(400).render('admin/user-form', {
        title: 'Mitarbeiter anlegen', isNew: true, error: err.message, ROLES, form: { ...form, password: '' },
      });
    }
  });

  async function loadUserOr404(id) {
    const u = await ctx.repos.users.findById(id);
    if (!u) throw notFound('Mitarbeiter nicht gefunden.');
    return u;
  }

  router.get('/users/:id/edit', async (req, res) => {
    const u = await loadUserOr404(req.params.id);
    const { monthKey } = currentYearMonth();
    res.render('admin/user-form', {
      title: `${u.displayName} bearbeiten`, isNew: false, error: null, ROLES, editUser: u,
      form: {
        username: u.username, displayName: u.displayName, position: u.position || '', role: u.role, active: u.active,
        weeklyHours: String(weeklyHoursForMonth(u, monthKey)).replace('.', ','), weeklyHoursFrom: monthKey,
        startMonth: u.startBalance?.month || monthKey, startHours: String(u.startBalance?.hours ?? 0).replace('.', ','),
      },
    });
  });

  router.post('/users/:id/edit', async (req, res, next) => {
    const u = await loadUserOr404(req.params.id);
    const form = userFormFromBody(req.body);
    try {
      const parsed = parseUserForm(form);
      if (!parsed.weeklyHoursFrom) throw badRequest('Bitte angeben, ab welchem Monat die Wochenstunden gelten.');
      if (u.id === req.user.id && (parsed.role !== 'pdl' || !parsed.active)) {
        throw badRequest('Eigene PDL-Rolle oder eigenen Zugang kann man nicht selbst entziehen.');
      }
      const { password, startMonth, startHours, ...fields } = parsed;
      await svc.updateUser(req.user, u.id, fields);
      req.flash('success', 'Änderungen gespeichert.');
      res.redirect('/admin/users');
    } catch (err) {
      if (err.status !== 400) return next(err);
      res.status(400).render('admin/user-form', {
        title: `${u.displayName} bearbeiten`, isNew: false, error: err.message, ROLES, editUser: u, form,
      });
    }
  });

  router.post('/users/:id/password', async (req, res) => {
    const u = await loadUserOr404(req.params.id);
    try {
      if (req.body.password !== req.body.password2) throw badRequest('Die Passwörter stimmen nicht überein.');
      await svc.resetPassword(req.user, u.id, req.body.password);
      req.flash('success', `Passwort für ${u.displayName} wurde zurückgesetzt.`);
    } catch (err) {
      if (err.status !== 400) throw err;
      req.flash('error', err.message);
    }
    res.redirect(`/admin/users/${u.id}/edit`);
  });

  router.get('/shift-codes', async (req, res) => {
    res.render('admin/shift-codes', { title: 'Dienstkürzel', codes: await ctx.repos.shiftCodes.list(), SHIFT_ROWS });
  });

  router.post('/shift-codes', async (req, res) => {
    // Felder: code_<i>, label_<i>, … ; i = 0..n (n = Neuanlage)
    const rows = [];
    const count = Math.min(Number(req.body.count) || 0, 100);
    for (let i = 0; i <= count; i++) {
      const code = String(req.body[`code_${i}`] || '').trim();
      if (!code) continue;
      const mode = req.body[`mode_${i}`] === 'daily' ? 'daily' : 'fixed';
      const hours = parseDecimal(req.body[`hours_${i}`]);
      rows.push({
        code,
        isNew: i === count,
        label: req.body[`label_${i}`],
        timeFrom: String(req.body[`timeFrom_${i}`] || '').trim(),
        timeTo: String(req.body[`timeTo_${i}`] || '').trim(),
        hoursMode: mode,
        hours: mode === 'daily' ? undefined : hours,
        autoHours: req.body[`autoHoursFromHours_${i}`] ? hours : parseDecimal(req.body[`autoHours_${i}`]),
        category: req.body[`category_${i}`],
        color: req.body[`color_${i}`],
        textColor: req.body[`textColor_${i}`],
        active: req.body[`active_${i}`] === 'on',
      });
    }
    try {
      const n = await svc.saveShiftCodes(req.user, rows);
      req.flash('success', n ? `${n} Kürzel gespeichert.` : 'Keine Änderungen.');
    } catch (err) {
      if (err.status !== 400) throw err;
      req.flash('error', err.message);
    }
    res.redirect('/admin/shift-codes');
  });

  return router;
}
