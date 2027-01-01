// Divide um texto vindo da rede (comentário, sinopse, bio) em pedaços: texto, link, pessoa (npub) e título (naddr).
// Só entende; quem desenha são os nós do DOM, nunca innerHTML.
import * as nip19 from 'nostr-tools/nip19';
import { safeHttpsUrl } from './sources.js';
import { normalizeRelay } from './relays.js';

const BECH32 = '(?:npub|nprofile|naddr)1[02-9ac-hj-np-z]{20,1500}';
const TOKEN = new RegExp(`https?:\\/\\/[^\\s<>"']+|(?<![A-Za-z0-9])(?:nostr:)?${BECH32}(?![A-Za-z0-9])`, 'gi');
// Links de compartilhamento de um título ou perfil: njump.me/<id>, jumble.social/notes/<id>, jumble.social/users/<id>.
const SHARE_LINK = new RegExp(`^https://(?:njump\\.me|jumble\\.social/(?:notes|users))/(${BECH32})$`, 'i');
const PUNCTUATION = '.,;:!?\'"]}»…';

/** Teto de pílulas e prévias por texto: evita que um comentário hostil dispare centenas de buscas. */
export const MAX_PEOPLE = 12;
export const MAX_TITLES = 3;

// Dicas de relay vêm de quem escreveu o texto: só wss, no máximo três.
const hints = (relays) => [...new Set((relays || []).map(normalizeRelay).filter(Boolean))].slice(0, 3);

/** Tira a pontuação final do link, mantendo um ")" que fecha um "(" do próprio endereço. */
function trimLink(raw) {
  let text = raw;
  while (text.length) {
    const end = text[text.length - 1];
    const opens = (text.match(/\(/g) || []).length;
    const closes = (text.match(/\)/g) || []).length;
    if (PUNCTUATION.includes(end) || (end === ')' && closes > opens)) text = text.slice(0, -1);
    else break;
  }
  return text;
}

function entity(raw) {
  try {
    const { type, data } = nip19.decode(raw.replace(/^nostr:/i, '').toLowerCase());
    if (type === 'npub') return { type: 'npub', pubkey: data, relays: [] };
    if (type === 'nprofile') return { type: 'npub', pubkey: data.pubkey, relays: hints(data.relays) };
    if (type === 'naddr') return { type: 'naddr', kind: data.kind, pubkey: data.pubkey, identifier: data.identifier, relays: hints(data.relays) };
  } catch { /* inválido: continua como texto */ }
  return null;
}

/** @returns {Array<{type:'text',text:string}|{type:'link',text:string,href:string}|{type:'npub',...}|{type:'naddr',...}>} */
export function tokenize(input) {
  const text = String(input ?? '');
  const out = [];
  let last = 0;
  const pushText = (to) => { if (to > last) out.push({ type: 'text', text: text.slice(last, to) }); };
  for (const match of text.matchAll(TOKEN)) {
    let raw = match[0];
    if (/^https?:/i.test(raw)) raw = trimLink(raw);
    let piece = null;
    if (/^https?:/i.test(raw)) {
      const shared = SHARE_LINK.exec(raw);
      const found = shared && entity(shared[1]);
      if (found) piece = found;
      else { const url = safeHttpsUrl(raw); if (url) piece = { type: 'link', text: raw, href: url.href }; }
    } else piece = entity(raw);
    if (!piece) continue;
    pushText(match.index);
    out.push(piece);
    last = match.index + raw.length;
  }
  pushText(text.length);
  return out;
}

const VIDEO_PATH = /\.(?:mp4|webm|mov|m4v|ogv)$/i;
/** Só endereços https cujo caminho termina numa extensão de vídeo. */
export function isVideoLink(href) {
  try { const url = new URL(href); return url.protocol === 'https:' && VIDEO_PATH.test(url.pathname); } catch { return false; }
}

const IMAGE_PATH = /\.(?:jpe?g|png|gif|webp|avif|bmp)$/i;
/** Só endereços https cujo caminho termina numa extensão de imagem. */
export function isImageLink(href) {
  try { const url = new URL(href); return url.protocol === 'https:' && IMAGE_PATH.test(url.pathname); } catch { return false; }
}

