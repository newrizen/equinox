// Desenha texto vindo da rede: links clicáveis, pessoas (npub) como pílula @nome e títulos (naddr) como janela de prévia.
import { h } from './dom.js';
import { bridge } from './native.js';
import { t } from '../core/i18n.js';
import { tokenize, isImageLink, isVideoLink, MAX_PEOPLE, MAX_TITLES } from '../core/richtext.js';
import { SHARE_LINK_BASE } from '../core/share.js';
import * as nip19 from 'nostr-tools/nip19';

/**
 * ctx: { profiles, name(profile, pubkey), openUser(pubkey), findTitle({kind, pubkey, identifier, relays}) -> Promise<item|null>,
 *        poster(item) -> nó, openTitle(item), caption(item) -> texto }
 * Devolve uma lista de nós; nada passa por innerHTML.
 */
export function richText(text, ctx) {
  let people = 0;
  let titles = 0;
  let images = 0;
  return tokenize(text).flatMap((piece) => {
    if (piece.type === 'text') return [piece.text];
    // Nas propostas (`media`), o link continua visível e a imagem ou o vídeo abre logo abaixo dele.
    if (piece.type === 'link' && ctx.media && images < MAX_IMAGES && (isImageLink(piece.href) || isVideoLink(piece.href))) {
      images++;
      return [link(piece), isImageLink(piece.href) ? picture(piece, true) : video(piece)];
    }
    if (piece.type === 'link') return ctx.images && isImageLink(piece.href) && images++ < MAX_IMAGES ? [picture(piece)] : [link(piece)];
    if (piece.type === 'npub') return people++ < MAX_PEOPLE ? [mention(piece, ctx)] : [nip19.npubEncode(piece.pubkey)];
    return titles++ < MAX_TITLES ? [titleWindow(piece, ctx)] : [naddrPill(piece)];
  });
}

const MAX_IMAGES = 8;
/** Link de imagem na descrição: mostra a imagem (toque abre no navegador); se não carregar, volta a ser um link. */
function picture(piece, keepLink = false) {
  const wrap = h('span', { class: 'desc-image' });
  const img = h('img', { src: piece.href, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer',
    onclick: () => bridge.openExternal(piece.href) });
  img.addEventListener('error', () => (keepLink ? wrap.remove() : wrap.replaceChildren(link(piece))));
  wrap.append(img);
  return wrap;
}

/** Link de vídeo: player embaixo do link; se o vídeo não carregar, fica só o link. */
function video(piece) {
  const wrap = h('span', { class: 'desc-image' });
  const player = h('video', { src: piece.href, controls: true, preload: 'metadata', playsinline: true });
  player.addEventListener('error', () => wrap.remove());
  wrap.append(player);
  return wrap;
}

function link(piece) {
  return h('a', {
    class: 'ext-link', href: piece.href, rel: 'noopener noreferrer nofollow',
    onclick: (event) => { event.preventDefault(); bridge.openExternal(piece.href); },
  }, piece.text);
}

/** @nome: o nome do perfil, ou o começo da npub enquanto ele não chega. */
function mention(piece, ctx) {
  const npub = nip19.npubEncode(piece.pubkey);
  const label = h('span', null, `@${npub.slice(0, 12)}…`);
  const known = ctx.profiles.peek(piece.pubkey);
  const show = (meta) => { if (meta && Object.keys(meta).length) label.textContent = `@${ctx.name(meta, piece.pubkey)}`; };
  if (known) show(known);
  ctx.profiles.get(piece.pubkey).then(show);
  return h('button', { type: 'button', class: 'mention', title: npub, onclick: () => ctx.openUser(piece.pubkey) }, label);
}

/** "@naddr1abcdef…": o que não abre como janela vira esta pílula, que leva ao Jumble. */
function naddrPill(piece) {
  const naddr = nip19.naddrEncode({ kind: piece.kind, pubkey: piece.pubkey, identifier: piece.identifier, relays: piece.relays });
  const href = `${SHARE_LINK_BASE}${naddr}`;
  return h('button', { type: 'button', class: 'mention', title: naddr, onclick: () => bridge.openExternal(href) }, `@naddr${naddr.slice(5, 12)}…`);
}

/** Janela com a capa e o título do que o naddr aponta; toque para abrir. */
function titleWindow(piece, ctx) {
  const box = h('span', { class: 'embed' }, h('span', { class: 'muted' }, t('Loading title…')));
  ctx.findTitle(piece).then((item) => {
    if (!item) { box.replaceChildren(naddrPill(piece)); return; }
    box.replaceChildren(h('button', { type: 'button', class: 'embed-card', onclick: () => ctx.openTitle(item) },
      ctx.poster(item), h('span', { class: 'embed-text' }, h('strong', null, item.title), h('small', { class: 'muted' }, ctx.caption(item)))));
  }, () => box.replaceChildren(naddrPill(piece)));
  return box;
}
