// A conexão com a TV: a pessoa liga uma vez (botão do início) e ela fica ligada até ser desligada.
// Terminar um vídeo, parar a transmissão ou a TV perder o vídeo NÃO desliga a conexão; só o botão desliga.
import { h, toast, icon } from './dom.js';
import { bridge } from './native.js';
import { t } from '../core/i18n.js';
import { remoteTvs, forgetTv, tvDevice, pairDialog } from './remote.js';

const KEY = 'equinox:tvLink';
const listeners = new Set();

function loadDevice() {
  try {
    const device = JSON.parse(localStorage.getItem(KEY) || 'null');
    return device && typeof device.name === 'string' && (device.kind === 'cast' || device.kind === 'dlna' || (device.kind === 'remote' && /^[0-9a-f]{64}$/.test(device.pubkey || ''))) ? device : null;
  } catch { return null; }
}

let linked = loadDevice();

export const tvLink = {
  /** O aparelho conectado, ou null. */
  device: () => linked,
  connect(device) {
    linked = device;
    try { localStorage.setItem(KEY, JSON.stringify(device)); } catch { /* sem armazenamento: vale só nesta sessão */ }
    listeners.forEach((fn) => fn(linked));
  },
  disconnect() {
    linked = null;
    try { localStorage.removeItem(KEY); } catch { /* idem */ }
    listeners.forEach((fn) => fn(linked));
  },
  /** Avisa quando liga ou desliga. Devolve a função que cancela o aviso. */
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};

/** Janela com os aparelhos achados. `choose(device)` é chamada com o escolhido. */
export function pickDevice(choose) {
  const list = h('div', { class: 'cast-devices' });
  const status = h('p', { class: 'muted', role: 'status' }, t('Looking for TVs on your Wi-Fi…'));
  const previous = document.activeElement;
  let found = 0;
  const close = () => { stop(); sheet.remove(); previous?.focus?.(); };
  // TVs com o Equinox pareadas por código: aparecem na hora, mesmo fora da rede da casa.
  const remoteRow = (tv) => {
    const device = tvDevice(tv);
    const row = h('div', { class: 'follow-row' },
      h('button', { class: 'file grow', 'data-key': device.key, onclick: () => { close(); choose(device); } },
        h('strong', null, device.name), h('small', { class: 'muted' }, ` · ${t('Equinox TV')}`)),
      h('button', { type: 'button', class: 'btn ghost', 'aria-label': t('Forget this TV'), title: t('Forget this TV'),
        onclick: () => { forgetTv(tv.pubkey); row.remove(); } }, icon('close')));
    return row;
  };
  list.append(...remoteTvs().map(remoteRow));
  const hasRemote = list.childElementCount > 0;
  const stop = bridge.cast.scan((device) => {
    if (list.querySelector(`[data-key="${CSS.escape(device.key)}"]`)) return;
    found++;
    const kind = device.kind === 'cast' ? 'Chromecast' : 'DLNA';
    list.append(h('button', { class: 'file', 'data-key': device.key, onclick: () => { close(); choose(device); } },
      h('strong', null, device.name), h('small', { class: 'muted' }, ` · ${kind}`)));
  }, () => {
    status.textContent = found || hasRemote ? '' : t('No TV found. The phone and the TV must be on the same Wi-Fi network.');
  });
  const pair = h('button', { class: 'btn wide', onclick: () => { close(); pairDialog(choose); } }, t('Pair with a code'));
  const sheet = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Cast to TV') },
    h('div', { class: 'sheet-body' }, h('h2', null, t('Cast to TV')), status, list, pair,
      h('button', { class: 'btn wide', onclick: close }, t('Cancel'))));
  sheet.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  document.body.append(sheet);
  sheet.querySelector('button').focus();
}

/** Pergunta se a pessoa quer desligar a conexão (um toque sem querer não a derruba). */
function askDisconnect(device) {
  const previous = document.activeElement;
  const close = () => { backdrop.remove(); previous?.focus?.(); };
  const off = h('button', { type: 'button', class: 'btn primary', onclick: () => { close(); tvLink.disconnect(); toast(t('TV connection turned off.')); } }, t('Turn off connection'));
  const keep = h('button', { type: 'button', class: 'btn', onclick: close }, t('Close'));
  const backdrop = h('div', { class: 'modal-backdrop', onclick: (e) => { if (e.target === backdrop) close(); }, onkeydown: (e) => { if (e.key === 'Escape') close(); } },
    h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'tv-title' },
      h('h2', { id: 'tv-title' }, t('TV connection')),
      h('p', null, t('Connected to {name}. Videos you cast go straight to it, and the connection stays on when a video ends.', { name: device.name })),
      h('div', { class: 'actions even' }, off, keep)));
  document.body.append(backdrop);
  keep.focus();
}

/** O botão do início: apagado = desconectado; aceso = conectado. Sem suporte a transmissão (navegador), não aparece. */
export function tvButton() {
  if (!bridge.cast) return null;
  const button = h('button', { type: 'button', class: 'icon tv-link', onclick: () => {
    const device = tvLink.device();
    if (device) askDisconnect(device);
    else pickDevice((chosen) => { tvLink.connect(chosen); toast(t('Connected to {name}.', { name: chosen.name })); });
  } }, icon('cast'));
  const paint = () => {
    const device = tvLink.device();
    button.classList.toggle('on', Boolean(device));
    button.setAttribute('aria-pressed', String(Boolean(device)));
    const label = device ? t('Connected to {name}. Tap to turn off.', { name: device.name }) : t('Connect to a TV');
    button.setAttribute('aria-label', label);
    button.title = label;
  };
  paint();
  // O botão é refeito a cada redesenho do início; o aviso se cancela sozinho quando ele sai da página.
  const off = tvLink.onChange(() => { if (button.isConnected) paint(); else off(); });
  return button;
}
