// Reconhece e normaliza as fontes de vídeo aceitas pelo Equinox.
// Módulo puro (sem DOM), coberto por test/sources.test.mjs.

import { subtitleInfo } from './subtitles.js';

const VIDEO_EXT = /\.(mp4|m4v|webm|mov|ogv|mkv|m3u8)$/i;
const YT_LIST = /^(?:PL|UU|FL|OLAK5uy_)[A-Za-z0-9_-]{8,60}$/;
const YT_ID = /^[A-Za-z0-9_-]{11}$/;

export const SOURCE_LABELS = {
  youtube: 'YouTube',
  odysee: 'Odysee',
  vimeo: 'Vimeo',
  dailymotion: 'Dailymotion',
  okru: 'OK.ru',
  bitchute: 'BitChute',
  rumble: 'Rumble',
  peertube: 'PeerTube',
  archive: 'Internet Archive',
  pomf: 'Pomf',
  anondrop: 'AnonDrop',
  nostr: 'Nostr',
};

export function safeHttpsUrl(raw) {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  let url;
  try { url = new URL(raw.trim()); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  return url;
}

export function mimeFromPath(path) {
  const ext = (VIDEO_EXT.exec(path)?.[1] || '').toLowerCase();
  return {
    mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
    ogv: 'video/ogg', mkv: 'video/x-matroska', m3u8: 'application/x-mpegURL',
  }[ext] || '';
}

export function isVideoMime(mime) {
  return /^video\//i.test(mime || '') || /^application\/(x-mpegurl|vnd\.apple\.mpegurl)$/i.test(mime || '');
}

function parseYouTube(url) {
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  const parts = url.pathname.split('/').filter(Boolean);
  let id = null;
  if (host === 'youtu.be') id = parts[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (parts[0] === 'watch') id = url.searchParams.get('v');
    else if (['embed', 'shorts', 'live'].includes(parts[0])) id = parts[1];
  } else return undefined;
  // Playlist (link com list=): vira uma lista de vídeos no player. As listas automáticas (RD…, mix) e as privadas (WL, LL) ficam de fora.
  const list = url.searchParams.get('list') || '';
  if (YT_LIST.test(list)) {
    const first = id && id !== 'videoseries' && YT_ID.test(id) ? id : '';
    return {
      type: 'youtube', player: 'ytlist', id: first, playlist: list,
      url: first ? `https://www.youtube.com/watch?v=${first}&list=${list}` : `https://www.youtube.com/playlist?list=${list}`,
      embed: `https://www.youtube.com/embed/${first || 'videoseries'}?list=${list}&playsinline=1&rel=0`,
      thumb: first ? `https://i.ytimg.com/vi/${first}/hqdefault.jpg` : '',
    };
  }
  if (!id || !YT_ID.test(id)) return null;
  return {
    type: 'youtube', player: 'iframe', id,
    url: `https://www.youtube.com/watch?v=${id}`,
    embed: `https://www.youtube.com/embed/${id}?playsinline=1&rel=0`,
    thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
  };
}

function parseOdysee(url) {
  if (url.hostname.replace(/^www\./, '') !== 'odysee.com') return undefined;
  let path = url.pathname.replace(/^\/+|\/+$/g, '');
  if (path.startsWith('$/')) {
    if (!path.startsWith('$/embed/')) return null;
    path = path.slice('$/embed/'.length);
  }
  // Um vídeo é "@canal:x/titulo:y" ou "titulo:y". Página só de canal não é vídeo.
  const segs = path.split('/');
  const last = segs[segs.length - 1];
  if (!path || segs.length > 2 || last.startsWith('@')) return null;
  if (segs.length === 1 && !/[:#]/.test(last)) return null;
  if (segs.length === 2 && !segs[0].startsWith('@') && !/^[0-9a-f]{6,40}$/i.test(segs[1])) return null;
  return {
    type: 'odysee', player: 'iframe',
    url: `https://odysee.com/${path}`,
    embed: `https://odysee.com/$/embed/${path}`,
    thumb: '',
  };
}

function parseVimeo(url) {
  const host = url.hostname.replace(/^www\./, '');
  if (host !== 'vimeo.com' && host !== 'player.vimeo.com') return undefined;
  const parts = url.pathname.split('/').filter(Boolean);
  const NUM = /^\d{5,12}$/;
  const KEY = /^[0-9a-f]{6,20}$/i; // vídeos "não listados" têm um código extra
  let id = null;
  let key = null;
  if (host === 'player.vimeo.com') {
    if (parts[0] === 'video' && parts.length === 2) { id = parts[1]; key = url.searchParams.get('h'); }
  } else if (NUM.test(parts[0] || '') && parts.length <= 2) [id, key] = parts;
  else if (parts[0] === 'channels' && parts.length === 3) id = parts[2];
  else if (['groups', 'showcase', 'album'].includes(parts[0]) && ['videos', 'video'].includes(parts[2]) && parts.length === 4) id = parts[3];
  if (!id || !NUM.test(id)) return null;
  if (key && !KEY.test(key)) return null;
  return {
    type: 'vimeo', player: 'iframe', id,
    url: `https://vimeo.com/${id}${key ? `/${key}` : ''}`,
    embed: `https://player.vimeo.com/video/${id}?${key ? `h=${key}&` : ''}playsinline=1&dnt=1`,
    thumb: '',
  };
}

function parseDailymotion(url) {
  const host = url.hostname.replace(/^(www|geo)\./, '');
  if (host !== 'dailymotion.com' && host !== 'dai.ly') return undefined;
  const parts = url.pathname.split('/').filter(Boolean);
  let id = null;
  if (host === 'dai.ly') id = parts[0];
  else if (parts[0] === 'video') id = parts[1];
  else if (parts[0] === 'embed' && parts[1] === 'video') id = parts[2];
  else if (/^player(\/[A-Za-z0-9]+)?\.html$|^player\/[A-Za-z0-9]+\.html$/.test(parts.join('/'))) id = url.searchParams.get('video');
  id = String(id || '').split('_')[0]; // links antigos trazem o título depois do "_"
  if (!/^[A-Za-z0-9]{5,12}$/.test(id)) return null;
  return {
    type: 'dailymotion', player: 'iframe', id,
    url: `https://www.dailymotion.com/video/${id}`,
    // Este endereço redireciona para o player atual (geo.dailymotion.com) com a configuração padrão.
    embed: `https://www.dailymotion.com/embed/video/${id}`,
    thumb: `https://www.dailymotion.com/thumbnail/video/${id}`,
  };
}

function parseOkRu(url) {
  const host = url.hostname.replace(/^(www|m)\./, '');
  if (host !== 'ok.ru' && host !== 'odnoklassniki.ru') return undefined;
  const found = /^\/(video|videoembed|live)\/(\d{5,24})(?:-\d+)?\/?$/.exec(url.pathname);
  if (!found) return null;
  const [, section, id] = found;
  return {
    type: 'okru', player: 'iframe', id,
    url: `https://ok.ru/${section === 'live' ? 'live' : 'video'}/${id}`,
    embed: `https://ok.ru/videoembed/${id}`,
    thumb: '',
  };
}

function parseBitchute(url) {
  if (url.hostname.replace(/^www\./, '') !== 'bitchute.com') return undefined;
  // O próprio BitChute explica o player incorporado: trocar "video" por "embed" no endereço do vídeo.
  const found = /^\/(video|embed)\/([A-Za-z0-9_-]{6,20})\/?$/.exec(url.pathname);
  if (!found) return null;
  const id = found[2];
  return {
    type: 'bitchute', player: 'iframe', id,
    url: `https://www.bitchute.com/video/${id}/`,
    embed: `https://www.bitchute.com/embed/${id}/`,
    thumb: '',
  };
}

// Servidores de arquivos do Internet Archive: dn123456.us.archive.org (ou ia123456), com o país em 2 letras.
const ARCHIVE_SERVER = /^(?:dn|ia)\d{6}\.[a-z]{2}\.archive\.org$/;

/** Link direto de um servidor do Internet Archive: /NN/items/ID/arquivo.mp4 (ou /items/ID/arquivo.mp4). */
function parseArchiveServer(url) {
  const parts = url.pathname.split('/').filter(Boolean);
  const at = parts.indexOf('items');
  const id = parts[at + 1];
  const file = parts.slice(at + 2).join('/');
  if (at < 0 || at > 1 || !id || !/^[A-Za-z0-9._-]{1,200}$/.test(id) || !file || !VIDEO_EXT.test(file)) return null;
  url.hash = '';
  return {
    type: 'archive', id, player: 'video', url: url.href, src: url.href, mime: mimeFromPath(file),
    thumb: `https://archive.org/services/img/${id}`,
    embed: `https://archive.org/embed/${id}`,
  };
}

function parseRumble(url) {
  if (url.hostname.replace(/^www\./, '') !== 'rumble.com') return undefined;
  const embedded = /^\/embed\/(v[a-z0-9]+)\/?$/i.exec(url.pathname);
  if (embedded) {
    return { type: 'rumble', player: 'iframe', id: embedded[1], url: `https://rumble.com/embed/${embedded[1]}/`, embed: `https://rumble.com/embed/${embedded[1]}/`, thumb: '' };
  }
  // Página do vídeo: o player usa outro código, descoberto na hora de tocar (player "rumble").
  const page = /^\/(v[a-z0-9]+)(?:-[^/]*)?\.html$/i.exec(url.pathname);
  if (!page) return null;
  return { type: 'rumble', player: 'rumble', id: page[1], url: `https://rumble.com${url.pathname}`, thumb: '' };
}

// PeerTube: qualquer instância (tankie.tube, peertube.tv…). Reconhece pelo caminho: /w/ID, /videos/watch/ID e /videos/embed/ID.
const PEERTUBE_PATH = /^\/(?:w|videos\/watch|videos\/embed)\/([A-Za-z0-9-]{8,36})\/?$/;
// Playlists: /w/p/ID, /videos/watch/playlist/ID e /video-playlists/ID (o último também em /video-playlists/embed/ID).
const PEERTUBE_LIST = /^\/(?:w\/p|videos\/watch\/playlist|video-playlists(?:\/embed)?)\/([A-Za-z0-9-]{8,36})\/?$/;
function parsePeerTube(url) {
  const list = PEERTUBE_LIST.exec(url.pathname)?.[1];
  if (list) {
    return { type: 'peertube', player: 'ptlist', id: list, playlist: list, host: url.host, url: `https://${url.host}/w/p/${list}`, embed: `https://${url.host}/video-playlists/embed/${list}`, thumb: '' };
  }
  const match = PEERTUBE_PATH.exec(url.pathname);
  if (!match || /^p$/i.test(match[1])) return undefined;
  const id = match[1];
  const watch = url.pathname.startsWith('/videos/embed/') ? `https://${url.host}/w/${id}` : `https://${url.host}${url.pathname.replace(/\/$/, '')}`;
  return { type: 'peertube', player: 'iframe', id, url: watch, embed: `https://${url.host}/videos/embed/${id}`, thumb: '' };
}

function parseArchive(url) {
  const host = url.hostname.replace(/^www\./, '');
  if (host !== 'archive.org' && !host.endsWith('.archive.org')) return undefined;
  if (ARCHIVE_SERVER.test(host)) return parseArchiveServer(url);
  const parts = url.pathname.split('/').filter(Boolean);
  if (!['details', 'embed', 'download'].includes(parts[0])) return null;
  const id = parts[1];
  if (!id || !/^[A-Za-z0-9._-]{1,200}$/.test(id)) return null;
  const file = parts.slice(2).join('/');
  const base = {
    type: 'archive', id,
    thumb: `https://archive.org/services/img/${id}`,
    embed: `https://archive.org/embed/${id}`,
  };
  if (file && VIDEO_EXT.test(file)) {
    // O endereço fica como a pessoa colou (details ou download); só a reprodução usa o link de download.
    const direct = `https://archive.org/download/${id}/${file}`;
    const kept = parts[0] === 'download' ? direct : `https://archive.org/details/${id}/${file}`;
    return { ...base, player: 'video', url: kept, src: direct, mime: mimeFromPath(file) };
  }
  // Sem arquivo definido: o app consulta a API de metadados antes de tocar.
  return { ...base, player: 'archive', url: `https://archive.org/details/${id}` };
}

/**
 * @param {string} raw URL
 * @param {{mime?: string}} [hint] mime vindo da tag imeta
 * @returns {object|null} fonte tocável, ou null se não for aceita
 */
export function parseSource(raw, hint = {}) {
  const url = safeHttpsUrl(raw);
  if (!url) return null;
  for (const parser of [parseYouTube, parseOdysee, parseVimeo, parseDailymotion, parseOkRu, parseBitchute, parseRumble, parseArchive, parsePeerTube]) {
    const result = parser(url);
    if (result !== undefined) return result;
  }
  const isPomf = url.hostname === 'pomf2.lain.la';
  const isAnon = url.hostname === 'anondrop.net' || url.hostname.endsWith('.anondrop.net');
  const extMime = mimeFromPath(url.pathname);
  // Servidores Blossom podem servir o arquivo sem extensão: aí vale o mime do imeta.
  // Links do AnonDrop não têm extensão fixa: sem mime no imeta, o player tenta como mp4.
  const mime = extMime || (isVideoMime(hint.mime) ? hint.mime : '') || (isAnon && url.pathname.length > 1 && !/\.(jpe?g|png|gif|webp)$/i.test(url.pathname) ? 'video/mp4' : '');
  if (!mime) return null;
  return { type: isPomf ? 'pomf' : isAnon ? 'anondrop' : 'nostr', player: 'video', url: url.href, src: url.href, mime, thumb: '' };
}

const downloadUrl = (identifier, name) => `https://archive.org/download/${identifier}/${name.split('/').map(encodeURIComponent).join('/')}`;
const stemOf = (name) => name.replace(/\.[^.]+$/, '').replace(/\.ia$/, '');

// "ep1" combina com "ep1" e "ep1 pt", mas não com "ep10".
const prefixed = (a, b) => a.startsWith(b) && (a.length === b.length || !/[a-z0-9]/i.test(a[b.length]));
const related = (a, b) => prefixed(a, b) || prefixed(b, a);

/** Legendas (.srt/.vtt) do item que combinam com o arquivo `stem` (ou todas, quando só há um vídeo). */
function archiveSubtitles(identifier, files, stem, only) {
  const list = [];
  for (const f of files) {
    if (typeof f?.name !== 'string' || !/\.(srt|vtt)$/i.test(f.name) || f.private === 'true' || f.private === true) continue;
    const info = subtitleInfo(f.name);
    const base = info.stem.toLowerCase();
    const mine = stem.toLowerCase();
    if (!only && !related(base, mine)) continue;
    list.push({ src: downloadUrl(identifier, f.name), ext: /\.vtt$/i.test(f.name) ? 'vtt' : 'srt', lang: info.lang, label: info.label, name: f.name });
  }
  return list.sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true }));
}

/** Legendas de um arquivo de vídeo do item (para links diretos), pela resposta de /metadata. */
export function archiveSubtitlesFor(identifier, metadata, fileName) {
  const files = Array.isArray(metadata?.files) ? metadata.files : [];
  return archiveSubtitles(identifier, files, stemOf(String(fileName).split('/').pop()), false);
}

/**
 * Escolhe os arquivos tocáveis da resposta de https://archive.org/metadata/{id}.
 * Prefere os formatos que o navegador toca (MP4, M4V, WebM, OGV); só se o item não tiver nenhum deles usa os MKV.
 */
export function pickArchiveFiles(identifier, metadata) {
  const files = Array.isArray(metadata?.files) ? metadata.files : [];
  const web = (f) => {
    const n = String(f.name).toLowerCase();
    if (n.endsWith('.mp4')) return /h\.264/i.test(f.format || '') ? 4 : 3;
    if (n.endsWith('.m4v')) return 2;
    if (n.endsWith('.webm')) return 2;
    if (n.endsWith('.ogv')) return 1;
    return 0;
  };
  const matroska = (f) => (String(f.name).toLowerCase().endsWith('.mkv') ? 1 : 0);
  const pick = (score) => {
    // Um mesmo episódio costuma ter original e derivados: agrupa pelo original.
    const groups = new Map();
    for (const f of files) {
      if (typeof f?.name !== 'string' || !score(f) || f.private === 'true' || f.private === true) continue;
      const origin = typeof f.original === 'string' ? f.original : f.name;
      const key = stemOf(origin);
      const best = groups.get(key);
      if (!best || score(f) > score(best)) groups.set(key, f);
    }
    return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
  };
  let found = pick(web);
  if (!found.length) found = pick(matroska);
  return found.map(([key, f]) => ({
    label: key.split('/').pop(),
    src: downloadUrl(identifier, f.name),
    mime: mimeFromPath(f.name),
    subtitles: archiveSubtitles(identifier, files, key.split('/').pop(), found.length === 1),
  }));
}
