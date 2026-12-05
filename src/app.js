// Express-Setup. createApp ist ohne Seiteneffekte auf globale Zustände und damit testbar.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import session from 'express-session';
import helmet from 'helmet';

import { createUsersRepo } from './repositories/users.repo.js';
import { createShiftCodesRepo } from './repositories/shiftCodes.repo.js';
import { createPlansRepo } from './repositories/plans.repo.js';
import { createAuditRepo } from './repositories/audit.repo.js';
import { FileSessionStore } from './repositories/sessionStore.js';
import { createSummaryService } from './services/summary.service.js';
import { createPlanService } from './services/plan.service.js';
import { createUserService } from './services/user.service.js';
import { loadUser } from './middleware/auth.js';
import { csrfProtection } from './middleware/csrf.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { helpers } from './viewHelpers.js';
import authRoutes from './routes/auth.routes.js';
import planRoutes from './routes/plan.routes.js';
import apiRoutes from './routes/api.routes.js';
import adminRoutes from './routes/admin.routes.js';
import historyRoutes from './routes/history.routes.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export function createContext(config) {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const repos = {
    users: createUsersRepo(config.dataDir),
    shiftCodes: createShiftCodesRepo(config.dataDir),
    plans: createPlansRepo(config.dataDir),
    audit: createAuditRepo(config.dataDir),
  };
  const summary = createSummaryService(repos);
  const services = {
    summary,
    plan: createPlanService({ ...repos, summary }),
    users: createUserService({ ...repos, summary, bcryptCost: config.bcryptCost }),
  };
  return { config, repos, services };
}

export function createApp(config) {
  const ctx = createContext(config);
  const app = express();

  app.set('view engine', 'ejs');
  app.set('views', path.join(here, 'views'));
  app.set('x-powered-by', false);
  if (config.trustProxy) app.set('trust proxy', config.trustProxy === 'true' ? true : Number(config.trustProxy) || config.trustProxy);
  // assetVersion hängt an CSS/JS-Adressen: ändert sich bei jedem Start (also nach jedem Update),
  // damit Browser (v. a. Safari auf dem iPhone) nicht mit zwischengespeicherten alten Dateien arbeiten.
  Object.assign(app.locals, helpers, { company: config.company, assetVersion: Date.now().toString(36) });

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        'script-src': ["'self'"],
        'style-src': ["'self'", "'unsafe-inline'"],
        'upgrade-insecure-requests': config.isProd ? [] : null,
      },
    },
    hsts: config.isProd,
    // Referer nur innerhalb der App (für „Abbrechen“ zurück zur vorherigen Seite), nie an fremde Seiten
    referrerPolicy: { policy: 'same-origin' },
  }));
  app.use('/static', express.static(path.join(here, 'public'), { maxAge: config.isProd ? '1h' : 0 }));
  // Favicon auch unter /favicon.ico (Browser fragen dort ohne Link-Angabe nach), ohne Session
  app.get('/favicon.ico', (req, res) => res.sendFile('favicon.ico', { root: path.join(here, 'public'), maxAge: '7d' }));
  // Service Worker muss von der Wurzel kommen (Gültigkeit für die ganze App); nie zwischenspeichern,
  // damit Änderungen am Worker sofort ankommen.
  app.get('/sw.js', (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.sendFile('sw.js', { root: path.join(here, 'public') });
  });
  // Statuscheck für update.sh/Monitoring: ohne Anmeldung und vor der Session (legt keine Sitzung an)
  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
  app.use(express.urlencoded({ extended: false, limit: '200kb' }));
  app.use(express.json({ limit: '50kb' }));

  const store = new FileSessionStore({ dir: path.join(config.dataDir, 'sessions'), pruneIntervalMs: config.pruneIntervalMs });
  ctx.sessionStore = store;
  app.use(session({
    name: 'dp.sid',
    secret: config.sessionSecret,
    store,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      // Produktion: Secure-Cookie, sobald die Verbindung HTTPS ist (hinter dem Reverse Proxy über
      // TRUST_PROXY erkannt); ein direkter Test über HTTP bleibt möglich.
      secure: config.isProd ? 'auto' : false,
      maxAge: config.sessionMaxAgeHours * 60 * 60 * 1000,
    },
  }));

  app.use(loadUser(ctx));
  app.use(csrfProtection);
  // Flash-Meldungen (einmalig nach Redirect)
  app.use((req, res, next) => {
    res.locals.flash = req.session.flash || null;
    if (req.session.flash) delete req.session.flash;
    req.flash = (type, message) => { req.session.flash = { type, message }; };
    res.locals.currentPath = req.path;
    next();
  });

  app.use(authRoutes(ctx));
  app.use('/api', apiRoutes(ctx));
  app.use(planRoutes(ctx));
  app.use(historyRoutes(ctx));
  app.use('/admin', adminRoutes(ctx));

  app.use(notFoundHandler);
  app.use(errorHandler);

  app.locals.ctx = ctx;
  return app;
}
