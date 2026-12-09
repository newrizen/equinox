// Perfis (kind 0) pedidos em lote, com cache, e as fotos de perfil.
import { h } from './dom.js';
import { parseProfile } from '../core/profile.js';
import { safeHttpsUrl } from '../core/sources.js';

const RETRY_MS = 60000; // quem não tem perfil é procurado de novo só depois disso

/** `query(filter)` deve resolver com os eventos encontrados nos relays. */
export function createProfileStore(query) {
  const cache = new Map(); // pubkey -> { data, createdAt, expires }
  const waiting = new Map(); // pubkey -> [resolve]
  const queued = new Set();
  let timer = null;

  function remember(pubkey, data, createdAt) {
    cache.set(pubkey, { data, createdAt, expires: createdAt ? Infinity : Date.now() + RETRY_MS });
  }

  async function flush() {
    timer = null;
    const authors = [...queued];
    queued.clear();
    for (let i = 0; i < authors.length; i += 100) {
      const chunk = authors.slice(i, i + 100);
      let events = [];
      try { events = await query({ kinds: [0], authors: chunk }); } catch { /* sem rede */ }
      for (const pubkey of chunk) {
        const latest = events.filter((e) => e.kind === 0 && e.pubkey === pubkey).sort((a, b) => b.created_at - a.created_at)[0];
        const known = cache.get(pubkey);
        if (latest) { if (!known || latest.created_at >= known.createdAt) remember(pubkey, parseProfile(latest), latest.created_at); }
        else if (!known?.createdAt) remember(pubkey, {}, 0);
        waiting.get(pubkey)?.forEach((resolve) => resolve(cache.get(pubkey).data));
        waiting.delete(pubkey);
      }
    }
  }

  return {
    get(pubkey) {
      const known = cache.get(pubkey);
      if (known && known.expires > Date.now()) return Promise.resolve(known.data);
      return new Promise((resolve) => {
        if (waiting.has(pubkey)) { waiting.get(pubkey).push(resolve); return; }
        waiting.set(pubkey, [resolve]);
        queued.add(pubkey);
        timer ||= setTimeout(flush, 40);
      });
    },
    peek: (pubkey) => cache.get(pubkey)?.data,
    /** Guarda um evento de perfil recebido por outro caminho (edição ou busca). */
    add(event) {
      if (event?.kind !== 0 || (cache.get(event.pubkey)?.createdAt || 0) > event.created_at) return;
      remember(event.pubkey, parseProfile(event), event.created_at);
    },
    known: () => [...cache].filter(([, v]) => v.createdAt).map(([pubkey, v]) => [pubkey, v.data]),
  };
}

export const picture = (url, attrs = {}) => (safeHttpsUrl(url)
  ? h('img', { src: url, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => e.target.remove(), ...attrs })
  : null);

let badgeOf = null;
/** Quem informa a medalha (emoji) de cada pessoa; as fotos já na tela são atualizadas por `refreshBadges`. */
export const setBadgeSource = (fn) => { badgeOf = fn; };
export function refreshBadges(root = document) {
  for (const box of root.querySelectorAll('.avatar[data-pk]')) {
    const medal = badgeOf ? badgeOf(box.dataset.pk) : '';
    let el = box.querySelector(':scope > .medal');
    if (!medal) { el?.remove(); continue; }
    if (!el) box.append((el = h('i', { class: 'medal' })));
    el.textContent = medal;
  }
}

/** Marca a foto com a medalha de quem doou pelo Incentivar (e a deixa pronta para `refreshBadges`). */
export function markMedal(box, pubkey) {
  if (!badgeOf) return;
  box.dataset.pk = pubkey;
  const medal = badgeOf(pubkey);
  if (medal) box.append(h('i', { class: 'medal' }, medal));
}

/** Foto redonda; enquanto não há imagem, mostra a inicial. */
export function avatar(store, pubkey, size = '') {
  const letter = h('span', null, '?');
  const box = h('span', { class: `avatar ${size}`.trim(), 'aria-hidden': 'true' }, letter);
  if (size !== 'tiny') markMedal(box, pubkey);
  const show = (data) => {
    const name = String(data.display_name || data.name || '').trim();
    letter.textContent = name ? [...name][0].toUpperCase() : '?';
    const img = picture(data.picture);
    if (img) box.append(img);
  };
  const ready = store.peek(pubkey);
  if (ready) show(ready);
  // Se o perfil ainda não chegou (ou veio vazio), pede.
  if (!ready || !Object.keys(ready).length) store.get(pubkey).then((data) => { if (!box.querySelector('img')) show(data); });
  return box;
}
