// Reconhece e normaliza as fontes de vídeo aceitas pelo Equinox.
// Módulo puro (sem DOM), coberto por test/sources.test.mjs.

const VIDEO_EXT = /\.(mp4|m4v|webm|mov|ogv|mkv|m3u8)$/i;
const YT_ID = /^[A-Za-z0-9_-]{11}$/;

export const SOURCE_LABELS = {
  youtube: 'YouTube',
  odysee: 'Odysee',
  archive: 'Internet Archive',
  pomf: 'pomf2.lain.la',
  nostr: 'Mídia Nostr',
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

function parseArchive(url) {
  const host = url.hostname.replace(/^www\./, '');
  if (host !== 'archive.org' && !host.endsWith('.archive.org')) return undefined;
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
    const direct = `https://archive.org/download/${id}/${file}`;
    return { ...base, player: 'video', url: direct, src: direct, mime: mimeFromPath(file) };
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
  for (const parser of [parseYouTube, parseOdysee, parseArchive]) {
    const result = parser(url);
    if (result !== undefined) return result;
  }
  const isPomf = url.hostname === 'pomf2.lain.la';
  const extMime = mimeFromPath(url.pathname);
  // Servidores Blossom podem servir o arquivo sem extensão: aí vale o mime do imeta.
  const mime = extMime || (isVideoMime(hint.mime) ? hint.mime : '');
  if (!mime) return null;
  return { type: isPomf ? 'pomf' : 'nostr', player: 'video', url: url.href, src: url.href, mime, thumb: '' };
}

/** Escolhe os arquivos tocáveis da resposta de https://archive.org/metadata/{id} */
export function pickArchiveFiles(identifier, metadata) {
  const files = Array.isArray(metadata?.files) ? metadata.files : [];
  const score = (f) => {
    const n = String(f.name).toLowerCase();
    if (n.endsWith('.mp4')) return /h\.264/i.test(f.format || '') ? 4 : 3;
    if (n.endsWith('.m4v')) return 2;
    if (n.endsWith('.webm')) return 2;
    if (n.endsWith('.ogv')) return 1;
    return 0;
  };
  // Um mesmo episódio costuma ter original e derivados: agrupa pelo original.
  const groups = new Map();
  for (const f of files) {
    if (typeof f?.name !== 'string' || !score(f) || f.private === 'true' || f.private === true) continue;
    const origin = typeof f.original === 'string' ? f.original : f.name;
    const key = origin.replace(/\.[^.]+$/, '').replace(/\.ia$/, '');
    const best = groups.get(key);
    if (!best || score(f) > score(best)) groups.set(key, f);
  }
  return [...groups.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
    .map(([key, f]) => {
      const src = `https://archive.org/download/${identifier}/${f.name.split('/').map(encodeURIComponent).join('/')}`;
      return { label: key.split('/').pop(), src, mime: mimeFromPath(f.name) };
    });
}
