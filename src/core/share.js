// Identificador e link de compartilhamento de um título endereçável (NIP-19).
import * as nip19 from 'nostr-tools/nip19';
import { normalizeRelay } from './relays.js';

// É o formato que o código do LiberMedia usa em "Copiar link de compartilhamento".
export const SHARE_LINK_BASE = 'https://njump.me/';

export function naddrFor(item, relays = []) {
  if (!item?.event || !item.address) return null;
  const identifier = item.event.tags.find((t) => t[0] === 'd')?.[1] || '';
  const hints = [...new Set(relays.map(normalizeRelay).filter(Boolean))].slice(0, 3);
  return nip19.naddrEncode({ kind: item.kind, pubkey: item.pubkey, identifier, relays: hints });
}

export const shareLink = (naddr) => `${SHARE_LINK_BASE}${naddr}`;
