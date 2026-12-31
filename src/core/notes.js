// Notas: o que chegou para uma conta (comentários, respostas, reações, zaps e mensagens privadas).
import { verifyEvent, getEventHash } from 'nostr-tools/pure';
import { invoiceMsats } from './lightning.js';
import { reactionContent, isSpoiler } from './social.js';
import { parseProposal } from './proposal.js';

export const NOTE_KINDS = [1, 6, 7, 16, 1111, 9735, 1059];
export const WINDOW = 14 * 24 * 60 * 60; // quanto tempo para trás a lista vai
const HEX = /^[0-9a-f]{64}$/;

const values = (ev, name) => (ev.tags || []).filter((tag) => tag[0] === name && tag[1]);
const last = (ev, name) => values(ev, name).slice(-1)[0]?.[1];

/** Filtro para buscar as notas de várias contas de uma vez. */
export const noteFilter = (pubkeys, now = Math.floor(Date.now() / 1000)) => ({ kinds: NOTE_KINDS, '#p': pubkeys, since: now - WINDOW, limit: 500 });

/** A que título a nota se refere (id do post e/ou endereço), se houver. */
const refOf = (ev) => ({
  id: values(ev, 'E').slice(-1)[0]?.[1] || last(ev, 'e') || '',
  address: values(ev, 'A').slice(-1)[0]?.[1] || last(ev, 'a') || '',
});

function zapOf(ev, pubkey) {
  try {
    const request = JSON.parse(last(ev, 'description') || '');
    if (request.kind !== 9734 || !HEX.test(request.pubkey || '') || !verifyEvent(request)) return null;
    if (last(request, 'p') !== pubkey || last(ev, 'p') !== pubkey) return null;
    const msats = invoiceMsats(last(ev, 'bolt11'));
    const asked = Number(last(request, 'amount'));
    if (!msats || (asked && asked !== msats)) return null;
    return { from: request.pubkey, sats: Math.floor(msats / 1000), text: String(request.content || '').slice(0, 200) };
  } catch { return null; }
}

/** As notas de uma conta, da mais nova para a mais antiga. Ignora o que a própria conta fez e quem está silenciado. */
export function notesFor(events, pubkey, { muted = new Set(), unwrapped = new Map() } = {}) {
  const seen = new Set();
  const out = [];
  for (const ev of events) {
    if (!ev?.id || seen.has(ev.id) || !values(ev, 'p').some((tag) => tag[1] === pubkey)) continue;
    seen.add(ev.id);
    if (ev.kind === 1059) {
      // A data do embrulho é embaralhada em até 2 dias; com a mensagem aberta, vale a data e o remetente reais.
      const opened = unwrapped.get(ev.id);
      if (opened === null || (opened && (opened.from === pubkey || muted.has(opened.from)))) continue;
      const proposal = opened ? parseProposal(opened) : null;
      out.push({
        id: ev.id, type: 'message', from: opened?.from || '', at: opened?.at || ev.created_at,
        text: proposal ? proposal.text.slice(0, 280) : opened?.text || '',
        ref: proposal?.base ? { id: proposal.base.id, address: proposal.base.address } : {},
        ...(proposal ? { proposal: { type: proposal.type, root: proposal.root, sats: proposal.sats } } : {}),
      });
      continue;
    }
    if (ev.pubkey === pubkey || muted.has(ev.pubkey)) continue;
    const base = { id: ev.id, from: ev.pubkey, at: ev.created_at, ref: refOf(ev) };
    if (ev.kind === 7) {
      const reaction = reactionContent(ev);
      if (reaction) out.push({ ...base, type: 'reaction', emoji: reaction.image ? '' : reaction.key, text: '' });
    } else if (ev.kind === 6 || ev.kind === 16) out.push({ ...base, type: 'repost', text: '' });
    else if (ev.kind === 1111) out.push({ ...base, type: 'comment', text: String(ev.content || '').slice(0, 280), spoiler: isSpoiler(ev) });
    else if (ev.kind === 1) out.push({ ...base, type: 'reply', text: String(ev.content || '').slice(0, 280), spoiler: isSpoiler(ev) });
    else if (ev.kind === 9735) {
      const zap = zapOf(ev, pubkey);
      if (zap && !muted.has(zap.from)) out.push({ ...base, type: 'zap', from: zap.from, sats: zap.sats, text: zap.text });
    }
  }
  return out.sort((a, b) => b.at - a.at);
}

/**
 * Abre um embrulho de mensagem privada (NIP-17/59) para ler o remetente, a data real e o texto.
 * Só funciona com chave local; devolve null se não for uma mensagem válida para a conta.
 */
export async function unwrapGift(wrap, signer) {
  try {
    const seal = JSON.parse(await signer.nip44Decrypt(wrap.content, wrap.pubkey));
    if (seal.kind !== 13 || !verifyEvent(seal)) return null;
    const rumor = JSON.parse(await signer.nip44Decrypt(seal.content, seal.pubkey));
    if (!rumor || rumor.pubkey !== seal.pubkey || !Number.isFinite(rumor.created_at)) return null;
    const tags = Array.isArray(rumor.tags) ? rumor.tags.filter((tag) => Array.isArray(tag)).slice(0, 20) : [];
    const rid = getEventHash({ kind: rumor.kind, pubkey: rumor.pubkey, created_at: rumor.created_at, tags: rumor.tags || [], content: rumor.content || '' });
    return {
      from: seal.pubkey, at: rumor.created_at, text: String(rumor.content || '').slice(0, 280),
      // Para as propostas: texto inteiro, etiquetas e o id da mensagem interna (o que liga respostas à proposta).
      body: String(rumor.content || '').slice(0, 4000), tags, rid, to: tags.find((tag) => tag[0] === 'p')?.[1] || '',
    };
  } catch { return null; }
}

/** Estado de leitura: `since` é a hora da última leitura. Só conta como nova a nota recebida depois dela. */
export const isUnread = (note, state) => note.at > state.since && !(state.read || []).includes(note.id);

/** Marca uma nota como checada (por exemplo, ao tocar nela). */
export const readOne = (state, id) => ({ ...state, read: [...new Set([...(state.read || []), id])].slice(-500) });

export const unreadCount = (notes, state) => notes.filter((n) => isUnread(n, state)).length;

/** Estado inicial de uma conta: nada do que já existe conta como novo. */
export const baselineState = (notes, now = Math.floor(Date.now() / 1000)) => ({ since: now, seen: [], read: [] });

/** Marca tudo como lido. */
export const readState = (notes, now = Math.floor(Date.now() / 1000)) => baselineState(notes, now);

/** Texto curto do contador: de 1 a 9, e "9+" acima disso; vazio no zero. */
export const pillText = (count) => (count > 9 ? '9+' : count > 0 ? String(count) : '');
