// Zeilen des Monatsrasters.
// Kürzelzeilen: jedes Dienstkürzel gehört zu genau einer Zeile (category = field).
// Nur die Planzeile ("shift") und die Mehrarbeit zählen für Soll/Plan/Saldo.
// Der 2. Arbeitsplatz (Baumschulenstraße, Kreuzberg, Nacht) wird separat gezählt:
// Kürzelzeilen zählen die Anzahl der Dienste/Nächte, Stundenzeilen summieren eingetragene Stunden.

export const SHIFT_ROWS = [
  { field: 'shift', label: 'Plan', short: 'Plan', countsToBalance: true },
  { field: 'baumschulen', label: 'Baumschulenstraße', short: 'Baumschulenstr.', countLabel: 'Dienste', countsToBalance: false },
  { field: 'kreuzberg', label: 'Kreuzberg', short: 'Kreuzberg', countLabel: 'Dienste', countsToBalance: false },
  { field: 'night', label: 'Nacht', short: 'Nacht', countLabel: 'Nächte', countsToBalance: false },
];

/** Stundenzeilen des 2. Arbeitsplatzes (pro Tag Dezimalstunden, separat summiert). */
export const HOUR_ROWS = [
  { field: 'baumschulenHours', site: 'baumschulen', label: 'Stunden', short: 'Std. Baumschulenstr.', fullLabel: 'Stunden Baumschulenstraße' },
  { field: 'kreuzbergHours', site: 'kreuzberg', label: 'Stunden', short: 'Std. Kreuzberg', fullLabel: 'Stunden Kreuzberg' },
];

const codeRow = (field) => ({ type: 'code', ...SHIFT_ROWS.find((r) => r.field === field) });
const hourRow = (field) => ({ type: 'hours', ...HOUR_ROWS.find((r) => r.field === field) });

/** Reihenfolge der Zeilen unterhalb von Plan / Mehrarbeit / Saldo. */
export const EXTRA_LAYOUT = [
  codeRow('baumschulen'),
  hourRow('baumschulenHours'),
  codeRow('kreuzberg'),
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

/** Stundenzeile eines Standorts (z. B. baumschulen -> baumschulenHours), sonst null. */
export const hourFieldForSite = (site) => HOUR_ROWS.find((r) => r.site === site)?.field || null;

/** Umbenannte Kürzel (alt -> neu), werden beim Lesen gespeicherter Daten angewendet. */
export const CODE_RENAMES = { NS: 'NST' };

/** Kategorie eines Kürzels (ältere Daten ohne category gehören zur Planzeile). */
export const categoryOf = (code) => (code && SHIFT_FIELDS.includes(code.category) ? code.category : 'shift');
