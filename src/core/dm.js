// Mensagem direta privada (NIP-17): rumor kind 14 → seal kind 13 (NIP-44, assinado pela pessoa)
// → gift wrap kind 1059 (NIP-44, chave descartável). É o formato que Amethyst e Primal leem.
import { finalizeEvent, generateSecretKey, getEventHash } from 'nostr-tools/pure';
import * as nip44 from 'nostr-tools/nip44';

export const DM_RELAYS_KIND = 10050;
export const MAX_SUGGESTION = 4000;
const TWO_DAYS = 2 * 24 * 60 * 60;

// O NIP-59 pede datas embaralhadas no passado para não revelar a hora do envio.
const fuzz = (now, random) => now - Math.floor(random() * TWO_DAYS);

/**
 * @param {{signer: {pubkey: string, signEvent: Function, nip44Encrypt: Function}, to: string, text: string,
 *   now?: number, random?: () => number}} args
 * @returns {Promise<object>} o embrulho (kind 1059) pronto para publicar no relay do destinatário
 */
export async function buildDirectMessage(args) {
  return (await buildDirectMessages({ ...args, copy: false })).wrap;
}

/**
 * Como buildDirectMessage, com etiquetas extras e, se `copy`, uma cópia para a própria conta (NIP-17), que é como quem
 * enviou revê a conversa depois. Devolve também o id da mensagem interna.
 * @returns {Promise<{wrap: object, copy: object|null, id: string, rumor: object}>}
 */
export async function buildDirectMessages({ signer, to, text, tags = [], copy = true, now = Math.floor(Date.now() / 1000), random = Math.random }) {
  const body = String(text || '').trim();
  if (!body) throw new Error('empty');
  if (body.length > MAX_SUGGESTION) throw new Error('too long');
  const rumor = { kind: 14, pubkey: signer.pubkey, created_at: now, tags: [['p', to], ...tags], content: body };
  rumor.id = getEventHash(rumor);
  const wrapFor = async (target) => {
    const seal = await signer.signEvent({
      kind: 13, created_at: fuzz(now, random), tags: [],
      content: await signer.nip44Encrypt(JSON.stringify(rumor), target),
    });
    const secret = generateSecretKey();
    return finalizeEvent({
      kind: 1059, created_at: fuzz(now, random), tags: [['p', target]],
      content: nip44.v2.encrypt(JSON.stringify(seal), nip44.v2.utils.getConversationKey(secret, target)),
    }, secret);
  };
  return { id: rumor.id, rumor, wrap: await wrapFor(to), copy: copy && to !== signer.pubkey ? await wrapFor(signer.pubkey) : null };
}

/** Relays de mensagem do destinatário (kind 10050); sem lista, ficam os relays de reserva. */
export function dmRelaysFrom(events, pubkey, fallback) {
  const latest = events.filter((ev) => ev.kind === DM_RELAYS_KIND && ev.pubkey === pubkey)
    .sort((a, b) => b.created_at - a.created_at)[0];
  const urls = (latest?.tags || []).filter((tag) => tag[0] === 'relay' && /^wss:\/\//i.test(tag[1] || '')).map((tag) => tag[1]).slice(0, 5);
  return urls.length ? urls : fallback;
}
