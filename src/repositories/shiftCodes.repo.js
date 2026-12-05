import path from 'node:path';
import { readJson, writeJsonAtomic, withLock } from './fileStore.js';

export const DEFAULT_SHIFT_CODES = [
  { code: 'F6', label: 'Früh', timeFrom: '06:45', timeTo: '12:45', hours: 6, color: '#E2F0D9', textColor: '#00796B', active: true },
  { code: 'S6', label: 'Spät', timeFrom: null, timeTo: null, hours: 6, color: '#DDEBF7', textColor: '#1F4E79', active: true },
  { code: 'U', label: 'Urlaub', timeFrom: null, timeTo: null, hoursMode: 'daily', color: '#2E9E5B', textColor: '#FFFFFF', active: true },
  { code: 'WF', label: 'Wunschfrei', timeFrom: null, timeTo: null, hours: 0, color: '#FFFF00', textColor: '#FF0000', active: true },
];

export function createShiftCodesRepo(dataDir) {
  const file = path.join(dataDir, 'shiftCodes.json');

  const list = async () => {
    const codes = (await readJson(file, null)) ?? DEFAULT_SHIFT_CODES;
    return codes.map((c) => ({ active: true, ...c }));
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
