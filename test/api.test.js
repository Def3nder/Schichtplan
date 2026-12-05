import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { createApp } from '../src/app.js';

let dataDir;
let app;
let ctx;
let pdl;
let anna;
let ben;
const PW = 'geheim-12345';

async function login(username, password = PW) {
  const agent = request.agent(app);
  const page = await agent.get('/login');
  const token = /name="_csrf" value="([^"]+)"/.exec(page.text)[1];
  const res = await agent.post('/login').type('form').send({ _csrf: token, username, password, next: '/' });
  assert.equal(res.status, 302, `Login ${username}`);
  // Nach Login wird das CSRF-Token erneuert -> von einer Seite lesen
  const home = await agent.get(`/plan/${(await ctx.repos.users.findByUsername(username)).id}/2026/09`);
  agent.csrf = /<meta name="csrf-token" content="([^"]+)"/.exec(home.text)[1];
  return agent;
}

const patchDay = (agent, userId, date, body) => agent
  .patch(`/api/plan/${userId}/2026/09/days/${date}`)
  .set('X-CSRF-Token', agent.csrf)
  .send(body);

before(async () => {
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dienstplan-test-'));
  app = createApp({
    isProd: false, sessionSecret: 'test-secret', dataDir, bcryptCost: 4, sessionMaxAgeHours: 1,
    loginRateLimit: 1000, pruneIntervalMs: 0, company: { name: 'Test GmbH', address: 'Teststr. 1', phone: '0', ik: '1' },
  });
  ctx = app.locals.ctx;
  const system = { id: 'system', displayName: 'System' };
  const base = { password: PW, position: 'Fachkraft', weeklyHours: 30, active: true };
  pdl = await ctx.services.users.createUser(system, { ...base, username: 'pdl', displayName: 'Leitung, Paula', role: 'pdl', startBalance: { month: '2026-09', hours: 0 } });
  anna = await ctx.services.users.createUser(pdl, { ...base, username: 'anna', displayName: 'Arm, Anna', role: 'employee', startBalance: { month: '2026-09', hours: 10 } });
  ben = await ctx.services.users.createUser(pdl, { ...base, username: 'ben', displayName: 'Bauer, Ben', role: 'employee', startBalance: { month: '2026-09', hours: 0 } });
});

after(async () => {
  ctx.sessionStore?.close();
  await fs.rm(dataDir, { recursive: true, force: true });
});

describe('Anmeldung', () => {
  test('falsches Passwort -> 401, API ohne Login -> 401', async () => {
    const agent = request.agent(app);
    const page = await agent.get('/login');
    const token = /name="_csrf" value="([^"]+)"/.exec(page.text)[1];
    const res = await agent.post('/login').type('form').send({ _csrf: token, username: 'anna', password: 'falsch' });
    assert.equal(res.status, 401);
    const api = await request(app).get(`/api/plan/${anna.id}/2026/09`);
    assert.equal(api.status, 401);
  });

  test('Seite ohne Login leitet zum Login', async () => {
    const res = await request(app).get(`/plan/${anna.id}/2026/09`);
    assert.equal(res.status, 302);
    assert.match(res.headers.location, /^\/login/);
  });

  test('POST ohne CSRF-Token -> 403', async () => {
    const agent = await login('anna');
    const res = await agent.patch(`/api/plan/${anna.id}/2026/09/days/2026-09-01`).send({ shift: 'F6', version: 0 });
    assert.equal(res.status, 403);
  });
});

describe('Berechtigungen Mitarbeiter', () => {
  test('darf fremden Plan nicht lesen oder ändern (403)', async () => {
    const agent = await login('anna');
    assert.equal((await agent.get(`/api/plan/${ben.id}/2026/09`)).status, 403);
    assert.equal((await agent.get(`/plan/${ben.id}/2026/09`)).status, 403);
    assert.equal((await agent.get(`/plan/${ben.id}/2026`)).status, 403);
    assert.equal((await agent.get(`/api/summary/${ben.id}/2026`)).status, 403);
    assert.equal((await patchDay(agent, ben.id, '2026-09-01', { shift: 'F6', version: 0 })).status, 403);
  });

  test('darf fremde Historie, Übersicht und Verwaltung nicht sehen', async () => {
    const agent = await login('anna');
    assert.equal((await agent.get(`/history/${ben.id}`)).status, 403);
    assert.equal((await agent.get('/overview/2026/09')).status, 403);
    assert.equal((await agent.get('/admin/users')).status, 403);
    assert.equal((await agent.get('/admin/shift-codes')).status, 403);
    const own = await agent.get('/history');
    assert.equal(own.status, 302);
    assert.equal(own.headers.location, `/history/${anna.id}`);
  });

  test('darf paid-out nicht setzen (403), auch nicht beim eigenen Plan', async () => {
    const agent = await login('anna');
    const res = await agent.put(`/api/plan/${anna.id}/2026/09/paid-out`).set('X-CSRF-Token', agent.csrf).send({ hours: 5, version: 0 });
    assert.equal(res.status, 403);
  });

  test('Formular-Fallback ignoriert Auszahlung von Mitarbeitern', async () => {
    const agent = await login('ben');
    const cur = (await agent.get(`/api/plan/${ben.id}/2026/09`)).body;
    const res = await agent.post(`/plan/${ben.id}/2026/09`).type('form')
      .send({ _csrf: agent.csrf, version: cur.version, 'shift_2026-09-02': 'S6', paidOutHours: '50' });
    assert.equal(res.status, 302);
    const after = (await agent.get(`/api/plan/${ben.id}/2026/09`)).body;
    assert.equal(after.paidOut, 0);
    assert.equal(after.days[1].shift, 'S6');
  });
});

describe('Planänderungen', () => {
  test('PATCH speichert, berechnet Summen und schreibt Audit-Eintrag (alt -> neu)', async () => {
    const agent = await login('anna');
    let res = await patchDay(agent, anna.id, '2026-09-10', { shift: 'S6', version: 0, reason: 'Erstplanung' });
    assert.equal(res.status, 200);
    assert.equal(res.body.version, 1);
    assert.equal(res.body.plan, 6);
    assert.equal(res.body.carryIn, 10);
    res = await patchDay(agent, anna.id, '2026-09-10', { shift: 'F6', overtimeMinutes: '90', version: 1, reason: 'Tausch mit Kollegin' });
    assert.equal(res.status, 200);
    assert.equal(res.body.version, 2);
    assert.equal(res.body.overtime, 1.5);
    const day = res.body.days.find((d) => d.date === '2026-09-10');
    assert.equal(day.shift, 'F6');
    assert.equal(day.overtime, 1.5);
    assert.equal(day.overtimeMinutes, 90);

    const audit = await ctx.repos.audit.query({ targetUserId: anna.id, month: '2026-09' });
    const shiftChange = audit.find((e) => e.field === 'shift' && e.old === 'S6');
    assert.ok(shiftChange, 'Audit für Schichtwechsel vorhanden');
    assert.equal(shiftChange.new, 'F6');
    assert.equal(shiftChange.actorId, anna.id);
    assert.equal(shiftChange.reason, 'Tausch mit Kollegin');
    assert.equal(shiftChange.date, '2026-09-10');
    const ot = audit.find((e) => e.field === 'overtimeMinutes');
    assert.deepEqual([ot.old, ot.new], [0, 90]);

    const hist = await agent.get(`/history/${anna.id}`);
    assert.equal(hist.status, 200);
    assert.match(hist.text, /Tausch mit Kollegin/);
  });

  test('Versionskonflikt -> 409', async () => {
    const agent = await login('anna');
    const cur = (await agent.get(`/api/plan/${anna.id}/2026/09`)).body;
    const res = await patchDay(agent, anna.id, '2026-09-11', { shift: 'F6', version: cur.version - 1 });
    assert.equal(res.status, 409);
    assert.match(res.body.error, /zwischenzeitlich geändert/);
  });

  test('ungültiges Kürzel -> 400, ungültige Mehrarbeit -> 400, Datum außerhalb des Monats -> 400', async () => {
    const agent = await login('anna');
    const { version } = (await agent.get(`/api/plan/${anna.id}/2026/09`)).body;
    assert.equal((await patchDay(agent, anna.id, '2026-09-11', { shift: 'XX', version })).status, 400);
    assert.equal((await patchDay(agent, anna.id, '2026-09-11', { overtimeMinutes: '30,5', version })).status, 400);
    assert.equal((await patchDay(agent, anna.id, '2026-09-11', { overtimeMinutes: 1441, version })).status, 400);
    assert.equal((await patchDay(agent, anna.id, '2026-09-11', { overtimeMinutes: 'abc', version })).status, 400);
    assert.equal((await patchDay(agent, anna.id, '2026-09-11', { baumschulenHours: '0,3', version })).status, 400);
    assert.equal((await patchDay(agent, anna.id, '2026-09-11', { kreuzbergHours: 25, version })).status, 400);
    assert.equal((await patchDay(agent, anna.id, '2026-10-01', { shift: 'F6', version })).status, 400);
    assert.equal((await patchDay(agent, anna.id, '2026-09-31', { shift: 'F6', version })).status, 400);
  });

  test('gleichzeitige Änderungen mit derselben Version: genau eine gewinnt, Rest 409', async () => {
    const agent = await login('ben');
    const { version } = (await agent.get(`/api/plan/${ben.id}/2026/09`)).body;
    const dates = ['2026-09-14', '2026-09-15', '2026-09-16', '2026-09-17', '2026-09-18'];
    const results = await Promise.all(dates.map((d) => patchDay(agent, ben.id, d, { shift: 'F6', version })));
    const statuses = results.map((r) => r.status).sort();
    assert.deepEqual(statuses, [200, 409, 409, 409, 409]);
    const after = (await agent.get(`/api/plan/${ben.id}/2026/09`)).body;
    assert.equal(after.version, version + 1);
  });
});

describe('PDL', () => {
  test('sieht und bearbeitet fremde Pläne, Auszahlung reduziert Saldo und Übertrag', async () => {
    const agent = await login('pdl');
    const cur = (await agent.get(`/api/plan/${anna.id}/2026/09`)).body;
    assert.equal((await agent.get(`/plan/${anna.id}/2026/09`)).status, 200);
    assert.equal((await agent.get(`/plan/${anna.id}/2026`)).status, 200);

    const res = await agent.put(`/api/plan/${anna.id}/2026/09/paid-out`).set('X-CSRF-Token', agent.csrf)
      .send({ hours: '1,5', version: cur.version, reason: 'Auszahlung September' });
    assert.equal(res.status, 200);
    assert.equal(res.body.paidOut, 1.5);
    assert.equal(res.body.balance, Math.round((cur.balance - 1.5) * 100) / 100);

    const oct = (await agent.get(`/api/plan/${anna.id}/2026/10`)).body;
    assert.equal(oct.carryIn, res.body.balance);

    const audit = await ctx.repos.audit.query({ targetUserId: anna.id, field: 'paidOutHours' });
    assert.equal(audit[0].actorId, pdl.id);
    assert.equal(audit[0].new, 1.5);

    const sum = (await agent.get(`/api/summary/${anna.id}/2026`)).body;
    assert.equal(sum.months.length, 12);
    assert.equal(sum.months[8].balance, res.body.balance);
    assert.equal(sum.months[7].balance, null); // vor Startmonat
  });

  test('Übersicht, Verwaltung und gesamte Historie erreichbar', async () => {
    const agent = await login('pdl');
    const ov = await agent.get('/overview/2026/09');
    assert.equal(ov.status, 200);
    assert.match(ov.text, /Arm, Anna/);
    assert.equal((await agent.get('/admin/users')).status, 200);
    assert.equal((await agent.get('/admin/shift-codes')).status, 200);
    assert.equal((await agent.get('/history')).status, 200);
    assert.equal((await agent.get(`/history/${ben.id}`)).status, 200);
  });

  test('Wochenstunden-Änderung ab Monat lässt frühere Monate unverändert', async () => {
    const agent = await login('pdl');
    const before = (await agent.get(`/api/plan/${ben.id}/2026/09`)).body;
    const res = await agent.post(`/admin/users/${ben.id}/edit`).type('form').send({
      _csrf: agent.csrf, username: 'ben', displayName: 'Bauer, Ben', position: 'Fachkraft', role: 'employee',
      active: 'on', weeklyHours: '20', weeklyHoursFrom: '2026-10', startMonth: '2026-09', startHours: '0',
    });
    assert.equal(res.status, 302);
    const sep = (await agent.get(`/api/plan/${ben.id}/2026/09`)).body;
    const oct = (await agent.get(`/api/plan/${ben.id}/2026/10`)).body;
    assert.equal(sep.soll, before.soll);
    assert.equal(sep.dailyHours, 6);
    assert.equal(oct.dailyHours, 4);
    assert.equal(oct.soll, 22 * 4); // Oktober 2026: 22 Arbeitstage
  });

  test('Dienstkürzel anlegen: neues Kürzel nutzbar, im Audit protokolliert', async () => {
    const agent = await login('pdl');
    const codes = await ctx.repos.shiftCodes.list();
    const form = { _csrf: agent.csrf, count: String(codes.length) };
    codes.forEach((c, i) => Object.assign(form, {
      [`code_${i}`]: c.code, [`label_${i}`]: c.label, [`timeFrom_${i}`]: c.timeFrom || '', [`timeTo_${i}`]: c.timeTo || '',
      [`mode_${i}`]: c.hoursMode === 'daily' ? 'daily' : 'fixed', [`hours_${i}`]: c.hours ?? '',
      [`color_${i}`]: c.color, [`textColor_${i}`]: c.textColor, [`active_${i}`]: 'on',
      [`autoHours_${i}`]: c.autoHours ?? '',
    }));
    const n = codes.length;
    Object.assign(form, {
      [`code_${n}`]: 'N8', [`label_${n}`]: 'Nacht', [`timeFrom_${n}`]: '21:00', [`timeTo_${n}`]: '05:00',
      [`mode_${n}`]: 'fixed', [`hours_${n}`]: '8', [`category_${n}`]: 'shift', [`color_${n}`]: '#333333', [`textColor_${n}`]: '#ffffff', [`active_${n}`]: 'on',
    });
    const res = await agent.post('/admin/shift-codes').type('form').send(form);
    assert.equal(res.status, 302);
    const after = await ctx.repos.shiftCodes.list();
    assert.equal(after.length, n + 1);
    const audit = await ctx.repos.audit.query({ field: 'shiftCode' });
    assert.equal(audit.length, 1);
    assert.equal(audit[0].new.code, 'N8');

    const { version } = (await agent.get(`/api/plan/${pdl.id}/2026/09`)).body;
    const p = await agent.patch(`/api/plan/${pdl.id}/2026/09/days/2026-09-01`).set('X-CSRF-Token', agent.csrf).send({ shift: 'N8', version });
    assert.equal(p.status, 200);
    assert.equal(p.body.plan, 8);
  });
});

describe('2. Arbeitsplatz (Baumschulenstraße/Kreuzberg früh+spät, Nacht) und Frei', () => {
  const patchMonth = (agent, ym, date, body) => agent
    .patch(`/api/plan/${ben.id}/${ym}/days/${date}`).set('X-CSRF-Token', agent.csrf).send(body);

  test('Kürzel werden separat gezählt und beeinflussen den Saldo nicht', async () => {
    const agent = await login('ben');
    const before = (await agent.get(`/api/plan/${ben.id}/2026/09`)).body;
    let res = await patchDay(agent, ben.id, '2026-09-21', { baumschulenEarly: 'FKK', version: before.version });
    assert.equal(res.status, 200);
    res = await patchDay(agent, ben.id, '2026-09-21', { night: 'NST', version: res.body.version, reason: 'Vertretung' });
    assert.equal(res.status, 200);
    res = await patchDay(agent, ben.id, '2026-09-21', { baumschulenLate: 'SKK', version: res.body.version });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.extras.baumschulenEarly, { count: 1 });
    assert.deepEqual(res.body.extras.baumschulenLate, { count: 1 });
    assert.deepEqual(res.body.extras.night, { count: 1 });
    assert.equal(res.body.plan, before.plan);
    assert.equal(res.body.balance, before.balance);
    const day = res.body.days.find((d) => d.date === '2026-09-21');
    assert.deepEqual([day.baumschulenEarly, day.baumschulenLate, day.night], ['FKK', 'SKK', 'NST']);

    const audit = await ctx.repos.audit.query({ targetUserId: ben.id, field: 'night' });
    assert.equal(audit[0].new, 'NST');
    assert.equal(audit[0].reason, 'Vertretung');
    const hist = await agent.get(`/history/${ben.id}?field=baumschulenLate`);
    assert.match(hist.text, /SKK/);
    assert.match(hist.text, /Baumschulenstr\. spät/);
  });

  test('Stundenzeilen und Kreuzberg: separat summiert, ohne Einfluss auf den Saldo', async () => {
    const agent = await login('ben');
    const before = (await agent.get(`/api/plan/${ben.id}/2026/09`)).body;
    let res = await patchDay(agent, ben.id, '2026-09-07', { baumschulenHours: '6,5', version: before.version });
    assert.equal(res.status, 200);
    res = await patchDay(agent, ben.id, '2026-09-08', { kreuzbergEarly: 'FMM', kreuzbergHours: '4,25', version: res.body.version });
    assert.equal(res.status, 200);
    res = await patchDay(agent, ben.id, '2026-09-09', { kreuzbergLate: 'SMM', baumschulenHours: 2, version: res.body.version });
    assert.equal(res.status, 200);
    const e0 = before.extras;
    assert.equal(res.body.extras.baumschulenHours.hours, e0.baumschulenHours.hours + 8.5); // 6,5 + 2 eingetragen
    // FMM mit ausdrücklich 4,25 h; SMM (Medikamentengabe) zählt automatisch 2 h dazu
    assert.equal(res.body.extras.kreuzbergHours.hours, e0.kreuzbergHours.hours + 6.25);
    assert.equal(res.body.extras.kreuzbergEarly.count, e0.kreuzbergEarly.count + 1);
    assert.equal(res.body.extras.kreuzbergLate.count, e0.kreuzbergLate.count + 1);
    assert.equal(res.body.plan, before.plan);
    assert.equal(res.body.balance, before.balance);
    const audit = await ctx.repos.audit.query({ targetUserId: ben.id, field: 'kreuzbergHours' });
    const byDate = Object.fromEntries(audit.map((e) => [e.date, e]));
    assert.deepEqual([byDate['2026-09-08'].old, byDate['2026-09-08'].new], [0, 4.25]);
    assert.deepEqual([byDate['2026-09-09'].old, byDate['2026-09-09'].new], [0, 2]); // automatisch (SMM)
  });

  test('Medikamentengabe früh + spät: Auto-Stunden werden addiert und beim Entfernen abgezogen', async () => {
    const agent = await login('ben');
    let { version } = (await agent.get(`/api/plan/${ben.id}/2026/10`)).body;
    const hours = (res, date, f = 'baumschulenHours') => res.body.days.find((d) => d.date === date)[f];
    let res = await patchMonth(agent, '2026/10', '2026-10-05', { baumschulenEarly: 'FDWM', version });
    assert.equal(res.status, 200);
    assert.equal(hours(res, '2026-10-05'), 2);
    res = await patchMonth(agent, '2026/10', '2026-10-05', { baumschulenLate: 'SDWM', version: res.body.version });
    assert.equal(hours(res, '2026-10-05'), 4); // früh + spät
    res = await patchMonth(agent, '2026/10', '2026-10-05', { baumschulenEarly: null, version: res.body.version });
    assert.equal(hours(res, '2026-10-05'), 2); // Früh-Medikamentengabe entfernt
    res = await patchMonth(agent, '2026/10', '2026-10-05', { baumschulenLate: 'SDW', version: res.body.version });
    assert.equal(hours(res, '2026-10-05'), 0); // durch Kürzel ohne Medikamentengabe ersetzt

    // Kreuzberg: SMM -> Kreuzberg-Stunden, Baumschulen bleibt unberührt
    res = await patchMonth(agent, '2026/10', '2026-10-06', { kreuzbergLate: 'SMM', version: res.body.version });
    assert.equal(hours(res, '2026-10-06', 'kreuzbergHours'), 2);
    assert.equal(hours(res, '2026-10-06'), 0);
    // vorhandene Stunden: Auto-Stunden werden dazugezählt
    res = await patchMonth(agent, '2026/10', '2026-10-07', { kreuzbergHours: 5, version: res.body.version });
    res = await patchMonth(agent, '2026/10', '2026-10-07', { kreuzbergEarly: 'FMM', version: res.body.version });
    assert.equal(hours(res, '2026-10-07', 'kreuzbergHours'), 7);
    // ausdrücklich mitgeschickte Stunden haben Vorrang
    res = await patchMonth(agent, '2026/10', '2026-10-09', { kreuzbergEarly: 'FMM', kreuzbergHours: '1,5', version: res.body.version });
    assert.equal(hours(res, '2026-10-09', 'kreuzbergHours'), 1.5);
    // Kürzel ohne Medikamentengabe: keine Auto-Stunden
    res = await patchMonth(agent, '2026/10', '2026-10-08', { baumschulenEarly: 'FKK', version: res.body.version });
    assert.equal(hours(res, '2026-10-08'), 0);
    assert.deepEqual(res.body.extras.kreuzbergHours, { hours: 10.5 });
    version = res.body.version;
    const audit = await ctx.repos.audit.query({ targetUserId: ben.id, month: '2026-10', field: 'baumschulenHours' });
    assert.deepEqual(audit.map((e) => e.new).reverse(), [2, 4, 2, 0]);
  });

  test('Kürzel nur in der eigenen Zeile erlaubt (400)', async () => {
    const agent = await login('ben');
    const { version } = (await agent.get(`/api/plan/${ben.id}/2026/09`)).body;
    assert.equal((await patchDay(agent, ben.id, '2026-09-23', { baumschulenEarly: 'F6', version })).status, 400);
    assert.equal((await patchDay(agent, ben.id, '2026-09-23', { baumschulenEarly: 'SKK', version })).status, 400); // Spät in Früh-Zeile
    assert.equal((await patchDay(agent, ben.id, '2026-09-23', { baumschulenLate: 'FDWM', version })).status, 400);
    assert.equal((await patchDay(agent, ben.id, '2026-09-23', { night: 'FKK', version })).status, 400);
    assert.equal((await patchDay(agent, ben.id, '2026-09-23', { shift: 'NM', version })).status, 400);
    assert.equal((await patchDay(agent, ben.id, '2026-09-23', { kreuzbergEarly: 'FKK', version })).status, 400);
    assert.equal((await patchDay(agent, ben.id, '2026-09-23', { night: 'NS', version })).status, 400); // umbenannt in NST
  });

  test('„F“ (frei) ist in der Planzeile wählbar und zählt 0 Stunden', async () => {
    const agent = await login('ben');
    const before = (await agent.get(`/api/plan/${ben.id}/2026/09`)).body;
    const res = await patchDay(agent, ben.id, '2026-09-24', { shift: 'F', version: before.version });
    assert.equal(res.status, 200);
    assert.equal(res.body.days.find((d) => d.date === '2026-09-24').shift, 'F');
    assert.equal(res.body.plan, before.plan);
    // freier Tag: Spalte im Raster gelb, solange nichts weiter eingetragen ist
    assert.equal(res.body.days.find((d) => d.date === '2026-09-24').freeDay, true);
    const page = await agent.get(`/plan/${ben.id}/2026/09`);
    assert.match(page.text, /class="day free-day"[^>]*data-col="2026-09-24"/);
    const res2 = await patchDay(agent, ben.id, '2026-09-24', { overtimeMinutes: 15, version: res.body.version });
    assert.equal(res2.body.days.find((d) => d.date === '2026-09-24').freeDay, false);
  });

  test('Formular-Fallback speichert früh/spät, Stunden und Nacht; Auto-Stunden greifen auch dort', async () => {
    const agent = await login('ben');
    const { version } = (await agent.get(`/api/plan/${ben.id}/2026/09`)).body;
    const res = await agent.post(`/plan/${ben.id}/2026/09`).type('form')
      .send({
        _csrf: agent.csrf, version,
        'baumschulenEarly_2026-09-25': 'FDW', 'baumschulenLate_2026-09-25': 'SDWM', 'baumschulenHours_2026-09-25': '',
        'night_2026-09-25': 'NKK', 'kreuzbergLate_2026-09-25': 'SMM', 'kreuzbergHours_2026-09-25': '3,5',
        'ot_2026-09-25': '45',
      });
    assert.equal(res.status, 302);
    const after = (await agent.get(`/api/plan/${ben.id}/2026/09`)).body;
    const day = after.days.find((d) => d.date === '2026-09-25');
    assert.deepEqual(
      [day.baumschulenEarly, day.baumschulenLate, day.baumschulenHours, day.night, day.kreuzbergLate, day.kreuzbergHours, day.overtimeMinutes],
      ['FDW', 'SDWM', 2, 'NKK', 'SMM', 3.5, 45], // Baumschulen: Auto 2 h (Feld unverändert leer); Kreuzberg: ausdrücklich 3,5
    );
    const page = await agent.get(`/plan/${ben.id}/2026/09`);
    assert.match(page.text, /Baumschulenstr\. früh/);
    assert.match(page.text, /Kreuzberg spät/);
    assert.match(page.text, /name="baumschulenLate_2026-09-25"/);
  });
});

describe('Datenmigration', () => {
  test('alte Mehrarbeit in Stunden -> Minuten, Kürzel NS -> NST, Standortzeilen -> früh/spät', async () => {
    const file = path.join(dataDir, 'plans', anna.id, '2025-01.json');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify({
      userId: anna.id, month: '2025-01', version: 3, paidOutHours: 0,
      days: {
        '2025-01-02': { shift: 'F6', night: 'NS', overtime: 1.5, baumschulen: 'SDWM', baumschulenHours: 2 },
        '2025-01-03': { shift: 'F6', overtime: 0, baumschulen: 'FKK', kreuzberg: 'SMM' },
      },
    }));
    const plan = await ctx.repos.plans.get(anna.id, '2025-01');
    assert.deepEqual(plan.days['2025-01-02'], {
      shift: 'F6', night: 'NST', overtimeMinutes: 90, baumschulenLate: 'SDWM', baumschulenHours: 2,
    });
    assert.deepEqual(plan.days['2025-01-03'], { shift: 'F6', baumschulenEarly: 'FKK', kreuzbergLate: 'SMM' });
  });
});

describe('Hilfsendpunkte', () => {
  test('Feiertage Berlin', async () => {
    const agent = await login('anna');
    const res = await agent.get('/api/holidays/2026');
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 10);
  });
});

describe('Sitzungen über Neustart', () => {
  test('Session-Schlüssel wird gespeichert und beim nächsten Start wiederverwendet', async () => {
    const { resolveSessionSecret } = await import('../src/config/index.js');
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dienstplan-secret-'));
    try {
      const first = resolveSessionSecret({}, dir);
      const second = resolveSessionSecret({}, dir);
      assert.equal(first, second);
      assert.ok(first.length >= 32);
      assert.equal(resolveSessionSecret({ SESSION_SECRET: 'aus-env' }, dir), 'aus-env');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  test('Anmeldung bleibt nach Neustart der App gültig', async () => {
    const agent = await login('anna');
    // "Neustart": neue App-Instanz mit demselben Datenverzeichnis und Schlüssel
    const restarted = createApp({
      isProd: false, sessionSecret: 'test-secret', dataDir, bcryptCost: 4, sessionMaxAgeHours: 1,
      loginRateLimit: 1000, pruneIntervalMs: 0, company: { name: 'Test GmbH', address: 'Teststr. 1', phone: '0', ik: '1' },
    });
    try {
      const cookie = agent.jar.getCookies({ domain: '127.0.0.1', path: '/', secure: false, script: false })
        .map((c) => `${c.name}=${c.value}`).join('; ');
      const res = await request(restarted).get(`/api/plan/${anna.id}/2026/09`).set('Cookie', cookie);
      assert.equal(res.status, 200);
    } finally {
      restarted.locals.ctx.sessionStore?.close();
    }
  });
});

describe('Monats-Picker', () => {
  test('/plan/go?ym=JJJJ-MM springt in den gewählten Monat (nur eigener Plan für Mitarbeiter)', async () => {
    const agent = await login('anna');
    let res = await agent.get(`/plan/go?view=month&ym=2027-02&userId=${ben.id}`);
    assert.equal(res.status, 302);
    assert.equal(res.headers.location, `/plan/${anna.id}/2027/02`);
    const pdl = await login('pdl');
    res = await pdl.get(`/plan/go?view=month&ym=2026-11&userId=${ben.id}`);
    assert.equal(res.headers.location, `/plan/${ben.id}/2026/11`);
    const page = await agent.get(`/plan/${anna.id}/2026/09`);
    // Picker: 12 Monatslinks des angezeigten Jahres + Jahreswechsel
    assert.match(page.text, /class="mp-month current"[^>]*href="\/plan\/[^"]+\/2026\/09"/);
    assert.match(page.text, new RegExp(`href="/plan/${anna.id}/2025/09" aria-label="Vorjahr"`));
    assert.equal((page.text.match(/class="mp-month[ "]/g) || []).length, 12);
  });
});

describe('Passwort ändern', () => {
  test('Dialog hat „Abbrechen“ zurück zur vorherigen Seite (nur eigene Seite)', async () => {
    const agent = await login('anna');
    let page = await agent.get('/account/password')
      .set('Host', 'dienstplan.test').set('Referer', `http://dienstplan.test/plan/${anna.id}/2026/09`);
    assert.equal(page.status, 200);
    assert.match(page.text, new RegExp(`<a class="btn" href="/plan/${anna.id}/2026/09">Abbrechen</a>`));
    // fremde Seite als Referer -> zurück zur Startseite
    page = await agent.get('/account/password').set('Host', 'dienstplan.test').set('Referer', 'https://evil.example/x');
    assert.match(page.text, /<a class="btn" href="\/">Abbrechen<\/a>/);
    // ohne Referer
    page = await agent.get('/account/password');
    assert.match(page.text, /<a class="btn" href="\/">Abbrechen<\/a>/);
  });
});

describe('Statuscheck', () => {
  test('/api/health antwortet ohne Anmeldung und ohne Sitzungs-Cookie', async () => {
    const res = await request(app).get('/api/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { status: 'ok' });
    assert.equal(res.headers['set-cookie'], undefined);
  });
});

describe('Favicon', () => {
  test('/favicon.ico, SVG und Apple-Icon werden ohne Anmeldung ausgeliefert und verlinkt', async () => {
    const ico = await request(app).get('/favicon.ico');
    assert.equal(ico.status, 200);
    assert.equal(ico.headers['set-cookie'], undefined);
    assert.equal((await request(app).get('/static/favicon.svg')).status, 200);
    assert.equal((await request(app).get('/static/apple-touch-icon.png')).status, 200);
    const login = await request(app).get('/login');
    assert.match(login.text, /rel="icon" href="\/static\/favicon.svg"/);
    assert.match(login.text, /rel="apple-touch-icon"/);
  });
});

describe('Installierbare App (PWA)', () => {
  test('Manifest, Icons und Service Worker werden ausgeliefert und verlinkt', async () => {
    const login = await request(app).get('/login');
    assert.match(login.text, /rel="manifest" href="\/static\/manifest.webmanifest"/);
    assert.match(login.text, /src="\/static\/js\/pwa.js\?v=/);
    const man = await request(app).get('/static/manifest.webmanifest');
    assert.equal(man.status, 200);
    const manifest = JSON.parse(man.text);
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.start_url, '/');
    const sizes = manifest.icons.map((i) => `${i.sizes}/${i.purpose}`);
    assert.ok(sizes.includes('192x192/any') && sizes.includes('512x512/any') && sizes.includes('512x512/maskable'));
    for (const icon of manifest.icons) {
      assert.equal((await request(app).get(icon.src)).status, 200, icon.src);
    }
    const sw = await request(app).get('/sw.js');
    assert.equal(sw.status, 200);
    assert.match(sw.headers['content-type'], /javascript/);
    assert.equal(sw.headers['cache-control'], 'no-cache');
    assert.equal(sw.headers['set-cookie'], undefined);
    assert.match(sw.text, /addEventListener\('fetch'/);
  });
});
