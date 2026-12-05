// Planänderungen anwenden: Validierung, optimistisches Locking (version), Audit-Log, Cache-Invalidierung.
import { toApiResult, weeklyHoursForMonth } from '../domain/balance.js';
import { monthKeyOfDate, parseIsoDate } from '../domain/calendar.js';
import { badRequest, conflict } from './errors.js';
import { startMonthOf } from './summary.service.js';
import {
  EXTRA_FIELDS, HOUR_FIELDS, MINUTE_FIELDS, NUMERIC_FIELDS, ROW_LABELS, SHIFT_FIELDS, categoryOf, hourFieldForSite,
} from '../domain/shiftRows.js';

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
/** Minutenfelder als ganze Zahl, Stundenfelder auf 2 Nachkommastellen. */
const norm = (f, v) => (MINUTE_FIELDS.includes(f) ? Math.round(Number(v || 0)) : round2(v));
const pickNumeric = (v) => Object.fromEntries(NUMERIC_FIELDS.filter((f) => v[f] !== undefined).map((f) => [f, v[f]]));

export function createPlanService({ plans, audit, shiftCodes, summary }) {
  function checkVersion(plan, version) {
    if (Number(version) !== plan.version) throw conflict();
  }

  /** Prüft ein Kürzel für eine Zeile (shift | baumschulen | night). */
  function validateCode(field, code, currentCode, codes) {
    if (code == null) return null;
    if (code === currentCode) return code; // unverändert – auch wenn Kürzel inzwischen deaktiviert
    const def = codes.get(code);
    if (!def || def.active === false) throw badRequest(`Unbekanntes oder inaktives Dienstkürzel „${code}“.`);
    if (categoryOf(def) !== field) throw badRequest(`Das Kürzel „${code}“ gehört nicht in die Zeile „${ROW_LABELS[field]}“.`);
    return code;
  }

  /** Validiert alle übergebenen Kürzelfelder eines Tages gegen den aktuellen Stand. */
  function validateDayCodes(plan, date, values, codes) {
    const cur = plan.days[date] || {};
    const out = {};
    for (const f of SHIFT_FIELDS) {
      if (values[f] !== undefined) out[f] = validateCode(f, values[f], cur[f] || null, codes);
    }
    return out;
  }

  /**
   * Auto-Stunden: Kürzel mit autoHours (z. B. Medikamentengabe = 2) verändern die Stundenzeile ihres
   * Standorts: beim Auswählen wird der Wert dazugezählt, beim Entfernen/Ersetzen wieder abgezogen
   * (FDWM früh + SDWM spät = 4 h). Ein ausdrücklich mitgeschickter Stundenwert hat Vorrang.
   */
  function applyAutoHours(plan, date, values, codes) {
    const cur = plan.days[date] || {};
    const auto = (code) => (code ? Number(codes.get(code)?.autoHours) || 0 : 0);
    const deltas = {};
    for (const f of EXTRA_FIELDS) {
      if (values[f] === undefined) continue;
      const oldCode = cur[f] || null;
      const newCode = values[f] || null;
      const hourField = hourFieldForSite(f);
      if (oldCode === newCode || !hourField) continue;
      const delta = auto(newCode) - auto(oldCode);
      if (delta) deltas[hourField] = (deltas[hourField] || 0) + delta;
    }
    for (const [hourField, delta] of Object.entries(deltas)) {
      if (values[hourField] !== undefined) continue;
      values[hourField] = Math.max(0, round2((Number(cur[hourField]) || 0) + delta));
    }
    return values;
  }

  /** Formular-Fallback schickt alle Felder: unveränderte Stundenwerte nicht als "ausdrücklich" werten. */
  function dropUnchangedHours(plan, date, values) {
    const cur = plan.days[date] || {};
    for (const f of HOUR_FIELDS) {
      if (values[f] !== undefined && round2(values[f]) === round2(cur[f])) delete values[f];
    }
    return values;
  }

  function assertDateInMonth(date, month) {
    if (!parseIsoDate(date) || monthKeyOfDate(date) !== month) {
      throw badRequest('Das Datum liegt nicht im angegebenen Monat.');
    }
  }

  /**
   * Setzt Kürzel (shift/baumschulen/night) und Mehrarbeit eines Tages in plan.days
   * und liefert Audit-Einträge der tatsächlichen Änderungen.
   */
  function applyDay(plan, date, values, base) {
    const cur = plan.days[date] || {};
    const next = {};
    for (const f of SHIFT_FIELDS) next[f] = cur[f] || null;
    for (const f of NUMERIC_FIELDS) next[f] = norm(f, cur[f]);
    const entries = [];
    for (const f of SHIFT_FIELDS) {
      if (values[f] !== undefined && values[f] !== next[f]) {
        entries.push({ ...base, field: f, date, old: next[f], new: values[f] });
        next[f] = values[f];
      }
    }
    for (const f of NUMERIC_FIELDS) {
      if (values[f] !== undefined && norm(f, values[f]) !== next[f]) {
        entries.push({ ...base, field: f, date, old: next[f], new: norm(f, values[f]) });
        next[f] = norm(f, values[f]);
      }
    }
    // Leere Felder nicht speichern; Tag ohne Inhalt entfernen
    const compact = Object.fromEntries(Object.entries(next).filter(([, v]) => v));
    if (!Object.keys(compact).length) delete plan.days[date];
    else plan.days[date] = compact;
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

    async updateDay({ actor, target, month, date, reason, version, ...rest }) {
      assertDateInMonth(date, month);
      const codes = await shiftCodes.map();
      const res = await commit(target, month, async (plan) => {
        checkVersion(plan, version);
        const values = { ...pickNumeric(rest), ...validateDayCodes(plan, date, rest, codes) };
        applyAutoHours(plan, date, values, codes);
        return applyDay(plan, date, values, auditBase(actor, target, month, reason));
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
     * days: { date: { shift, baumschulen, …, overtimeMinutes, baumschulenHours, … } },
     * paidOutHours nur, wenn erlaubt (sonst undefined).
     */
    async updateMonth({ actor, target, month, days, paidOutHours, reason, version }) {
      for (const date of Object.keys(days)) assertDateInMonth(date, month);
      const codes = await shiftCodes.map();
      const res = await commit(target, month, async (plan) => {
        checkVersion(plan, version);
        const base = auditBase(actor, target, month, reason);
        const entries = [];
        for (const [date, v] of Object.entries(days)) {
          const values = { ...pickNumeric(v), ...validateDayCodes(plan, date, v, codes) };
          dropUnchangedHours(plan, date, values);
          applyAutoHours(plan, date, values, codes);
          entries.push(...applyDay(plan, date, values, base));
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
