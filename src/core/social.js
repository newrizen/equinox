// Reações (NIP-25) e comentários (NIP-10 para posts de texto, NIP-22 para o resto).
import { safeHttpsUrl } from './sources.js';
import { t } from './i18n.js';

export const COMMENT_KIND = 1111;
export const REACTION_KIND = 7;
export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🔥', '👏', '🎬', '👎'];
export const MAX_COMMENT = 4000;

const HEX = /^[0-9a-f]{64}$/;
const EMOJI = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|[0-9#*]️?⃣|[‍️\u{E0020}-\u{E007F}])+$/u;
const HAS_SYMBOL = /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣/u;

export const isEmoji = (text) => text.length <= 16 && EMOJI.test(text) && HAS_SYMBOL.test(text);

const values = (ev, name) => ev.tags.filter((tag) => tag[0] === name && tag[1]);
const lastValue = (ev, name) => values(ev, name).slice(-1)[0]?.[1];

/** Como mostrar uma reação, ou null se o conteúdo não for um emoji. */
export function reactionContent(ev) {
  const content = String(ev.content || '').trim();
  if (content === '' || content === '+') return { key: '👍' };
  if (content === '-') return { key: '👎' };
  const custom = /^:([A-Za-z0-9_-]{1,32}):$/.exec(content);
  if (custom) {
    const url = values(ev, 'emoji').find((tag) => tag[1] === custom[1])?.[2];
    return safeHttpsUrl(url) ? { key: content, image: url } : null;
  }
  return isEmoji(content) ? { key: content } : null;
}

/** O alvo é o último "e". Em títulos editados, o "a" liga reações feitas em versões antigas. */
export const reactsTo = (ev, target) => lastValue(ev, 'e') === target.id ||
  Boolean(target.address && lastValue(ev, 'a') === target.address);

/** Uma contagem por pessoa e por emoji. */
export function summarizeReactions(events, target, { me = null, muted = new Set() } = {}) {
  const groups = new Map();
  for (const ev of events) {
    if (ev.kind !== REACTION_KIND || muted.has(ev.pubkey) || !reactsTo(ev, target)) continue;
    const shown = reactionContent(ev);
    if (!shown) continue;
    let group = groups.get(shown.key);
    if (!group) groups.set(shown.key, (group = { ...shown, authors: new Set(), mine: [] }));
    group.authors.add(ev.pubkey);
    if (ev.pubkey === me) group.mine.push(ev.id);
  }
  return [...groups.values()]
    .map(({ authors, ...group }) => ({ ...group, count: authors.size }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

export function buildReaction(target, emoji, now, hint = '') {
  if (!isEmoji(emoji)) throw new Error(t('Choose a single emoji.'));
  const tags = [['e', target.id, hint, target.pubkey], ['p', target.pubkey, hint], ['k', String(target.kind)]];
  if (target.address) tags.splice(1, 0, ['a', target.address, hint, target.pubkey]);
  return { kind: REACTION_KIND, created_at: now, tags, content: emoji };
}

// ---------- Comentários ----------

/** Referências "e"/"a" de um kind 1 que significam resposta (menções ficam de fora). */
function replyRefs(ev, name) {
  const refs = values(ev, name);
  const marked = refs.filter((tag) => tag[3] === 'root' || tag[3] === 'reply');
  if (marked.length) return marked;
  // Esquema posicional antigo: sem marcadores, todos contam como parte da conversa.
  return refs.filter((tag) => tag[3] !== 'mention');
}

export function parentId(ev) {
  if (ev.kind === COMMENT_KIND) return values(ev, 'e')[0]?.[1] || null;
  const refs = replyRefs(ev, 'e');
  return (refs.find((tag) => tag[3] === 'reply') || refs.find((tag) => tag[3] === 'root') || refs[refs.length - 1])?.[1] || null;
}

/** O evento pertence diretamente à conversa deste título? */
export function isCommentOn(ev, item) {
  if (ev.id === item.id) return false;
  if (ev.kind === COMMENT_KIND) {
    // NIP-22: comentários não respondem a posts de texto.
    if (item.kind === 1) return false;
    return values(ev, 'E').some((tag) => tag[1] === item.id) ||
      Boolean(item.address && values(ev, 'A').some((tag) => tag[1] === item.address));
  }
  if (ev.kind !== 1) return false;
  if (item.kind === 1) {
    // Num post que já é resposta, só entra quem responde a ele, e não o resto da conversa.
    return replyRefs(ev, 'e').some((tag) => tag[1] === item.id);
  }
  return replyRefs(ev, 'e').some((tag) => tag[1] === item.id) ||
    Boolean(item.address && replyRefs(ev, 'a').some((tag) => tag[1] === item.address));
}

/**
 * Monta a conversa: entram os comentários do título e as respostas a eles.
 * parent = null indica um comentário direto (ou cuja mensagem anterior não foi encontrada).
 */
export function buildThread(events, item) {
  const pool = new Map(events.filter((ev) => ev.kind === 1 || ev.kind === COMMENT_KIND).map((ev) => [ev.id, ev]));
  pool.delete(item.id);
  const included = new Map();
  for (const ev of pool.values()) if (isCommentOn(ev, item)) included.set(ev.id, ev);
  let grew = true;
  while (grew) {
    grew = false;
    for (const ev of pool.values()) {
      if (!included.has(ev.id) && included.has(parentId(ev))) { included.set(ev.id, ev); grew = true; }
    }
  }
  return [...included.values()]
    .sort((a, b) => a.created_at - b.created_at || a.id.localeCompare(b.id))
    .map((event) => {
      const parent = parentId(event);
      return { event, parent: parent !== event.id && included.has(parent) ? parent : null };
    });
}

/** Consultas que trazem a conversa de um título. */
export function threadFilters(item) {
  if (item.kind === 1) return [{ kinds: [1], '#e': [item.id], limit: 300 }];
  const filters = [
    { kinds: [COMMENT_KIND], '#E': [item.id], limit: 300 },
    { kinds: [1, COMMENT_KIND], '#e': [item.id], limit: 300 },
  ];
  if (item.address) {
    filters.push({ kinds: [COMMENT_KIND], '#A': [item.address], limit: 300 }, { kinds: [1], '#a': [item.address], limit: 300 });
  }
  return filters;
}

const eTag = (id, hint, marker, pubkey) => (pubkey ? ['e', id, hint, marker, pubkey] : ['e', id, hint, marker]);

/** Comentário no título (sem parent) ou resposta a um comentário (parent = evento). */
export function buildComment(item, text, now, parent = null, hint = '') {
  const content = String(text || '').trim();
  if (!content) throw new Error(t('Write something first.'));
  if (content.length > MAX_COMMENT) throw new Error(t('The comment is too long.'));
  const target = parent || item.event;

  if (target.kind === 1) {
    const refs = replyRefs(target, 'e');
    const markedRoot = refs.find((tag) => tag[3] === 'root');
    const positionalRoot = refs.length && !refs.some((tag) => tag[3] === 'root' || tag[3] === 'reply') ? refs[0] : null;
    const root = markedRoot || positionalRoot;
    const tags = root && root[1] !== target.id
      ? [eTag(root[1], root[2] || '', 'root', root[3] === 'root' && HEX.test(root[4] || '') ? root[4] : ''),
        eTag(target.id, hint, 'reply', target.pubkey)]
      : [eTag(target.id, hint, 'root', target.pubkey)];
    // NIP-10: avisa o autor e quem já estava na conversa (com limite contra marcação em massa).
    const people = [target.pubkey, ...values(target, 'p').map((tag) => tag[1]).filter((p) => HEX.test(p))];
    for (const pubkey of [...new Set(people)].slice(0, 20)) tags.push(['p', pubkey]);
    return { kind: 1, created_at: now, tags, content };
  }

  const rootScope = item.address ? ['A', item.address, hint] : ['E', item.id, hint, item.pubkey];
  const tags = [rootScope, ['K', String(item.kind)], ['P', item.pubkey]];
  if (parent) tags.push(['e', parent.id, hint, parent.pubkey], ['k', String(parent.kind)], ['p', parent.pubkey]);
  else {
    if (item.address) tags.push(['a', item.address, hint]);
    tags.push(['e', item.id, hint, item.pubkey], ['k', String(item.kind)], ['p', item.pubkey]);
  }
  return { kind: COMMENT_KIND, created_at: now, tags, content };
}

/** NIP-09: vale apenas quando quem apaga é o autor do evento. */
export const isDeleted = (ev, deletions) => deletions.some((del) => del.kind === 5 && del.pubkey === ev.pubkey &&
  del.tags.some((tag) => tag[0] === 'e' && tag[1] === ev.id));
