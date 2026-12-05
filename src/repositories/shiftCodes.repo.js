import path from 'node:path';
import { readJson, writeJsonAtomic, withLock } from './fileStore.js';
import { CODE_RENAMES, categoryOf } from '../domain/shiftRows.js';

const c = (code, label, category, color, textColor, extra = {}) => ({
  code, label, category, timeFrom: null, timeTo: null, hours: null, color, textColor, active: true, ...extra,
});

export const DEFAULT_SHIFT_CODES = [
  // Planzeile (zählt für Soll/Plan/Saldo)
  c('F6', 'Früh', 'shift', '#E2F0D9', '#00796B', { timeFrom: '06:45', timeTo: '12:45', hours: 6 }),
  c('S6', 'Spät', 'shift', '#DDEBF7', '#1F4E79', { hours: 6 }),
  c('U', 'Urlaub', 'shift', '#2E9E5B', '#FFFFFF', { hours: undefined, hoursMode: 'daily' }),
  c('WF', 'Wunschfrei', 'shift', '#FFFF00', '#FF0000', { hours: 0 }),
  c('F', 'Frei', 'shift', '#FFFF00', '#FF0000', { hours: 0 }),
  // 2. Arbeitsplatz: Baumschulenstraße
  c('FKK', 'Früh Kupferkessel', 'baumschulenEarly', '#FBE5D6', '#843C0C'),
  c('SKK', 'Spät Kupferkessel', 'baumschulenLate', '#C55A11', '#FFFFFF'),
  c('FDW', 'Früh Drachenwiese', 'baumschulenEarly', '#E2EFDA', '#375623'),
  c('SDW', 'Spät Drachenwiese', 'baumschulenLate', '#548235', '#FFFFFF'),
  // autoHours: wird beim Auswählen automatisch in die Stundenzeile des Standorts eingetragen (wenn leer)
  c('FDWM', 'Früh Drachenwiese, Medikamentengabe', 'baumschulenEarly', '#EADCF4', '#5B2C83', { autoHours: 2 }),
  c('SDWM', 'Spät Drachenwiese, Medikamentengabe', 'baumschulenLate', '#7030A0', '#FFFFFF', { autoHours: 2 }),
  // 2. Arbeitsplatz: Kreuzberg
  c('FMM', 'Früh Motzener, Medikamentengabe', 'kreuzbergEarly', '#FFF2CC', '#7F6000', { autoHours: 2 }),
  c('SMM', 'Spät Motzener, Medikamentengabe', 'kreuzbergLate', '#BF9000', '#FFFFFF', { autoHours: 2 }),
  // 2. Arbeitsplatz: Nacht
  c('NM', 'Nacht Motzener Straße', 'night', '#203864', '#FFFFFF'),
  c('NDW', 'Nacht Drachenwiese', 'night', '#385723', '#FFFFFF'),
  c('NKK', 'Nacht Kupferkessel', 'night', '#843C0C', '#FFFFFF'),
  c('NST', 'Nacht Sterndamm', 'night', '#404040', '#FFD966'),
].map((x) => JSON.parse(JSON.stringify(x))); // undefined-Felder entfernen

/** Frühere Standardfarben (werden auf die aktuellen Standardfarben angehoben, wenn unverändert). */
const LEGACY_COLORS = { F: { color: '#F2F2F2', textColor: '#595959' } };

export function createShiftCodesRepo(dataDir) {
  const file = path.join(dataDir, 'shiftCodes.json');

  // Gespeicherte Kürzel + neu hinzugekommene Standardkürzel (Migration ohne Überschreiben).
  const list = async () => {
    const raw = (await readJson(file, null)) ?? [];
    const rawCodes = new Set(raw.map((x) => x.code));
    // Umbenennungen (z. B. NS -> NST), sofern das neue Kürzel noch nicht existiert
    const stored = raw.map((x) => (CODE_RENAMES[x.code] && !rawCodes.has(CODE_RENAMES[x.code])
      ? { ...x, code: CODE_RENAMES[x.code] } : x));
    const known = new Set(stored.map((x) => x.code));
    // Neue Eigenschaften (z. B. autoHours) aus den Standardwerten übernehmen, wenn sie gespeichert noch fehlen
    const defaults = new Map(DEFAULT_SHIFT_CODES.map((d) => [d.code, d]));
    const withNewKeys = stored.map((x) => {
      const d = defaults.get(x.code);
      let y = d && 'autoHours' in d && !('autoHours' in x) ? { ...x, autoHours: d.autoHours } : x;
      // Geänderte Standardfarben übernehmen, solange noch die alten Standardfarben gespeichert sind
      const old = LEGACY_COLORS[x.code];
      if (d && old && String(y.color).toUpperCase() === old.color && String(y.textColor).toUpperCase() === old.textColor) {
        y = { ...y, color: d.color, textColor: d.textColor };
      }
      return y;
    });
    const merged = [...withNewKeys, ...DEFAULT_SHIFT_CODES.filter((d) => !known.has(d.code))];
    return merged.map((x) => ({ active: true, ...x, category: categoryOf(x) }));
  };

  return {
    list,
    async map() {
      return new Map((await list()).map((c) => [c.code, c]));
    },
    async saveAll(codes) {
      return withLock(file, () => writeJsonAtomic(file, codes));
    },
    /** Liest, verändert und schreibt die Liste unter Lock. */
    async update(mutate) {
      return withLock(file, async () => {
        const codes = await list();
        const result = await mutate(codes);
        await writeJsonAtomic(file, codes);
        return result;
      });
    },
    async ensureDefaults() {
      return withLock(file, async () => {
        if ((await readJson(file, null)) == null) await writeJsonAtomic(file, DEFAULT_SHIFT_CODES);
      });
    },
  };
}
