// Stammdatenpflege (PDL): Mitarbeiter, Passwörter, Dienstkürzel – jeweils mit Audit-Eintrag.
import bcrypt from 'bcryptjs';
import { badRequest, notFound } from './errors.js';
import { compareMonthKeys } from '../domain/calendar.js';
import { ROW_LABELS, SHIFT_FIELDS, categoryOf, hourFieldForSite } from '../domain/shiftRows.js';

export const ROLES = { employee: 'Mitarbeiter', pdl: 'PDL (Admin)' };
const USERNAME = /^[a-z0-9._-]{3,40}$/i;
const COLOR = /^#[0-9a-f]{6}$/i;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Vergleichbare Darstellung eines Dienstkürzels (unabhängig von Schlüsselreihenfolge/Default-Werten). */
function canonicalCode(c) {
  return JSON.stringify({
    code: c.code, label: c.label, timeFrom: c.timeFrom || null, timeTo: c.timeTo || null,
    category: categoryOf(c),
    hoursMode: c.hoursMode === 'daily' ? 'daily' : null,
    hours: c.hoursMode === 'daily' || c.hours == null ? null : Number(c.hours),
    autoHours: c.autoHours == null ? null : Number(c.autoHours),
    color: String(c.color).toUpperCase(), textColor: String(c.textColor).toUpperCase(), active: c.active !== false,
  });
}

/** Öffentliche Sicht auf einen Nutzer (ohne Passwort-Hash). */
export function publicUser(u) {
  if (!u) return null;
  const { passwordHash, ...rest } = u;
  return rest;
}

export function createUserService({ users, shiftCodes, audit, summary, bcryptCost = 12 }) {
  const nowIso = () => new Date().toISOString();
  let dummyHash;
  const getDummyHash = () => (dummyHash ??= bcrypt.hash('kein-gueltiger-nutzer', bcryptCost));
  const base = (actor, targetUserId, extra = {}) => ({
    ts: nowIso(), actorId: actor.id, actorName: actor.displayName, targetUserId, month: nowIso().slice(0, 7), ...extra,
  });

  function validatePassword(pw) {
    if (typeof pw !== 'string' || pw.length < 8) throw badRequest('Das Passwort muss mindestens 8 Zeichen lang sein.');
    if (pw.length > 200) throw badRequest('Das Passwort ist zu lang.');
  }

  async function hashPassword(pw) {
    validatePassword(pw);
    return bcrypt.hash(pw, bcryptCost);
  }

  function validateUserFields(f) {
    if (!USERNAME.test(f.username || '')) {
      throw badRequest('Benutzername: 3–40 Zeichen, nur Buchstaben, Ziffern, Punkt, Binde- und Unterstrich.');
    }
    if (!String(f.displayName || '').trim()) throw badRequest('Bitte einen Namen angeben.');
    if (!ROLES[f.role]) throw badRequest('Ungültige Rolle.');
  }

  return {
    hashPassword,
    validatePassword,

    async verifyLogin(username, password) {
      const user = await users.findByUsername(username);
      // Auch bei unbekanntem Nutzer hashen, damit die Antwortzeit nichts verrät.
      const hash = user?.passwordHash || (await getDummyHash());
      const ok = await bcrypt.compare(String(password || ''), hash);
      if (!user || !ok || !user.active) return null;
      return user;
    },

    async createUser(actor, f) {
      validateUserFields(f);
      const passwordHash = await hashPassword(f.password);
      try {
        const user = await users.create({
          username: f.username.trim(),
          passwordHash,
          role: f.role,
          displayName: f.displayName.trim(),
          position: (f.position || '').trim(),
          weeklyHours: f.weeklyHours,
          weeklyHoursHistory: [{ from: f.startBalance.month, hours: f.weeklyHours }],
          startBalance: f.startBalance,
          active: f.active !== false,
        });
        await audit.append(base(actor, user.id, {
          field: 'user', old: null, new: `angelegt: ${user.displayName} (${ROLES[user.role]})`,
        }));
        return user;
      } catch (err) {
        if (err.code === 'DUPLICATE_USERNAME') throw badRequest(err.message);
        throw err;
      }
    },

    /** f: { username, displayName, position, role, active, weeklyHours, weeklyHoursFrom, startBalance } */
    async updateUser(actor, id, f) {
      validateUserFields(f);
      const entries = [];
      let updated;
      try {
        updated = await users.update(id, (u) => {
          const fields = [['username', 'Benutzername'], ['displayName', 'Name'], ['position', 'Funktion'], ['role', 'Rolle'], ['active', 'Aktiv']];
          for (const [k, label] of fields) {
            const nv = typeof f[k] === 'string' ? f[k].trim() : f[k];
            if (nv !== undefined && nv !== u[k]) {
              entries.push(base(actor, id, { field: 'user', old: `${label}: ${u[k] ?? ''}`, new: `${label}: ${nv}` }));
              u[k] = nv;
            }
          }
          if (f.weeklyHours !== undefined) {
            const from = f.weeklyHoursFrom;
            const hist = Array.isArray(u.weeklyHoursHistory) && u.weeklyHoursHistory.length
              ? u.weeklyHoursHistory
              : [{ from: u.startBalance?.month || from, hours: u.weeklyHours }];
            const current = [...hist].filter((h) => compareMonthKeys(h.from, from) <= 0)
              .sort((a, b) => compareMonthKeys(a.from, b.from)).pop();
            if (!current || current.hours !== f.weeklyHours) {
              const others = hist.filter((h) => h.from !== from);
              u.weeklyHoursHistory = [...others, { from, hours: f.weeklyHours }]
                .sort((a, b) => compareMonthKeys(a.from, b.from));
              u.weeklyHours = u.weeklyHoursHistory[u.weeklyHoursHistory.length - 1].hours;
              entries.push(base(actor, id, {
                field: 'weeklyHours', month: from, old: current ? current.hours : null, new: f.weeklyHours, validFrom: from,
              }));
            }
          }
          if (f.startBalance) {
            const old = u.startBalance || null;
            if (!old || old.month !== f.startBalance.month || old.hours !== f.startBalance.hours) {
              u.startBalance = f.startBalance;
              entries.push(base(actor, id, { field: 'startBalance', old, new: f.startBalance }));
            }
          }
        });
      } catch (err) {
        if (err.code === 'DUPLICATE_USERNAME') throw badRequest(err.message);
        throw err;
      }
      if (!updated) throw notFound('Mitarbeiter nicht gefunden.');
      if (entries.length) {
        await audit.append(entries);
        summary.invalidate(id);
      }
      return updated;
    },

    async resetPassword(actor, id, password, { self = false } = {}) {
      const passwordHash = await hashPassword(password);
      const updated = await users.update(id, (u) => { u.passwordHash = passwordHash; });
      if (!updated) throw notFound('Mitarbeiter nicht gefunden.');
      await audit.append(base(actor, id, {
        field: 'user', old: null, new: self ? 'Passwort geändert' : 'Passwort zurückgesetzt',
      }));
      return updated;
    },

    async changeOwnPassword(user, currentPassword, newPassword) {
      const ok = await bcrypt.compare(String(currentPassword || ''), user.passwordHash);
      if (!ok) throw badRequest('Das aktuelle Passwort ist falsch.');
      return this.resetPassword(user, user.id, newPassword, { self: true });
    },

    /**
     * Dienstkürzel speichern. rows: [{ code, category, label, timeFrom, timeTo, hoursMode, hours, color, textColor, active }]
     * Bestehende Kürzel können nicht gelöscht, nur deaktiviert werden (alte Pläne rechnen weiter);
     * die Zeile (category) eines bestehenden Kürzels bleibt fest.
     * Für die Planzeile sind Stunden Pflicht, beim 2. Arbeitsplatz optional (leer = nur Anzahl zählen).
     */
    async saveShiftCodes(actor, rows) {
      const entries = [];
      await shiftCodes.update((codes) => {
        for (const r of rows) {
          const code = String(r.code || '').trim().toUpperCase();
          if (!code) continue;
          if (!/^[A-Z0-9ÄÖÜ]{1,6}$/.test(code)) throw badRequest(`Kürzel „${code}“: 1–6 Zeichen (Buchstaben/Ziffern).`);
          const label = String(r.label || '').trim();
          if (!label) throw badRequest(`Kürzel „${code}“: Bezeichnung fehlt.`);
          for (const t of [r.timeFrom, r.timeTo]) {
            if (t && !TIME.test(t)) throw badRequest(`Kürzel „${code}“: Uhrzeit bitte als HH:MM.`);
          }
          for (const c of [r.color, r.textColor]) {
            if (!COLOR.test(c || '')) throw badRequest(`Kürzel „${code}“: Farbe bitte als #RRGGBB.`);
          }
          const idx = codes.findIndex((c) => c.code === code);
          const old = idx >= 0 ? codes[idx] : null;
          if (old && r.isNew) throw badRequest(`Kürzel „${code}“ existiert bereits.`);
          const category = old ? categoryOf(old) : r.category;
          if (!SHIFT_FIELDS.includes(category)) throw badRequest(`Kürzel „${code}“: bitte eine Zeile wählen.`);
          // 2. Arbeitsplatz: keine Stunden je Kürzel (Dienste werden gezählt, Stunden stehen in eigenen Zeilen)
          const hours = category !== 'shift' || r.hours == null || r.hours === '' ? null : r.hours;
          if (r.hoursMode !== 'daily' && hours == null && category === 'shift') {
            throw badRequest(`Kürzel „${code}“: Stunden fehlen (Zeile „${ROW_LABELS.shift}“ zählt für den Saldo).`);
          }
          const next = {
            code,
            category,
            label,
            timeFrom: r.timeFrom || null,
            timeTo: r.timeTo || null,
            ...(r.hoursMode === 'daily' && category === 'shift' ? { hoursMode: 'daily' } : { hours }),
            // Auto-Stunden nur für Zeilen mit eigener Stundenzeile (Baumschulenstraße, Kreuzberg)
            autoHours: hourFieldForSite(category) && r.autoHours != null && r.autoHours !== '' ? r.autoHours : null,
            color: r.color.toUpperCase(),
            textColor: r.textColor.toUpperCase(),
            active: r.active !== false,
          };
          if (next.hours != null && !(Number.isFinite(next.hours) && next.hours >= 0 && next.hours <= 24)) {
            throw badRequest(`Kürzel „${code}“: Stunden zwischen 0 und 24.`);
          }
          if (next.autoHours != null && !(Number.isFinite(next.autoHours) && next.autoHours > 0 && next.autoHours <= 24
            && Math.abs(next.autoHours * 4 - Math.round(next.autoHours * 4)) < 1e-9)) {
            throw badRequest(`Kürzel „${code}“: Auto-Stunden zwischen 0,25 und 24 (Schritte von 0,25) oder leer.`);
          }
          if (old && canonicalCode(old) === canonicalCode(next)) continue;
          if (idx >= 0) codes[idx] = next; else codes.push(next);
          entries.push(base(actor, null, { field: 'shiftCode', old, new: next }));
        }
      });
      if (entries.length) {
        await audit.append(entries);
        summary.invalidateAll();
      }
      return entries.length;
    },
  };
}
