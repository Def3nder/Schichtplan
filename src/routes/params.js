import { badRequest } from '../services/errors.js';
import { toMonthKey } from '../domain/calendar.js';

export function parseYear(value) {
  const year = Number(value);
  if (!/^\d{4}$/.test(String(value)) || year < 2000 || year > 2100) throw badRequest('Ungültiges Jahr.');
  return year;
}

export function parseMonth(value) {
  const month = Number(value);
  if (!/^\d{1,2}$/.test(String(value)) || month < 1 || month > 12) throw badRequest('Ungültiger Monat.');
  return month;
}

/** :year/:month -> { year, month, monthKey } */
export function monthFromParams(params) {
  const year = parseYear(params.year);
  const month = parseMonth(params.month);
  return { year, month, monthKey: toMonthKey(year, month) };
}

export function currentYearMonth(now = new Date()) {
  // Kalendermonat in Berlin, unabhängig von der Server-Zeitzone
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit' })
    .formatToParts(now);
  const year = Number(parts.find((p) => p.type === 'year').value);
  const month = Number(parts.find((p) => p.type === 'month').value);
  return { year, month, monthKey: toMonthKey(year, month) };
}
