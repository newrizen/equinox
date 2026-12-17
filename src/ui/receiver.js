// Modo receptor: a TV (ou caixa Android) mostra um código, é pareada por ele e toca os links que o celular manda.
// O protocolo está em core/remote.js; aqui ficam a tela, o controle remoto e o player.
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { h } from './dom.js';
import { bridge } from './native.js';
import { createPlayer } from './player.js';
import { remoteBus } from './remote.js';
import { RemoteReceiver, formatCode, STATE_EVERY } from '../core/remote.js';
import { parseSource } from '../core/sources.js';
import { t } from '../core/i18n.js';

const MODE_KEY = 'equinox:mode'; // 'receiver' | 'app' | ausente (a TV abre como receptor sozinha)
const STORE_KEY = 'equinox:receiver';
const SEEK_STEP = 10;
const LOAD_LIMIT = 30000; // sem começar a tocar em tanto tempo: o link não abriu

const readStore = () => { try { return JSON.parse(localStorage.getItem(STORE_KEY) || '{}'); } catch { return {}; } };
const writeStore = (data) => { try { localStorage.setItem(STORE_KEY, JSON.stringify({ ...readStore(), ...data })); } catch { /* vale só nesta sessão */ } };

function secret() {
  const stored = readStore().secret;
  if (typeof stored === 'string' && /^[0-9a-f]{64}$/.test(stored)) return hexToBytes(stored);
  const fresh = generateSecretKey();
  writeStore({ secret: bytesToHex(fresh) });
  return fresh;
}

/** Abre como receptor? Sim se a pessoa escolheu, ou se o aparelho é uma TV e ela não escolheu o contrário. */
export function receiverMode() {
  let chosen = null;
  try { chosen = localStorage.getItem(MODE_KEY); } catch { /* sem armazenamento */ }
  if (chosen === 'receiver') return true;
  if (chosen === 'app') return false;
  return bridge.isTelevision();
}

export function setReceiverMode(on) {
  try { localStorage.setItem(MODE_KEY, on ? 'receiver' : 'app'); } catch { /* idem */ }
  location.reload();
}

const clock = (seconds) => {
  const total = Math.max(0, Math.floor(seconds || 0));
  const part = (n) => String(n).padStart(2, '0');
  return total >= 3600 ? `${Math.floor(total / 3600)}:${part(Math.floor(total / 60) % 60)}:${part(total % 60)}` : `${Math.floor(total / 60)}:${part(total % 60)}`;
};

let active = null;

/** "Voltar" do controle remoto: durante um vídeo, para o vídeo; na tela do código, sai do app. */
export function receiverBack() { return active ? active.back() : false; }

export function showReceiver(root, nav) {
  nav.hidden = true;
  const key = secret();
  const pub = getPublicKey(key);
  const name = `Equinox TV ${pub.slice(0, 4).toUpperCase()}`;
  let code = '';
  let phones = readStore().trusted || [];
  let player = null;
  let title = '';
  let loadedAt = 0;
  let armed = null;
  let want = 0;
  let timer = 0;
  let osdTimer = 0;
  let last = '';
  let sentAt = 0;

  const receiver = new RemoteReceiver({
    bus: remoteBus(), secret: key, name, trusted: phones,
    onTrusted: (list) => { phones = list; writeStore({ trusted: list }); draw(); },
    onCode: (next) => { code = next; draw(); },
    onCommand: (message) => command(message),
  });

  const screen = h('div', { class: 'receiver' });
  const stage = h('div', { class: 'receiver-stage', hidden: true });
  const osd = h('div', { class: 'receiver-osd', hidden: true, role: 'status' });
  root.replaceChildren(screen, stage, osd);

  function draw() {
    const forget = (device) => h('div', { class: 'follow-row' }, h('span', { class: 'grow' }, device.name),
      h('button', { type: 'button', class: 'btn ghost', onclick: () => receiver.forget(device.pub) }, t('Forget')));
    screen.replaceChildren(...[
      h('img', { src: 'logo.png', alt: '', class: 'logo' }),
      h('h1', null, name),
      h('p', null, t('To cast from your phone: in Equinox, tap the TV button on Home, choose “Pair with a code” and type this code:')),
      h('p', { class: 'receiver-code', 'aria-live': 'polite' }, code ? formatCode(code) : '…'),
      h('p', { class: 'muted' }, t('The code works once and changes by itself after a few minutes. Once paired, the phone can cast again without a code.')),
      phones.length ? h('section', null, h('h2', null, t('Paired phones')), phones.map(forget)) : null,
      h('div', { class: 'actions even' },
        h('button', { type: 'button', class: 'btn', id: 'receiver-new', onclick: () => receiver.renew() }, t('New code')),
        h('button', { type: 'button', class: 'btn ghost', onclick: () => setReceiverMode(false) }, t('Cancel'))),
    ].filter(Boolean));
  }

  const video = () => player?.video() || null;

  function snapshot() {
    if (!player) return { state: 'idle' };
    const v = video();
    if (!v) return { state: 'playing', controllable: false }; // player de terceiros: só dá para parar
    const state = v.ended ? 'ended' : v.error && v.readyState === 0 ? 'error' : v.paused ? (v.readyState < 3 && !v.seeking && v.currentTime === 0 ? 'loading' : 'paused') : (v.readyState < 3 ? 'buffering' : 'playing');
    return { state, time: v.currentTime || 0, duration: Number.isFinite(v.duration) ? v.duration : 0, controllable: true };
  }

  function push(force = false) {
    const now = snapshot();
    if (now.state === 'loading' && Date.now() - loadedAt > LOAD_LIMIT) { receiver.report({ state: 'error', why: 'media' }); stopPlayback(); return; }
    // Manda quando o estado muda, e de tempos em tempos para o celular saber que a TV segue ali e onde o vídeo está.
    if (!force && now.state === last && Date.now() - sentAt < STATE_EVERY) return;
    last = now.state;
    sentAt = Date.now();
    receiver.report(now);
    if (now.state === 'ended') stopPlayback();
  }

  function arm() {
    const v = video();
    if (!v || v === armed) return;
    armed = v;
    v.controls = false;
    const go = () => { if (want > 2 && v.duration > want) v.currentTime = want; v.play().catch(() => {}); };
    if (v.readyState >= 1) go(); else v.addEventListener('loadedmetadata', go, { once: true });
    for (const event of ['play', 'pause', 'playing', 'waiting', 'ended', 'error']) v.addEventListener(event, () => push(true));
    v.play().catch(() => {});
  }

  function stopPlayback() {
    clearInterval(timer);
    player?.destroy();
    player = null;
    armed = null;
    last = '';
    stage.replaceChildren();
    stage.hidden = true;
    osd.hidden = true;
    screen.hidden = false;
    document.getElementById('receiver-new')?.focus();
  }

  function play(message) {
    const source = parseSource(message.url, { mime: message.mime });
    if (!source) { receiver.report({ state: 'error', why: 'link' }); return; }
    if (player) stopPlayback();
    title = String(message.title || '').slice(0, 200);
    want = Number(message.at) || 0;
    loadedAt = Date.now();
    player = createPlayer({ title, image: '', sources: [source] }, `receiver:${source.url}`, { onMode: () => push(true) });
    stage.replaceChildren(player.stage);
    stage.hidden = false;
    screen.hidden = true;
    last = '';
    timer = setInterval(() => { arm(); push(); osdTick(); }, 500);
    arm();
    stage.querySelector('iframe')?.focus();
    receiver.report({ state: 'loading' });
  }

  function osdShow() {
    clearTimeout(osdTimer);
    const now = snapshot();
    osd.textContent = `${title}${now.duration ? `  ·  ${clock(now.time)} / ${clock(now.duration)}` : ''}${now.state === 'paused' ? '  ·  ⏸' : ''}`;
    osd.hidden = false;
    osdTimer = setTimeout(() => { osd.hidden = true; }, 3500);
  }
  const osdTick = () => { if (!osd.hidden) osdShow(); };

  function command(message) {
    const v = video();
    switch (message.t) {
      case 'load': play(message); break;
      case 'play': v?.play().catch(() => {}); break;
      case 'pause': v?.pause(); break;
      case 'seek': if (v && Number.isFinite(message.at)) v.currentTime = Math.max(0, message.at); break;
      case 'volume': if (v && Number.isFinite(message.delta)) { v.muted = false; v.volume = Math.min(1, Math.max(0, v.volume + message.delta / 100)); } break;
      case 'mute': if (v) v.muted = !v.muted; break;
      case 'stop': if (player) { stopPlayback(); } receiver.report({ state: 'idle' }); break;
      case 'hello': push(true); break;
      default: break;
    }
  }

  // Controle remoto: OK toca/pausa; esquerda e direita voltam e avançam 10 s.
  const onKey = (event) => {
    if (!player || !video()) return;
    const v = video();
    const move = { ArrowRight: SEEK_STEP, MediaFastForward: SEEK_STEP, ArrowLeft: -SEEK_STEP, MediaRewind: -SEEK_STEP }[event.key];
    if (move) v.currentTime = Math.max(0, v.currentTime + move);
    else if (['Enter', ' ', 'MediaPlayPause', 'MediaPlay', 'MediaPause'].includes(event.key)) { if (v.paused) v.play().catch(() => {}); else v.pause(); }
    else return;
    event.preventDefault();
    osdShow();
  };
  addEventListener('keydown', onKey);

  active = {
    back() {
      if (!player) return false;
      stopPlayback();
      receiver.report({ state: 'idle' });
      return true;
    },
  };

  bridge.setReceiver(true);
  draw();
  receiver.start();
  document.getElementById('receiver-new')?.focus();
}
