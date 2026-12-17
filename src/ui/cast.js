// Transmitir para a TV: escolha do aparelho e controles. O vídeo some do celular e passa a tocar na TV.
import { h, toast, icon } from './dom.js';
import { bridge } from './native.js';
import { t } from '../core/i18n.js';
import { CastSession, DlnaSession, guessMime } from '../core/cast.js';
import { pickDevice, tvLink } from './tvlink.js';
import { remoteSession } from './remote.js';

const clock = (seconds) => {
  const total = Math.max(0, Math.floor(seconds || 0));
  const part = (n) => String(n).padStart(2, '0');
  return total >= 3600 ? `${Math.floor(total / 3600)}:${part(Math.floor(total / 60) % 60)}:${part(total % 60)}` : `${Math.floor(total / 60)}:${part(total % 60)}`;
};

/**
 * Botão e controles da transmissão de um player. `target()` devolve o vídeo atual
 * ({ url, mime, title, at }) ou null quando a fonte não pode ser transmitida;
 * `remoteTarget()` é o link para uma TV com o Equinox (serve também para players de terceiros);
 * `local` pausa a reprodução no celular e retoma de onde a TV parou.
 */
export function createCast({ target, remoteTarget = () => null, pauseLocal, resumeLocal, onChange }) {
  if (!bridge.cast) return null;
  let session = null;
  let deviceName = '';
  let tick = 0;

  const button = h('button', { class: 'btn ghost', type: 'button', hidden: true, 'aria-label': t('Cast to TV'), onclick: () => start() }, icon('tv'), t('Cast'));
  const hint = h('p', { class: 'muted cast-hint', hidden: true }, t('This player cannot be cast from here. Open it at the source and use that service’s own app.'));
  const label = h('strong', { role: 'status' });
  const position = h('span', { class: 'muted' });
  const toggle = h('button', { class: 'btn', type: 'button', 'aria-label': t('Play or pause'), onclick: () => (session?.state === 'playing' ? session.pause() : session?.play()) }, icon('pause'));
  const back = h('button', { class: 'btn', type: 'button', 'aria-label': t('Back 10 seconds'), onclick: () => session?.seek(session.position() - 10) }, icon('rewind'), h('span', {}, '10'));
  const ahead = h('button', { class: 'btn', type: 'button', 'aria-label': t('Forward 10 seconds'), onclick: () => session?.seek(session.position() + 10) }, h('span', {}, '10'), icon('forward'));
  const stopButton = h('button', { class: 'btn ghost', type: 'button', onclick: () => session?.stop() }, t('Stop casting'));
  // Volume da TV: só símbolos. Falha (TV sem controle de volume) vira um aviso.
  const loud = (label, name, act) => h('button', { class: 'btn', type: 'button', 'aria-label': label, title: label,
    onclick: () => { Promise.resolve(session && act(session)).then((ok) => { if (ok === false) toast(t('This TV does not allow volume control from here.')); }, () => {}); } }, icon(name));
  const volume = h('div', { class: 'cast-volume' },
    loud(t('Mute'), 'mute', (s) => s.mute?.()),
    loud(t('Volume down'), 'volume-down', (s) => s.volume?.(-5)),
    loud(t('Volume up'), 'volume-up', (s) => s.volume?.(5)));
  const bar = h('div', { class: 'cast-bar', hidden: true }, label, h('div', { class: 'cast-controls' }, back, toggle, ahead), position, h('div', { class: 'cast-end' }, stopButton, volume));

  function refresh() {
    // Uma TV com o Equinox abre o link por conta própria: toca até o que o celular não consegue transmitir.
    const ok = tvLink.device()?.kind === 'remote' ? Boolean(remoteTarget() || target()) : Boolean(target());
    button.hidden = !ok || Boolean(session);
    hint.hidden = ok || Boolean(session);
  }

  function paint() {
    if (!session) return;
    toggle.replaceChildren(icon(session.state === 'playing' || session.state === 'buffering' ? 'pause' : 'play'));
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
    if (reason === 'stopped' && ended?.tvStopped) { toast(t('The TV stopped the video before the end. If it keeps happening, try another link or a smaller file.')); return; }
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
    if (device.kind === 'remote') {
      if (reason === 'remote:timeout') return t('The TV did not answer. Open Equinox on the TV (receiver mode) and check that both have internet.');
      if (reason.startsWith('remote:tv-error')) return t('The TV could not open this link. Try another source.');
      return t('The cast stopped: {reason}', { reason: t('connection lost') });
    }
    if (reason === 'wifi') return t('Connect the phone to the same Wi-Fi network as the TV to cast.');
    if (reason.startsWith('source')) return t('The phone could not open this video. Try another source.');
    // O motivo técnico vai entre parênteses: ajuda a entender uma TV que não funciona.
    const detail = reason ? ` (${reason.slice(0, 60)})` : '';
    return (device.kind === 'cast' ? t('Could not start the cast on this TV.') : t('The TV did not accept the video. Try another source.')) + detail;
  }

  /** Com a conexão com a TV ligada, vai direto para ela; sem conexão, pergunta qual TV. */
  function start() {
    if (session) return;
    const linked = tvLink.device();
    if (linked) begin(linked);
    else pickDevice((device) => {
      // Escolher a TV aqui também liga a conexão (botão do início): ela segue ligada quando a transmissão termina.
      tvLink.connect(device);
      begin(device);
    });
  }

  async function begin(device) {
    {
      const remote = device.kind === 'remote';
      const media = remote ? (remoteTarget() || target()) : target();
      if (!media) return;
      const next = remote ? remoteSession(device) : device.kind === 'cast' ? new CastSession(bridge.cast.transport) : new DlnaSession(bridge.cast.dlna(device.control));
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
        if (remote) {
          // A TV com o Equinox abre o link sozinha: nada passa pelo celular, só o endereço e os comandos.
          contacted = true;
          await next.start(media);
        } else {
          // A TV não abre a fonte: o celular a busca e a entrega em http na rede local (CORS, https, cabeçalhos).
          const host = device.kind === 'cast' ? device.host : new URL(device.control).hostname;
          const served = await bridge.cast.serve(media.url, guessMime(media.url, media.mime), host);
          if (session !== next) { bridge.cast.unserve(); return; }
          contacted = true;
          await next.start({ ...media, url: served.url, mime: served.mime, host: device.host, port: device.port });
        }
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
    }
  }

  // Desligar a conexão (e só isso) encerra a transmissão em andamento. O fim do vídeo nunca desliga a conexão.
  const unlisten = tvLink.onChange((device) => { if (!device && session) session.stop(); refresh(); });

  return {
    button,
    hint,
    bar,
    /** Chamado quando a fonte muda: só arquivos de vídeo podem ser transmitidos. */
    refresh,
    active: () => session,
    stop: () => session?.stop(),
    dispose: () => unlisten(),
  };
}
