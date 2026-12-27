// Vídeo do PeerTube: a API pública da instância dá os endereços dos arquivos, e o Equinox toca no seu próprio player
// (com legendas, progresso e transmissão para a TV). Se algo falhar, quem chama volta ao player incorporado.

const HLS = 'application/vnd.apple.mpegurl';
const MP4 = 'video/mp4';

export const videoApi = (host, id) => `https://${host}/api/v1/videos/${encodeURIComponent(id)}`;
export const captionsApi = (host, id) => `${videoApi(host, id)}/captions`;

const absolute = (host, address) => {
  try { return new URL(address, `https://${host}`).href; } catch { return ''; }
};

/** Do mais próximo de 1080p para baixo; só depois as resoluções maiores. Cada uma é reserva da anterior se não tocar. */
const byQuality = (a, b) => {
  const ra = a.res <= 1080 ? 0 : 1; const rb = b.res <= 1080 ? 0 : 1;
  return ra - rb || (ra ? a.res - b.res : b.res - a.res);
};

/** Endereços tocáveis a partir da resposta de /videos/ID: MP4 por resolução, ou, sem eles, a lista HLS. */
export function playable(json, host) {
  if (!json || json.isLive || json.state?.id === 2) return null;
  const web = (json.webVideoFiles || json.files || [])
    .map((file) => ({ url: absolute(host, file.fileUrl || file.fileDownloadUrl), res: Number(file.resolution?.id) || 0 }))
    .filter((file) => file.url.startsWith('https://') && !/\.m3u8(\?|$)/.test(file.url));
  if (web.length) return { urls: [...new Map(web.sort(byQuality).map((f) => [f.url, f.url])).values()], mime: MP4 };
  const playlist = (json.streamingPlaylists || []).map((p) => absolute(host, p.playlistUrl)).find((u) => u.startsWith('https://'));
  return playlist ? { urls: [playlist], mime: HLS } : null;
}

/** Legendas do vídeo (WebVTT), no formato que o player entende. */
export function subtitlesOf(json, host) {
  return (json?.data || []).filter((c) => c.captionPath).map((c) => ({ src: absolute(host, c.captionPath), ext: 'vtt', lang: c.language?.id || 'und', label: c.language?.label || c.language?.id || '' }));
}

/** `get(url)` devolve o texto da resposta. Devolve { urls, mime, subtitles } ou null. */
export async function resolvePeerTube(host, id, { get }) {
  try {
    const found = playable(JSON.parse(await get(videoApi(host, id))), host);
    if (!found) return null;
    let subtitles = [];
    try { subtitles = subtitlesOf(JSON.parse(await get(captionsApi(host, id))), host); } catch { /* sem legendas */ }
    return { ...found, subtitles };
  } catch { return null; }
}
