/** Last known values in IndexedDB, so the dashboard paints before the network answers. */

const DB = "sunny-os";
const STORE = "cache";

let opened: Promise<IDBDatabase> | null = null;

function database(): Promise<IDBDatabase> {
  opened ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opened;
}

async function run<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T | undefined> {
  try {
    const db = await database();
    return await new Promise<T>((resolve, reject) => {
      const request = work(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } catch {
    // Private windows and blocked storage only cost the warm start.
    return undefined;
  }
}

/** Text typed here that core does not have yet. Nothing else has a copy, so clearing keeps it. */
export const DRAFT = "draft:";

export const cache = {
  get: <T>(key: string) => run<T>("readonly", (s) => s.get(key) as IDBRequest<T>),
  put: (key: string, value: unknown) => run("readwrite", (s) => s.put(value, key)),
  remove: (key: string) => run("readwrite", (s) => s.delete(key)),
  /** The keys that start with ``prefix``. */
  keys: async (prefix: string) =>
    ((await run("readonly", (s) => s.getAllKeys())) ?? [])
      .map(String)
      .filter((key) => key.startsWith(prefix)),
  clear: async () => {
    for (const key of await cache.keys("")) {
      if (!key.startsWith(DRAFT)) await cache.remove(key);
    }
  },
};
