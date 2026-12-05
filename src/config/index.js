import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export function loadCompany() {
  const file = process.env.COMPANY_FILE || path.join(here, 'company.json');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function loadConfig(env = process.env) {
  const isProd = env.NODE_ENV === 'production';
  let sessionSecret = env.SESSION_SECRET;
  if (!sessionSecret) {
    if (isProd) throw new Error('SESSION_SECRET muss in Produktion gesetzt sein.');
    sessionSecret = crypto.randomBytes(32).toString('hex');
    console.warn('Warnung: SESSION_SECRET nicht gesetzt – zufälliger Wert, Sitzungen überleben keinen Neustart.');
  }
  return {
    isProd,
    port: Number(env.PORT) || 3000,
    sessionSecret,
    dataDir: path.resolve(env.DATA_DIR || 'data'),
    bcryptCost: Math.max(4, Number(env.BCRYPT_COST) || 12),
    trustProxy: env.TRUST_PROXY || false,
    sessionMaxAgeHours: Number(env.SESSION_MAX_AGE_HOURS) || 12,
    loginRateLimit: Number(env.LOGIN_RATE_LIMIT) || 10,
    company: loadCompany(),
  };
}
