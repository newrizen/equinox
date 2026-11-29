// Seções "Documentário", "Internet" e "Clássicos": busca ao vivo no Internet Archive.
import { parseSource } from './sources.js';
import { archiveLanguages, archiveLanguageQuery } from './language-filter.js';

const CLASSICS = 'feature_films OR classic_cartoons OR classic_tv';
const NEWS = 'tvnews OR tvarchive'; // noticiários gravados não são filmes
const DOC_WORDS = 'documentary OR documentaries OR documentario OR "documentário" OR documental';

export const ARCHIVE_SHELVES = {
  documentario: { label: 'Documentários', category: 'documentario',
    query: `mediatype:(movies) AND (subject:(${DOC_WORDS}) OR title:(${DOC_WORDS})) AND -collection:(${NEWS})` },
  internet: { label: 'Internet', category: 'internet',
    query: `mediatype:(movies) AND -collection:(${CLASSICS} OR ${NEWS})` },
  filme: { label: 'Filmes clássicos', category: 'filme', classic: true, query: 'collection:(feature_films) AND mediatype:(movies)' },
  animacao: { label: 'Animação clássica', category: 'animacao', classic: true, query: 'collection:(classic_cartoons) AND mediatype:(movies)' },
  serie: { label: 'TV clássica', category: 'serie', classic: true, query: 'collection:(classic_tv) AND mediatype:(movies)' },
};

// O Archive não tem um marcador confiável de conteúdo adulto: o filtro é por palavras.
const ADULT_WORDS = ['porn', 'porno', 'pornô', 'pornography', 'pornografia', 'xxx', 'hentai', 'erotic', 'erotica', 'nsfw', 'adult'];
const ADULT = new RegExp(`(^|[^\\p{L}])(${ADULT_WORDS.join('|')})(?![\\p{L}])`, 'iu');

export function archiveSearchUrl(shelf, text = '', page = 1, showNsfw = false, language = '') {
  const words = String(text).replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/)
    .filter((w) => w && !/^(AND|OR|NOT)$/.test(w));
  const parts = [`(${ARCHIVE_SHELVES[shelf].query})`, '-access-restricted-item:true'];
  if (!showNsfw) {
    const list = ADULT_WORDS.join(' OR ');
    parts.push('-collection:(deemphasize)', `-subject:(${list} OR sex)`, `-title:(${list})`);
  }
  if (archiveLanguageQuery(language)) parts.push(archiveLanguageQuery(language));
  if (words.length) parts.push(`title:(${words.join(' AND ')})`);
  const params = new URLSearchParams();
  params.set('q', parts.join(' AND '));
  for (const field of ['identifier', 'title', 'description', 'year', 'subject', 'collection', 'language']) params.append('fl[]', field);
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
  const flags = [doc.identifier, doc.title, doc.subject, doc.collection].map(text).join(' | ').replace(/[_-]/g, ' ');
  return {
    id: `ia:${source.id}`, address: null, pubkey: null, kind: null,
    title: text(doc.title) || source.id,
    summary: text(doc.description).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 2000),
    image: source.thumb, category: ARCHIVE_SHELVES[shelf]?.category || 'filme', tags: [], series: '', season: null, episode: null,
    year: text(doc.year), duration: null, nsfw: ADULT.test(flags) || /deemphasize/i.test(flags), publishedAt: 0, createdAt: 0,
    sources: [source], episodes: null,
    spoken: archiveLanguages(doc.language), subject: text(doc.subject).slice(0, 500),
  };
}
