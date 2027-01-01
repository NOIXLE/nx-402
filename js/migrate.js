// One-time copy of IndexedDB data saved under the app's former name (NX-402).
// The old database is only read, never changed or deleted.

const done = (req) => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });

function open(name, version, stores) {
  const req = indexedDB.open(name, version);
  req.onupgradeneeded = () => { for (const s of stores) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s); };
  return done(req);
}

async function copy(from, to, version, stores) {
  const flag = `${to}.migrated`;
  if (localStorage.getItem(flag)) return;
  if ((await indexedDB.databases()).some((d) => d.name === from)) {
    const source = await done(indexedDB.open(from));
    const target = await open(to, version, stores);
    try {
      const names = stores.filter((s) => source.objectStoreNames.contains(s));
      const data = [];
      for (const name of names) {
        const store = source.transaction(name).objectStore(name);
        const [keys, values] = await Promise.all([done(store.getAllKeys()), done(store.getAll())]);
        data.push([name, keys, values]);
      }
      // A single transaction: everything is copied or nothing is. Data already under the new name wins.
      const tx = target.transaction(stores, 'readwrite');
      const finished = new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = tx.onabort = () => reject(tx.error); });
      const counts = await Promise.all(stores.map((s) => done(tx.objectStore(s).count())));
      if (counts.every((n) => n === 0)) for (const [name, keys, values] of data) keys.forEach((key, i) => tx.objectStore(name).put(values[i], key));
      await finished;
    } finally { source.close(); target.close(); }
  }
  localStorage.setItem(flag, '1');
}

const pending = new Map();
/** Await this before opening database `to`. A failed copy is retried on the next call. */
export function adopt(from, to, version, stores) {
  if (!pending.has(to)) {
    const task = () => copy(from, to, version, stores);
    const run = navigator.locks ? navigator.locks.request(`migrate-${to}`, task) : task();
    pending.set(to, run.catch((err) => { pending.delete(to); throw err; }));
  }
  return pending.get(to);
}
