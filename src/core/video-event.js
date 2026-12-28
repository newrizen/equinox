// Conversão entre eventos NIP-71 e os itens do catálogo.
// As convenções próprias do Equinox estão documentadas em docs/PROTOCOL.md.
import { parseSource, safeHttpsUrl } from './sources.js';
import { STREMSTR_TAG, stremstrMedia, postTitle } from './selection.js';
import { languageTags, readLanguage, LANGUAGE_NAMESPACES } from './languages.js';
import { t } from './i18n.js';

export const VIDEO_KINDS = [21, 22, 34235, 34236];
// Rótulos em inglês; a interface traduz com t().
// Um título tem um formato e, se for o caso, também um tipo (anime, animação ou documentário).
export const FORMATS = { filme: 'Movies', serie: 'Series', curta: 'Short films', outro: 'Others' };
export const STYLES = { anime: 'Anime', animacao: 'Animation', liveaction: 'Live-action', documentario: 'Documentaries', entrevista: 'Interviews' };
export const CATEGORIES = { ...FORMATS, ...STYLES };
export const FORMAT_SINGULAR = { filme: 'Movie', serie: 'TV series', curta: 'Short film', outro: 'Other' };
export const STYLE_SINGULAR = { anime: 'Anime', animacao: 'Animation', liveaction: 'Live-action', documentario: 'Documentary', entrevista: 'Interview' };

// Em cada grupo a ordem importa: um curta costuma ter também a tag "filme".
export const CATEGORY_TAGS = {
  documentario: ['documentario', 'documentário', 'documentarios', 'documentários', 'documentary', 'documentaries'],
  entrevista: ['entrevista', 'entrevistas', 'interview', 'interviews'],
  anime: ['anime', 'animes'],
  animacao: ['animacao', 'animação', 'animation', 'cartoon', 'cartoons'],
  liveaction: ['liveaction', 'live-action', 'acaoreal', 'ação-real', 'acao-real'],
  serie: ['serie', 'series', 'série', 'séries', 'seriado', 'tvshow', 'tvseries'],
  curta: ['curta', 'curtas', 'curtametragem', 'curta-metragem', 'curtasmetragens', 'shortfilm', 'shortfilms', 'short-film'],
  filme: ['filme', 'filmes', 'movie', 'movies', 'film', 'films', 'cinema'],
  outro: ['outro', 'outros', 'other', 'others'],
};

// País de origem da obra (NIP-32: rótulo no espaço ISO-3166-1). Por enquanto o app só oferece estes dois.
export const COUNTRIES = { BR: 'Brazil', US: 'United States', JP: 'Japan', ES: 'Spain', GB: 'United Kingdom',
  IT: 'Italy', PT: 'Portugal', AR: 'Argentina', MX: 'Mexico', DE: 'Germany', BE: 'Belgium', AU: 'Australia', FR: 'France', KR: 'South Korea', CN: 'China', DK: 'Denmark',
  RU: 'Russia', CA: 'Canada', IN: 'India', SE: 'Sweden', NO: 'Norway', FI: 'Finland', PL: 'Poland', NL: 'Netherlands', IE: 'Ireland', CH: 'Switzerland', AT: 'Austria', GR: 'Greece', TR: 'Turkey', IR: 'Iran', IL: 'Israel', HK: 'Hong Kong', TW: 'Taiwan', TH: 'Thailand', NG: 'Nigeria', EG: 'Egypt', ZA: 'South Africa', CO: 'Colombia', CL: 'Chile', NZ: 'New Zealand', HU: 'Hungary', CZ: 'Czechia', RO: 'Romania', UA: 'Ukraine' };
const COUNTRY_NAMESPACE = 'ISO-3166-1';
const isCountryTag = (t) => (t[0] === 'L' && t[1] === COUNTRY_NAMESPACE) || (t[0] === 'l' && t[2] === COUNTRY_NAMESPACE);
/** O código de país (duas letras maiúsculas) do evento, ou ''. */
export function readCountry(tags) {
  const code = tags.find((t) => t[0] === 'l' && t[2] === COUNTRY_NAMESPACE)?.[1] || '';
  return /^[A-Za-z]{2}$/.test(code) ? code.toUpperCase() : '';
}

/** Os links de um campo de texto: um por linha. Espaços dentro de uma linha fazem parte do endereço. */
export const linesOf = (text) => String(text || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

const NSFW_TAGS = new Set(['nsfw', 'porn', 'porno', 'hentai', 'xxx', 'adult', 'sex', 'nude', 'nudes']);

const first = (ev, name) => ev.tags.find((t) => t[0] === name)?.[1];
const all = (ev, name) => ev.tags.filter((t) => t[0] === name);
const clip = (s, n) => String(s || '').slice(0, n);
const toInt = (v) => (/^\d{1,5}$/.test(v || '') ? Number(v) : null);
// "nome" e "#nome" são a mesma hashtag: guardada e lida sem o #.
// Para navegar, a hashtag perde os acentos ("ação" e "acao" viram a mesma, "àquele" vira "aquele") e as de uma
// letra só ("e", "é", "È"...) são descartadas. O evento publicado não muda: a edição lê as tags originais.
// Pontos saem (".acao", "ac.ao" e "acao." viram "acao"; "." sozinho some) e "ficção científica" vira "ficcaocientifica".
// Também: "baseado em fatos reais" vira baseadoemfatosreais; educar, educação e educativo viram educacional.
export const plainTag = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/\./g, '').replace(/ficcao[\s_-]*cientifica/g, 'ficcaocientifica')
  .replace(/basead[oa][\s_-]*em[\s_-]*fatos[\s_-]*reais/g, 'baseadoemfatosreais')
  .replace(/^(?:educar|educacao|educativo|educativa)$/, 'educacional');
// Artigos e preposições soltos não são hashtags.
export const STOP_TAGS = new Set(['a', 'o', 'de', 'da', 'do', 'em', 'na', 'no']);
export const keepTag = (tag) => Boolean(tag) && !/^[a-z]$/.test(tag) && !STOP_TAGS.has(tag);

/**
 * Hashtags digitadas no formulário, separadas por espaço, vírgula ou #. Frases conhecidas viram uma hashtag só
 * ("ficção científica", "baseado em fatos reais"), educar/educação/educativo viram "educacional" e artigos e
 * preposições soltos (a, o, de, da, do, em, na, no) ficam de fora.
 */
export function formTags(text) {
  const phrased = String(text || '').normalize('NFC').toLowerCase()
    .replace(/fic[cç][aãáâ]o[\s_.-]*cient[ií]fica/g, ' ficcaocientifica ')
    .replace(/basead[oa][\s_-]*em[\s_-]*fatos[\s_-]*reais/g, ' baseadoemfatosreais ');
  return phrased.split(/[\s,#]+/).filter(Boolean)
    .map((tag) => (/^(?:educar|educa[cç][aã]o|educativo|educativa)$/.test(tag) ? 'educacional' : tag))
    .filter((tag) => !STOP_TAGS.has(tag));
}
/** A palavra no formato padrão de hashtag: minúscula, sem acento, pontuação nem hífen ("Ação!" → "acao"). Vazio se for só uma palavra solta. */
export function standardTag(word) {
  const [tag] = formTags(String(word || '').replace(/[.'’]/g, ''));
  return String(tag || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
}

/** Junta uma palavra às hashtags já escritas, no formato padrão, sem repetir; "ficção científica" e "baseado em fatos reais" viram uma só. */
export function addTag(tags, word) {
  const tag = standardTag(word);
  if (!tag) return tags;
  let list = [...tags, tag];
  const tail = (n) => list.slice(-n).join(' ');
  if (tail(2) === 'ficcao cientifica') list = [...list.slice(0, -2), 'ficcaocientifica'];
  else if (/^basead[oa] fatos reais$/.test(tail(3))) list = [...list.slice(0, -3), 'baseadoemfatosreais'];
  return [...new Set(list)];
}

const hashtagsOf = (ev) => [...new Set(all(ev, 't').map((t) => plainTag(clip(String(t[1] || '').replace(/^#+/, ''), 50))).filter(keepTag))];
// O mesmo filtro adulto vale para vídeos NIP-71 e para posts.
const isAdult = (ev, hashtags) => ev.tags.some((t) => t[0] === 'content-warning') || hashtags.some((t) => NSFW_TAGS.has(t));

/** Post de texto (kind 1): só entra pela regra do Stremstr (#kinostr com imagem e vídeo). */
function parsePost(ev) {
  const hashtags = hashtagsOf(ev);
  const media = stremstrMedia(ev.content);
  const stremstr = hashtags.includes(STREMSTR_TAG) && Boolean(media.image && media.video);
  if (!stremstr) return null;
  const sources = [];
  // O vídeo que o Stremstr escolheria vem primeiro; os demais links são alternativas.
  for (const raw of [media.video, ...media.urls]) {
    const source = raw && parseSource(raw);
    if (source && !sources.some((s) => s.url === source.url)) sources.push(source);
  }
  if (!sources.length) return null;
  const kinds = classify(hashtags);
  // Sem nenhuma indicação, um post é tratado como filme.
  if (!kinds.format && !kinds.style) Object.assign(kinds, { format: 'filme', category: 'filme' });
  const { title, summary } = postTitle(ev.content);
  return {
    id: ev.id, pubkey: ev.pubkey, kind: 1, address: null,
    createdAt: ev.created_at, publishedAt: ev.created_at,
    title, summary: clip(summary, 12000),
    image: [media.image, ...sources.map((s) => s.thumb)].find((u) => safeHttpsUrl(u)) || '',
    tags: hashtags.slice(0, 30),
    ...kinds,
    series: '', season: null, episode: null, duration: null,
    free: false, nsfw: isAdult(ev, hashtags), sources, originUrl: '', country: '', ...readLanguage(ev.tags),
    event: ev,
  };
}

/** NIP-71 só entra no catálogo se tiver sido publicado com a marca do Equinox. */
export const isSelected = (item) => item.kind === 1 || item.tags.includes('equinox');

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

function detectIn(group, set) {
  return Object.keys(CATEGORY_TAGS).find((key) => Object.hasOwn(group, key) && CATEGORY_TAGS[key].some((n) => set.has(n))) || '';
}

/** Formato e tipo a partir das hashtags; `category` é o principal (o tipo, quando há). */
export function classify(tags, marker = '') {
  const set = new Set(tags.map((t) => t.toLowerCase()));
  const format = (Object.hasOwn(FORMATS, marker) && marker) || detectIn(FORMATS, set);
  const style = (Object.hasOwn(STYLES, marker) && marker) || detectIn(STYLES, set);
  return { format, style, category: marker || style || format || 'outro' };
}

export const detectCategory = (tags) => classify(tags).category;

export function addressOf(ev) {
  if (ev.kind < 30000 || ev.kind >= 40000) return null;
  return `${ev.kind}:${ev.pubkey}:${first(ev, 'd') || ''}`;
}

/** @returns {object|null} null quando o evento não tem nenhuma fonte aceita */
export function parseVideoEvent(ev) {
  if (!ev || !Array.isArray(ev.tags)) return null;
  if (ev.kind === 1) return parsePost(ev);
  if (!VIDEO_KINDS.includes(ev.kind)) return null;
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

  const hashtags = hashtagsOf(ev);
  const image = [first(ev, 'image'), first(ev, 'thumb'), ...images, ...sources.map((s) => s.thumb)]
    .find((u) => safeHttpsUrl(u)) || '';
  const title = clip(first(ev, 'title') || first(ev, 'alt') || String(ev.content || '').split('\n')[0] || t('Untitled'), 200);

  return {
    id: ev.id,
    pubkey: ev.pubkey,
    kind: ev.kind,
    address: addressOf(ev),
    createdAt: ev.created_at,
    publishedAt: Number(first(ev, 'published_at')) || ev.created_at,
    title,
    summary: clip(ev.content || first(ev, 'summary'), 12000),
    image,
    tags: hashtags.slice(0, 30),
    ...classify(hashtags),
    series: clip(first(ev, 'series'), 200).trim(),
    season: toInt(first(ev, 'season')),
    episode: toInt(first(ev, 'episode')),
    duration: Number(first(ev, 'duration')) || duration,
    free: ev.tags.some((t) => t[0] === 'free-content' && t[1] === 'self-declared'),
    nsfw: isAdult(ev, hashtags),
    sources,
    // Página que o botão "Abrir na Fonte" abre, se diferente do vídeo (tag origin, NIP-71).
    originUrl: safeHttpsUrl(all(ev, 'origin')[0]?.[3])?.href || '',
    // Site oficial da obra, para o botão "Link Oficial" (tag official, só do Equinox).
    officialUrl: safeHttpsUrl(all(ev, 'official')[0]?.[1])?.href || '',
    country: readCountry(ev.tags),
    ...readLanguage(ev.tags),
    event: ev,
  };
}

// Tags que o formulário reescreve. Todas as outras sobrevivem a uma edição.
const MANAGED = new Set(['d', 'title', 'published_at', 'alt', 'imeta', 'url', 'm', 'image', 'thumb', 'summary',
  'series', 'season', 'episode', 'content-warning', 'free-content', 'origin', 'official', 'language-name', 't']);

export const isEditable = (item) => Boolean(item?.event && (item.kind === 34235 || item.kind === 34236));

// Sinônimo de uma categoria NÃO escolhida mudaria a classificação do título.
// Um curta também é um filme: "movie" ou "cinema" podem ficar nele.
const conflictsWith = (tag, chosen) => Object.entries(CATEGORY_TAGS).some(([key, names]) => names.includes(tag)
  && !chosen.includes(key) && !(key === 'filme' && chosen.includes('curta')));
/** Hashtags digitadas que o app descarta por serem sinônimo de outra categoria (mudariam a classificação do título). */
export function ignoredHashtags(form) {
  const chosen = [form.category, form.style].filter(Boolean);
  return formTags(form.hashtags).filter((t) => conflictsWith(t, chosen));
}
/** Hashtags digitadas que o app já aplica sozinho (o formato, o tipo escolhido e "equinox"): não mudam nada. */
export function redundantHashtags(form) {
  const own = new Set([form.category, form.style, 'equinox'].filter(Boolean));
  for (const key of [form.category, form.style]) for (const name of CATEGORY_TAGS[key] || []) own.add(name);
  return formTags(form.hashtags).filter((t) => own.has(t));
}
const isLanguageTag = (t) => t[0] === 'language-name' ||
  (t[0] === 'L' && LANGUAGE_NAMESPACES.includes(t[1])) || (t[0] === 'l' && LANGUAGE_NAMESPACES.includes(t[2]));

/** Preenche o formulário de edição a partir de um evento já publicado. */
export function formFromEvent(ev) {
  const item = parseVideoEvent(ev);
  const metaImages = all(ev, 'imeta').flatMap((t) => parseImeta(t).image);
  const autoThumbs = new Set(item.sources.map((s) => s.thumb));
  return {
    title: item.title,
    // Publicações antigas só com o tipo (ex.: anime) recebem um formato pelo que têm.
    category: item.format || (item.series || item.episode !== null ? 'serie' : 'filme'),
    style: item.style,
    series: item.series,
    season: item.season === null ? '' : String(item.season),
    episode: item.episode === null ? '' : String(item.episode),
    links: item.sources.map((s) => s.url).join('\n'),
    originUrl: item.originUrl,
    officialUrl: item.officialUrl,
    language: item.language,
    languageName: item.languageName,
    country: item.country,
    image: first(ev, 'image') || first(ev, 'thumb') || metaImages.find((u) => !autoThumbs.has(u)) || '',
    summary: ev.content || first(ev, 'summary') || '',
    hashtags: all(ev, 't').map((t) => t[1]).filter((t) => t && !['equinox', item.format, item.style].includes(t.toLowerCase())).join(' '),
    nsfw: item.nsfw,
    free: item.free,
  };
}

/**
 * Monta o evento (ainda sem assinatura) a partir do formulário de publicação.
 * Com `previous`, gera uma nova versão do mesmo título (mesmo endereço).
 * Lança Error com mensagem para o usuário.
 */
export function buildVideoEvent(form, now = Math.floor(Date.now() / 1000), dTag = randomId(), previous = null) {
  const title = (form.title || '').trim();
  if (!title) throw new Error(t('Enter a title.'));
  const style = form.style || '';
  if (!Object.hasOwn(FORMATS, form.category) || (style && !Object.hasOwn(STYLES, style))) throw new Error(t('Choose a category.'));
  const links = linesOf(form.links);
  if (!links.length) throw new Error(t('Enter at least one video link.'));

  // Metadados que já existiam para cada link (mime, dimensão, espelhos...).
  const oldImeta = (previous ? all(previous, 'imeta') : []).map((tag) => {
    const meta = parseImeta(tag);
    return { tag, meta, source: parseSource(meta.url, { mime: meta.m }) };
  });
  const sources = [];
  for (const link of links) {
    const known = oldImeta.find((o) => o.source && (o.meta.url === link || o.source.url === link));
    // Um arquivo recém-enviado pode vir sem extensão: o tipo é conhecido pelo envio.
    const source = known ? known.source : parseSource(link, { mime: form.uploads?.[link]?.mime });
    if (!source) throw new Error(t('Unsupported link: {link}', { link: clip(link, 80) }));
    if (!sources.some((s) => s.url === source.url)) sources.push(source);
  }
  const image = (form.image || '').trim();
  if (image && !safeHttpsUrl(image)) throw new Error(t('The cover must be an https link.'));
  const originRaw = (form.originUrl || '').trim();
  const origin = originRaw ? safeHttpsUrl(originRaw) : null;
  if (originRaw && !origin) throw new Error(t('The source link must be https.'));
  const officialRaw = (form.officialUrl || '').trim();
  const official = officialRaw ? safeHttpsUrl(officialRaw) : null;
  if (officialRaw && !official) throw new Error(t('The official link must be https.'));

  if (previous && !(previous.kind === 34235 || previous.kind === 34236)) {
    throw new Error(t('This type of post cannot be edited.'));
  }
  const d = previous ? first(previous, 'd') || '' : dTag;
  const publishedAt = (previous && first(previous, 'published_at')) || String(previous ? previous.created_at : now);
  const oldCover = previous ? formFromEvent(previous).image : '';

  // 34235 é endereçável: permite editar sem duplicar o título.
  const tags = [['d', d], ['title', title], ['published_at', publishedAt], ['alt', t('Video: {title}', { title })]];
  for (const source of sources) {
    const old = oldImeta.find((o) => o.source?.url === source.url);
    let imeta;
    if (old) {
      imeta = [...old.tag];
      if (image !== oldCover) {
        imeta = imeta.filter((entry, i) => i === 0 || !String(entry).startsWith('image '));
        const thumb = image || source.thumb;
        if (thumb) imeta.push(`image ${thumb}`);
      }
    } else {
      imeta = ['imeta', `url ${source.url}`];
      if (source.mime) imeta.push(`m ${source.mime}`);
      const thumb = image || source.thumb;
      if (thumb) imeta.push(`image ${thumb}`);
      const upload = form.uploads?.[source.url];
      if (upload?.sha256) imeta.push(`x ${upload.sha256}`);
      if (upload?.size) imeta.push(`size ${upload.size}`);
    }
    tags.push(imeta);
    if (source.player !== 'video') tags.push(['r', source.url]);
  }
  // Faixas que o app não toca (áudio, outros formatos) não são apagadas.
  tags.push(...oldImeta.filter((o) => !o.source && !o.meta.fallback.some((u) => parseSource(u, { mime: o.meta.m }))).map((o) => o.tag));
  if (image) tags.push(['image', image]);
  if (origin) {
    const oldOrigin = previous && all(previous, 'origin').find((t) => t[3] === originRaw);
    const platform = origin.hostname.replace(/^www\./, '');
    tags.push(oldOrigin || ['origin', platform, parseSource(origin.href)?.id || origin.pathname, origin.href]);
  }
  if (previous) tags.push(...all(previous, 'origin').filter((t) => !safeHttpsUrl(t[3])));
  if (official) tags.push(['official', official.href]);
  if (previous) tags.push(...all(previous, 'official').filter((t) => !safeHttpsUrl(t[1])));
  const extra = formTags(form.hashtags);
  const chosen = [form.category, style].filter(Boolean);
  const keptExtra = extra.filter((t) => !conflictsWith(t, chosen));
  for (const t of new Set([...chosen, 'equinox', ...keptExtra])) tags.push(['t', t]);
  if (form.category === 'serie') {
    const series = (form.series || '').trim();
    if (series) tags.push(['series', series]);
    for (const key of ['season', 'episode']) {
      const value = String(form[key] ?? '').trim();
      if (!value) continue;
      if (toInt(value) === null) throw new Error(t('Season and episode must be numbers.'));
      tags.push([key, value]);
    }
  }
  // Idioma não alterado: mantém os rótulos originais, inclusive códigos que o app não lista.
  const before = previous && readLanguage(previous.tags);
  const unchanged = before && before.language === (form.language || '') &&
    (form.language !== 'other' || before.languageName === (form.languageName || '').trim());
  tags.push(...(unchanged ? previous.tags.filter(isLanguageTag) : languageTags(form.language, form.languageName)));
  // País de origem: se não mudou, mantém os rótulos originais (inclusive um código que o app não lista).
  const country = (form.country || '').toUpperCase();
  if (country && !/^[A-Z]{2}$/.test(country)) throw new Error(t('Choose a valid country.'));
  if (previous && readCountry(previous.tags) === country) tags.push(...previous.tags.filter(isCountryTag));
  else if (country) tags.push(['L', COUNTRY_NAMESPACE], ['l', country, COUNTRY_NAMESPACE]);
  if (form.free) tags.push(['free-content', 'self-declared']);
  if (form.nsfw) tags.push((previous && all(previous, 'content-warning')[0]) || ['content-warning', t('Adult content')]);

  if (previous) {
    for (const tag of previous.tags) {
      if (MANAGED.has(tag[0])) continue;
      if (isLanguageTag(tag) || isCountryTag(tag)) continue;
      // Um "r" que apontava para um vídeo é recriado acima; os demais ficam.
      if (tag[0] === 'r' && parseSource(tag[1])) continue;
      tags.push(tag);
    }
  }
  return {
    kind: previous ? previous.kind : 34235,
    created_at: previous ? Math.max(now, previous.created_at + 1) : now,
    tags,
    content: (form.summary || '').trim(),
  };
}

function randomId() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}
