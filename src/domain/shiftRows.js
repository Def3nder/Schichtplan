// Zeilen des Monatsrasters, in die Dienstkürzel eingetragen werden.
// Jedes Kürzel gehört zu genau einer Zeile (category = field).
// Nur die Planzeile ("shift") zählt für Soll/Plan/Saldo; die übrigen Zeilen
// (2. Arbeitsplatz) werden separat zusammengezählt.

export const SHIFT_ROWS = [
  { field: 'shift', label: 'Plan', short: 'Plan', countsToBalance: true },
  { field: 'baumschulen', label: 'Baumschulenstraße', short: 'Baumschulenstr.', countsToBalance: false },
  { field: 'night', label: 'Nacht', short: 'Nacht', countsToBalance: false },
];

export const EXTRA_ROWS = SHIFT_ROWS.filter((r) => !r.countsToBalance);
export const SHIFT_FIELDS = SHIFT_ROWS.map((r) => r.field);
export const EXTRA_FIELDS = EXTRA_ROWS.map((r) => r.field);

export const ROW_LABELS = Object.fromEntries(SHIFT_ROWS.map((r) => [r.field, r.label]));

/** Kategorie eines Kürzels (ältere Daten ohne category gehören zur Planzeile). */
export const categoryOf = (code) => (code && SHIFT_FIELDS.includes(code.category) ? code.category : 'shift');
