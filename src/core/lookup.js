// O que a pessoa digitou na busca: usuário, título por ID ou texto comum.
import * as nip19 from 'nostr-tools/nip19';
import { normalizeRelay } from './relays.js';

const HEX = /^[0-9a-f]{64}$/i;
const NIP05 = /^@?([a-z0-9._-]+)@((?:[a-z0-9-]+\.)+[a-z]{2,63})$/i;
const BECH32 = /(?:npub|nprofile|note|nevent|naddr)1[023456789acdefghjklmnpqrstuvwxyz]+/i;

// Dicas de relay vêm de quem criou o código: só wss, e no máximo três.
const hints = (relays) => [...new Set((relays || []).map(normalizeRelay).filter(Boolean))].slice(0, 3);

export function classifyQuery(input) {
  const raw = String(input || '').trim();
  // Uma chave privada nunca pode sair do aparelho numa busca.
  if (/nsec1|ncryptsec1/i.test(raw)) return { type: 'secret' };
  let value = raw.replace(/^nostr:/i, '');
  if (/^https?:\/\//i.test(value)) {
    const found = BECH32.exec(value)?.[0];
    if (!found) return { type: 'text', text: raw };
    value = found;
  }
  if (/^(?:npub|nprofile|note|nevent|naddr)1[0-9a-z]+$/i.test(value)) {
    try {
      const { type, data } = nip19.decode(value.toLowerCase());
      if (type === 'npub') return { type: 'user', pubkey: data, relays: [] };
      if (type === 'nprofile') return { type: 'user', pubkey: data.pubkey, relays: hints(data.relays) };
      if (type === 'note') return { type: 'event', id: data, relays: [] };
      if (type === 'nevent') return { type: 'event', id: data.id, relays: hints(data.relays) };
      if (type === 'naddr') return { type: 'address', kind: data.kind, pubkey: data.pubkey, identifier: data.identifier, relays: hints(data.relays) };
    } catch { /* inválido */ }
    return { type: 'invalid' };
  }
  if (HEX.test(value)) return { type: 'hex', value: value.toLowerCase() };
  const nip05 = NIP05.exec(value);
  if (nip05) return { type: 'nip05', name: nip05[1].toLowerCase(), domain: nip05[2].toLowerCase() };
  const handle = /^@([^\s@]{2,64})$/.exec(value);
  if (handle) return { type: 'handle', name: handle[1] };
  return { type: 'text', text: raw };
}

/** NIP-05: devolve a pubkey do identificador, ou null. Redirecionamentos são proibidos. */
export async function resolveNip05(name, domain, fetcher = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetcher(`https://${domain}/.well-known/nostr.json?name=${encodeURIComponent(name)}`,
      { redirect: 'error', signal: controller.signal });
    if (!response.ok) return null;
    const names = (await response.json())?.names;
    const found = names && Object.hasOwn(names, name) ? names[name] : null;
    return typeof found === 'string' && HEX.test(found) ? found.toLowerCase() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const fold = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function profileMatches(profile, name) {
  const wanted = fold(name);
  return [profile?.name, profile?.display_name, profile?.nip05].some((v) => typeof v === 'string' && fold(v).includes(wanted));
}
