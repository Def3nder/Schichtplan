// Eingabevalidierung (zod). Dezimalzahlen dürfen mit Komma oder Punkt kommen.
import { z } from 'zod';
import { badRequest } from './services/errors.js';
import { isValidMonthKey } from './domain/calendar.js';
import { EXTRA_FIELDS, HOUR_ROWS } from './domain/shiftRows.js';

/** "1,5" -> 1.5; "" / null / undefined -> null; Zahl bleibt Zahl; sonst NaN */
export function parseDecimal(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return v;
  const s = String(v).trim().replace(/\s/g, '');
  if (s === '') return null;
  // Tausenderpunkt nicht unterstützt: "1.5" und "1,5" sind beide 1,5
  if (!/^[+-]?\d*(?:[.,]\d+)?$/.test(s) || s === '+' || s === '-') return Number.NaN;
  return Number(s.replace(',', '.'));
}

const isQuarter = (v) => Math.abs(v * 4 - Math.round(v * 4)) < 1e-9;
const hasMax2Decimals = (v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-9;

/** Stunden eines Tages (Mehrarbeit, Stunden 2. Arbeitsplatz): 0–24 in Schritten von 0,25. */
export const dayHoursSchema = (label = 'Mehrarbeit') => z.preprocess(
  (v) => parseDecimal(v) ?? 0,
  z.number(`${label} muss eine Zahl sein.`)
    .refine((v) => Number.isFinite(v), `${label} muss eine Zahl sein.`)
    .refine((v) => v >= 0 && v <= 24, `${label} muss zwischen 0 und 24 Stunden liegen.`)
    .refine(isQuarter, `${label} bitte in Schritten von 0,25 Stunden angeben.`),
);

/** Mehrarbeit eines Tages in ganzen Minuten (0–1440). */
export const overtimeMinutesSchema = z.preprocess(
  (v) => parseDecimal(v) ?? 0,
  z.number('Mehrarbeit muss eine Zahl (Minuten) sein.')
    .refine((v) => Number.isFinite(v), 'Mehrarbeit muss eine Zahl (Minuten) sein.')
    .refine((v) => Number.isInteger(v), 'Mehrarbeit bitte in ganzen Minuten angeben (z. B. 30).')
    .refine((v) => v >= 0 && v <= 1440, 'Mehrarbeit muss zwischen 0 und 1440 Minuten liegen.'),
);

export const hoursSchema = (label = 'Stunden', { min = 0, max = 10000 } = {}) => z.preprocess(
  (v) => parseDecimal(v) ?? 0,
  z.number(`${label}: bitte eine Zahl angeben.`)
    .refine((v) => Number.isFinite(v), `${label}: bitte eine Zahl angeben.`)
    .refine((v) => v >= min && v <= max, `${label} muss zwischen ${min} und ${max} liegen.`)
    .refine(hasMax2Decimals, `${label}: höchstens 2 Nachkommastellen.`),
);

const shiftSchema = z.preprocess(
  (v) => (v === undefined ? undefined : v === null || String(v).trim() === '' ? null : String(v).trim()),
  z.string().max(10, 'Ungültiges Kürzel.').nullable().optional(),
);

const reasonSchema = z.preprocess(
  (v) => (v == null ? undefined : String(v).trim() || undefined),
  z.string().max(500, 'Grund ist zu lang (max. 500 Zeichen).').optional(),
);

const versionSchema = z.coerce.number('Version fehlt.').int('Version fehlt.').min(0, 'Version fehlt.');

export const patchDaySchema = z.object({
  shift: shiftSchema,
  ...Object.fromEntries(EXTRA_FIELDS.map((f) => [f, shiftSchema])),
  overtimeMinutes: overtimeMinutesSchema.optional(),
  ...Object.fromEntries(HOUR_ROWS.map((r) => [r.field, dayHoursSchema(r.fullLabel).optional()])),
  reason: reasonSchema,
  version: versionSchema,
});

export const paidOutSchema = z.object({
  hours: hoursSchema('Ausgezahlte Stunden'),
  reason: reasonSchema,
  version: versionSchema,
});

export const monthKeySchema = z.string().refine(isValidMonthKey, 'Monat bitte als JJJJ-MM angeben.');

export const weeklyHoursSchema = hoursSchema('Wochenstunden', { min: 0.25, max: 60 });
export const startBalanceHoursSchema = hoursSchema('Startwert Übertrag', { min: -10000, max: 10000 });

/** Wirft 400 mit deutscher Meldung, wenn die Validierung fehlschlägt. */
export function parseOrThrow(schema, data) {
  const res = schema.safeParse(data);
  if (!res.success) {
    const msg = [...new Set(res.error.issues.map((i) => i.message))].join(' ');
    throw badRequest(msg || 'Ungültige Eingabe.', res.error.issues);
  }
  return res.data;
}
