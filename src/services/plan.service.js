// Planänderungen anwenden: Validierung, optimistisches Locking (version), Audit-Log, Cache-Invalidierung.
import { toApiResult, weeklyHoursForMonth } from '../domain/balance.js';
import { monthKeyOfDate, parseIsoDate } from '../domain/calendar.js';
import { badRequest, conflict } from './errors.js';
import { startMonthOf } from './summary.service.js';

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

export function createPlanService({ plans, audit, shiftCodes, summary }) {
  function checkVersion(plan, version) {
    if (Number(version) !== plan.version) throw conflict();
  }

  async function validateShift(code, currentCode, codes) {
    if (code == null) return null;
    if (code === currentCode) return code; // unverändert – auch wenn Kürzel inzwischen deaktiviert
    const def = codes.get(code);
    if (!def || def.active === false) throw badRequest(`Unbekanntes oder inaktives Dienstkürzel „${code}“.`);
    return code;
  }

  function assertDateInMonth(date, month) {
    if (!parseIsoDate(date) || monthKeyOfDate(date) !== month) {
      throw badRequest('Das Datum liegt nicht im angegebenen Monat.');
    }
  }

  /** Setzt shift/overtime eines Tages in plan.days und liefert Audit-Einträge der tatsächlichen Änderungen. */
  function applyDay(plan, date, { shift, overtime }, base) {
    const cur = plan.days[date] || {};
    const oldShift = cur.shift || null;
    const oldOt = round2(cur.overtime);
    const next = { shift: oldShift, overtime: oldOt };
    const entries = [];
    if (shift !== undefined && shift !== oldShift) {
      next.shift = shift;
      entries.push({ ...base, field: 'shift', date, old: oldShift, new: shift });
    }
    if (overtime !== undefined && round2(overtime) !== oldOt) {
      next.overtime = round2(overtime);
      entries.push({ ...base, field: 'overtime', date, old: oldOt, new: next.overtime });
    }
    if (!next.shift && !next.overtime) delete plan.days[date];
    else plan.days[date] = next;
    return entries;
  }

  function auditBase(actor, target, month, reason) {
    return {
      ts: new Date().toISOString(),
      actorId: actor.id,
      actorName: actor.displayName,
      targetUserId: target.id,
      month,
      ...(reason ? { reason } : {}),
    };
  }

  async function commit(target, month, mutate) {
    let entries = [];
    const plan = await plans.update(target.id, month, async (p) => {
      entries = await mutate(p);
      if (!entries.length) return false; // nichts geändert -> nicht schreiben, Version bleibt
      p.version += 1;
      p.updatedAt = entries[0].ts;
      p.updatedBy = entries[0].actorId;
      return true;
    });
    if (entries.length) {
      await audit.append(entries);
      summary.invalidate(target.id, month);
    }
    return { plan, changes: entries.length };
  }

  /** Monatsdaten inkl. berechneter Werte im API-Format. */
  async function monthPayload(target, month) {
    const plan = await plans.get(target.id, month);
    const result = await summary.getMonth(target, month);
    return {
      userId: target.id,
      ...toApiResult(result),
      version: plan.version,
      weeklyHours: weeklyHoursForMonth(target, month),
      startMonth: startMonthOf(target),
      updatedAt: plan.updatedAt,
    };
  }

  return {
    monthPayload,

    async updateDay({ actor, target, month, date, shift, overtime, reason, version }) {
      assertDateInMonth(date, month);
      const codes = await shiftCodes.map();
      const res = await commit(target, month, async (plan) => {
        checkVersion(plan, version);
        const cur = plan.days[date]?.shift || null;
        const validShift = shift === undefined ? undefined : await validateShift(shift, cur, codes);
        return applyDay(plan, date, { shift: validShift, overtime }, auditBase(actor, target, month, reason));
      });
      return { ...(await monthPayload(target, month)), changes: res.changes };
    },

    async setPaidOut({ actor, target, month, hours, reason, version }) {
      const res = await commit(target, month, async (plan) => {
        checkVersion(plan, version);
        const old = round2(plan.paidOutHours);
        const next = round2(hours);
        if (old === next) return [];
        plan.paidOutHours = next;
        return [{ ...auditBase(actor, target, month, reason), field: 'paidOutHours', old, new: next }];
      });
      return { ...(await monthPayload(target, month)), changes: res.changes };
    },

    /**
     * Formular-Fallback: ganzer Monat auf einmal.
     * days: { date: { shift, overtime } }, paidOutHours nur, wenn erlaubt (sonst undefined).
     */
    async updateMonth({ actor, target, month, days, paidOutHours, reason, version }) {
      for (const date of Object.keys(days)) assertDateInMonth(date, month);
      const codes = await shiftCodes.map();
      const res = await commit(target, month, async (plan) => {
        checkVersion(plan, version);
        const base = auditBase(actor, target, month, reason);
        const entries = [];
        for (const [date, v] of Object.entries(days)) {
          const cur = plan.days[date]?.shift || null;
          const shift = v.shift === undefined ? undefined : await validateShift(v.shift, cur, codes);
          entries.push(...applyDay(plan, date, { shift, overtime: v.overtime }, base));
        }
        if (paidOutHours !== undefined && round2(paidOutHours) !== round2(plan.paidOutHours)) {
          entries.push({ ...base, field: 'paidOutHours', old: round2(plan.paidOutHours), new: round2(paidOutHours) });
          plan.paidOutHours = round2(paidOutHours);
        }
        return entries;
      });
      return { ...(await monthPayload(target, month)), changes: res.changes };
    },
  };
}
