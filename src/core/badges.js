// Medalhas de quem usou "Incentivar": o total doado ao Equinox, em sats, vira um emoji na foto.
import { verifyEvent } from 'nostr-tools/pure';
import { invoiceMsats } from './lightning.js';

const HEX = /^[0-9a-f]{64}$/;
const lastValue = (ev, name) => ev.tags.filter((tag) => tag[0] === name && tag[1]).slice(-1)[0]?.[1];

/** Faixas de medalha, da menor para a maior: 1–9 🥉, 10–99 🥈, 100–999 🥇, 1 000–9 999 🏅, 10 000–99 999 🎖️, 100 000 ou mais 🏆. */
export const BADGE_LEVELS = [
  { min: 1, max: 9, emoji: '🥉' }, { min: 10, max: 99, emoji: '🥈' }, { min: 100, max: 999, emoji: '🥇' },
  { min: 1000, max: 9999, emoji: '🏅' }, { min: 10000, max: 99999, emoji: '🎖️' }, { min: 100000, max: Infinity, emoji: '🏆' },
];

/** Posição (1 a 6) da faixa do total em sats; 0 se ainda não há medalha. */
export function badgeLevel(sats) {
  let level = 0;
  BADGE_LEVELS.forEach((range, index) => { if (sats >= range.min) level = index + 1; });
  return level;
}

export const badgeFor = (sats) => BADGE_LEVELS[badgeLevel(sats) - 1]?.emoji || '';

/** Soma por doador os recibos (kind 9735) válidos enviados a `target`; `serviceKey` (se conhecida) deve ter assinado o recibo. */
export function donorTotals(events, target, serviceKey = '') {
  const seen = new Set();
  const totals = new Map();
  for (const ev of events) {
    if (ev.kind !== 9735 || seen.has(ev.id) || lastValue(ev, 'p') !== target) continue;
    if (serviceKey && ev.pubkey !== serviceKey) continue;
    try {
      const request = JSON.parse(lastValue(ev, 'description') || '');
      if (request.kind !== 9734 || !HEX.test(request.pubkey || '') || lastValue(request, 'p') !== target || !verifyEvent(request)) continue;
      const msats = invoiceMsats(lastValue(ev, 'bolt11'));
      const asked = Number(lastValue(request, 'amount'));
      if (!msats || (asked && asked !== msats)) continue;
      seen.add(ev.id);
      totals.set(request.pubkey, (totals.get(request.pubkey) || 0) + Math.floor(msats / 1000));
    } catch { /* recibo malformado */ }
  }
  return totals;
}
