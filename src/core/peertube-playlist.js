// Playlists do PeerTube (tankie.tube, peertube.tv…): a API pública de cada instância lista os vídeos, 100 por vez.

const PAGE = 100;
const MAX_PAGES = 10;

export const playlistApi = (host, list, start = 0) => `https://${host}/api/v1/video-playlists/${encodeURIComponent(list)}/videos?start=${start}&count=${PAGE}`;

const clock = (seconds) => {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (!s) return '';
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0');
  return `${h ? `${h}:` : ''}${mm}:${String(s % 60).padStart(2, '0')}`;
};

/** Vídeos de uma página da API. Itens cujo vídeo foi apagado vêm sem `video` e ficam de fora. */
export function parsePage(json) {
  const videos = (Array.isArray(json?.data) ? json.data : []).map((entry) => entry?.video).filter((v) => v && (v.shortUUID || v.uuid))
    .map((v) => ({ id: String(v.shortUUID || v.uuid), title: String(v.name || v.shortUUID || v.uuid), length: v.isLive ? '' : clock(v.duration) }));
  return { total: Number(json?.total) || 0, videos, count: Array.isArray(json?.data) ? json.data.length : 0 };
}

/** Lista a playlist inteira. `get(url)` devolve o texto da resposta (ou lança erro). */
export async function loadPeerTubePlaylist(host, list, { get }) {
  const videos = [];
  const seen = new Set();
  let cut = false;
  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      const result = parsePage(JSON.parse(await get(playlistApi(host, list, page * PAGE))));
      for (const v of result.videos) if (!seen.has(v.id)) { seen.add(v.id); videos.push(v); }
      if (!result.count || (page + 1) * PAGE >= result.total) break;
    }
  } catch { cut = true; }
  return { videos, partial: cut && videos.length > 0 };
}
