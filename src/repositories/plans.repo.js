import path from 'node:path';
import { readJson, writeJsonAtomic, withLock } from './fileStore.js';
import { CODE_RENAMES, LEGACY_SITE_FIELDS, SHIFT_FIELDS, splitLegacySite } from '../domain/shiftRows.js';

const SAFE_ID = /^[A-Za-z0-9_-]+$/;
const MONTH = /^\d{4}-\d{2}$/;

export function createPlansRepo(dataDir) {
  const fileFor = (userId, month) => {
    if (!SAFE_ID.test(userId) || !MONTH.test(month)) throw new Error('Ungültiger Plan-Schlüssel');
    return path.join(dataDir, 'plans', userId, `${month}.json`);
  };

  const emptyPlan = (userId, month) => ({
    userId, month, days: {}, paidOutHours: 0, version: 0, updatedAt: null, updatedBy: null,
  });

  /**
   * Ältere Daten angleichen: Mehrarbeit "overtime" in Stunden -> "overtimeMinutes" (ganze Minuten),
   * umbenannte Kürzel (z. B. NS -> NST), Standortzeilen in früh/spät geteilt.
   */
  function migrateDays(days = {}) {
    for (const day of Object.values(days)) {
      // Frühere Zeilen baumschulen/kreuzberg -> früh/spät (nach Kürzel), sofern das Ziel noch frei ist
      for (const site of Object.keys(LEGACY_SITE_FIELDS)) {
        if (day && site in day) {
          const target = splitLegacySite(site, day[site]);
          if (day[site] && !day[target]) day[target] = day[site];
          delete day[site];
        }
      }
      for (const f of SHIFT_FIELDS) {
        if (day && CODE_RENAMES[day[f]]) day[f] = CODE_RENAMES[day[f]];
      }
      if (day && 'overtime' in day) {
        if (day.overtimeMinutes == null && day.overtime) day.overtimeMinutes = Math.round(Number(day.overtime) * 60);
        delete day.overtime;
      }
    }
    return days;
  }

  async function get(userId, month) {
    const plan = await readJson(fileFor(userId, month), null);
    if (!plan) return emptyPlan(userId, month);
    return { ...emptyPlan(userId, month), ...plan, days: migrateDays(plan.days) };
  }

  return {
    get,
    /**
     * Liest den Plan unter Lock, ruft mutate(plan) auf und speichert ihn.
     * mutate darf werfen (z. B. Versionskonflikt) – dann wird nichts geschrieben.
     * Gibt mutate zurück "false", wird ebenfalls nicht geschrieben.
     */
    async update(userId, month, mutate) {
      const file = fileFor(userId, month);
      return withLock(file, async () => {
        const plan = await get(userId, month);
        const result = await mutate(plan);
        if (result !== false) await writeJsonAtomic(file, plan);
        return plan;
      });
    },
  };
}
