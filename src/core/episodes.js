// Lista de episódios de uma série no formulário de publicação. Módulo puro, coberto por test/episodes.test.mjs.
import { compareEpisodes } from './catalog.js';

export const MAX_EPISODES = 100;

const toNumber = (value, fallback) => {
  const n = Number.parseInt(String(value ?? '').trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

/**
 * Cada linha é um episódio; uma linha em branco começa a temporada seguinte. A numeração começa em
 * `firstSeason` (padrão 1) e `firstEpisode` (padrão 1), e volta a `firstEpisode` a cada temporada.
 */
export function parseEpisodeLines(text, firstSeason, firstEpisode) {
  const startSeason = toNumber(firstSeason, 1);
  const startEpisode = toNumber(firstEpisode, 1);
  const out = [];
  let season = startSeason;
  let episode = startEpisode;
  let pendingBreak = false;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const link = raw.trim();
    if (!link) { pendingBreak = out.length > 0; continue; }
    if (pendingBreak) { season += 1; episode = startEpisode; pendingBreak = false; }
    out.push({ season, episode, link });
    episode += 1;
  }
  return out;
}

/** O inverso, para editar: a primeira fonte de cada episódio, com linha em branco entre temporadas. */
export function episodeText(items) {
  const lines = [];
  let season = null;
  for (const item of [...items].sort(compareEpisodes)) {
    const current = item.season ?? 1;
    if (season !== null && current !== season) lines.push('');
    season = current;
    lines.push(item.sources[0]?.url || '');
  }
  return lines.join('\n');
}

/** Fontes extras (depois da primeira) que todos os episódios têm em comum: o campo "Links do vídeo" do conjunto. */
export function commonExtras(items) {
  if (!items.length) return [];
  const extras = items.map((item) => item.sources.slice(1).map((s) => s.url));
  return extras[0].filter((url) => extras.every((list) => list.includes(url)));
}

/** Título base dos episódios ("Série · Episódio 3" → "Série"). */
export function baseTitle(item) {
  const match = /^(.*?) · [^·]+ \d+$/.exec(item.title || '');
  return match ? match[1] : item.series || item.title || '';
}
