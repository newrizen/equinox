// Propostas: uma conversa privada (DM NIP-17) sobre um título ou um perfil, com resposta e cobrança em zap.
// Cada mensagem é uma DM comum (legível em outros apps) com etiquetas ["equinox", tipo] para o Equinox montar a conversa.
import { invoiceMsats } from './lightning.js';

export const PROPOSAL_MAX = 3000;
export const PROPOSAL_TYPES = ['proposal', 'reply', 'invoice', 'decline'];
export const MAX_REQUEST_SATS = 100_000_000;
const HEX = /^[0-9a-f]{64}$/;
const MARK = '🤝 ';

const first = (tags, name, marker) => (tags || []).find((tag) => tag[0] === name && tag[1] && (marker === undefined || tag[3] === marker));

/** Etiquetas da mensagem. `base` é o título que motivou a proposta ({address, id, title}); `root` liga respostas à proposta. */
export function proposalTags({ type, root = '', base = null, sats = 0, zap = 0, bolt11 = '', target = '' }) {
  if (!PROPOSAL_TYPES.includes(type)) throw new Error('type');
  const tags = [['equinox', type]];
  if (root) tags.push(['e', root, '', 'root']);
  if (base?.address) tags.push(['a', base.address]);
  else if (HEX.test(base?.id || '')) tags.push(['e', base.id, '', 'base']);
  if (base?.title) tags.push(['title', String(base.title).slice(0, 200)]);
  if (type === 'invoice') tags.push(['amount', String(sats)]);
  if (type === 'invoice' && bolt11) tags.push(['bolt11', bolt11]);
  // Recusar aponta para a fatura que cancela.
  if (type === 'decline' && HEX.test(target)) tags.push(['e', target, '', 'invoice']);
  if (zap > 0) tags.push(['zap', String(Math.floor(zap))]);
  return tags;
}

/** Texto da DM: o que a pessoa escreveu e, depois, uma linha que outros apps mostram (o título e o link). */
export function proposalContent({ text = '', title = '', link = '', extra = '' }) {
  const body = String(text).trim();
  const tail = [`${MARK}${title || 'Equinox'}`, link, extra].filter(Boolean).join('\n');
  return body ? `${body}\n\n${tail}` : tail;
}

/** O texto escrito pela pessoa, sem a linha final de contexto. */
export const bodyOf = (content) => String(content || '').replace(new RegExp(`(^|\\n\\n)${MARK}[\\s\\S]*$`), '').trim();

/**
 * Uma mensagem aberta (rumor de uma DM) como parte de uma proposta; null se não for do Equinox ou vier malformada.
 * `opened`: { from, at, rid, tags, body, to }.
 */
export function parseProposal(opened) {
  const tags = opened?.tags;
  const mark = first(tags, 'equinox');
  if (!mark || !PROPOSAL_TYPES.includes(mark[1]) || !HEX.test(opened.rid || '') || !HEX.test(opened.from || '')) return null;
  const type = mark[1];
  const root = first(tags, 'e', 'root')?.[1];
  const target = first(tags, 'e', 'invoice')?.[1] || '';
  const sats = Number(first(tags, 'amount')?.[1]);
  const zap = Number(first(tags, 'zap')?.[1]);
  if (type === 'invoice' && !(Number.isInteger(sats) && sats >= 1 && sats <= MAX_REQUEST_SATS)) return null;
  if (type !== 'proposal' && !HEX.test(root || '')) return null;
  if (type === 'decline' && !HEX.test(target)) return null;
  // A fatura BOLT-11 (como no Amethyst) só vale se o valor dela for o cobrado.
  const bolt11 = String(first(tags, 'bolt11')?.[1] || '').trim();
  const invoice = type === 'invoice' && /^ln(bc|tb|bcrt|tbs)[0-9]*[munp]?1[0-9a-z]{40,}$/i.test(bolt11) && invoiceMsats(bolt11) === sats * 1000 ? bolt11 : '';
  const address = first(tags, 'a')?.[1] || '';
  const id = first(tags, 'e', 'base')?.[1] || '';
  const title = first(tags, 'title')?.[1] || '';
  return {
    type, id: opened.rid, root: type === 'proposal' ? opened.rid : root,
    from: opened.from, to: first(tags, 'p')?.[1] || '', at: opened.at,
    base: address || HEX.test(id) || title ? { address, id: HEX.test(id) ? id : '', title } : null,
    target: type === 'decline' ? target : '',
    sats: type === 'invoice' ? sats : 0, bolt11: invoice, zap: Number.isInteger(zap) && zap > 0 ? zap : 0,
    text: bodyOf(opened.body),
  };
}

/** As conversas: mensagens agrupadas pela proposta de origem, a mais recente primeiro. */
export function threadsOf(messages, me) {
  const byRoot = new Map();
  for (const message of new Map(messages.map((m) => [m.id, m])).values()) {
    if (!byRoot.has(message.root)) byRoot.set(message.root, []);
    byRoot.get(message.root).push(message);
  }
  return [...byRoot].map(([root, list]) => {
    list.sort((a, b) => a.at - b.at);
    const opening = list.find((m) => m.type === 'proposal') || null;
    const sample = list[0];
    return {
      root, messages: list, last: list[list.length - 1], opening,
      peer: sample.from === me ? sample.to : sample.from,
      base: list.find((m) => m.base)?.base || null,
      // Quem recebeu a proposta é quem pode cobrar.
      initiator: opening?.from || '',
    };
  }).sort((a, b) => b.last.at - a.last.at);
}
