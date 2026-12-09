// "Mais Engajados": títulos ordenados pelo total doado em sats (zaps válidos), do maior para o menor.
import { parseZap } from './social.js';

const tagValue = (ev, name) => ev.tags.filter((tag) => tag[0] === name && tag[1]).slice(-1)[0]?.[1];

/** Por título: `{ sats, last }` com o total doado e o instante (created_at) do pagamento mais recente. Autor e silenciados não contam. */
/** `serviceKeys`: chave do serviço de pagamento de cada autor (pubkey → chave); sem ela o recibo não conta, pois qualquer um consegue forjá-lo. */
export function donationTotals(events, items, { muted = new Set(), serviceKeys = {} } = {}) {
  const byId = new Map();
  const byAddress = new Map();
  for (const item of items) {
    byId.set(item.id, item);
    if (item.address) byAddress.set(item.address, item);
  }
  const totals = {};
  const seen = new Set();
  for (const ev of events) {
    if (ev.kind !== 9735 || seen.has(ev.id) || muted.has(ev.pubkey)) continue;
    const item = byId.get(tagValue(ev, 'e')) || byAddress.get(tagValue(ev, 'a'));
    if (!item) continue;
    if (!serviceKeys[item.pubkey]) continue;
    const zap = parseZap(ev, item, serviceKeys[item.pubkey]);
    if (!zap || zap.pubkey === item.pubkey || muted.has(zap.pubkey) || !(zap.sats > 0)) continue;
    seen.add(ev.id);
    const key = item.address || item.id;
    const total = (totals[key] ||= { sats: 0, last: 0 });
    total.sats += zap.sats;
    total.last = Math.max(total.last, ev.created_at || 0);
  }
  return totals;
}

/** Só títulos com doação; maior total à esquerda e, em empate, o pagamento mais recente primeiro. */
export function rankByDonations(groups, totals) {
  const sum = (group) => (group.episodes || [group]).reduce((acc, item) => {
    const own = totals[item.address || item.id];
    if (own && own.sats > 0) { acc.sats += own.sats; acc.last = Math.max(acc.last, own.last || 0); }
    return acc;
  }, { sats: 0, last: 0 });
  return groups.map((group) => ({ group, ...sum(group) })).filter((x) => x.sats > 0)
    .sort((a, b) => b.sats - a.sats || b.last - a.last).map((x) => x.group);
}
