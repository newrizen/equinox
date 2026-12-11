// Transmitir para a TV: escolha do aparelho e controles. O vídeo some do celular e passa a tocar na TV.
import { h, toast, icon } from './dom.js';
import { bridge } from './native.js';
import { t } from '../core/i18n.js';
import { CastSession, DlnaSession, guessMime } from '../core/cast.js';

const clock = (seconds) => {
  const total = Math.max(0, Math.floor(seconds || 0));
  const part = (n) => String(n).padStart(2, '0');
  return total >= 3600 ? `${Math.floor(total / 3600)}:${part(Math.floor(total / 60) % 60)}:${part(total % 60)}` : `${Math.floor(total / 60)}:${part(total % 60)}`;
};

/** Janela com os aparelhos achados. `choose(device)` é chamada com o escolhido. */
function pickDevice(choose) {
  const list = h('div', { class: 'cast-devices' });
  const status = h('p', { class: 'muted', role: 'status' }, t('Looking for TVs on your Wi-Fi…'));
  const previous = document.activeElement;
  let found = 0;
  const close = () => { stop(); sheet.remove(); previous?.focus?.(); };
  const stop = bridge.cast.scan((device) => {
    if (list.querySelector(`[data-key="${CSS.escape(device.key)}"]`)) return;
    found++;
    const kind = device.kind === 'cast' ? 'Chromecast' : 'DLNA';
    list.append(h('button', { class: 'file', 'data-key': device.key, onclick: () => { close(); choose(device); } },
      h('strong', null, device.name), h('small', { class: 'muted' }, ` · ${kind}`)));
  }, () => {
    status.textContent = found ? '' : t('No TV found. The phone and the TV must be on the same Wi-Fi network.');
  });
  const sheet = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Cast to TV') },
    h('div', { class: 'sheet-body' }, h('h2', null, t('Cast to TV')), status, list,
      h('button', { class: 'btn wide', onclick: close }, t('Cancel'))));
  sheet.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  document.body.append(sheet);
  sheet.querySelector('button').focus();
}

/**
 * Botão e controles da transmissão de um player. `target()` devolve o vídeo atual
 * ({ url, mime, title, at }) ou null quando a fonte não pode ser transmitida;
 * `local` pausa a reprodução no celular e retoma de onde a TV parou.
 */
export function createCast({ target, pauseLocal, resumeLocal, onChange }) {
  if (!bridge.cast) return null;
  let session = null;
  let deviceName = '';
  let tick = 0;

  const button = h('button', { class: 'btn ghost', type: 'button', hidden: true, 'aria-label': t('Cast to TV'), onclick: () => start() }, icon('tv'), t('Cast'));
  const hint = h('p', { class: 'muted cast-hint', hidden: true }, t('This player cannot be cast from here. Open it at the source and use that service’s own app.'));
  const label = h('strong', { role: 'status' });
  const position = h('span', { class: 'muted' });
  const toggle = h('button', { class: 'btn', type: 'button', 'aria-label': t('Play or pause'), onclick: () => (session?.state === 'playing' ? session.pause() : session?.play()) }, '⏸');
  const back = h('button', { class: 'btn', type: 'button', 'aria-label': t('Back 10 seconds'), onclick: () => session?.seek(session.position() - 10) }, '⏪ 10');
  const ahead = h('button', { class: 'btn', type: 'button', 'aria-label': t('Forward 10 seconds'), onclick: () => session?.seek(session.position() + 10) }, '10 ⏩');
  const stopButton = h('button', { class: 'btn ghost', type: 'button', onclick: () => session?.stop() }, t('Stop casting'));
  const bar = h('div', { class: 'cast-bar', hidden: true }, label, h('div', { class: 'cast-controls' }, back, toggle, ahead), position, stopButton);

  function refresh() {
    const ok = Boolean(target());
    button.hidden = !ok || Boolean(session);
    hint.hidden = ok || Boolean(session);
  }

  function paint() {
    if (!session) return;
    toggle.textContent = session.state === 'playing' || session.state === 'buffering' ? '⏸' : '▶';
    position.textContent = session.duration ? `${clock(session.position())} / ${clock(session.duration)}` : clock(session.position());
  }

  function finish(reason) {
    clearInterval(tick);
    const ended = session;
    session = null;
    bar.hidden = true;
    onChange?.(null);
    refresh();
    bridge.cast.unserve();
    resumeLocal(ended ? ended.position() : 0);
    if (reason === 'stopped' || reason === 'ended') return;
    toast(t('The cast stopped: {reason}', { reason: reason === 'timeout' ? t('the TV stopped responding') : t('connection lost') }));
  }

  /** Desfaz uma transmissão que não chegou a começar e avisa por quê; o vídeo volta de onde estava no celular. */
  function abort(at, text) {
    clearInterval(tick);
    session = null;
    bar.hidden = true;
    onChange?.(null);
    refresh();
    bridge.cast.unserve();
    resumeLocal(at);
    toast(text);
  }

  function failure(error, device) {
    const reason = String(error?.message || '');
    if (reason === 'wifi') return t('Connect the phone to the same Wi-Fi network as the TV to cast.');
    if (reason.startsWith('source')) return t('The phone could not open this video. Try another source.');
    return device.kind === 'cast' ? t('Could not start the cast on this TV.') : t('The TV did not accept the video. Try another source.');
  }

  async function start() {
    if (session) return;
    pickDevice(async (device) => {
      const media = target();
      if (!media) return;
      const next = device.kind === 'cast' ? new CastSession(bridge.cast.transport) : new DlnaSession(bridge.cast.dlna(device.control));
      session = next;
      deviceName = device.name;
      label.textContent = t('Connecting to {name}…', { name: deviceName });
      bar.hidden = false;
      onChange?.(deviceName);
      refresh();
      pauseLocal();
      next.onStatus = paint;
      next.onClose = (reason) => { if (session === next) finish(reason); };
      let contacted = false;
      try {
        // A TV não abre a fonte: o celular a busca e a entrega em http na rede local (CORS, https, cabeçalhos).
        const host = device.kind === 'cast' ? device.host : new URL(device.control).hostname;
        const served = await bridge.cast.serve(media.url, guessMime(media.url, media.mime), host);
        if (session !== next) { bridge.cast.unserve(); return; }
        contacted = true;
        await next.start({ ...media, url: served.url, mime: served.mime, host: device.host, port: device.port });
      } catch (error) {
        if (session !== next) return;
        next.onClose = () => {};
        if (contacted) next.stop();
        abort(media.at, failure(error, device));
        return;
      }
      if (session !== next) return;
      label.textContent = t('Casting to {name}', { name: deviceName });
      paint();
      tick = setInterval(paint, 1000);
    });
  }

  return {
    button,
    hint,
    bar,
    /** Chamado quando a fonte muda: só arquivos de vídeo podem ser transmitidos. */
    refresh,
    active: () => session,
    stop: () => session?.stop(),
  };
}
