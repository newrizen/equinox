import { h, icon } from './dom.js';
import { bridge } from './native.js';
import { load, save } from './store.js';
import { t } from '../core/i18n.js';
import { createPlayer } from './player.js';
import { createCast } from './cast.js';

/**
 * Guarda o vídeo fora da tela que está aberta. O elemento do vídeo nunca muda de pai
 * (mudar recarregaria o iframe e interromperia a reprodução): o dock só é reposicionado.
 *
 *  - "full":   cobre o espaço reservado (`slot`) na tela do item;
 *  - "strip":  faixa pequena acima das abas, só enquanto um arquivo de vídeo está tocando;
 *  - "window": janela que se move e se redimensiona. É a única forma de miniatura dos players de
 *              terceiros (YouTube etc.) e pode ser escolhida para arquivos de vídeo;
 *  - "pip":    janela flutuante do Android, quando a pessoa sai do app (o dock ocupa a janela toda).
 */
const BAR = 40;        // altura da barra de controles da janela
const GRIP = 28;       // cantinho de redimensionar
const EMBED_MIN = 200; // players de terceiros exigem pelo menos 200x200 px visíveis
const FILE_MIN = { w: 200, h: 90 };

const dockElement = h('div', { id: 'dock', hidden: true });
const stageHolder = h('div', { class: 'dock-stage' });
const titleButton = h('button', { type: 'button', class: 'dock-title' });
const expandButton = h('button', { type: 'button', class: 'dock-expand', 'aria-label': t('Expand the video into a window') }, icon('expand'));
const shrinkButton = h('button', { type: 'button', class: 'dock-shrink', 'aria-label': t('Minimize to the bar') }, icon('shrink'));
const playButton = h('button', { type: 'button', class: 'dock-play', 'aria-label': t('Play or pause') }, icon('pause'));
const closeButton = h('button', { type: 'button', class: 'dock-close', 'aria-label': t('Close the player') }, icon('close'));
const grip = h('div', { class: 'dock-grip', 'aria-label': t('Resize the window'), role: 'separator' });
const bar = h('div', { class: 'dock-bar' }, titleButton, expandButton, shrinkButton, playButton, closeButton, grip);
dockElement.append(stageHolder, bar);
document.body.append(dockElement);

let current = null;   // { player, key, item, cast, windowed }
let slot = null;
let inPip = false;
let onOpen = () => {};
let frame = 0;
let observer = null;
let paintedIcon = '';

const viewport = () => ({ w: document.documentElement.clientWidth || innerWidth, h: document.documentElement.clientHeight || innerHeight });

/** Tamanho mínimo da janela para o que está nela. */
function minimum() {
  const embed = current?.player.kind() === 'embed';
  const stage = embed ? { w: EMBED_MIN, h: EMBED_MIN } : FILE_MIN;
  return { w: stage.w, h: stage.h + BAR };
}

function clamp(rect) {
  const view = viewport();
  const min = minimum();
  const w = Math.min(Math.max(rect.w, min.w), view.w);
  const hh = Math.min(Math.max(rect.h, min.h), view.h);
  return { w, h: hh, x: Math.min(Math.max(rect.x, 0), view.w - w), y: Math.min(Math.max(rect.y, 0), view.h - hh) };
}

function defaultRect() {
  const view = viewport();
  const w = Math.min(356, view.w - 16);
  const hh = EMBED_MIN + BAR;
  return { w, h: hh, x: view.w - w - 8, y: Math.max(0, view.h - hh - 74) };
}

let rect = (() => {
  const saved = load('dockWindow', null);
  const ok = saved && ['x', 'y', 'w', 'h'].every((k) => Number.isFinite(saved[k]));
  return ok ? saved : defaultRect();
})();

const playing = () => Boolean(current) && (current.player.mode() === 'video' || Boolean(current.cast?.active()));

function sendMode() {
  bridge.setPlayback(current ? current.player.mode() : 'none');
  schedule();
}

/** Em que modo o vídeo deve aparecer agora; null = escondido. */
function modeNow() {
  if (!current) return null;
  if (inPip) return 'pip';
  if (slot) return 'full';
  const kind = current.player.kind();
  if (kind === 'embed' || current.windowed) return 'window';
  // A faixa só aparece com um arquivo de vídeo em execução.
  return kind === 'video' && playing() ? 'strip' : null;
}

function place() {
  frame = 0;
  const mode = modeNow();
  document.body.classList.toggle('has-mini', mode === 'strip');
  if (!mode) { dockElement.hidden = true; return; }
  dockElement.hidden = false;
  const kind = current.player.kind();
  dockElement.className = `${mode}${kind === 'embed' ? ' embed' : ''}`;
  const wanted = playing() ? 'pause' : 'play';
  if (wanted !== paintedIcon) { paintedIcon = wanted; playButton.replaceChildren(icon(wanted)); }
  const style = dockElement.style;
  if (mode === 'full') {
    const box = slot.getBoundingClientRect();
    Object.assign(style, { top: `${box.top}px`, left: `${box.left}px`, width: `${box.width}px`, height: `${box.height}px` });
  } else if (mode === 'window') {
    // `rect` é o que a pessoa escolheu e só muda quando ela arrasta ou redimensiona. Numa tela menor (miniatura do
    // Android, giro) a janela só é desenhada encaixada: se `rect` fosse encolhido junto, não voltaria mais.
    const fit = clamp(rect);
    Object.assign(style, { top: `${fit.y}px`, left: `${fit.x}px`, width: `${fit.w}px`, height: `${fit.h}px` });
  } else {
    for (const side of ['top', 'left', 'width', 'height']) style[side] = '';
  }
}

function schedule() {
  if (!frame) frame = requestAnimationFrame(place);
}
addEventListener('scroll', schedule, { passive: true });
addEventListener('resize', schedule);

/**
 * Ao sair da tela do item, a miniatura (faixa ou janela) só existe para um vídeo em execução: no app, na
 * transmissão para a TV, ou (players de terceiros, que não dizem o que fazem) com som saindo do aparelho.
 * Vídeo parado, ou nunca iniciado, é descartado em vez de virar uma miniatura vazia.
 */
function settleAfterLeaving() {
  if (!current || inPip || slot) return;
  const live = Boolean(current.cast?.active())
    || (current.player.kind() === 'embed' ? bridge.audioActive() : current.player.mode() === 'video');
  if (live) return;
  destroyCurrent();
  place();
}

function destroyCurrent() {
  if (!current) return;
  current.cast?.stop();
  current.cast?.dispose();
  current.player.destroy();
  stageHolder.replaceChildren();
  current = null;
  sendMode();
}

function toggle() {
  const session = current?.cast?.active();
  if (session) { if (session.state === 'playing') session.pause(); else session.play(); return; }
  current?.player.toggle();
}

closeButton.addEventListener('click', () => { destroyCurrent(); place(); });
playButton.addEventListener('click', toggle);
expandButton.addEventListener('click', () => { if (current) { current.windowed = true; place(); } });
shrinkButton.addEventListener('click', () => { if (current) { current.windowed = false; place(); } });

// ---------- Mover e redimensionar a janela ----------
let suppressClick = false;

/** Arrasto com um limite mínimo para não confundir com um toque. */
function drag(event, onMove, onEnd) {
  const startX = event.clientX;
  const startY = event.clientY;
  const origin = { ...rect };
  let moved = false;
  const move = (e) => {
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (!moved && Math.hypot(dx, dy) < 6) return;
    moved = true;
    onMove(origin, dx, dy);
    place();
  };
  const end = () => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', end);
    removeEventListener('pointercancel', end);
    if (moved) { suppressClick = true; setTimeout(() => { suppressClick = false; }, 0); save('dockWindow', rect); }
    onEnd?.(moved);
  };
  // Em `window`, para seguir o dedo mesmo quando ele sai da barra ou passa por cima de um iframe.
  addEventListener('pointermove', move);
  addEventListener('pointerup', end);
  addEventListener('pointercancel', end);
}

bar.addEventListener('pointerdown', (event) => {
  if (!dockElement.classList.contains('window') || event.button > 0) return;
  // Os botões de ação não arrastam; o título e o resto da barra sim.
  if (event.target.closest('button') && event.target.closest('button') !== titleButton) return;
  if (event.target === grip) return;
  drag(event, (origin, dx, dy) => { rect = clamp({ ...origin, x: origin.x + dx, y: origin.y + dy }); });
});
grip.addEventListener('pointerdown', (event) => {
  if (!dockElement.classList.contains('window') || event.button > 0) return;
  event.stopPropagation();
  drag(event, (origin, dx, dy) => { rect = clamp({ ...origin, w: origin.w + dx, h: origin.h + dy }); });
});
// Com o teclado, as setas mudam o tamanho (o arrasto só existe no toque e no mouse).
grip.tabIndex = 0;
grip.addEventListener('keydown', (event) => {
  const step = { ArrowRight: [20, 0], ArrowLeft: [-20, 0], ArrowDown: [0, 20], ArrowUp: [0, -20] }[event.key];
  if (!step) return;
  event.preventDefault();
  rect = clamp({ ...rect, w: rect.w + step[0], h: rect.h + step[1] });
  save('dockWindow', rect);
  place();
});

titleButton.addEventListener('click', () => { if (!suppressClick && current) onOpen(current.item); });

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
      remoteTarget: () => player.remoteTarget(),
      pauseLocal: () => player.suspend(),
      resumeLocal: (at) => player.resume(at),
      onChange: () => schedule(),
    });
    current = { player, key, item, signature, cast, windowed: false };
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

  /** A tela do item saiu: o vídeo, se estiver tocando, vira faixa ou janela; se não estiver, some. */
  detach() {
    slot = null;
    observer?.disconnect();
    schedule();
    // Redesenhar a mesma tela chama detach e attach em seguida; só decide se a tela de fato foi embora.
    setTimeout(() => { if (!slot) settleAfterLeaving(); }, 0);
  },

  pause() { current?.player.pause(); },
  /** Botão de tocar/pausar da janela flutuante do Android. */
  toggle,
  isPip: () => inPip,
  active: () => (current ? current.item : null),

  setPip(on) {
    inPip = Boolean(on);
    document.body.classList.toggle('pip', inPip);
    place();
    if (!inPip) {
      // O Android avisa que saiu da miniatura antes de devolver o tamanho da tela: mede de novo enquanto ela se acerta.
      for (const wait of [60, 160, 320, 700]) setTimeout(schedule, wait);
    }
  },

  /** Para tudo (por exemplo ao sair da conta). */
  close() { destroyCurrent(); place(); },
};

// O Android chama estas duas funções: a janela flutuante abriu/fechou, e o botão central foi tocado.
window.__equinoxPip = (on) => dock.setPip(on);
window.__equinoxPipToggle = () => dock.toggle();
