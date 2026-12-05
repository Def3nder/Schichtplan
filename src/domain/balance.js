// Reine Berechnungsfunktionen für Soll, Plan, Mehrarbeit, Saldo und Übertrag.
// Intern wird ausschließlich in ganzen Minuten gerechnet (keine Float-Fehler);
// Umrechnung in Stunden erfolgt erst für API/Anzeige.
import {
  WEEKDAY_SHORT, compareMonthKeys, isWeekend, isWorkday, monthDates, nextMonthKey, parseMonthKey, weekdayIndex,
} from './calendar.js';
import { holidayMap } from './holidays.js';
import { EXTRA_FIELDS, FREE_DAY_CODES, HOUR_FIELDS } from './shiftRows.js';

export const hoursToMinutes = (h) => Math.round(Number(h || 0) * 60);
/** Minuten -> Stunden, auf 2 Nachkommastellen gerundet (nur für Ausgabe). */
export const minutesToHours = (m) => (m == null ? null : Math.round((m / 60) * 100) / 100);

/** Tägliche Arbeitszeit in Minuten = Wochenstunden / 5 */
export function dailyMinutesFor(weeklyHours) {
  return Math.round((Number(weeklyHours) * 60) / 5);
}

/** Minuten eines Dienstkürzels; hoursMode "daily" = tägliche Arbeitszeit des Mitarbeiters. */
export function shiftMinutes(codeDef, dailyMinutes) {
  if (!codeDef) return 0;
  if (codeDef.hoursMode === 'daily') return dailyMinutes;
  return hoursToMinutes(codeDef.hours);
}

/**
 * Berechnet einen Monat.
 * @param {object} p
 * @param {string} p.month           "YYYY-MM"
 * @param {number} p.dailyMinutes    tägliche Arbeitszeit in Minuten
 * @param {Map<string,object>} p.shiftCodes  code -> Definition
 * @param {object} p.days            { "YYYY-MM-DD": { shift, overtimeMinutes, … } }
 * @param {number} [p.paidOutHours]
 * @param {number|null} p.carryInMinutes  Übertrag; null = Monat liegt vor dem Startmonat (kein Saldo)
 */
export function computeMonth({ month, dailyMinutes, shiftCodes, days = {}, paidOutHours = 0, carryInMinutes }) {
  const { year, month: m } = parseMonthKey(month);
  const holidays = holidayMap(year);
  const hasCarry = carryInMinutes != null;

  let workdays = 0;
  let planMin = 0;
  let overtimeMin = 0;
  const dayRows = [];
  // 2. Arbeitsplatz: separat gezählt, fließt nicht in Soll/Plan/Saldo ein.
  // Kürzelzeilen -> Anzahl Dienste/Nächte, Stundenzeilen -> Summe der eingetragenen Stunden.
  const extras = {
    ...Object.fromEntries(EXTRA_FIELDS.map((f) => [f, { count: 0 }])),
    ...Object.fromEntries(HOUR_FIELDS.map((f) => [f, { minutes: 0 }])),
  };

  for (const date of monthDates(year, m)) {
    const entry = days[date] || {};
    const shift = entry.shift || null;
    const sMin = shift ? shiftMinutes(shiftCodes.get(shift), dailyMinutes) : 0;
    // Mehrarbeit in ganzen Minuten (ältere Daten: "overtime" in Stunden)
    const oMin = entry.overtimeMinutes != null ? Math.round(Number(entry.overtimeMinutes) || 0) : hoursToMinutes(entry.overtime);
    const workday = isWorkday(date, holidays);
    if (workday) workdays++;
    planMin += sMin;
    overtimeMin += oMin;
    const running = hasCarry ? carryInMinutes + planMin - workdays * dailyMinutes + overtimeMin : null;
    const extraValues = {};
    for (const f of EXTRA_FIELDS) {
      const code = entry[f] || null;
      extraValues[f] = code;
      if (code) extras[f].count += 1;
    }
    for (const f of HOUR_FIELDS) {
      const min = hoursToMinutes(entry[f]);
      extraValues[f] = min; // Minuten
      extras[f].minutes += min;
    }
    dayRows.push({
      date,
      weekday: WEEKDAY_SHORT[weekdayIndex(date)],
      isWeekend: isWeekend(date),
      holiday: holidays.get(date) || null,
      isWorkday: workday,
      shift,
      shiftMinutes: sMin,
      overtimeMinutes: oMin,
      runningMinutes: running,
      ...extraValues,
      // Freier Tag: F/WF in der Planzeile und an dem Tag sonst nichts eingetragen
      freeDay: FREE_DAY_CODES.includes(shift) && oMin === 0
        && EXTRA_FIELDS.every((f) => !extraValues[f]) && HOUR_FIELDS.every((f) => !extraValues[f]),
    });
  }

  const sollMin = workdays * dailyMinutes;
  const paidOutMin = hoursToMinutes(paidOutHours);
  const planMinusSollMin = planMin - sollMin;
  const balanceMin = hasCarry ? carryInMinutes + planMinusSollMin + overtimeMin - paidOutMin : null;

  return {
    month,
    dailyMinutes,
    workdays,
    sollMinutes: sollMin,
    planMinutes: planMin,
    planMinusSollMinutes: planMinusSollMin,
    overtimeMinutes: overtimeMin,
    paidOutMinutes: paidOutMin,
    carryInMinutes: hasCarry ? carryInMinutes : null,
    balanceMinutes: balanceMin,
    extras,
    days: dayRows,
  };
}

/**
 * Übertrag-Kette: rechnet ab startMonth Monat für Monat carryIn -> balance bis einschließlich untilMonth.
 * inputFor(monthKey) liefert { dailyMinutes, shiftCodes, days, paidOutHours } (fehlender Plan = leere days).
 * @returns {Map<string, object>} monthKey -> computeMonth-Ergebnis
 */
export function computeChain({ startMonth, startBalanceMinutes, untilMonth, inputFor }) {
  const results = new Map();
  if (compareMonthKeys(untilMonth, startMonth) < 0) return results;
  let carry = startBalanceMinutes;
  for (let key = startMonth; compareMonthKeys(key, untilMonth) <= 0; key = nextMonthKey(key)) {
    const r = computeMonth({ ...inputFor(key), month: key, carryInMinutes: carry });
    results.set(key, r);
    carry = r.balanceMinutes;
  }
  return results;
}

/** Wandelt ein computeMonth-Ergebnis in das API-Format (Stunden, 2 Nachkommastellen). */
export function toApiResult(r) {
  return {
    month: r.month,
    dailyHours: minutesToHours(r.dailyMinutes),
    workdays: r.workdays,
    soll: minutesToHours(r.sollMinutes),
    plan: minutesToHours(r.planMinutes),
    planMinusSoll: minutesToHours(r.planMinusSollMinutes),
    overtime: minutesToHours(r.overtimeMinutes),
    overtimeMinutes: r.overtimeMinutes,
    paidOut: minutesToHours(r.paidOutMinutes),
    carryIn: minutesToHours(r.carryInMinutes),
    balance: minutesToHours(r.balanceMinutes),
    extras: Object.fromEntries(Object.entries(r.extras || {})
      .map(([f, v]) => [f, 'minutes' in v ? { hours: minutesToHours(v.minutes) } : { count: v.count }])),
    days: r.days.map((d) => ({
      date: d.date,
      weekday: d.weekday,
      isWeekend: d.isWeekend,
      holiday: d.holiday,
      isWorkday: d.isWorkday,
      shift: d.shift,
      shiftHours: minutesToHours(d.shiftMinutes),
      overtime: minutesToHours(d.overtimeMinutes),
      overtimeMinutes: d.overtimeMinutes,
      runningBalance: minutesToHours(d.runningMinutes),
      freeDay: Boolean(d.freeDay),
      ...Object.fromEntries(EXTRA_FIELDS.map((f) => [f, d[f] ?? null])),
      ...Object.fromEntries(HOUR_FIELDS.map((f) => [f, minutesToHours(d[f] ?? 0)])),
    })),
  };
}

/** Wochenstunden, die in einem Monat gelten (berücksichtigt weeklyHoursHistory). */
export function weeklyHoursForMonth(user, month) {
  const hist = Array.isArray(user.weeklyHoursHistory) ? user.weeklyHoursHistory : [];
  let hours = null;
  for (const h of [...hist].sort((a, b) => compareMonthKeys(a.from, b.from))) {
    if (compareMonthKeys(h.from, month) <= 0) hours = h.hours;
  }
  if (hours == null) hours = hist.length ? [...hist].sort((a, b) => compareMonthKeys(a.from, b.from))[0].hours : user.weeklyHours;
  return Number(hours ?? 30);
}
