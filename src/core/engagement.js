// "Mais Engajados": pontua cada título pelo que a comunidade fez nele (reações, comentários e zaps).
import { parseZap } from './social.js';

const tagValue = (ev, name) => ev.tags.filter((tag) => tag[0] === name && tag[1]).slice(-1)[0]?.[1];
const KINDS = [7, 1111, 1, 9735];

/** Reação 1 ponto (uma por pessoa), comentário 2 (até 5 por pessoa), zap 3 mais 1 a cada 100 sats. O próprio autor e os silenciados não contam. */
export function engagementScores(events, items, { muted = new Set() } = {}) {
  const byId = new Map();
  const byAddress = new Map();
  for (const item of items) {
    byId.set(item.id, item);
    if (item.address) byAddress.set(item.address, item);
  }
  const score = new Map();
  const seen = new Set();
  const reacted = new Set();
  const commented = new Map();
  const add = (item, points) => score.set(item.address || item.id, (score.get(item.address || item.id) || 0) + points);
  for (const ev of events) {
    if (!KINDS.includes(ev.kind) || seen.has(ev.id) || muted.has(ev.pubkey)) continue;
    const item = byId.get(tagValue(ev, 'e')) || byAddress.get(tagValue(ev, 'a'));
    if (!item) continue;
    seen.add(ev.id);
    if (ev.kind === 9735) {
      const zap = parseZap(ev, item);
      if (zap && zap.pubkey !== item.pubkey && !muted.has(zap.pubkey)) add(item, 3 + Math.floor(zap.sats / 100));
      continue;
    }
    if (ev.pubkey === item.pubkey) continue;
    const mark = `${ev.pubkey}|${item.id}`;
    if (ev.kind === 7) { if (!reacted.has(mark)) { reacted.add(mark); add(item, 1); } }
    else if ((commented.get(mark) || 0) < 5) { commented.set(mark, (commented.get(mark) || 0) + 1); add(item, 2); }
  }
  return score;
}

/** Títulos com pontos, do mais para o menos engajado (empate: o mais recente primeiro). */
export function rankByEngagement(groups, scores) {
  const total = (group) => (group.episodes || [group]).reduce((sum, item) => sum + (scores[item.address || item.id] || 0), 0);
  return groups.map((group) => ({ group, points: total(group) })).filter((x) => x.points > 0)
    .sort((a, b) => b.points - a.points || (b.group.createdAt || 0) - (a.group.createdAt || 0)).map((x) => x.group);
}
