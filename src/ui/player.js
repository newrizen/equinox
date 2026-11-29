import Hls from 'hls.js';
import { h } from './dom.js';
import { bridge } from './native.js';
import { load, save } from './store.js';
import { SOURCE_LABELS, pickArchiveFiles } from '../core/sources.js';
import { t } from '../core/i18n.js';

/**
 * Cria o reprodutor de um item. Devolve { element, destroy }.
 * Nada é desenhado por cima dos players incorporados (exigência do YouTube).
 */
export function createPlayer(item, itemKey) {
  const stage = h('div', { class: 'stage' });
  const message = h('p', { class: 'player-msg', role: 'status' });
  const picker = h('div', { class: 'chips' });
  const files = h('div', { class: 'files' });
  const external = h('button', { class: 'btn ghost' }, t('Open at the original source'));
  const pickerLabel = item.sources.length > 1 ? h('p', { class: 'muted picker-label' }, t('Choose the video source:')) : null;
  const element = h('div', { class: 'player' }, stage, message, pickerLabel, picker, files, external);
  let hls = null;
  let video = null;
  let generation = 0;

  function clear() {
    generation++;
    saveProgress();
    hls?.destroy();
    hls = null;
    if (video) { video.pause(); video.removeAttribute('src'); video.load(); video = null; }
    stage.replaceChildren();
    message.textContent = '';
  }

  function saveProgress() {
    if (!video || !video.dataset.progressKey || !(video.duration > 60) || !video.currentTime) return;
    const progress = load('progress', {});
    const done = video.currentTime / video.duration > 0.94;
    if (done) delete progress[video.dataset.progressKey];
    else progress[video.dataset.progressKey] = Math.floor(video.currentTime);
    save('progress', progress);
  }

  function iframe(src) {
    stage.replaceChildren(h('iframe', {
      src,
      title: item.title,
      sandbox: 'allow-scripts allow-same-origin allow-presentation',
      allow: 'autoplay; encrypted-media; fullscreen; picture-in-picture',
      allowfullscreen: true,
      referrerpolicy: 'strict-origin-when-cross-origin',
    }));
  }

  function direct(urls, mime, progressKey) {
    clear();
    const mine = generation;
    let index = 0;
    video = h('video', { controls: true, playsinline: true, preload: 'metadata', poster: item.image || null });
    video.dataset.progressKey = progressKey;
    const current = video;
    const attach = () => {
      const url = urls[index];
      hls?.destroy();
      hls = null;
      if (/mpegurl/i.test(mime) && Hls.isSupported()) {
        hls = new Hls();
        hls.on(Hls.Events.ERROR, (_, data) => { if (data.fatal) failed(); });
        hls.loadSource(url);
        hls.attachMedia(current);
      } else current.src = url;
    };
    const failed = () => {
      if (mine !== generation) return;
      if (++index < urls.length) { message.textContent = t('Trying a mirror…'); attach(); return; }
      message.textContent = t('Could not play this file. The link may be offline or the device does not support the format. Try another source.');
    };
    current.addEventListener('error', failed);
    current.addEventListener('playing', () => { message.textContent = ''; });
    current.addEventListener('loadedmetadata', () => {
      const at = load('progress', {})[progressKey];
      if (at && at < current.duration - 10) current.currentTime = at;
    });
    let last = 0;
    current.addEventListener('timeupdate', () => {
      if (Math.abs(current.currentTime - last) > 5) { last = current.currentTime; saveProgress(); }
    });
    current.addEventListener('pause', saveProgress);
    stage.replaceChildren(current);
    attach();
  }

  async function archive(source) {
    const mine = generation;
    message.textContent = t('Checking the Internet Archive…');
    try {
      const response = await fetch(`https://archive.org/metadata/${source.id}`);
      if (!response.ok) throw new Error();
      const list = pickArchiveFiles(source.id, await response.json());
      if (mine !== generation) return;
      if (!list.length) { message.textContent = ''; iframe(source.embed); return; }
      const play = (i) => {
        direct([list[i].src], list[i].mime, `${itemKey}#${list[i].label}`);
        files.querySelectorAll('button').forEach((b, n) => b.setAttribute('aria-pressed', String(n === i)));
      };
      files.replaceChildren(...(list.length > 1
        ? [h('h3', null, t('Files ({count})', { count: list.length })), ...list.map((f, i) => h('button', { class: 'file', onclick: () => play(i) }, f.label))]
        : []));
      play(0);
    } catch {
      if (mine !== generation) return;
      message.textContent = t('API unavailable. Using the Internet Archive player.');
      iframe(source.embed);
    }
  }

  function select(index) {
    const source = item.sources[index];
    clear();
    files.replaceChildren();
    // O autor pode apontar uma página diferente do vídeo que está tocando.
    external.onclick = () => bridge.openExternal(item.originUrl || source.url);
    picker.querySelectorAll('button').forEach((b, n) => b.setAttribute('aria-pressed', String(n === index)));
    if (source.player === 'iframe') iframe(source.embed);
    else if (source.player === 'archive') archive(source);
    else direct([source.src, ...(source.fallbacks || [])], source.mime, itemKey);
  }

  // Duas fontes do mesmo serviço são numeradas para dar para distinguir.
  const total = (type) => item.sources.filter((s) => s.type === type).length;
  picker.append(...item.sources.map((s, i) => {
    const number = total(s.type) > 1 ? ` ${item.sources.slice(0, i + 1).filter((o) => o.type === s.type).length}` : '';
    return h('button', { class: 'chip', onclick: () => select(i) }, `${SOURCE_LABELS[s.type]}${number}${s.dim ? ` (${s.dim})` : ''}`);
  }));
  select(0);
  return { element, destroy: clear, pause: () => { saveProgress(); video?.pause(); } };
}
