// Reine Kalenderfunktionen auf Basis von Datums-Strings "YYYY-MM-DD" und Monats-Strings "YYYY-MM".
// Wochentage werden über Date.UTC berechnet – keine Abhängigkeit von der lokalen Zeitzone.

export const WEEKDAY_SHORT = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
export const MONTH_NAMES = [
  'Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
  'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember',
];

const pad2 = (n) => String(n).padStart(2, '0');

export function toIsoDate(year, month, day) {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function toMonthKey(year, month) {
  return `${year}-${pad2(month)}`;
}

/** "2026-09" -> { year: 2026, month: 9 } */
export function parseMonthKey(key) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(key));
  if (!m) throw new Error(`Ungültiger Monat: ${key}`);
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) throw new Error(`Ungültiger Monat: ${key}`);
  return { year, month };
}

export function isValidMonthKey(key) {
  try {
    parseMonthKey(key);
    return true;
  } catch {
    return false;
  }
}

/** "2026-09-10" -> { year, month, day } oder null, wenn kein gültiges Kalenderdatum */
export function parseIsoDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso));
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

export function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Wochentag-Index 0 = Montag … 6 = Sonntag */
export function weekdayIndex(iso) {
  const { year, month, day } = parseIsoDate(iso);
  const js = new Date(Date.UTC(year, month - 1, day)).getUTCDay(); // 0 = So
  return (js + 6) % 7;
}

export function isWeekend(iso) {
  return weekdayIndex(iso) >= 5;
}

export function addDays(iso, n) {
  const { year, month, day } = parseIsoDate(iso);
  const d = new Date(Date.UTC(year, month - 1, day + n));
  return toIsoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function monthDates(year, month) {
  const n = daysInMonth(year, month);
  const out = [];
  for (let d = 1; d <= n; d++) out.push(toIsoDate(year, month, d));
  return out;
}

export function nextMonthKey(key) {
  const { year, month } = parseMonthKey(key);
  return month === 12 ? toMonthKey(year + 1, 1) : toMonthKey(year, month + 1);
}

export function prevMonthKey(key) {
  const { year, month } = parseMonthKey(key);
  return month === 1 ? toMonthKey(year - 1, 12) : toMonthKey(year, month - 1);
}

/** Monats-Strings sind lexikografisch vergleichbar. */
export function compareMonthKeys(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function monthKeyOfDate(iso) {
  return String(iso).slice(0, 7);
}

/** Ist das Datum ein Arbeitstag (Mo–Fr, kein Feiertag)? holidays: Map<iso, name> */
export function isWorkday(iso, holidays) {
  return !isWeekend(iso) && !holidays.has(iso);
}

export function countWorkdays(year, month, holidays) {
  return monthDates(year, month).filter((d) => isWorkday(d, holidays)).length;
}

export function monthLabel(key) {
  const { year, month } = parseMonthKey(key);
  return `${MONTH_NAMES[month - 1]} ${year}`;
}

export function formatDateDe(iso) {
  const p = parseIsoDate(iso);
  if (!p) return String(iso);
  return `${pad2(p.day)}.${pad2(p.month)}.${p.year}`;
}
