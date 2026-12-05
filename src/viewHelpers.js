// Formatierungshilfen für die EJS-Views (de-DE).
import { MONTH_NAMES, WEEKDAY_SHORT, formatDateDe, monthLabel } from './domain/calendar.js';
import { EXTRA_LAYOUT, SHIFT_ROWS, hourFieldForSite } from './domain/shiftRows.js';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** HTML-Escaping für Strings, die in Templates mit <%- %> zusammengesetzt werden. */
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ESC[ch]);

const nf = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Stunden mit 2 Nachkommastellen, Minus als echtes Minuszeichen. null -> "–" */
export function fmtH(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '–';
  const v = Math.round(n * 100) / 100;
  return nf.format(v === 0 ? 0 : v).replace('-', '−');
}

/** Eingabewert für Zahlenfelder: leer bei 0, sonst mit Komma ohne überflüssige Nullen. */
export function fmtInput(n) {
  if (!n) return '';
  return String(Math.round(n * 100) / 100).replace('.', ',');
}

export function fmtDateTime(iso) {
  if (!iso) return '';
  return new Intl.DateTimeFormat('de-DE', {
    timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(new Date(iso));
}

export const helpers = {
  fmtH, fmtInput, fmtDateTime, fmtDate: formatDateDe, monthLabel, MONTH_NAMES, WEEKDAY_SHORT,
  esc, SHIFT_ROWS, EXTRA_LAYOUT, hasHourRow: (f) => Boolean(hourFieldForSite(f)),
  pad2: (n) => String(n).padStart(2, '0'),
};
