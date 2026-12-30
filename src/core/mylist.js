// Minha lista no Nostr (NIP-51, conjunto de favoritos, kind 30003).
//
//  - Cópia PRIVADA (a padrão, salva sozinha): os itens ficam num JSON de tags cifrado com NIP-44 para a
//    própria pessoa e guardado no `content`, como o Amethyst faz com favoritos privados. Quem lê o evento
//    vê só o identificador da lista e um texto cifrado.
//  - Cópia PÚBLICA (opcional, botão "Publicar no Nostr"): os mesmos itens em tags abertas.
import { t } from './i18n.js';

export const PRIVATE_LIST_ID = 'equinox-lista-privada';
export const PUBLIC_LIST_ID = 'equinox-lista';
export const LIST_KIND = 30003;
/** O NIP-44 aceita até 65535 bytes de texto; com cada item em ~100 bytes sobra folga. */
export const MAX_LIST_ITEMS = 400;

/** Um item salvo (`{ key, item }`) vira a tag que o aponta: a (endereço), e (nota) ou r (link do Archive). */
export function entryToTag({ item }) {
  if (item.address) return ['a', item.address];
  if (item.pubkey) return ['e', item.id];
  return item.sources?.[0]?.url ? ['r', item.sources[0].url] : null;
}

export const entriesToTags = (entries) => entries.map(entryToTag).filter(Boolean).slice(0, MAX_LIST_ITEMS);

/**
 * Referências que ainda não deu para abrir (o relay não respondeu): ficam na lista enviada, para uma falha
 * momentânea não apagar itens da cópia do Nostr. Os itens visíveis vêm primeiro.
 */
export function withMissing(tags, missing) {
  const have = new Set(tags.map((tag) => tag[1]));
  const extra = (missing || []).filter((ref) => !have.has(ref.value)).map((ref) => [ref.type, ref.value]);
  return [...tags, ...extra].slice(0, MAX_LIST_ITEMS);
}

/** Só tags a/e/r bem formadas; o resto (de outros clientes) é ignorado. */
export function listRefs(tags) {
  const refs = [];
  for (const tag of Array.isArray(tags) ? tags : []) {
    if (!Array.isArray(tag) || typeof tag[1] !== 'string' || !tag[1] || tag[1].length > 1000) continue;
    if (tag[0] === 'e' && /^[0-9a-f]{64}$/.test(tag[1])) refs.push({ type: 'e', value: tag[1] });
    else if (tag[0] === 'a' && /^\d{1,5}:[0-9a-f]{64}:/.test(tag[1])) refs.push({ type: 'a', value: tag[1] });
    else if (tag[0] === 'r') refs.push({ type: 'r', value: tag[1] });
  }
  return refs.slice(0, MAX_LIST_ITEMS);
}

/** O item local que corresponde a uma referência da lista, se já o temos. */
export function matchLocal(ref, entries) {
  return entries.find(({ item }) => (ref.type === 'a' && item.address === ref.value)
    || (ref.type === 'e' && !item.address && item.id === ref.value)
    || (ref.type === 'r' && !item.pubkey && item.sources?.[0]?.url === ref.value));
}

/** Modelo do evento privado. `signer` precisa de nip44Encrypt (todos os signers do app têm). */
export async function privateListTemplate(signer, entries, createdAt, missing = []) {
  const content = await signer.nip44Encrypt(JSON.stringify(withMissing(entriesToTags(entries), missing)));
  return { kind: LIST_KIND, created_at: createdAt, tags: [['d', PRIVATE_LIST_ID]], content };
}

/** As referências de um evento de lista privada; lança Error se não der para decifrar. */
export async function readPrivateList(signer, event) {
  let parsed;
  try {
    parsed = JSON.parse(await signer.nip44Decrypt(event.content));
  } catch {
    throw new Error(t('Could not read your private list. It may belong to another key.'));
  }
  return listRefs(parsed);
}

/** Modelo da cópia pública: os mesmos itens em tags abertas. */
export function publicListTemplate(entries, createdAt) {
  return { kind: LIST_KIND, created_at: createdAt, tags: [['d', PUBLIC_LIST_ID], ['title', t('My Equinox list')], ...entriesToTags(entries)], content: '' };
}

// Perfis seguidos no Equinox (conjunto de perfis NIP-51, kind 30000, cifrado como a lista privada).
// Fica separado da lista de contatos (kind 3), que o Equinox nunca altera.
export const FOLLOWS_ID = 'equinox-seguidos';
export const FOLLOWS_KIND = 30000;
export const MAX_FOLLOWS = 500;

/** Só chaves públicas válidas (64 hex), sem repetir. */
export const cleanFollows = (list) => [...new Set((Array.isArray(list) ? list : []).filter((pk) => typeof pk === 'string' && /^[0-9a-f]{64}$/.test(pk)))].slice(0, MAX_FOLLOWS);

export async function privateFollowsTemplate(signer, pubkeys, createdAt) {
  const content = await signer.nip44Encrypt(JSON.stringify(cleanFollows(pubkeys).map((pk) => ['p', pk])));
  return { kind: FOLLOWS_KIND, created_at: createdAt, tags: [['d', FOLLOWS_ID]], content };
}

/** Os perfis de um evento de seguidos; lança Error se não der para decifrar. */
export async function readPrivateFollows(signer, event) {
  let parsed;
  try {
    parsed = JSON.parse(await signer.nip44Decrypt(event.content));
  } catch {
    throw new Error(t('Could not read your private list. It may belong to another key.'));
  }
  return cleanFollows((Array.isArray(parsed) ? parsed : []).filter((tag) => Array.isArray(tag) && tag[0] === 'p').map((tag) => tag[1]));
}
