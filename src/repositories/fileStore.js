// Dateizugriff: atomisches Schreiben (Temp-Datei + rename), Schreib-Mutex pro Schlüssel,
// append-only für Logdateien.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const locks = new Map();

/**
 * Führt fn exklusiv für den Schlüssel aus (Promise-Queue). Parallele Aufrufe mit
 * demselben Schlüssel werden nacheinander abgearbeitet.
 */
export async function withLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((r) => { release = r; });
  const tail = prev.then(() => current);
  locks.set(key, tail);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(key) === tail) locks.delete(key);
  }
}

export async function readJson(file, fallback = null) {
  try {
    const text = await fs.readFile(file, 'utf8');
    return JSON.parse(text);
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw err;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function renameWithRetry(from, to) {
  // Unter Windows kann rename kurzzeitig mit EPERM/EBUSY scheitern (Virenscanner, offene Handles).
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.rename(from, to);
      return;
    } catch (err) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(err.code) || attempt >= 8) throw err;
      await sleep(15 * (attempt + 1));
    }
  }
}

export async function writeJsonAtomic(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  const handle = await fs.open(tmp, 'w');
  try {
    await handle.writeFile(`${JSON.stringify(data, null, 2)}\n`, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await renameWithRetry(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true });
    throw err;
  }
}

export async function appendLine(file, line) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.appendFile(file, `${line}\n`, 'utf8');
}

export async function listFiles(dir) {
  try {
    return await fs.readdir(dir);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}
