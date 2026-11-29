// Painel de envio de arquivos: escolha do servidor, confirmação, progresso e links recentes.
import { h, toast } from './dom.js';
import { load, save } from './store.js';
import { bridge } from './native.js';
import { t } from '../core/i18n.js';
import { MEDIA_SERVERS, findServer, normalizeServer, fileMime, formatSize, uploadMedia, xhrSend, UPLOAD_STAGES } from '../core/media.js';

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

const recentKey = (pubkey) => `uploads:${pubkey}`;

/**
 * O elemento é criado uma vez por tela e reaproveitado nos redesenhos, para o envio não se perder.
 * `targets`: [{ kind: "video"|"image", label, done(result) -> boolean }]; done devolve false
 * quando a tela já foi fechada (o link continua em "Envios recentes").
 */
export function createUploadPanel({ targets, signer, copy }) {
  const owner = signer; // a conta que começou o envio é a que assina
  let controller = null;

  const note = h('p', { class: 'muted' });
  const custom = h('input', { type: 'url', autocapitalize: 'off', placeholder: 'https://…', 'aria-label': t('Server address'), value: load('mediaCustom', '') });
  custom.addEventListener('input', () => save('mediaCustom', custom.value.trim()));
  const select = h('select', { 'aria-label': t('Media server') }, MEDIA_SERVERS.map((s) => h('option', { value: s.id }, s.id === 'custom' ? t(s.name) : s.name)));
  select.value = findServer(load('mediaServer', 'libermedia')).id;
  const status = h('div', { class: 'upload-status', role: 'status' });
  const recent = h('div', { class: 'recent-uploads' });

  const describe = () => {
    const server = findServer(select.value);
    note.textContent = t(server.note);
    custom.hidden = server.id !== 'custom';
  };
  select.addEventListener('change', () => { save('mediaServer', select.value); status.replaceChildren(); describe(); });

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
    try {
      const ready = target.kind === 'image' ? await withoutMetadata(file, mime) : file;
      const result = await uploadMedia({
        file: ready, mime, server, signal,
        sign: (template) => owner.signEvent(template),
        send: xhrSend,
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
    } catch (error) {
      status.replaceChildren(h('p', { class: error.cancelled ? 'muted' : 'notice' }, error.message),
        error.unsupported && server.site ? h('p', { class: 'muted' }, t('Upload the file on the {name} website, copy its link and paste it in Equinox, or choose another server.', { name: server.name })) : '',
        !error.cancelled ? siteButton(server) || '' : '');
    } finally {
      controller = null;
      lock(false);
    }
  }

  /** Nada é enviado sem a pessoa confirmar o arquivo e o destino. */
  function confirm(target, file) {
    const chosen = findServer(select.value);
    const url = chosen.id === 'custom' ? normalizeServer(custom.value) : chosen.url;
    if (!url) { status.replaceChildren(h('p', { class: 'notice' }, t('Enter the https address of the media server.'))); return; }
    const server = { ...chosen, url };
    const mime = fileMime(file, target.kind);
    if (!mime) {
      status.replaceChildren(h('p', { class: 'notice' }, t(target.kind === 'image' ? 'Choose a JPG, PNG, GIF or WebP image.' : 'Choose a video file.')));
      return;
    }
    status.replaceChildren(
      h('p', { class: 'upload-file' }, `${file.name} · ${formatSize(file.size)} → ${new URL(url).hostname}`),
      h('p', { class: 'muted' }, t('The file becomes public: anyone with the link can see it. Only upload what you have the right to share.')),
      target.kind === 'video' ? h('p', { class: 'muted' }, t('Videos are sent unchanged and may contain metadata, such as the place where they were recorded.')) : '',
      target.kind === 'video' && !['video/mp4', 'video/webm'].includes(mime) ? h('p', { class: 'notice' }, t('This format may not play on every device. MP4 (H.264) and WebM are the safest choices.')) : '',
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn primary', onclick: () => start(target, file, mime, server) }, t('Send file')),
        h('button', { type: 'button', class: 'btn ghost', onclick: () => status.replaceChildren() }, t('Cancel'))));
  }

  const controls = targets.map((target) => {
    const input = h('input', { type: 'file', accept: target.kind === 'image' ? 'image/*' : 'video/*', hidden: true, 'data-upload': target.id });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.value = '';
      if (file) confirm(target, file);
    });
    const button = h('button', { type: 'button', class: 'btn', onclick: () => { bridge.allowFilePicker(); input.click(); } }, `⬆ ${target.label}`);
    buttons.push(button);
    return [button, input];
  });

  describe();
  drawRecent();
  return h('section', { class: 'upload-panel' },
    h('h3', null, t('Upload your own files')),
    h('label', null, t('Media server'), select), custom, note,
    h('div', { class: 'actions' }, controls), status, recent);
}
