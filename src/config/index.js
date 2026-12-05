import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export function loadCompany() {
  const file = process.env.COMPANY_FILE || path.join(here, 'company.json');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/**
 * Session-Schlüssel: aus SESSION_SECRET, sonst einmalig erzeugt und in <dataDir>/.session-secret gespeichert.
 * So bleiben Anmeldungen über einen Neustart des Servers erhalten (Sitzungen liegen in <dataDir>/sessions).
 */
export function resolveSessionSecret(env, dataDir) {
  if (env.SESSION_SECRET) return env.SESSION_SECRET;
  const file = path.join(dataDir, '.session-secret');
  try {
    const existing = fs.readFileSync(file, 'utf8').trim();
    if (existing.length >= 32) return existing;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const secret = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(dataDir, { recursive: true });
  // "wx": nur anlegen, wenn noch nicht vorhanden (zwei gleichzeitige Starts überschreiben sich nicht)
  try {
    fs.writeFileSync(file, `${secret}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  } catch (err) {
    if (err.code === 'EEXIST') return fs.readFileSync(file, 'utf8').trim();
    throw err;
  }
  console.log(`Session-Schlüssel erzeugt und gespeichert: ${file}`);
  return secret;
}

export function loadConfig(env = process.env) {
  const isProd = env.NODE_ENV === 'production';
  const dataDir = path.resolve(env.DATA_DIR || 'data');
  return {
    isProd,
    port: Number(env.PORT) || 3000,
    sessionSecret: resolveSessionSecret(env, dataDir),
    dataDir,
    bcryptCost: Math.max(4, Number(env.BCRYPT_COST) || 12),
    trustProxy: env.TRUST_PROXY || false,
    sessionMaxAgeHours: Number(env.SESSION_MAX_AGE_HOURS) || 12,
    loginRateLimit: Number(env.LOGIN_RATE_LIMIT) || 10,
    company: loadCompany(),
  };
}
