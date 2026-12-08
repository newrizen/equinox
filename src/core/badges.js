// Medalhas de quem usou "Incentivar": o total doado ao Equinox, em sats, vira um emoji na foto.
import { verifyEvent } from 'nostr-tools/pure';
import { invoiceMsats } from './lightning.js';

const HEX = /^[0-9a-f]{64}$/;
const lastValue = (ev, name) => ev.tags.filter((tag) => tag[0] === name && tag[1]).slice(-1)[0]?.[1];

/** 1–9 🥉, 10–99 🥈, 100–999 🥇, 1 000–9 999 🏅, 10 000–99 999 🎖️, 100 000 ou mais 🏆. */
export function badgeFor(sats) {
  if (!(sats >= 1)) return '';
  if (sats >= 100000) return '🏆';
  if (sats >= 10000) return '🎖️';
  if (sats >= 1000) return '🏅';
  if (sats >= 100) return '🥇';
  if (sats >= 10) return '🥈';
  return '🥉';
}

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
