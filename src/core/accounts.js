// Várias contas no mesmo aparelho. O conjunto é guardado pelo armazenamento cifrado do Android.
const HEX = /^[0-9a-f]{64}$/;
const EMPTY = () => ({ accounts: [], active: null, nwc: {} });

/**
 * Lê o que estiver salvo, inclusive o formato de uma conta só (até a 1.4.0).
 * `pubkeyOf(nsec)` calcula a chave pública; entradas inválidas são ignoradas.
 */
export function normalizeStore(raw, pubkeyOf) {
  if (!raw || typeof raw !== 'object') return EMPTY();
  const legacy = typeof raw.method === 'string';
  const byKey = new Map();
  for (const entry of legacy ? [raw] : Array.isArray(raw.accounts) ? raw.accounts : []) {
    try {
      if (entry.method === 'nsec') {
        const pubkey = pubkeyOf(entry.nsec);
        byKey.set(pubkey, { method: 'nsec', nsec: entry.nsec, pubkey });
      } else if (entry.method === 'amber' && HEX.test(entry.pubkey) && typeof entry.packageName === 'string') {
        byKey.set(entry.pubkey, { method: 'amber', pubkey: entry.pubkey, packageName: entry.packageName });
      }
    } catch { /* conta ilegível: as outras continuam */ }
  }
  const accounts = [...byKey.values()];
  const active = byKey.has(raw.active) ? raw.active : accounts[0]?.pubkey ?? null;
  // Links NWC (carteira conectada), um por conta; só os de contas que existem.
  const nwc = Object.fromEntries(Object.entries(raw.nwc && typeof raw.nwc === 'object' ? raw.nwc : {})
    .filter(([pubkey, link]) => byKey.has(pubkey) && typeof link === 'string' && link.length < 2000));
  return { accounts, active, nwc };
}

/** Adiciona ou atualiza uma conta (uma por chave pública) e a torna ativa. */
export function upsertAccount(store, account) {
  const exists = store.accounts.some((a) => a.pubkey === account.pubkey);
  const accounts = exists ? store.accounts.map((a) => (a.pubkey === account.pubkey ? account : a)) : [...store.accounts, account];
  return { ...store, accounts, active: account.pubkey };
}

export function removeAccount(store, pubkey) {
  const accounts = store.accounts.filter((a) => a.pubkey !== pubkey);
  const active = store.active === pubkey ? accounts[0]?.pubkey ?? null : store.active;
  const { [pubkey]: _gone, ...nwc } = store.nwc || {};
  return { ...store, accounts, active, nwc };
}

export const findAccount = (store, pubkey) => store.accounts.find((a) => a.pubkey === pubkey) || null;
