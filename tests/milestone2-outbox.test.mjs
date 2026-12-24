import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createPlannerStorage } from '../idb-store.mjs';

function createMockIndexedDB() {
  const stores = new Map();
  return {
    open(name) {
      const req = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => {
        if (!stores.has(name)) stores.set(name, new Map());
        const map = stores.get(name);
        const db = {
          objectStoreNames: { contains: () => true },
          close() {},
          onversionchange: null,
          transaction(_storeName, _mode) {
            return {
              objectStore() {
                return {
                  get(key) {
                    const r = { result: map.get(key), onsuccess: null, onerror: null };
                    queueMicrotask(() => r.onsuccess?.());
                    return r;
                  },
                  put(val, key) {
                    const r = { onsuccess: null, onerror: null };
                    queueMicrotask(() => { map.set(key, val); r.onsuccess?.(); });
                    return r;
                  },
                  delete(key) {
                    const r = { onsuccess: null, onerror: null };
                    queueMicrotask(() => { map.delete(key); r.onsuccess?.(); });
                    return r;
                  }
                };
              }
            };
          }
        };
        req.result = db;
        req.onsuccess?.();
      });
      return req;
    }
  };
}

function createMemoryLocalStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); }
  };
}

test('createPlannerStorage persists events/tasks/outbox across fresh reloads in IndexedDB', async () => {
  const mockIdb = createMockIndexedDB();
  const mockLs = createMemoryLocalStorage();

  const s1 = createPlannerStorage({ indexedDBRef: mockIdb, localStorageRef: mockLs });
  await s1.writeKey('events', [{ id: 'ev-off', title: 'Offline study', day: 1, start: 10, duration: 1 }]);
  await s1.writeKey('tasks', [{ id: 't-off', title: 'Draft notes', done: false, status: 'backlog' }]);
  await s1.writeKey('settings', { name: 'Alex', timezone: 'Asia/Singapore' });
  await s1.markOutboxDirty({ userId: 'u-1', baseVersion: 4 });

  // Simulate full browser reload with a brand-new storage wrapper
  const s2 = createPlannerStorage({ indexedDBRef: mockIdb, localStorageRef: mockLs });
  const all = await s2.readAll();
  assert.equal(all.events.length, 1);
  assert.equal(all.events[0].title, 'Offline study');
  assert.equal(all.tasks.length, 1);
  assert.equal(all.settings.timezone, 'Asia/Singapore');
  assert.equal(all.outbox.pending, true);
  assert.equal(all.outbox.userId, 'u-1');
  assert.equal(all.outbox.baseVersion, 4);

  await s2.clearOutbox();
  const cleared = await s2.getOutbox();
  assert.equal(cleared.pending, false);
});

test('createPlannerStorage falls back cleanly to localStorage when IndexedDB is unavailable', async () => {
  const mockLs = createMemoryLocalStorage();
  const s = createPlannerStorage({ indexedDBRef: null, localStorageRef: mockLs });

  await s.writeKey('events', [{ id: 'ev-ls', title: 'Fallback Event' }]);
  await s.markOutboxDirty({ userId: 'u-2', baseVersion: 1 });
  const all = await s.readAll();
  assert.equal(all.events[0].title, 'Fallback Event');
  assert.equal(all.outbox.pending, true);

  await s.clearOutbox();
  assert.equal((await s.getOutbox()).pending, false);
});

test('assetsignore, sw.js, and app.js wire idb-store.mjs and durable visibilitychange flush', () => {
  const ignore = readFileSync(new URL('../.assetsignore', import.meta.url), 'utf8');
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');

  assert.ok(ignore.includes('!/idb-store.mjs'));
  assert.ok(sw.includes("'./idb-store.mjs'"));
  assert.match(app, /from\s+['"]\.\/idb-store\.mjs['"]/);
  assert.match(app, /visibilitychange/);
  assert.match(app, /pageshow/);
  assert.match(app, /markOutboxDirty/);
  assert.match(app, /clearOutbox/);
});
