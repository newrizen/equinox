import { h } from './dom.js';
import { bridge } from './native.js';
import { t } from '../core/i18n.js';
import { createPlayer } from './player.js';
import { createCast } from './cast.js';

/**
 * Guarda o vídeo fora da tela que está aberta. O elemento do vídeo nunca muda de pai
 * (mudar recarregaria o iframe e interromperia a reprodução): o dock só é reposicionado.
 *
 *  - "full": cobre o espaço reservado (`slot`) na tela do item;
 *  - "mini": miniatura no canto, quando a pessoa navega para outra tela;
 *  - "pip": janela flutuante do Android, quando ela sai do app (o dock ocupa a janela toda).
 */
const dockElement = h('div', { id: 'dock', hidden: true });
const stageHolder = h('div', { class: 'dock-stage' });
const titleButton = h('button', { type: 'button', class: 'dock-title' });
const closeButton = h('button', { type: 'button', class: 'dock-close', 'aria-label': t('Close the player') }, '✕');
const playButton = h('button', { type: 'button', class: 'dock-play', 'aria-label': t('Play or pause') }, '▶');
const bar = h('div', { class: 'dock-bar' }, titleButton, playButton, closeButton);
dockElement.append(stageHolder, bar);
document.body.append(dockElement);

let current = null;   // { player, key, item, cast }
let slot = null;
let inPip = false;
let onOpen = () => {};
let frame = 0;
let observer = null;

function sendMode() {
  bridge.setPlayback(current ? current.player.mode() : 'none');
  schedule();
}

function place() {
  frame = 0;
  if (!current) { dockElement.hidden = true; document.body.classList.remove('has-mini'); return; }
  dockElement.hidden = false;
  const full = Boolean(slot) && !inPip;
  // Arquivos viram uma faixa compacta; players de terceiros, um cartão de 200 px de altura.
  const embed = current.player.kind() === 'embed';
  dockElement.className = inPip ? 'pip' : full ? 'full' : embed ? 'mini card' : 'mini plain';
  document.body.classList.toggle('has-mini', !inPip && !full);
  playButton.textContent = current.player.mode() === 'video' ? '⏸' : '▶';
  if (full) {
    const box = slot.getBoundingClientRect();
    Object.assign(dockElement.style, { top: `${box.top}px`, left: `${box.left}px`, width: `${box.width}px`, height: `${box.height}px` });
  } else {
    for (const side of ['top', 'left', 'width', 'height']) dockElement.style[side] = '';
  }
}

function schedule() {
  if (!frame) frame = requestAnimationFrame(place);
}
addEventListener('scroll', schedule, { passive: true });
addEventListener('resize', schedule);

function destroyCurrent() {
  if (!current) return;
  current.cast?.stop();
  current.player.destroy();
  stageHolder.replaceChildren();
  current = null;
  sendMode();
}

closeButton.addEventListener('click', () => { destroyCurrent(); place(); });
playButton.addEventListener('click', () => current?.player.toggle());
titleButton.addEventListener('click', () => { if (current) onOpen(current.item); });

export const dock = {
  /** Quem abre a tela do item quando a pessoa toca na miniatura. */
  setOpener(fn) { onOpen = fn; },

  /** Reaproveita o vídeo se o item é o mesmo; senão, troca. Devolve o player. */
  open(item, key) {
    // Um item editado (fontes diferentes) volta a carregar do zero.
    const signature = key + JSON.stringify(item.sources);
    if (current?.signature === signature) return current.player;
    destroyCurrent();
    let cast = null;
    const player = createPlayer(item, key, { onMode: () => { sendMode(); cast?.refresh(); } });
    cast = createCast({
      target: () => player.castTarget(),
      pauseLocal: () => player.pause(),
      resumeLocal: (at) => player.seek(at),
      onChange: () => schedule(),
    });
    current = { player, key, item, signature, cast };
    cast?.refresh();
    titleButton.textContent = item.title;
    stageHolder.replaceChildren(player.stage);
    return player;
  },

  /** Botão, aviso e controles da transmissão para a TV (nulo fora do app Android). */
  castControls() { return current?.cast ? [current.cast.button, current.cast.hint, current.cast.bar] : []; },

  /** O espaço onde o vídeo aparece na tela do item. */
  attach() {
    slot = h('div', { class: 'stage-slot' });
    observer?.disconnect();
    observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    observer?.observe(slot);
    schedule();
    return slot;
  },

  /** A tela do item saiu: o vídeo, se houver, vira miniatura. */
  detach() {
    slot = null;
    observer?.disconnect();
    schedule();
  },

  pause() { current?.player.pause(); },
  isPip: () => inPip,
  active: () => (current ? current.item : null),

  setPip(on) {
    inPip = Boolean(on);
    document.body.classList.toggle('pip', inPip);
    place();
  },

  /** Para tudo (por exemplo ao sair da conta). */
  close() { destroyCurrent(); place(); },
};

// O Android chama isto quando o app vira (ou deixa de ser) a janela flutuante.
window.__equinoxPip = (on) => dock.setPip(on);
