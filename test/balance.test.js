import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeMonth, computeChain, toApiResult, dailyMinutesFor, weeklyHoursForMonth,
} from '../src/domain/balance.js';

const SHIFT_CODES = new Map([
  ['F', { code: 'F', hours: 0 }],
  ['FKK', { code: 'FKK', category: 'baumschulenEarly', hours: 6.5 }],
  ['SDWM', { code: 'SDWM', category: 'baumschulenLate', hours: null }],
  ['NST', { code: 'NST', category: 'night', hours: null }],
  ['FMM', { code: 'FMM', category: 'kreuzbergEarly', hours: null }],
  ['F6', { code: 'F6', hours: 6 }],
  ['S6', { code: 'S6', hours: 6 }],
  ['U', { code: 'U', hoursMode: 'daily' }],
  ['WF', { code: 'WF', hours: 0 }],
]);
const D6 = dailyMinutesFor(30); // 360 Minuten

// Referenzplan September 2026 (Abschnitt 2.6), "-" = leer
const SEPT_PLAN = 'WF F6 F6 F6 - - F6 F6 - F6 F6 F6 F6 F6 F6 - F6 F6 - - F6 F6 F6 F6 F6 - - U U U'.split(' ');
function septDays(extra = {}) {
  const days = {};
  SEPT_PLAN.forEach((code, i) => {
    const date = `2026-09-${String(i + 1).padStart(2, '0')}`;
    if (code !== '-') days[date] = { shift: code, overtime: 0 };
  });
  for (const [date, v] of Object.entries(extra)) days[date] = { ...(days[date] || {}), ...v };
  return days;
}

test('tägliche Arbeitszeit = Wochenstunden / 5', () => {
  assert.equal(dailyMinutesFor(30), 360);
  assert.equal(dailyMinutesFor(39), 468); // 7,8 h
});

test('Referenzfall September 2026', () => {
  const X = 4; // beliebiger Übertrag
  const r = toApiResult(computeMonth({
    month: '2026-09', dailyMinutes: D6, shiftCodes: SHIFT_CODES,
    days: septDays({ '2026-09-10': { overtime: 1.5 } }),
    paidOutHours: 1, carryInMinutes: X * 60,
  }));
  assert.equal(r.workdays, 22);
  assert.equal(r.soll, 132);
  assert.equal(r.plan, 126);
  assert.equal(r.planMinusSoll, -6);
  assert.equal(r.overtime, 1.5);
  assert.equal(r.paidOut, 1);
  assert.equal(r.carryIn, X);
  assert.equal(r.balance, X - 5.5);
  assert.equal(r.days.length, 30);
});

test('Laufender Tagessaldo (ohne Auszahlung) entspricht Excel-Formel', () => {
  const r = toApiResult(computeMonth({
    month: '2026-09', dailyMinutes: D6, shiftCodes: SHIFT_CODES,
    days: septDays({ '2026-09-10': { overtime: 1.5 } }), paidOutHours: 1, carryInMinutes: 0,
  }));
  const byDate = Object.fromEntries(r.days.map((d) => [d.date, d.runningBalance]));
  assert.equal(byDate['2026-09-01'], -6); // WF an Arbeitstag
  assert.equal(byDate['2026-09-09'], -12); // leerer Mittwoch
  assert.equal(byDate['2026-09-10'], -10.5); // + 1,5 Mehrarbeit
  // Letzter Tag = Übertrag + Plan − Soll + Mehrarbeit (Auszahlung nicht enthalten)
  assert.equal(byDate['2026-09-30'], -4.5);
});

test('Soll-Werte aller Monate 2026 (d = 6)', () => {
  const expected = [126, 120, 132, 120, 108, 132, 138, 126, 132, 132, 126, 132];
  expected.forEach((soll, i) => {
    const month = `2026-${String(i + 1).padStart(2, '0')}`;
    const r = toApiResult(computeMonth({ month, dailyMinutes: D6, shiftCodes: SHIFT_CODES, carryInMinutes: 0 }));
    assert.equal(r.soll, soll, `Soll ${month}`);
  });
});

test('Urlaub zählt tägliche Arbeitszeit, WF zählt 0', () => {
  const r = computeMonth({
    month: '2026-09', dailyMinutes: dailyMinutesFor(20), shiftCodes: SHIFT_CODES,
    days: { '2026-09-01': { shift: 'U' }, '2026-09-02': { shift: 'WF' } }, carryInMinutes: 0,
  });
  assert.equal(r.days[0].shiftMinutes, 240); // 4 h bei 20 h/Woche
  assert.equal(r.days[1].shiftMinutes, 0);
  assert.equal(r.planMinutes, 240);
});

test('Feiertag am Samstag reduziert das Soll nicht', () => {
  // 03.10.2026 ist ein Samstag; Oktober 2026 hat 22 Wochentage Mo–Fr
  const r = computeMonth({ month: '2026-10', dailyMinutes: D6, shiftCodes: SHIFT_CODES, carryInMinutes: 0 });
  assert.equal(r.workdays, 22);
  assert.equal(r.days[2].holiday, 'Tag der Deutschen Einheit');
  assert.equal(r.days[2].isWorkday, false);
});

test('Dienst am Wochenende zählt als Plus', () => {
  const r = toApiResult(computeMonth({
    month: '2026-09', dailyMinutes: D6, shiftCodes: SHIFT_CODES,
    days: { '2026-09-05': { shift: 'F6' } }, carryInMinutes: 0,
  }));
  assert.equal(r.plan, 6);
  assert.equal(r.planMinusSoll, -126);
});

test('Auszahlung reduziert den Saldo und damit den Übertrag', () => {
  const inputFor = (m) => ({
    dailyMinutes: D6, shiftCodes: SHIFT_CODES,
    days: m === '2026-09' ? septDays({ '2026-09-10': { overtime: 1.5 } }) : {},
    paidOutHours: m === '2026-09' ? 1 : 0,
  });
  const chain = computeChain({ startMonth: '2026-09', startBalanceMinutes: 0, untilMonth: '2026-10', inputFor });
  assert.equal(chain.get('2026-09').balanceMinutes, -330); // −5,5 h
  assert.equal(chain.get('2026-10').carryInMinutes, -330);
});

test('Übertrag Dezember -> Januar (Jahreswechsel)', () => {
  const inputFor = (m) => ({
    dailyMinutes: D6, shiftCodes: SHIFT_CODES,
    days: m === '2026-12' ? { '2026-12-05': { overtime: 2 } } : {},
  });
  const chain = computeChain({ startMonth: '2026-11', startBalanceMinutes: 600, untilMonth: '2027-01', inputFor });
  const nov = chain.get('2026-11');
  const dec = chain.get('2026-12');
  const jan = chain.get('2027-01');
  assert.equal(nov.carryInMinutes, 600);
  assert.equal(dec.carryInMinutes, nov.balanceMinutes);
  assert.equal(jan.carryInMinutes, dec.balanceMinutes);
  // Nov: 10 h − 126 h = −116 h; Dez: −116 − 132 + 2 = −246 h
  assert.equal(toApiResult(dec).balance, -246);
  assert.equal(toApiResult(jan).carryIn, -246);
});

test('Monate vor dem Startmonat werden nicht berechnet', () => {
  const chain = computeChain({
    startMonth: '2026-05', startBalanceMinutes: 0, untilMonth: '2026-04',
    inputFor: () => ({ dailyMinutes: D6, shiftCodes: SHIFT_CODES }),
  });
  assert.equal(chain.size, 0);
  const r = computeMonth({ month: '2026-04', dailyMinutes: D6, shiftCodes: SHIFT_CODES, carryInMinutes: null });
  assert.equal(r.balanceMinutes, null);
  assert.equal(r.days[0].runningMinutes, null);
});

test('Wochenstunden mit Gültigkeit ab Monat', () => {
  const user = { weeklyHours: 20, weeklyHoursHistory: [{ from: '2026-01', hours: 30 }, { from: '2026-07', hours: 20 }] };
  assert.equal(weeklyHoursForMonth(user, '2026-03'), 30);
  assert.equal(weeklyHoursForMonth(user, '2026-07'), 20);
  assert.equal(weeklyHoursForMonth(user, '2025-12'), 30);
  assert.equal(weeklyHoursForMonth({ weeklyHours: 25 }, '2026-01'), 25);
});

test('Viertelstunden ohne Float-Fehler', () => {
  const days = {};
  for (let d = 1; d <= 30; d++) days[`2026-09-${String(d).padStart(2, '0')}`] = { overtime: 0.1 * 1 + 0.15 };
  const r = toApiResult(computeMonth({ month: '2026-09', dailyMinutes: D6, shiftCodes: SHIFT_CODES, days, carryInMinutes: 0 }));
  assert.equal(r.overtime, 7.5);
});

test('2. Arbeitsplatz wird separat gezählt und ändert Plan/Saldo nicht', () => {
  const base = computeMonth({ month: '2026-09', dailyMinutes: D6, shiftCodes: SHIFT_CODES, days: septDays(), carryInMinutes: 0 });
  const days = septDays();
  days['2026-09-05'] = {
    baumschulenEarly: 'FKK', baumschulenLate: 'SDWM', baumschulenHours: 6.5, night: 'NST', kreuzbergEarly: 'FMM', kreuzbergHours: 4.25,
  };
  days['2026-09-06'] = { shift: 'F', baumschulenEarly: 'FKK' };
  const r = toApiResult(computeMonth({ month: '2026-09', dailyMinutes: D6, shiftCodes: SHIFT_CODES, days, carryInMinutes: 0 }));
  assert.equal(r.plan, 126);
  assert.equal(r.balance, toApiResult(base).balance);
  assert.deepEqual(r.extras.baumschulenEarly, { count: 2 });
  assert.deepEqual(r.extras.baumschulenLate, { count: 1 });
  assert.deepEqual(r.extras.baumschulenHours, { hours: 6.5 });
  assert.deepEqual(r.extras.kreuzbergEarly, { count: 1 });
  assert.deepEqual(r.extras.kreuzbergLate, { count: 0 });
  assert.deepEqual(r.extras.kreuzbergHours, { hours: 4.25 });
  assert.deepEqual(r.extras.night, { count: 1 }); // Nächte werden gezählt
  assert.equal(r.days[4].baumschulenHours, 6.5);
  assert.equal(r.days[4].baumschulenEarly, 'FKK');
  assert.equal(r.days[4].baumschulenLate, 'SDWM');
  assert.equal(r.days[5].shift, 'F');
  assert.equal(r.days[5].shiftHours, 0);
});

test('Mehrarbeit in Minuten (ältere Daten in Stunden werden weiter verstanden)', () => {
  const r = toApiResult(computeMonth({
    month: '2026-09', dailyMinutes: D6, shiftCodes: SHIFT_CODES, carryInMinutes: 0,
    days: { '2026-09-01': { overtimeMinutes: 45 }, '2026-09-02': { overtimeMinutes: 20 }, '2026-09-03': { overtime: 1.5 } },
  }));
  assert.equal(r.overtimeMinutes, 155);
  assert.equal(r.overtime, 2.58); // 155 min = 2,58 h (Anzeige gerundet)
  assert.equal(r.days[0].overtimeMinutes, 45);
  assert.equal(r.days[2].overtimeMinutes, 90);
  // Saldo exakt in Minuten: −132 h + 155 min
  assert.equal(computeMonth({
    month: '2026-09', dailyMinutes: D6, shiftCodes: SHIFT_CODES, carryInMinutes: 0,
    days: { '2026-09-01': { overtimeMinutes: 45 }, '2026-09-02': { overtimeMinutes: 20 }, '2026-09-03': { overtime: 1.5 } },
  }).balanceMinutes, -132 * 60 + 155);
});

test('Ältere Kürzel-Kategorien Baumschulenstraße/Kreuzberg werden früh/spät zugeordnet', async () => {
  const { categoryOf, hourFieldForSite } = await import('../src/domain/shiftRows.js');
  assert.equal(categoryOf({ code: 'SKK', category: 'baumschulen' }), 'baumschulenLate');
  assert.equal(categoryOf({ code: 'FDWM', category: 'baumschulen' }), 'baumschulenEarly');
  assert.equal(categoryOf({ code: 'SMM', category: 'kreuzberg' }), 'kreuzbergLate');
  assert.equal(categoryOf({ code: 'F6' }), 'shift');
  assert.equal(hourFieldForSite('baumschulenLate'), 'baumschulenHours');
  assert.equal(hourFieldForSite('kreuzbergEarly'), 'kreuzbergHours');
  assert.equal(hourFieldForSite('night'), null);
});

test('Freier Tag: F/WF ohne weitere Einträge', () => {
  const days = {
    '2026-09-01': { shift: 'F' },
    '2026-09-02': { shift: 'WF' },
    '2026-09-03': { shift: 'F', overtimeMinutes: 30 },
    '2026-09-04': { shift: 'WF', night: 'NST' },
    '2026-09-07': { shift: 'F', baumschulenHours: 2 },
    '2026-09-08': { shift: 'F6' },
    '2026-09-05': { shift: 'F' }, // Samstag: auch markiert
  };
  const r = toApiResult(computeMonth({ month: '2026-09', dailyMinutes: D6, shiftCodes: SHIFT_CODES, days, carryInMinutes: 0 }));
  const free = Object.fromEntries(r.days.map((d) => [d.date, d.freeDay]));
  assert.equal(free['2026-09-01'], true);
  assert.equal(free['2026-09-02'], true);
  assert.equal(free['2026-09-03'], false); // Mehrarbeit
  assert.equal(free['2026-09-04'], false); // Nacht
  assert.equal(free['2026-09-07'], false); // Stunden 2. Arbeitsplatz
  assert.equal(free['2026-09-08'], false); // kein F/WF
  assert.equal(free['2026-09-05'], true);
  assert.equal(free['2026-09-06'], false); // leer
});
