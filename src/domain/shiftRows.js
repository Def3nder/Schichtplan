// Zeilen des Monatsrasters.
// Kürzelzeilen: jedes Dienstkürzel gehört zu genau einer Zeile (category = field).
// Nur die Planzeile ("shift") und die Mehrarbeit zählen für Soll/Plan/Saldo.
// Der 2. Arbeitsplatz (Baumschulenstraße, Kreuzberg, Nacht) wird separat gezählt:
// Kürzelzeilen zählen die Anzahl der Dienste/Nächte, Stundenzeilen summieren eingetragene Stunden.
// Baumschulenstraße und Kreuzberg haben je eine Früh- und eine Spät-Zeile, damit an einem Tag
// beides möglich ist (z. B. Medikamentengabe vormittags und nachmittags).

export const SHIFT_ROWS = [
  { field: 'shift', label: 'Plan', short: 'Plan', countsToBalance: true },
  { field: 'baumschulenEarly', site: 'baumschulen', label: 'Baumschulenstr. früh', short: 'Baumschulenstr. früh', countLabel: 'Dienste', countsToBalance: false },
  { field: 'baumschulenLate', site: 'baumschulen', label: 'Baumschulenstr. spät', short: 'Baumschulenstr. spät', countLabel: 'Dienste', countsToBalance: false },
  { field: 'kreuzbergEarly', site: 'kreuzberg', label: 'Kreuzberg früh', short: 'Kreuzberg früh', countLabel: 'Dienste', countsToBalance: false },
  { field: 'kreuzbergLate', site: 'kreuzberg', label: 'Kreuzberg spät', short: 'Kreuzberg spät', countLabel: 'Dienste', countsToBalance: false },
  { field: 'night', label: 'Nacht', short: 'Nacht', countLabel: 'Nächte', countsToBalance: false },
];

/** Stundenzeilen des 2. Arbeitsplatzes (pro Tag Dezimalstunden, separat summiert; je Standort eine). */
export const HOUR_ROWS = [
  { field: 'baumschulenHours', site: 'baumschulen', label: 'Stunden', short: 'Std. Baumschulenstr.', fullLabel: 'Stunden Baumschulenstraße' },
  { field: 'kreuzbergHours', site: 'kreuzberg', label: 'Stunden', short: 'Std. Kreuzberg', fullLabel: 'Stunden Kreuzberg' },
];

const codeRow = (field) => ({ type: 'code', ...SHIFT_ROWS.find((r) => r.field === field) });
const hourRow = (field) => ({ type: 'hours', ...HOUR_ROWS.find((r) => r.field === field) });

/** Reihenfolge der Zeilen unterhalb von Plan / Mehrarbeit / Saldo. */
export const EXTRA_LAYOUT = [
  codeRow('baumschulenEarly'),
  codeRow('baumschulenLate'),
  hourRow('baumschulenHours'),
  codeRow('kreuzbergEarly'),
  codeRow('kreuzbergLate'),
  hourRow('kreuzbergHours'),
  codeRow('night'),
];

export const SHIFT_FIELDS = SHIFT_ROWS.map((r) => r.field);
export const EXTRA_FIELDS = SHIFT_ROWS.filter((r) => !r.countsToBalance).map((r) => r.field);
export const HOUR_FIELDS = HOUR_ROWS.map((r) => r.field);
/** Zahlenfelder eines Tages in ganzen Minuten (Mehrarbeit). */
export const MINUTE_FIELDS = ['overtimeMinutes'];
/** Alle Zahlenfelder eines Tages: Minutenfelder + Stundenfelder (0–24 in 0,25-Schritten). */
export const NUMERIC_FIELDS = [...MINUTE_FIELDS, ...HOUR_FIELDS];

export const ROW_LABELS = {
  ...Object.fromEntries(SHIFT_ROWS.map((r) => [r.field, r.label])),
  ...Object.fromEntries(HOUR_ROWS.map((r) => [r.field, r.fullLabel])),
  overtimeMinutes: 'Mehrarbeit',
};

/**
 * Stundenzeile zu einem Standort oder einer Kürzelzeile
 * (baumschulen | baumschulenEarly | baumschulenLate -> baumschulenHours), sonst null.
 */
export const hourFieldForSite = (fieldOrSite) => {
  const site = SHIFT_ROWS.find((r) => r.field === fieldOrSite)?.site || fieldOrSite;
  return HOUR_ROWS.find((r) => r.site === site)?.field || null;
};

/** Kürzel der Planzeile, die einen freien Tag markieren (Spalte wird gelb, wenn sonst nichts eingetragen ist). */
export const FREE_DAY_CODES = ['F', 'WF'];

/** Umbenannte Kürzel (alt -> neu), werden beim Lesen gespeicherter Daten angewendet. */
export const CODE_RENAMES = { NS: 'NST' };

/**
 * Frühere Zeilen "baumschulen"/"kreuzberg" (eine Zeile je Standort) wurden in früh/spät geteilt.
 * Zuordnung über das Kürzel: beginnt es mit "S" (Spät), gehört es in die Spät-Zeile, sonst in die Früh-Zeile.
 */
export const LEGACY_SITE_FIELDS = {
  baumschulen: { early: 'baumschulenEarly', late: 'baumschulenLate' },
  kreuzberg: { early: 'kreuzbergEarly', late: 'kreuzbergLate' },
};
export const splitLegacySite = (site, code) => {
  const target = LEGACY_SITE_FIELDS[site];
  if (!target) return null;
  return /^S/i.test(String(code || '')) ? target.late : target.early;
};

/** Kategorie eines Kürzels (ältere Daten ohne category gehören zur Planzeile). */
export const categoryOf = (code) => {
  if (!code) return 'shift';
  if (SHIFT_FIELDS.includes(code.category)) return code.category;
  if (LEGACY_SITE_FIELDS[code.category]) return splitLegacySite(code.category, code.code);
  return 'shift';
};
