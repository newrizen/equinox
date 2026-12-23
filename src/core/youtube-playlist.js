// Playlists do YouTube: a lista completa vem da InnerTube (a API interna que o próprio YouTube usa, sem chave),
// e, se ela falhar, o feed RSS da playlist (só os 15 mais recentes). Tudo aqui é puro: quem busca é o chamador.

const BROWSE = 'https://www.youtube.com/youtubei/v1/browse?prettyPrint=false';
const MAX_PAGES = 10; // cerca de 1000 vídeos
const CLIENT = { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: 'en', gl: 'US' };

export const browseUrl = () => BROWSE;
export const browseBody = (list, token) => JSON.stringify({ context: { client: CLIENT }, ...(token ? { continuation: token } : { browseId: `VL${list}` }) });
export const rssUrl = (list) => `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(list)}`;

const textOf = (node) => String(node?.simpleText ?? node?.runs?.map((r) => r.text).join('') ?? '');

/** Percorre o JSON inteiro: o formato muda de vez em quando, então só procuramos as peças que importam. */
function walk(node, visit) {
  if (Array.isArray(node)) { for (const item of node) walk(item, visit); return; }
  if (!node || typeof node !== 'object') return;
  visit(node);
  for (const value of Object.values(node)) walk(value, visit);
}

/** Vídeos e token de continuação de uma resposta da InnerTube. Vídeos removidos ou privados ficam de fora. */
export function parseBrowse(json) {
  const videos = [];
  let token = '';
  walk(json, (node) => {
    const v = node.playlistVideoRenderer;
    if (v?.videoId && v.isPlayable !== false) {
      videos.push({ id: String(v.videoId), title: textOf(v.title) || String(v.videoId), length: textOf(v.lengthText) });
    }
    const t = node.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
    if (t && !token) token = String(t);
  });
  return { videos, token };
}

const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');

/** Vídeos do feed RSS da playlist. */
export function parseFeed(xml) {
  return [...String(xml || '').matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, entry]) => ({
    id: /<yt:videoId>([\w-]{11})<\/yt:videoId>/.exec(entry)?.[1] || '',
    title: decode(/<title>([\s\S]*?)<\/title>/.exec(entry)?.[1] || ''),
    length: '',
  })).filter((v) => v.id).map((v) => ({ ...v, title: v.title || v.id }));
}

/**
 * Lista os vídeos de uma playlist. `post(url, body)` e `get(url)` devolvem texto (ou lançam erro).
 * Devolve { videos, partial }: `partial` quando só o feed RSS respondeu (ele traz só os 15 mais recentes).
 */
export async function loadPlaylist(list, { post, get }) {
  const seen = new Set();
  const videos = [];
  let cut = false;
  try {
    let token = '';
    for (let page = 0; page < MAX_PAGES; page++) {
      const result = parseBrowse(JSON.parse(await post(browseUrl(), browseBody(list, token))));
      let fresh = 0;
      for (const v of result.videos) if (!seen.has(v.id)) { seen.add(v.id); videos.push(v); fresh++; }
      token = result.token;
      if (!token || !fresh) break;
    }
  } catch { cut = true; /* usa o que veio ou o feed */ }
  if (videos.length) return { videos, partial: cut };
  try {
    const feed = parseFeed(await get(rssUrl(list)));
    if (feed.length) return { videos: feed, partial: true };
  } catch { /* sem lista */ }
  return { videos: [], partial: false };
}
