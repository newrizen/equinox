export const DEFAULT_RELAYS = [
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://relay.nostr.band',
  'wss://relay.libernet.app',
  'wss://nexus.libernet.app',
];

export function normalizeRelay(raw) {
  let value = String(raw || '').trim();
  if (!value) return null;
  if (!/^[a-z]+:\/\//i.test(value)) value = `wss://${value}`;
  try {
    const url = new URL(value);
    if (url.protocol !== 'wss:' || url.username || url.password || !url.hostname.includes('.')) return null;
    url.hash = '';
    return url.href.replace(/\/$/, '');
  } catch { return null; }
}
