// Lista de episódios de uma série no formulário de publicação. Módulo puro, coberto por test/episodes.test.mjs.
import { compareEpisodes } from './catalog.js';

export const MAX_EPISODES = 100;

const toNumber = (value, fallback) => {
  const n = Number.parseInt(String(value ?? '').trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

/**
 * Cada bloco do formulário é uma temporada: { season, first, text }. Cada linha de `text` é um episódio, numerado a
 * partir de `first`; só o primeiro endereço da linha é o episódio (o que vier depois na mesma linha são fontes
 * alternativas dele). Linhas em branco são ignoradas.
 * @returns {Array<{season:number, episode:number, link:string, alternates:string[]}>}
 */
export function planEpisodes(blocks) {
  const out = [];
  for (const block of blocks || []) {
    const season = toNumber(block.season, 1);
    let episode = toNumber(block.first, 1);
    for (const raw of String(block.text || '').split(/\r?\n/)) {
      const [link, ...alternates] = raw.split(/[\s,]+/).filter(Boolean);
      if (!link) continue;
      out.push({ season, episode, link, alternates });
      episode += 1;
    }
  }
  return out;
}

/** O inverso, para editar: uma temporada por bloco, com a primeira fonte de cada episódio. */
export function blocksFromItems(items) {
  const blocks = [];
  for (const item of [...items].sort(compareEpisodes)) {
    const season = item.season ?? 1;
    let block = blocks.find((b) => b.season === String(season));
    if (!block) { block = { season: String(season), first: item.episode === null || item.episode === undefined ? '1' : String(item.episode), lines: [] }; blocks.push(block); }
    block.lines.push(item.sources[0]?.url || '');
  }
  return blocks.map(({ season, first, lines }) => ({ season, first, text: lines.join('\n') }));
}

/** Fontes extras (depois da primeira) que todos os episódios têm em comum: o campo "Outras fontes" do conjunto. */
export function commonExtras(items) {
  if (!items.length || items.length < 2) return [];
  const firsts = new Set(items.map((item) => item.sources[0]?.url));
  const extras = items.map((item) => item.sources.slice(1).map((s) => s.url));
  // Um endereço que é o episódio de outro item nunca é "fonte em comum".
  return extras[0].filter((url) => !firsts.has(url) && extras.every((list) => list.includes(url)));
}

/** Título base dos episódios ("Série · Episódio 3" → "Série"). */
export function baseTitle(item) {
  const match = /^(.*?) · [^·]+ \d+$/.exec(item.title || '');
  return match ? match[1] : item.series || item.title || '';
}
