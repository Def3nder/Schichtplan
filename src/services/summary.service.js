// Übertrag-Kette: berechnet Monate ab startBalance.month fortlaufend.
// Ergebnisse werden pro Nutzer im Prozess gecacht und bei Änderungen ab dem geänderten Monat invalidiert.
import {
  computeMonth, computeChain, dailyMinutesFor, hoursToMinutes, weeklyHoursForMonth,
} from '../domain/balance.js';
import { compareMonthKeys, nextMonthKey, prevMonthKey } from '../domain/calendar.js';

export function startMonthOf(user) {
  return user.startBalance?.month || (user.createdAt || new Date().toISOString()).slice(0, 7);
}

export function createSummaryService({ plans, shiftCodes }) {
  /** userId -> { gen, months: Map<monthKey, result> } */
  const cache = new Map();

  const entry = (userId) => {
    if (!cache.has(userId)) cache.set(userId, { gen: 0, months: new Map() });
    return cache.get(userId);
  };

  async function inputsFor(user, fromMonth, untilMonth, codes) {
    const inputs = new Map();
    for (let m = fromMonth; compareMonthKeys(m, untilMonth) <= 0; m = nextMonthKey(m)) {
      const plan = await plans.get(user.id, m);
      inputs.set(m, {
        dailyMinutes: dailyMinutesFor(weeklyHoursForMonth(user, m)),
        shiftCodes: codes,
        days: plan.days,
        paidOutHours: plan.paidOutHours,
      });
    }
    return inputs;
  }

  /** Rohergebnis (Minuten) für einen Monat. Vor dem Startmonat: ohne Übertrag/Saldo. */
  async function getMonth(user, month) {
    const start = startMonthOf(user);
    const codes = await shiftCodes.map();

    if (compareMonthKeys(month, start) < 0) {
      const inputs = await inputsFor(user, month, month, codes);
      return computeMonth({ ...inputs.get(month), month, carryInMinutes: null });
    }

    const e = entry(user.id);
    if (e.months.has(month)) return e.months.get(month);

    // Ab dem letzten gecachten Monat vor `month` weiterrechnen (sonst ab Startmonat).
    let from = start;
    let carry = hoursToMinutes(user.startBalance?.hours ?? 0);
    for (let m = month; compareMonthKeys(m, start) > 0;) {
      const prev = prevMonthKey(m);
      if (e.months.has(prev)) {
        from = m;
        carry = e.months.get(prev).balanceMinutes;
        break;
      }
      m = prev;
    }

    const gen = e.gen;
    const inputs = await inputsFor(user, from, month, codes);
    const chain = computeChain({
      startMonth: from, startBalanceMinutes: carry, untilMonth: month, inputFor: (m) => inputs.get(m),
    });
    // Nur cachen, wenn zwischenzeitlich nichts invalidiert wurde.
    if (e.gen === gen) for (const [k, v] of chain) e.months.set(k, v);
    return chain.get(month);
  }

  return {
    getMonth,
    /** Alle 12 Monate eines Jahres. */
    async getYear(user, year) {
      const out = [];
      for (let mo = 1; mo <= 12; mo++) out.push(await getMonth(user, `${year}-${String(mo).padStart(2, '0')}`));
      return out;
    },
    /** Cache ab fromMonth (inklusive) verwerfen; ohne fromMonth komplett für den Nutzer. */
    invalidate(userId, fromMonth) {
      const e = entry(userId);
      e.gen++;
      if (!fromMonth) e.months.clear();
      else for (const k of [...e.months.keys()]) if (compareMonthKeys(k, fromMonth) >= 0) e.months.delete(k);
    },
    invalidateAll() {
      for (const e of cache.values()) {
        e.gen++;
        e.months.clear();
      }
    },
  };
}
