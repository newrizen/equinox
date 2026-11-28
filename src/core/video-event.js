// Conversão entre eventos NIP-71 e os itens do catálogo.
// As convenções próprias do Equinox estão documentadas em docs/PROTOCOL.md.
import { parseSource, safeHttpsUrl } from './sources.js';

export const VIDEO_KINDS = [21, 22, 34235, 34236];
export const CATEGORIES = { filme: 'Filmes', serie: 'Séries', anime: 'Anime' };

// A ordem importa: um anime costuma ter também a tag "serie".
export const CATEGORY_TAGS = {
  anime: ['anime', 'animes'],
  serie: ['serie', 'series', 'série', 'séries', 'seriado', 'tvshow', 'tvseries'],
  filme: ['filme', 'filmes', 'movie', 'movies', 'film', 'films', 'cinema', 'curta', 'shortfilm'],
};

const NSFW_TAGS = new Set(['nsfw', 'porn', 'porno', 'hentai', 'xxx', 'adult', 'sex', 'nude', 'nudes']);

const first = (ev, name) => ev.tags.find((t) => t[0] === name)?.[1];
const all = (ev, name) => ev.tags.filter((t) => t[0] === name);
const clip = (s, n) => String(s || '').slice(0, n);
const toInt = (v) => (/^\d{1,5}$/.test(v || '') ? Number(v) : null);

export function parseImeta(tag) {
  const meta = { fallback: [], image: [] };
  for (const entry of tag.slice(1)) {
    const i = String(entry).indexOf(' ');
    if (i < 1) continue;
    const key = entry.slice(0, i);
    const value = entry.slice(i + 1).trim();
    if (key === 'fallback' || key === 'image') meta[key].push(value);
    else meta[key] = value;
  }
  return meta;
}

export function detectCategory(tags) {
  const set = new Set(tags.map((t) => t.toLowerCase()));
  for (const [category, names] of Object.entries(CATEGORY_TAGS)) {
    if (names.some((n) => set.has(n))) return category;
  }
  return 'outros';
}

export function addressOf(ev) {
  if (ev.kind < 30000 || ev.kind >= 40000) return null;
  return `${ev.kind}:${ev.pubkey}:${first(ev, 'd') || ''}`;
}

/** @returns {object|null} null quando o evento não tem nenhuma fonte aceita */
export function parseVideoEvent(ev) {
  if (!ev || !VIDEO_KINDS.includes(ev.kind) || !Array.isArray(ev.tags)) return null;
  const sources = [];
  const seen = new Set();
  const images = [];
  let duration = null;

  const add = (raw, hint = {}) => {
    const source = parseSource(raw, hint);
    if (!source || seen.has(source.url)) return null;
    seen.add(source.url);
    sources.push(source);
    return source;
  };

  for (const tag of all(ev, 'imeta')) {
    const m = parseImeta(tag);
    const source = add(m.url, { mime: m.m });
    if (source) {
      source.dim = clip(m.dim, 20);
      source.fallbacks = m.fallback
        .map((u) => parseSource(u, { mime: m.m }))
        .filter((s) => s && s.player === 'video')
        .map((s) => s.src);
    } else {
      for (const u of m.fallback) add(u, { mime: m.m });
    }
    images.push(...m.image);
    duration ??= Number(m.duration) || null;
  }
  // Compatibilidade com eventos antigos e links de referência.
  add(first(ev, 'url'), { mime: first(ev, 'm') });
  for (const tag of all(ev, 'r')) add(tag[1]);
  for (const match of String(ev.content || '').match(/https:\/\/[^\s<>"']+/g) || []) {
    // No texto só aceitamos links quando o evento não declarou fonte.
    if (sources.length) break;
    add(match.replace(/[).,;!?]+$/, ''));
  }
  if (!sources.length) return null;

  const hashtags = all(ev, 't').map((t) => clip(t[1], 50).toLowerCase()).filter(Boolean);
  const image = [first(ev, 'image'), first(ev, 'thumb'), ...images, ...sources.map((s) => s.thumb)]
    .find((u) => safeHttpsUrl(u)) || '';
  const title = clip(first(ev, 'title') || first(ev, 'alt') || String(ev.content || '').split('\n')[0] || 'Sem título', 200);

  return {
    id: ev.id,
    pubkey: ev.pubkey,
    kind: ev.kind,
    address: addressOf(ev),
    createdAt: ev.created_at,
    publishedAt: Number(first(ev, 'published_at')) || ev.created_at,
    title,
    summary: clip(ev.content || first(ev, 'summary'), 4000),
    image,
    tags: hashtags.slice(0, 30),
    category: detectCategory(hashtags),
    series: clip(first(ev, 'series'), 200).trim(),
    season: toInt(first(ev, 'season')),
    episode: toInt(first(ev, 'episode')),
    duration: Number(first(ev, 'duration')) || duration,
    free: ev.tags.some((t) => t[0] === 'free-content' && t[1] === 'self-declared'),
    nsfw: ev.tags.some((t) => t[0] === 'content-warning') || hashtags.some((t) => NSFW_TAGS.has(t)),
    sources,
    event: ev,
  };
}

/**
 * Monta o evento (ainda sem assinatura) a partir do formulário de publicação.
 * Lança Error com mensagem para o usuário.
 */
export function buildVideoEvent(form, now = Math.floor(Date.now() / 1000), dTag = randomId()) {
  const title = (form.title || '').trim();
  if (!title) throw new Error('Informe o título.');
  if (!CATEGORIES[form.category]) throw new Error('Escolha a categoria.');
  const links = (form.links || '').split(/\s+/).filter(Boolean);
  if (!links.length) throw new Error('Informe pelo menos um link de vídeo.');
  const sources = links.map((link) => {
    const source = parseSource(link);
    if (!source) throw new Error(`Link não aceito: ${clip(link, 80)}`);
    return source;
  });
  const image = (form.image || '').trim();
  if (image && !safeHttpsUrl(image)) throw new Error('A capa precisa ser um link https.');

  // 34235 é endereçável: permite corrigir um link quebrado sem duplicar o título.
  const tags = [['d', dTag], ['title', title], ['published_at', String(now)], ['alt', `Vídeo: ${title}`]];
  for (const source of sources) {
    const imeta = ['imeta', `url ${source.url}`];
    if (source.mime) imeta.push(`m ${source.mime}`);
    const thumb = image || source.thumb;
    if (thumb) imeta.push(`image ${thumb}`);
    tags.push(imeta);
    if (source.player !== 'video') tags.push(['r', source.url]);
  }
  if (image) tags.push(['image', image]);
  const extra = (form.hashtags || '').split(/[\s,#]+/).filter(Boolean).map((t) => t.toLowerCase());
  for (const t of new Set([form.category, 'equinox', ...extra])) tags.push(['t', t]);
  if (form.category !== 'filme') {
    const series = (form.series || '').trim();
    if (series) tags.push(['series', series]);
    for (const key of ['season', 'episode']) {
      const value = String(form[key] ?? '').trim();
      if (!value) continue;
      if (toInt(value) === null) throw new Error('Temporada e episódio devem ser números.');
      tags.push([key, value]);
    }
  }
  if (form.free) tags.push(['free-content', 'self-declared']);
  if (form.nsfw) tags.push(['content-warning', 'Conteúdo adulto']);
  return { kind: 34235, created_at: now, tags, content: (form.summary || '').trim() };
}

function randomId() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}
