// Änderungshistorie: append-only JSON-Lines, eine Datei pro Monat (audit/YYYY-MM.jsonl).
import fs from 'node:fs/promises';
import path from 'node:path';
import { appendLine, listFiles, withLock } from './fileStore.js';

const MONTH = /^\d{4}-\d{2}$/;

export function createAuditRepo(dataDir) {
  const dir = path.join(dataDir, 'audit');

  async function readFile(month) {
    try {
      const text = await fs.readFile(path.join(dir, `${month}.jsonl`), 'utf8');
      return text.split('\n').filter(Boolean).map((line) => {
        try { return JSON.parse(line); } catch { return null; }
      }).filter(Boolean);
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      throw err;
    }
  }

  return {
    /** entries: Array von Einträgen; month bestimmt die Datei (Planmonat bzw. aktueller Monat). */
    async append(entries) {
      const list = Array.isArray(entries) ? entries : [entries];
      for (const entry of list) {
        const month = MONTH.test(entry.month || '') ? entry.month : entry.ts.slice(0, 7);
        const file = path.join(dir, `${month}.jsonl`);
        await withLock(file, () => appendLine(file, JSON.stringify(entry)));
      }
    },
    /** Filter: { targetUserId?, month?, field? } – Ergebnis absteigend nach Zeit. */
    async query({ targetUserId, month, field } = {}) {
      const months = month
        ? [month]
        : (await listFiles(dir)).filter((f) => f.endsWith('.jsonl')).map((f) => f.slice(0, -6)).filter((m) => MONTH.test(m));
      const out = [];
      for (const m of months) {
        for (const e of await readFile(m)) {
          if (targetUserId && e.targetUserId !== targetUserId) continue;
          if (month && e.month !== month) continue;
          if (field && e.field !== field) continue;
          out.push(e);
        }
      }
      return out.sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0));
    },
  };
}
