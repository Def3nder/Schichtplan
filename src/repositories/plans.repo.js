import path from 'node:path';
import { readJson, writeJsonAtomic, withLock } from './fileStore.js';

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

  async function get(userId, month) {
    const plan = await readJson(fileFor(userId, month), null);
    return plan ? { ...emptyPlan(userId, month), ...plan } : emptyPlan(userId, month);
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
