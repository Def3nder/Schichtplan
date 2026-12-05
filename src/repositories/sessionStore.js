// Einfacher dateibasierter Session-Store für express-session (data/sessions/<sid>.json).
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import session from 'express-session';
import { readJson, writeJsonAtomic, listFiles } from './fileStore.js';

const DEFAULT_TTL_MS = 12 * 60 * 60 * 1000;

export class FileSessionStore extends session.Store {
  constructor({ dir, pruneIntervalMs = 60 * 60 * 1000 } = {}) {
    super();
    this.dir = dir;
    if (pruneIntervalMs > 0) {
      this.timer = setInterval(() => this.prune().catch(() => {}), pruneIntervalMs);
      this.timer.unref();
    }
  }

  fileFor(sid) {
    // Session-IDs hashen: keine Pfad-Tricks, keine Klartext-IDs im Dateisystem.
    const name = crypto.createHash('sha256').update(String(sid)).digest('hex');
    return path.join(this.dir, `${name}.json`);
  }

  static expiresOf(sess) {
    const exp = sess?.cookie?.expires;
    return exp ? new Date(exp).getTime() : Date.now() + DEFAULT_TTL_MS;
  }

  get(sid, cb) {
    readJson(this.fileFor(sid), null)
      .then((rec) => {
        if (!rec) return cb(null, null);
        if (rec.expires < Date.now()) return this.destroy(sid, () => cb(null, null));
        return cb(null, rec.sess);
      })
      .catch((err) => cb(err));
  }

  set(sid, sess, cb = () => {}) {
    writeJsonAtomic(this.fileFor(sid), { expires: FileSessionStore.expiresOf(sess), sess })
      .then(() => cb(null))
      .catch((err) => cb(err));
  }

  touch(sid, sess, cb = () => {}) {
    this.set(sid, sess, cb);
  }

  destroy(sid, cb = () => {}) {
    fs.rm(this.fileFor(sid), { force: true })
      .then(() => cb(null))
      .catch((err) => cb(err));
  }

  async prune() {
    const now = Date.now();
    for (const f of await listFiles(this.dir)) {
      if (!f.endsWith('.json')) continue;
      const file = path.join(this.dir, f);
      const rec = await readJson(file, null).catch(() => null);
      if (!rec || rec.expires < now) await fs.rm(file, { force: true });
    }
  }

  close() {
    clearInterval(this.timer);
  }
}
