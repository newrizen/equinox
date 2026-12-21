// Rumble: o endereço da página do vídeo não é o do player incorporado (os dois usam códigos diferentes).
// O código do player sai do oEmbed (ou, se faltar, da própria página).

const EMBED = /rumble\.com\/embed\/(v[a-z0-9]+)/i;

/** Acha o código do player incorporado em um texto (JSON do oEmbed ou HTML da página). */
export function rumbleEmbedId(text) {
  const clean = String(text || '').replace(/\\\//g, '/').replace(/&#0?47;|&sol;/g, '/');
  return EMBED.exec(clean)?.[1] || '';
}

export const rumbleOembedUrl = (pageUrl) => `https://rumble.com/api/Media/oembed.json?url=${encodeURIComponent(pageUrl)}`;

const cache = new Map();

/** Resolve o player de uma página do Rumble. `fetchText(url)` devolve o texto (ou lança erro). */
export async function resolveRumble(pageUrl, fetchText) {
  if (cache.has(pageUrl)) return cache.get(pageUrl);
  let id = '';
  try { id = rumbleEmbedId(await fetchText(rumbleOembedUrl(pageUrl))); } catch { /* tenta a página */ }
  if (!id) { try { id = rumbleEmbedId(await fetchText(pageUrl)); } catch { /* sem resposta */ } }
  if (id) cache.set(pageUrl, id);
  return id;
}
