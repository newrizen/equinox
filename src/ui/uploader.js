// Painel de envio de arquivos: escolha do servidor, confirmação, progresso e links recentes.
import { h, toast } from './dom.js';
import { load, save } from './store.js';
import { bridge } from './native.js';
import { t } from '../core/i18n.js';
import { MEDIA_SERVERS, findServer, normalizeServer, fileMime, formatSize, tooLarge, uploadMedia, discoverNip96, xhrSend, UPLOAD_STAGES } from '../core/media.js';

const KEEP = 10;
/**
 * Fotos JPEG são redesenhadas para sair sem metadados (como a localização do GPS).
 * O navegador já aplica a rotação gravada na foto ao desenhar.
 */
async function withoutMetadata(file, mime) {
  if (mime !== 'image/jpeg') return file;
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  bitmap.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, 0.92));
  if (!blob) throw new Error(t('Could not prepare the image.'));
  return new File([blob], file.name, { type: mime });
}

const send = (request) => (bridge.media ? bridge.media.send(request) : xhrSend(request));

/** Consulta do documento NIP-96 pelo mesmo caminho do envio. */
const discover = bridge.media
  ? async (url, { signal } = {}) => {
    const reply = await bridge.media.send({ method: 'GET', url, headers: {}, signal });
    return { ok: reply.status >= 200 && reply.status < 300, json: async () => JSON.parse(reply.text) };
  }
  : (...args) => fetch(...args);

/** O que foi pedido ao servidor e o que ele respondeu, para a pessoa copiar ao relatar um problema. */
function report(error, server, mime, copy) {
  const lines = [`Equinox ${__APP_VERSION__} · ${server.url} · ${mime}`, ...(error.log || []), error.message,
    error.technical || ''].filter(Boolean).join('\n');
  return h('details', { class: 'upload-report' }, h('summary', null, t('Technical details')),
    h('pre', null, lines),
    h('button', { type: 'button', class: 'chip', onclick: () => copy(lines, t('Details copied.')) }, t('Copy details')));
}

const recentKey = (pubkey) => `uploads:${pubkey}`;

/**
 * O elemento é criado uma vez por tela e reaproveitado nos redesenhos, para o envio não se perder.
 * `targets`: [{ kind: "video"|"image", label, done(result) -> boolean }]; done devolve false
 * quando a tela já foi fechada (o link continua em "Envios recentes").
 */
export function createUploadPanel({ targets, signer, copy, ownServers = async () => [] }) {
  const owner = signer; // a conta que começou o envio é a que assina
  let controller = null;

  const note = h('p', { class: 'muted' });
  const custom = h('input', { type: 'url', autocapitalize: 'off', placeholder: 'https://…', 'aria-label': t('Server address'), value: load('mediaCustom', '') });
  custom.addEventListener('input', () => save('mediaCustom', custom.value.trim()));
  const select = h('select', { 'aria-label': t('Media server') }, MEDIA_SERVERS.map((s) => h('option', { value: s.id }, s.id === 'custom' ? t(s.name) : s.name)));
  const saved = load('mediaServer', '');
  select.value = findServer(saved).id; // sem escolha anterior, o primeiro da lista
  // Servidores da lista da própria pessoa (kind 10063) entram como opções.
  const listed = new Map();
  let touched = false;
  const serverFor = (id) => listed.get(id) || findServer(id);
  const status = h('div', { class: 'upload-status', role: 'status' });
  const recent = h('div', { class: 'recent-uploads' });

  const describe = () => {
    const server = serverFor(select.value);
    note.textContent = t(server.note);
    note.className = server.warn ? 'notice' : 'muted';
    custom.hidden = server.id !== 'custom';
  };
  select.addEventListener('change', () => {
    touched = true;
    save('mediaServer', select.value);
    status.replaceChildren();
    describe();
  });

  const drawRecent = () => {
    const list = load(recentKey(owner.pubkey), []);
    recent.replaceChildren(...(list.length ? [h('details', null, h('summary', null, t('Recent uploads ({count})', { count: list.length })),
      list.map((entry) => h('div', { class: 'recent-row' }, h('span', null, entry.url),
        h('button', { type: 'button', class: 'chip', onclick: () => copy(entry.url, t('Link copied.')) }, t('Copy')))))] : []));
  };

  const buttons = [];
  const lock = (busy) => { [...buttons, select, custom].forEach((el) => { el.disabled = busy; }); };

  const siteButton = (server) => (server.site
    ? h('button', { type: 'button', class: 'btn ghost', onclick: () => bridge.openExternal(server.site) }, t('Open {name}', { name: server.name }))
    : null);

  async function start(target, file, mime, server) {
    controller = new AbortController();
    lock(true);
    const text = h('p', null, '');
    const bar = h('progress', { max: '1' });
    status.replaceChildren(text, bar, h('p', { class: 'muted' }, t('Keep Equinox open until the upload finishes.')),
      h('button', { type: 'button', class: 'btn ghost', onclick: () => controller?.abort() }, t('Cancel upload')));
    const { signal } = controller;
    const cleanImage = target.kind === 'image' && mime === 'image/jpeg';
    try {
      // No Android o arquivo fica do lado nativo; no navegador a página o lê.
      const ready = !bridge.media && cleanImage ? await withoutMetadata(file, mime) : file;
      const result = await uploadMedia({
        file: ready, mime, server, signal, send,
        fetcher: discover,
        ...(bridge.media ? { hasher: (onProgress, abort) => bridge.media.prepare(file, cleanImage, onProgress, abort) } : {}),
        sign: (template) => owner.signEvent(template),
        onStage: (stage, fraction) => {
          text.textContent = t(UPLOAD_STAGES[stage], { percent: Math.floor((fraction || 0) * 100) });
          if (fraction === undefined) bar.removeAttribute('value'); else bar.value = fraction;
        },
      });
      if (signal.aborted) return;
      save(recentKey(owner.pubkey), [{ url: result.url, name: file.name }, ...load(recentKey(owner.pubkey), []).filter((e) => e.url !== result.url)].slice(0, KEEP));
      drawRecent();
      status.replaceChildren(h('p', { class: 'ok-text' }, t('Upload finished.')));
      if (!target.done(result)) toast(t('Upload finished. The link is in "Recent uploads".'));
      bridge.media?.release(file);
    } catch (error) {
      const retry = !error.cancelled
        ? h('button', { type: 'button', class: 'btn', onclick: () => confirm(target, file) }, t('Try again'))
        : '';
      status.replaceChildren(h('p', { class: error.cancelled ? 'muted' : 'notice' }, error.message),
        error.unsupported && server.site ? h('p', { class: 'muted' }, t('Upload the file on the {name} website, copy its link and paste it in Equinox, or choose another server.', { name: server.name })) : '',
        retry, !error.cancelled ? siteButton(server) || '' : '',
        !error.cancelled ? report(error, server, mime, copy) : '');
    } finally {
      controller = null;
      lock(false);
    }
  }

  /** Nada é enviado sem a pessoa confirmar o arquivo e o destino. */
  function confirm(target, file) {
    const chosen = serverFor(select.value);
    const url = chosen.id === 'custom' ? normalizeServer(custom.value) : chosen.url;
    if (!url) { status.replaceChildren(h('p', { class: 'notice' }, t('Enter the https address of the media server.'))); return; }
    const server = { ...chosen, url };
    const mime = fileMime(file, target.kind);
    if (!mime) {
      status.replaceChildren(h('p', { class: 'notice' }, t(target.kind === 'image' ? 'Choose a JPG, PNG, GIF or WebP image.' : 'Choose a video file.')));
      return;
    }
    if (tooLarge(server, file.size)) {
      status.replaceChildren(h('p', { class: 'notice' }, tooLarge(server, file.size)));
      return;
    }
    status.replaceChildren(
      h('p', { class: 'upload-file' }, `${file.name}${file.size ? ` · ${formatSize(file.size)}` : ''} → ${new URL(url).hostname}`),
      h('p', { class: 'muted' }, t('The file becomes public: anyone with the link can see it. Only upload what you have the right to share.')),
      server.warn ? h('p', { class: 'notice' }, t(server.note)) : '',
      target.kind === 'video' ? h('p', { class: 'muted' }, t('Videos are sent unchanged and may contain metadata, such as the place where they were recorded.')) : '',
      target.kind === 'video' && !['video/mp4', 'video/webm'].includes(mime) ? h('p', { class: 'notice' }, t('This format may not play on every device. MP4 (H.264) and WebM are the safest choices.')) : '',
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn primary', onclick: () => start(target, file, mime, server) }, t('Send file')),
        h('button', { type: 'button', class: 'btn ghost', onclick: () => status.replaceChildren() }, t('Cancel'))));
  }

  /** Um arquivo novo substitui o anterior, cujo preparo é descartado. */
  let current = null;
  const choose = (target, file) => {
    if (bridge.media && current && current !== file) bridge.media.release(current);
    current = file;
    confirm(target, file);
  };

  const controls = targets.map((target) => {
    if (bridge.media) {
      const button = h('button', { type: 'button', class: 'btn', 'data-upload': target.id, onclick: async () => {
        if (controller) return;
        try {
          const file = await bridge.media.pick(target.kind);
          if (file && !controller) choose(target, file);
        } catch (error) { status.replaceChildren(h('p', { class: 'notice' }, error.message)); }
      } }, `⬆ ${target.label}`);
      buttons.push(button);
      return [button];
    }
    const input = h('input', { type: 'file', accept: target.kind === 'image' ? 'image/*' : 'video/*', hidden: true, 'data-upload': target.id });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.value = '';
      if (file) choose(target, file);
    });
    const button = h('button', { type: 'button', class: 'btn', onclick: () => input.click() }, `⬆ ${target.label}`);
    buttons.push(button);
    return [button, input];
  });

  ownServers().then((urls) => {
    const added = urls.filter((url) => !MEDIA_SERVERS.some((s) => s.url === url)).map((url) => {
      const id = `list:${url}`;
      listed.set(id, { id, name: new URL(url).hostname, url, protocol: 'blossom', note: 'From your Nostr media server list.' });
      return h('option', { value: id }, new URL(url).hostname);
    });
    select.options[0].after(...added); // o primeiro da lista do app continua no topo
    // Sem escolha anterior, vale o primeiro servidor da lista da pessoa (BUD-03).
    const first = urls.length ? (MEDIA_SERVERS.find((s) => s.url === urls[0])?.id || `list:${urls[0]}`) : '';
    const wanted = listed.has(saved) ? saved : (!saved ? first : '');
    if (wanted && !touched && !controller && !status.hasChildNodes()) {
      select.value = wanted;
      describe();
    }
  }).catch(() => { /* sem lista, valem os servidores do app */ });

  describe();
  drawRecent();
  return h('section', { class: 'upload-panel' },
    h('h3', null, t('Upload your own files')),
    h('label', null, t('Media server'), select), custom, note,
    h('div', { class: 'actions' }, controls), status, recent);
}
