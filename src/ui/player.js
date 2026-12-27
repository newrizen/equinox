import Hls from 'hls.js';
import { h } from './dom.js';
import { bridge } from './native.js';
import { load, save } from './store.js';
import { SOURCE_LABELS, pickArchiveFiles, archiveSubtitlesFor } from '../core/sources.js';
import { srtToVtt } from '../core/subtitles.js';
import { resolveRumble } from '../core/rumble.js';
import { loadPlaylist } from '../core/youtube-playlist.js';
import { resolvePeerTube } from '../core/peertube-video.js';
import { loadPeerTubePlaylist } from '../core/peertube-playlist.js';
import { t } from '../core/i18n.js';

/**
 * Cria o reprodutor de um item. Devolve { stage, panel, destroy, pause, mode }.
 * `stage` (o vídeo) é guardado pelo dock, que o mantém vivo ao navegar; `panel`
 * (mensagens e escolha de fonte) fica na tela do item.
 * Nada é desenhado por cima dos players incorporados (exigência do YouTube).
 *
 * `onMode` recebe "none", "video" (arquivo tocando), "video-paused" (arquivo parado) ou "embed" (player de terceiros).
 */
export function createPlayer(item, itemKey, { onMode } = {}) {
  const stage = h('div', { class: 'stage' });
  const message = h('p', { class: 'player-msg', role: 'status' });
  const picker = h('div', { class: 'chips' });
  const files = h('div', { class: 'files' });
  const external = h('button', { class: 'btn ghost' }, t('Open at the Source'));
  const official = item.officialUrl ? h('button', { class: 'btn ghost', onclick: () => bridge.openExternal(item.officialUrl) }, t('Official Link')) : null;
  const pickerLabel = item.sources.length > 1 ? h('p', { class: 'muted picker-label' }, t('Choose the video source:')) : null;
  // A lista de arquivos (Internet Archive) não fica aqui: a tela do item a põe no mesmo lugar da lista de episódios.
  const element = h('div', { class: 'player' }, message, pickerLabel, picker, h('div', { class: 'actions' }, external, official));
  let hls = null;
  let video = null;
  let generation = 0;
  let mode = 'none';
  let castSource = null;
  let currentSource = null;
  let sourceIndex = 0;
  let sourceListener = null;
  let blobs = []; // legendas convertidas em blob:, liberadas quando o vídeo sai
  let parked = null; // iframe retirado enquanto a TV toca (volta, do começo, quando a transmissão termina)

  function report() {
    const next = video ? (!video.paused && !video.ended ? 'video' : 'video-paused') : (stage.querySelector('iframe') ? 'embed' : 'none');
    if (next === mode) return;
    mode = next;
    onMode?.(mode);
  }

  function clear() {
    generation++;
    saveProgress();
    hls?.destroy();
    hls = null;
    castSource = null;
    for (const url of blobs) URL.revokeObjectURL(url);
    blobs = [];
    if (video) { video.pause(); video.removeAttribute('src'); video.load(); video = null; }
    stage.replaceChildren();
    message.textContent = '';
    report();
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
    report();
  }

  /** Põe as legendas no vídeo (menu CC do player). Baixa o texto e entrega como WebVTT local; se falhar, segue sem legenda. */
  async function addSubtitles(current, mine, subtitles) {
    for (const sub of subtitles || []) {
      try {
        const response = await fetch(sub.src);
        if (!response.ok) continue;
        const text = await response.text();
        if (mine !== generation || current !== video) return;
        const vtt = sub.ext === 'vtt' ? text : srtToVtt(text);
        const url = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
        blobs.push(url);
        current.append(h('track', { kind: 'subtitles', src: url, srclang: sub.lang || 'und', label: sub.label || t('Subtitles') }));
      } catch { /* sem legenda */ }
    }
  }

  function direct(urls, mime, progressKey, subtitles) {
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
    for (const name of ['play', 'playing', 'pause', 'ended', 'emptied']) current.addEventListener(name, report);
    stage.replaceChildren(current);
    castSource = { url: () => urls[index], mime };
    attach();
    report();
    addSubtitles(current, mine, subtitles);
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
        direct([list[i].src], list[i].mime, `${itemKey}#${list[i].label}`, list[i].subtitles);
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

  /** Página do Rumble: descobre o código do player incorporado e abre. */
  async function rumble(source) {
    const mine = generation;
    message.textContent = t('Checking Rumble…');
    const id = await resolveRumble(source.url, (address) => bridge.fetchText(address));
    if (mine !== generation) return;
    if (!id) { message.textContent = t('Could not open this Rumble video here. Use "Open at the Source", or paste the embed link (rumble.com/embed/…).'); return; }
    message.textContent = '';
    iframe(`https://rumble.com/embed/${id}/`);
  }

  /** Vídeo do PeerTube: toca no player do Equinox, pelos arquivos que a instância oferece; se não der, no player incorporado. */
  async function peertubeVideo(host, id, embed, key) {
    const mine = generation;
    message.textContent = t('Checking the link…');
    const found = await resolvePeerTube(host, id, { get: async (url) => { const r = await fetch(url); if (!r.ok) throw new Error('fetch'); return r.text(); } });
    if (mine !== generation) return;
    message.textContent = '';
    if (!found) { iframe(embed); return; }
    direct(found.urls, found.mime, key, found.subtitles);
  }

  /** Playlist (YouTube ou PeerTube): lista os vídeos, como os arquivos do Internet Archive, e toca o escolhido no player do site. */
  async function videoList(source, load, show) {
    const mine = generation;
    message.textContent = t('Checking the playlist…');
    const { videos, partial } = await load();
    if (mine !== generation) return;
    message.textContent = '';
    if (!videos.length) { iframe(source.embed); return; }
    const play = (i) => {
      show(videos[i]);
      files.querySelectorAll('button').forEach((b, n) => b.setAttribute('aria-pressed', String(n === i)));
    };
    const label = (v, i) => `${i + 1}. ${v.title}${v.length ? ` (${v.length})` : ''}`;
    files.replaceChildren(h('h3', null, t('Videos ({count})', { count: videos.length })),
      ...(partial ? [h('p', { class: 'muted' }, t('Only the most recent videos of this playlist could be listed.'))] : []),
      ...videos.map((v, i) => h('button', { class: 'file', onclick: () => play(i) }, label(v, i))));
    const start = videos.findIndex((v) => v.id === source.id);
    play(start >= 0 ? start : 0);
  }

  const youtubeList = (source) => videoList(source,
    () => loadPlaylist(source.playlist, { post: (url, body) => bridge.postText(url, body), get: (url) => bridge.fetchText(url) }),
    (v) => iframe(`https://www.youtube.com/embed/${v.id}?list=${source.playlist}&playsinline=1&rel=0`));

  const peertubeList = (source) => videoList(source,
    () => loadPeerTubePlaylist(source.host, source.playlist, { get: async (url) => { const r = await fetch(url); if (!r.ok) throw new Error('fetch'); return r.text(); } }),
    (v) => peertubeVideo(source.host, v.id, `https://${source.host}/videos/embed/${v.id}`, `${itemKey}:${v.id}`));

  function select(index) {
    const source = item.sources[index];
    clear();
    parked = null;
    sourceIndex = index;
    sourceListener?.(index);
    currentSource = source;
    files.replaceChildren();
    // O autor pode apontar uma página diferente do vídeo que está tocando.
    external.onclick = () => bridge.openExternal(item.originUrl || source.url);
    picker.querySelectorAll('button').forEach((b, n) => b.setAttribute('aria-pressed', String(n === index)));
    if (source.player === 'iframe' && source.type === 'peertube') peertubeVideo(new URL(source.url).host, source.id, source.embed, itemKey);
    else if (source.player === 'iframe') iframe(source.embed);
    else if (source.player === 'archive') archive(source);
    else if (source.player === 'rumble') rumble(source);
    else if (source.player === 'ytlist') youtubeList(source);
    else if (source.player === 'ptlist') peertubeList(source);
    else {
      direct([source.src, ...(source.fallbacks || [])], source.mime, itemKey);
      if (source.type === 'archive' && source.id) archiveSubs(source);
    }
  }

  /** Link direto do Internet Archive: procura legendas do mesmo arquivo no item. */
  async function archiveSubs(source) {
    const mine = generation;
    const current = video;
    try {
      const response = await fetch(`https://archive.org/metadata/${source.id}`);
      if (!response.ok) return;
      const name = decodeURIComponent(new URL(source.src).pathname.split(`/${source.id}/`).slice(1).join(`/${source.id}/`));
      if (mine === generation) addSubtitles(current, mine, archiveSubtitlesFor(source.id, await response.json(), name));
    } catch { /* sem legenda */ }
  }

  // Duas fontes do mesmo serviço são numeradas para dar para distinguir.
  const total = (type) => item.sources.filter((s) => s.type === type).length;
  picker.append(...item.sources.map((s, i) => {
    const number = total(s.type) > 1 ? ` ${item.sources.slice(0, i + 1).filter((o) => o.type === s.type).length}` : '';
    return h('button', { class: 'chip', onclick: () => select(i) }, `${SOURCE_LABELS[s.type]}${number}${s.dim ? ` (${s.dim})` : ''}`);
  }));
  select(0);
  return {
    stage,
    panel: element,
    /** Lista de arquivos do Internet Archive (vazia quando a fonte não tem). */
    files,
    /** Qual botão de fonte está selecionado, e aviso de quando a pessoa troca. */
    sourceIndex: () => sourceIndex,
    onSource: (listener) => { sourceListener = listener; },
    destroy: clear,
    pause: () => { saveProgress(); video?.pause(); },
    mode: () => mode,
    kind: () => (video ? 'video' : stage.querySelector('iframe') ? 'embed' : 'none'),
    /** O arquivo atual, se puder ser transmitido para a TV (players de terceiros não podem). */
    castTarget: () => (castSource ? { url: castSource.url(), mime: castSource.mime, title: item.title, at: video?.currentTime || 0 } : null),
    /** O que mandar a uma TV com o Equinox: o link (do arquivo que toca, ou da fonte), para ela abrir por conta própria. */
    remoteTarget() {
      if (castSource) return { url: castSource.url(), mime: castSource.mime || '', title: item.title, at: video?.currentTime || 0 };
      return currentSource?.url ? { url: currentSource.url, mime: '', title: item.title, at: 0 } : null;
    },
    /** Silencia o que toca aqui enquanto a TV toca: pausa o arquivo e desliga o player de terceiros (que não tem pausa). */
    suspend() {
      saveProgress();
      video?.pause();
      const frame = stage.querySelector('iframe');
      if (frame) { parked = frame; frame.remove(); report(); }
    },
    resume(at) {
      const frame = stage.querySelector('iframe');
      if (!frame && parked) { stage.replaceChildren(parked); parked = null; report(); }
      if (video && at > 0) video.currentTime = at;
    },
    video: () => video,
    seek: (at) => { if (video && at > 0) video.currentTime = at; },
    toggle: () => { if (video) { if (video.paused) video.play().catch(() => {}); else video.pause(); } },
  };
}
