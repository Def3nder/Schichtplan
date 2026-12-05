// Erstinstallation: legt Standard-Dienstkürzel und einen PDL-Admin an.
//   npm run seed                 -> fragt Benutzername/Passwort ab (oder SEED_ADMIN_USER / SEED_ADMIN_PASSWORD)
//   npm run seed:demo            -> zusätzlich Demo-Mitarbeiter mit Referenzplan September 2026
import readline from 'node:readline/promises';
import crypto from 'node:crypto';
import { stdin, stdout } from 'node:process';
import { createContext } from '../src/app.js';
import { loadCompany } from '../src/config/index.js';
import path from 'node:path';

const demo = process.argv.includes('--demo');
const config = {
  dataDir: path.resolve(process.env.DATA_DIR || 'data'),
  bcryptCost: Math.max(4, Number(process.env.BCRYPT_COST) || 12),
  company: loadCompany(),
};
const ctx = createContext(config);
const { repos, services } = ctx;

async function ask(question, { hidden = false } = {}) {
  if (!stdin.isTTY) return '';
  const rl = readline.createInterface({ input: stdin, output: stdout, terminal: true });
  if (hidden) {
    // Eingabe nicht anzeigen
    rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(s); };
  }
  const answer = await rl.question(question);
  rl.close();
  if (hidden) stdout.write('\n');
  return answer.trim();
}

const currentMonth = () => new Date().toISOString().slice(0, 7);

async function main() {
  await repos.shiftCodes.ensureDefaults();
  console.log(`Daten-Verzeichnis: ${config.dataDir}`);
  console.log('Dienstkürzel: OK');

  const users = await repos.users.list();
  let admin = users.find((u) => u.role === 'pdl');
  if (admin) {
    console.log(`PDL-Admin existiert bereits: ${admin.username}`);
  } else {
    const username = process.env.SEED_ADMIN_USER || (await ask('Benutzername für PDL-Admin [admin]: ')) || 'admin';
    let password = process.env.SEED_ADMIN_PASSWORD || (await ask('Passwort (mind. 8 Zeichen, leer = zufällig): ', { hidden: true }));
    let generated = false;
    if (!password) {
      password = crypto.randomBytes(9).toString('base64url');
      generated = true;
    }
    const system = { id: 'system', displayName: 'System (Seed)' };
    admin = await services.users.createUser(system, {
      username, password, role: 'pdl', displayName: 'Pflegedienstleitung', position: 'PDL',
      weeklyHours: 40, startBalance: { month: currentMonth(), hours: 0 }, active: true,
    });
    console.log(`PDL-Admin angelegt: ${username}`);
    if (generated) console.log(`Erzeugtes Passwort (bitte nach dem ersten Login ändern): ${password}`);
  }

  if (demo) {
    const existing = await repos.users.findByUsername('demo');
    if (existing) {
      console.log('Demo-Mitarbeiter existiert bereits: demo');
    } else {
      const password = process.env.SEED_DEMO_PASSWORD || crypto.randomBytes(9).toString('base64url');
      const user = await services.users.createUser(admin, {
        username: 'demo', password, role: 'employee', displayName: 'Muster, Erika', position: 'Fachkraft',
        weeklyHours: 30, startBalance: { month: '2026-09', hours: 0 }, active: true,
      });
      const plan = 'WF F6 F6 F6 - - F6 F6 - F6 F6 F6 F6 F6 F6 - F6 F6 - - F6 F6 F6 F6 F6 - - U U U'.split(' ');
      const days = {};
      plan.forEach((code, i) => {
        if (code !== '-') days[`2026-09-${String(i + 1).padStart(2, '0')}`] = { shift: code };
      });
      days['2026-09-10'] = { ...days['2026-09-10'], overtimeMinutes: 90 };
      await services.plan.updateMonth({
        actor: admin, target: user, month: '2026-09', days, paidOutHours: 1, reason: 'Demo-Daten', version: 0,
      });
      console.log(`Demo-Mitarbeiter angelegt: demo / ${password} (Referenzplan September 2026)`);
    }
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
