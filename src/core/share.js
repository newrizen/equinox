// Identificador e link de compartilhamento de um título endereçável (NIP-19).
import * as nip19 from 'nostr-tools/nip19';
import { normalizeRelay } from './relays.js';

// Links copiados abrem no Jumble. Os do njump.me que alguém colar em textos continuam sendo entendidos (richtext.js).
export const SHARE_LINK_BASE = 'https://jumble.social/notes/';

export function naddrFor(item, relays = []) {
  if (!item?.event || !item.address) return null;
  const identifier = item.event.tags.find((t) => t[0] === 'd')?.[1] || '';
  const hints = [...new Set(relays.map(normalizeRelay).filter(Boolean))].slice(0, 3);
  return nip19.naddrEncode({ kind: item.kind, pubkey: item.pubkey, identifier, relays: hints });
}

export const shareLink = (naddr) => `${SHARE_LINK_BASE}${naddr}`;
