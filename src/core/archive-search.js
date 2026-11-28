// Aba "Acervo": busca ao vivo na API pública do Internet Archive.
import { parseSource } from './sources.js';

export const ARCHIVE_SHELVES = {
  filme: { label: 'Filmes clássicos', query: 'collection:(feature_films) AND mediatype:(movies)' },
  anime: { label: 'Animação clássica', query: 'collection:(classic_cartoons) AND mediatype:(movies)' },
  serie: { label: 'TV clássica', query: 'collection:(classic_tv) AND mediatype:(movies)' },
};

export function archiveSearchUrl(shelf, text = '', page = 1) {
  const words = String(text).replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/)
    .filter((w) => w && !/^(AND|OR|NOT)$/.test(w));
  const params = new URLSearchParams();
  const base = ARCHIVE_SHELVES[shelf].query;
  params.set('q', words.length ? `${base} AND title:(${words.join(' ')})` : base);
  for (const field of ['identifier', 'title', 'description', 'year']) params.append('fl[]', field);
  params.append('sort[]', 'downloads desc');
  params.set('rows', '30');
  params.set('page', String(page));
  params.set('output', 'json');
  return `https://archive.org/advancedsearch.php?${params}`;
}

export function archiveDocToItem(doc, shelf) {
  const source = parseSource(`https://archive.org/details/${doc?.identifier}`);
  if (!source) return null;
  const text = (v) => String(Array.isArray(v) ? v.join(' ') : v ?? '');
  return {
    id: `ia:${source.id}`, address: null, pubkey: null, kind: null,
    title: text(doc.title) || source.id,
    summary: text(doc.description).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 2000),
    image: source.thumb, category: shelf, tags: [], series: '', season: null, episode: null,
    year: text(doc.year), duration: null, nsfw: false, publishedAt: 0, createdAt: 0,
    sources: [source], episodes: null,
  };
}
