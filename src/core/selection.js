// O que entra no catálogo do Nostr. Regras descritas em docs/PROTOCOL.md.

// Regra do Stremstr 0.3.7 (silencesoft, MIT): posts kind 1 com #kinostr que tenham imagem E vídeo.
import { t } from './i18n.js';

export const STREMSTR_TAG = 'kinostr';
export const STREMSTR_RELAYS = ['wss://nostr.mom', 'wss://nos.lol', 'wss://nostr.wine', 'wss://relay.snort.social'];

// Relays comuns não pesquisam texto; os termos entre colchetes dependem de busca NIP-50.
export const SEARCH_RELAYS = ['wss://search.nos.today', 'wss://relay.ditto.pub'];
export const SEARCH_TERMS = ['filme', 'anime', 'animacao', 'animação', 'serie', 'série', 'documentario', 'documentário', 'documentary', 'curta'];

const plain = (text) => String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// "[curta" sozinho pegaria frases como "[curta o canal]": estes precisam do colchete fechado.
const SHORT = '(?:curtas?(?:[- ]?metrage(?:m|ns))?|short[- ]?films?)(?=\\])';
const MARKER = new RegExp(`\\[(filme|anime|animacao|serie|documentario|documentary|${SHORT})`);

/** Categoria do primeiro marcador do texto: "[filme", "[serie", "[curta]", "[anime", "[animacao" ou "[documentario". */
export function markerCategory(content) {
  const found = MARKER.exec(plain(content || ''))?.[1] || '';
  if (found === 'documentary') return 'documentario';
  return /^(curta|short)/.test(found) ? 'curta' : found;
}

/** Mesmas expressões do Stremstr (utils/extractMedia.ts). */
export function stremstrMedia(content) {
  const urls = String(content || '').match(/https?:\/\/[^\s)"]+/gi) || [];
  const image = urls.find((u) => /\.(jpg|jpeg|png|gif)$/i.test(u));
  const direct = urls.find((u) => /\.(mp4|webm)$/i.test(u));
  const youtube = urls.find((u) => /https?:\/\/(www\.)?(youtube\.com\/watch\?v=|youtu\.be\/)[a-zA-Z0-9_-]{11}/.test(u));
  return { image, video: direct || youtube, urls };
}

export function postTitle(content) {
  const lines = String(content || '').split('\n')
    .map((line) => line.replace(/(https?:\/\/|nostr:)\S+/gi, '').trim())
    .filter((line) => line && !/^(#[\p{L}\p{N}_]+\s*)+$/u.test(line));
  const marker = /^\[(filmes?|animes?|anima[cç][aã]o|s[eé]ries?|document[aá]rios?|documentary|curtas?(?:[- ]?metrage(?:m|ns))?|short[- ]?films?)\]\s*[:\-–—]?\s*/i;
  const title = (lines[0] || '').replace(marker, '') || (lines[1] || '');
  return { title: title.slice(0, 100) || t('Untitled'), summary: lines.slice(1).join('\n') };
}
