// Notas: o que chegou para uma conta (comentários, respostas, reações, zaps e mensagens privadas).
import { verifyEvent } from 'nostr-tools/pure';
import { invoiceMsats } from './lightning.js';
import { reactionContent } from './social.js';

export const NOTE_KINDS = [1, 7, 1111, 9735, 1059];
export const WINDOW = 14 * 24 * 60 * 60; // quanto tempo para trás a lista vai
const HEX = /^[0-9a-f]{64}$/;
const MAX_SEEN = 300;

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
export function notesFor(events, pubkey, { muted = new Set() } = {}) {
  const seen = new Set();
  const out = [];
  for (const ev of events) {
    if (!ev?.id || seen.has(ev.id) || !values(ev, 'p').some((tag) => tag[1] === pubkey)) continue;
    seen.add(ev.id);
    if (ev.kind === 1059) { out.push({ id: ev.id, type: 'message', from: '', at: ev.created_at, text: '', ref: {} }); continue; }
    if (ev.pubkey === pubkey || muted.has(ev.pubkey)) continue;
    const base = { id: ev.id, from: ev.pubkey, at: ev.created_at, ref: refOf(ev) };
    if (ev.kind === 7) {
      const reaction = reactionContent(ev);
      if (reaction) out.push({ ...base, type: 'reaction', emoji: reaction.image ? '' : reaction.key, text: '' });
    } else if (ev.kind === 1111) out.push({ ...base, type: 'comment', text: String(ev.content || '').slice(0, 280) });
    else if (ev.kind === 1) out.push({ ...base, type: 'reply', text: String(ev.content || '').slice(0, 280) });
    else if (ev.kind === 9735) {
      const zap = zapOf(ev, pubkey);
      if (zap && !muted.has(zap.from)) out.push({ ...base, type: 'zap', from: zap.from, sats: zap.sats, text: zap.text });
    }
  }
  return out.sort((a, b) => b.at - a.at);
}

/** Estado de leitura: `since` é a hora da última leitura; `seen`, as mensagens privadas já vistas (a data delas não vale). */
export const isUnread = (note, state) => (note.type === 'message' ? !state.seen.includes(note.id) : note.at > state.since);

export const unreadCount = (notes, state) => notes.filter((n) => isUnread(n, state)).length;

/** Estado inicial de uma conta: nada do que já existe conta como novo. */
export const baselineState = (notes, now = Math.floor(Date.now() / 1000)) => ({ since: now, seen: notes.filter((n) => n.type === 'message').map((n) => n.id).slice(0, MAX_SEEN) });

/** Marca tudo como lido. */
export const readState = (notes, now = Math.floor(Date.now() / 1000)) => baselineState(notes, now);

/** Texto curto do contador: de 1 a 9, e "9+" acima disso; vazio no zero. */
export const pillText = (count) => (count > 9 ? '9+' : count > 0 ? String(count) : '');
