// Cache local dos títulos (IndexedDB): o app abre já com o que viu da última vez e atualiza em segundo plano.
const DB = 'equinox-cache';
const STORE = 'kv';
const VERSION = 1;
export const MAX_CACHED = 1500;

function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run(mode, action) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const request = action(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}

/** Eventos guardados, ou [] se não houver cache (ou se o navegador não deixar usar). */
export async function readCachedEvents() {
  try {
    const saved = await run('readonly', (store) => store.get('events'));
    return saved?.v === VERSION && Array.isArray(saved.events) ? saved.events : [];
  } catch { return []; }
}

export async function writeCachedEvents(events) {
  try {
    const newest = [...events].sort((a, b) => b.created_at - a.created_at).slice(0, MAX_CACHED);
    await run('readwrite', (store) => store.put({ v: VERSION, at: Date.now(), events: newest }, 'events'));
  } catch { /* sem cache, o app só carrega pela rede */ }
}

export async function clearCachedEvents() {
  try { await run('readwrite', (store) => store.delete('events')); } catch { /* ignora */ }
}
