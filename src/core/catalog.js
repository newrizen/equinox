// Organiza os itens: remove duplicatas e versões antigas, aplica exclusões e filtros.
import { parseVideoEvent, isSelected } from './video-event.js';
import { matchesLanguage } from './language-filter.js';
import { COUNTRIES } from './video-event.js';
import { LANGUAGES } from './languages.js';
import { t } from './i18n.js';

// Posts que o próprio usuário excluiu neste aparelho: nunca voltam, mesmo que algum relay ainda os tenha.
const blocked = new Set();
export const blockPosts = (keys) => keys.forEach((k) => k && blocked.add(k));
export const blockedPosts = () => [...blocked];

export class Catalog {
  constructor() {
    this.items = new Map(); // chave: endereço (kinds 34235/6) ou id
    this.deletions = [];
    this.tombstones = new Map(); // endereço -> created_at do registro vazio que substituiu o post
  }

  addEvent(ev) {
    if (ev?.kind === 5) { this.addDeletion(ev); return false; }
    const item = parseVideoEvent(ev);
    if (!item && ev?.kind >= 30000 && ev.kind < 40000 && !ev.content) {
      const d = ev.tags?.find((x) => x[0] === 'd')?.[1];
      if (d !== undefined) this.addTombstone(`${ev.kind}:${ev.pubkey}:${d}`, ev.created_at);
      return false;
    }
    if (!item || !isSelected(item) || this.deletions.some((d) => isDeletedBy(item, d))) return false;
    if (blocked.has(item.id) || (item.address && blocked.has(item.address))) return false;
    const key = item.address || item.id;
    if (item.address && (this.tombstones.get(item.address) ?? -1) >= item.createdAt) return false;
    const current = this.items.get(key);
    if (current && current.createdAt >= item.createdAt) return false;
    this.items.set(key, item);
    return true;
  }

  addTombstone(address, createdAt) {
    if ((this.tombstones.get(address) ?? -1) >= createdAt) return;
    this.tombstones.set(address, createdAt);
    const item = this.items.get(address);
    if (item && item.createdAt <= createdAt) this.items.delete(address);
  }

  addDeletion(ev) {
    this.deletions.push(ev);
    for (const [key, item] of this.items) {
      if (isDeletedBy(item, ev)) this.items.delete(key);
    }
  }

  get(key) { return this.items.get(key); }

  list({ category, query, showNsfw = false, muted = new Set(), language = '' } = {}) {
    const terms = fold(query || '').split(/\s+/).filter(Boolean);
    const base = [...this.items.values()]
      .filter((i) => (showNsfw || !i.nsfw) && !muted.has(i.pubkey))
      .filter((i) => !category || inCategory(i, category))
      .filter((i) => matchesLanguage(i, language));
    const byDate = (a, b) => b.publishedAt - a.publishedAt;
    if (!terms.length) return base.sort(byDate);
    // Palavras inteiras primeiro ("anos" não traz "anos90"); só se ninguém casar assim, vale começo ou pedaço da palavra.
    let ranked = rank(base, terms, true);
    if (!ranked.length) ranked = rank(base, terms, false);
    return ranked.sort((a, b) => b.score - a.score || byDate(a.item, b.item)).map((r) => r.item);
  }
}

const rank = (items, terms, strict) => items.map((item) => ({ item, score: scoreTerms(item, terms, strict) })).filter((r) => r.score > 0);

/**
 * Busca por palavras (todas precisam aparecer). "#nome" casa só com as hashtags; o resto casa com o título,
 * a série, as hashtags, a sinopse inteira, o idioma e o país do título (nos nomes em inglês e no idioma do app).
 * A nota põe primeiro o que casa no título (e mais ainda a frase inteira), depois série, hashtags e o resto.
 * `strict` exige a palavra inteira; sem ele, vale o começo ou um pedaço dela.
 */
const ADULT_TERMS = new Set(['+18', '18+', '>18']);
const FREE_TERMS = new Set(['()', '(✓)', '✓', '(v)']);
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordIn = (text, term) => new RegExp(`(^|[^a-z0-9])${escape(term)}([^a-z0-9]|$)`).test(text);

function scoreTerms(item, terms, strict) {
  const tags = (item.tags || []).map(fold);
  const title = fold(item.title || '');
  const series = fold(item.series || '');
  let haystack = null;
  let total = 0;
  for (const term of terms) {
    // "+18", "18+" e ">18" listam o conteúdo adulto; "()", "(✓)", "✓" e "(v)", o autoral, de domínio público ou de licença livre.
    if (ADULT_TERMS.has(term)) { if (!item.nsfw) return 0; total += 1; continue; }
    if (FREE_TERMS.has(term)) { if (!item.free) return 0; total += 1; continue; }
    if (term.startsWith('#')) {
      const tag = term.replace(/^#+/, '');
      if (!tag) continue;
      if (tags.some((x) => x === tag)) total += 60;
      else if (!strict && tags.some((x) => x.startsWith(tag))) total += 20;
      else return 0;
      continue;
    }
    let score = 0;
    if (wordIn(title, term)) score = title.startsWith(term) ? 120 : 100;
    else if (wordIn(series, term)) score = 80;
    else if (tags.some((x) => x === term)) score = 60;
    else {
      haystack ??= fold([item.title, item.series, ...tags, item.summary, item.languageName,
        LANGUAGES[item.language], LANGUAGES[item.language] && t(LANGUAGES[item.language]),
        COUNTRIES[item.country], COUNTRIES[item.country] && t(COUNTRIES[item.country])].filter(Boolean).join('\n'));
      if (wordIn(haystack, term)) score = 10;
      else if (!strict) {
        if (title.includes(term)) score = 30;
        else if (series.includes(term)) score = 25;
        else if (tags.some((x) => x.startsWith(term))) score = 20;
        else if (haystack.includes(term)) score = 3;
      }
    }
    if (!score) return 0;
    total += score;
  }
  const phrase = terms.join(' ');
  if (terms.length > 1 || !terms[0].startsWith('#')) {
    if (title === phrase) total += 400;
    else if (title.includes(phrase)) total += 200;
    else if (series.includes(phrase)) total += 100;
  }
  return total;
}

// NIP-09: só o próprio autor pode apagar.
function isDeletedBy(item, del) {
  if (del.pubkey !== item.pubkey) return false;
  return del.tags.some((t) =>
    (t[0] === 'e' && t[1] === item.id) ||
    (t[0] === 'a' && item.address && t[1] === item.address && del.created_at >= item.createdAt));
}

/** Um título aparece no formato dele e também no tipo (ex.: série e anime). */
export const inCategory = (item, category) => item.format === category || item.style === category;

export const keyOf = (item) => item.address || item.id;

export function fold(text) {
  return String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

// Episódios só são agrupados quando vêm do mesmo autor, para que um terceiro
// não consiga inserir um "episódio" na série de outra pessoa.
export const seriesKey = (item) => (item.series ? `${item.pubkey}|${fold(item.series)}` : null);

/** Junta episódios em um único cartão. */
export function groupSeries(items) {
  const out = [];
  const byKey = new Map();
  for (const item of items) {
    const key = seriesKey(item);
    if (!key) { out.push({ ...item, episodes: null }); continue; }
    let group = byKey.get(key);
    if (!group) {
      group = { ...item, title: item.series, episodes: [] };
      byKey.set(key, group);
      out.push(group);
    }
    group.episodes.push(item);
  }
  for (const group of byKey.values()) {
    group.episodes.sort(compareEpisodes);
    const head = group.episodes[0];
    Object.assign(group, { id: head.id, address: head.address, image: group.episodes.find((e) => e.image)?.image || '' });
  }
  return out;
}

export function compareEpisodes(a, b) {
  return (a.season ?? 1) - (b.season ?? 1) || (a.episode ?? 1e6) - (b.episode ?? 1e6) || a.publishedAt - b.publishedAt;
}
