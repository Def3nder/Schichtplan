import path from 'node:path';
import crypto from 'node:crypto';
import { readJson, writeJsonAtomic, withLock } from './fileStore.js';

export function createUsersRepo(dataDir) {
  const file = path.join(dataDir, 'users.json');

  const all = async () => (await readJson(file, [])) || [];

  return {
    list: all,
    async findById(id) {
      return (await all()).find((u) => u.id === id) || null;
    },
    async findByUsername(username) {
      const needle = String(username || '').trim().toLowerCase();
      return (await all()).find((u) => u.username.toLowerCase() === needle) || null;
    },
    async create(data) {
      return withLock(file, async () => {
        const users = await all();
        if (users.some((u) => u.username.toLowerCase() === data.username.toLowerCase())) {
          const err = new Error('Benutzername ist bereits vergeben.');
          err.code = 'DUPLICATE_USERNAME';
          throw err;
        }
        const user = {
          id: `u_${crypto.randomBytes(6).toString('hex')}`,
          active: true,
          createdAt: new Date().toISOString(),
          ...data,
        };
        users.push(user);
        await writeJsonAtomic(file, users);
        return user;
      });
    },
    /** mutate(user) verändert eine Kopie; Rückgabe ist der gespeicherte Nutzer. */
    async update(id, mutate) {
      return withLock(file, async () => {
        const users = await all();
        const idx = users.findIndex((u) => u.id === id);
        if (idx < 0) return null;
        const copy = structuredClone(users[idx]);
        await mutate(copy);
        if (users.some((u, i) => i !== idx && u.username.toLowerCase() === copy.username.toLowerCase())) {
          const err = new Error('Benutzername ist bereits vergeben.');
          err.code = 'DUPLICATE_USERNAME';
          throw err;
        }
        copy.updatedAt = new Date().toISOString();
        users[idx] = copy;
        await writeJsonAtomic(file, users);
        return copy;
      });
    },
  };
}
