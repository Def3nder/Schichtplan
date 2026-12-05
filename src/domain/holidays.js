// Gesetzliche Feiertage im Land Berlin.
import { addDays, toIsoDate } from './calendar.js';

/** Ostersonntag nach dem anonymen gregorianischen Algorithmus (Meeus/Jones/Butcher). */
export function easterSunday(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  const month = Math.floor(n / 31);
  const day = (n % 31) + 1;
  return toIsoDate(year, month, day);
}

const cache = new Map();

/** Liste der Berliner Feiertage eines Jahres, chronologisch: [{ date, name }] */
export function berlinHolidays(year) {
  if (cache.has(year)) return cache.get(year);
  const easter = easterSunday(year);
  const list = [
    { date: toIsoDate(year, 1, 1), name: 'Neujahr' },
    { date: addDays(easter, -2), name: 'Karfreitag' },
    { date: addDays(easter, 1), name: 'Ostermontag' },
    { date: toIsoDate(year, 5, 1), name: 'Tag der Arbeit' },
    { date: addDays(easter, 39), name: 'Christi Himmelfahrt' },
    { date: addDays(easter, 50), name: 'Pfingstmontag' },
    { date: toIsoDate(year, 10, 3), name: 'Tag der Deutschen Einheit' },
    { date: toIsoDate(year, 12, 25), name: '1. Weihnachtstag' },
    { date: toIsoDate(year, 12, 26), name: '2. Weihnachtstag' },
  ];
  // Internationaler Frauentag ist in Berlin seit 2019 gesetzlicher Feiertag.
  if (year >= 2019) list.push({ date: toIsoDate(year, 3, 8), name: 'Internationaler Frauentag' });
  // Einmalige Feiertage in Berlin: Tag der Befreiung (75. und 80. Jahrestag).
  if (year === 2020 || year === 2025) list.push({ date: toIsoDate(year, 5, 8), name: 'Tag der Befreiung' });

  list.sort((x, y) => (x.date < y.date ? -1 : 1));
  const frozen = Object.freeze(list.map((h) => Object.freeze(h)));
  cache.set(year, frozen);
  return frozen;
}

/** Map<iso, name> für schnelle Nachschlagezugriffe */
export function holidayMap(year) {
  return new Map(berlinHolidays(year).map((h) => [h.date, h.name]));
}
