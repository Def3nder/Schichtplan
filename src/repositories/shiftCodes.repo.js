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
  c('F', 'Frei', 'shift', '#F2F2F2', '#595959', { hours: 0 }),
  // 2. Arbeitsplatz: Baumschulenstraße
  c('FKK', 'Früh Kupferkessel', 'baumschulen', '#FBE5D6', '#843C0C'),
  c('SKK', 'Spät Kupferkessel', 'baumschulen', '#C55A11', '#FFFFFF'),
  c('FDW', 'Früh Drachenwiese', 'baumschulen', '#E2EFDA', '#375623'),
  c('SDW', 'Spät Drachenwiese', 'baumschulen', '#548235', '#FFFFFF'),
  c('FDWM', 'Früh Drachenwiese, Medikamentengabe', 'baumschulen', '#EADCF4', '#5B2C83'),
  c('SDWM', 'Spät Drachenwiese, Medikamentengabe', 'baumschulen', '#7030A0', '#FFFFFF'),
  // 2. Arbeitsplatz: Kreuzberg
  c('FMM', 'Früh Motzener, Medikamentengabe', 'kreuzberg', '#FFF2CC', '#7F6000'),
  c('SMM', 'Spät Motzener, Medikamentengabe', 'kreuzberg', '#BF9000', '#FFFFFF'),
  // 2. Arbeitsplatz: Nacht
  c('NM', 'Nacht Motzener Straße', 'night', '#203864', '#FFFFFF'),
  c('NDW', 'Nacht Drachenwiese', 'night', '#385723', '#FFFFFF'),
  c('NKK', 'Nacht Kupferkessel', 'night', '#843C0C', '#FFFFFF'),
  c('NST', 'Nacht Sterndamm', 'night', '#404040', '#FFD966'),
].map((x) => JSON.parse(JSON.stringify(x))); // undefined-Felder entfernen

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
    const merged = [...stored, ...DEFAULT_SHIFT_CODES.filter((d) => !known.has(d.code))];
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
