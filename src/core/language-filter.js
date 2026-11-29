// Filtro "Idioma do conteúdo" dos Ajustes. Regras descritas em docs/PROTOCOL.md.
import { LANGUAGES } from './languages.js';

/** Opções do seletor. "Universal" entra em qualquer idioma e "Outro" não é um idioma específico. */
export const FILTER_LANGUAGES = Object.fromEntries(Object.entries(LANGUAGES).filter(([code]) => code !== 'universal' && code !== 'other'));

// words: palavras inteiras no texto. codes: siglas aceitas só como [xx], (xx) ou {xx}, porque
// soltas se confundem com palavras comuns ("en", "es", "it", "de"). locales: formas como en-US.
// scripts: nomes em escritas sem separação confiável de palavras. archive: valores do campo "language".
const RULES = {
  pt: { words: ['portugues', 'português', 'pt', 'br'], codes: [], locales: [], archive: ['por', 'pt', 'pt-br', 'pt-pt', 'portuguese', 'portugues', 'português'] },
  en: { words: ['english', 'inglês', 'ingles'], codes: ['en', 'eng'], locales: ['en-us', 'en-gb'], archive: ['eng', 'en', 'english'] },
  es: { words: ['español', 'espanol', 'espanhol', 'spanish', 'castellano'], codes: ['es', 'esp'], locales: ['es-es', 'es-la', 'es-mx'], archive: ['spa', 'es', 'spanish', 'español'] },
  fr: { words: ['français', 'francais', 'francês', 'french'], codes: ['fr', 'fre'], locales: ['fr-fr', 'fr-ca'], archive: ['fre', 'fra', 'fr', 'french', 'français'] },
  de: { words: ['deutsch', 'german', 'alemão', 'alemao'], codes: ['de', 'ger'], locales: ['de-de'], archive: ['ger', 'deu', 'de', 'german', 'deutsch'] },
  it: { words: ['italiano', 'italian'], codes: ['ita'], locales: ['it-it'], archive: ['ita', 'it', 'italian', 'italiano'] },
  ja: { words: ['japanese', 'japonês', 'japones', 'nihongo'], scripts: ['日本語'], codes: ['ja', 'jpn'], locales: ['ja-jp'], archive: ['jpn', 'ja', 'japanese'] },
  ko: { words: ['korean', 'coreano'], scripts: ['한국어'], codes: ['ko', 'kor'], locales: ['ko-kr'], archive: ['kor', 'ko', 'korean'] },
  zh: { words: ['chinese', 'chinês', 'chines', 'mandarin', 'mandarim'], scripts: ['中文', '汉语', '漢語'], codes: ['zh', 'chi'], locales: ['zh-cn', 'zh-tw', 'zh-hk'], archive: ['chi', 'zho', 'zh', 'chinese', 'mandarin'] },
  ru: { words: ['russian', 'russo', 'русский'], codes: ['ru', 'rus'], locales: ['ru-ru'], archive: ['rus', 'ru', 'russian'] },
  ar: { words: ['arabic', 'árabe', 'arabe'], scripts: ['العربية'], codes: ['ara'], locales: ['ar-sa', 'ar-eg'], archive: ['ara', 'ar', 'arabic'] },
  hi: { words: ['hindi'], scripts: ['हिन्दी', 'हिंदी'], codes: [], locales: ['hi-in'], archive: ['hin', 'hi', 'hindi'] },
};
const ARCHIVE_UNIVERSAL = 'zxx'; // código ISO de "sem conteúdo linguístico" (mudo, por exemplo)

const EDGE_BEFORE = '(?<![\\p{L}\\p{M}\\p{N}])';
const EDGE_AFTER = '(?![\\p{L}\\p{M}\\p{N}])';
// Casos em que a sigla não é idioma: "Pt. 2" / "pt II" (parte) e "BR-Rip" / "BR Disk".
const NOT_AFTER = {
  pt: '(?![ .#-]*(?:\\d{1,2}|[ivx]+)(?![\\p{L}\\p{N}]))',
  br: '(?![ ._-]?(?:rip|disk)(?![\\p{L}]))',
};

const PATTERNS = Object.fromEntries(Object.entries(RULES).map(([code, rule]) => {
  const parts = [`${EDGE_BEFORE}(?:${rule.words.map((w) => w + (NOT_AFTER[w] || '')).join('|')})${EDGE_AFTER}`];
  if (rule.codes.length) parts.push(`[\\[({]\\s*(?:${rule.codes.join('|')})\\s*[\\])}]`);
  if (rule.locales.length) parts.push(`${EDGE_BEFORE}(?:${rule.locales.join('|').replace(/-/g, '[-_]')})${EDGE_AFTER}`);
  if (rule.scripts) parts.push(rule.scripts.join('|'));
  return [code, new RegExp(parts.join('|'), 'u')];
}));

// Endereços não contam: "site.com.br" não quer dizer que o vídeo está em português.
const clean = (text) => String(text).normalize('NFC')
  .replace(/(https?:\/\/|nostr:|www\.)\S+/gi, ' ')
  .replace(/\S+@\S+/g, ' ')
  .replace(/[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)*\.(com|net|org|gov|edu|tv)(\.(br|pt))?(?![\p{L}\p{N}])(\/\S*)?/giu, ' ')
  .replace(/<[^>]*>/g, ' ')
  .toLowerCase();

export function textMentionsLanguage(text, code) {
  return Boolean(PATTERNS[code]?.test(clean(text)));
}

/** Converte o campo "language" do Internet Archive nos códigos do app. */
export function archiveLanguages(value) {
  const values = [value].flat().filter(Boolean)
    .flatMap((v) => String(v).normalize('NFC').toLowerCase().split(/[;,/]/)).map((v) => v.trim());
  const found = Object.keys(RULES).filter((code) => values.some((v) => RULES[code].archive.includes(v)));
  if (values.includes(ARCHIVE_UNIVERSAL)) found.push('universal');
  return found;
}

/** Trecho de busca que restringe o Internet Archive ao idioma escolhido. */
export function archiveLanguageQuery(code) {
  const rule = RULES[code];
  if (!rule) return '';
  const quote = (list) => list.map((v) => (/^[a-z]+$/.test(v) ? v : `"${v}"`)).join(' OR ');
  const words = quote([...rule.words, ...rule.locales, ...(rule.scripts || [])]);
  return `(language:(${quote([...rule.archive, ARCHIVE_UNIVERSAL])}) OR title:(${words}) OR subject:(${words}))`;
}

/** Sem idioma escolhido ("Geral"), tudo passa. */
export function matchesLanguage(item, code) {
  if (!code) return true;
  const marked = [item.language, ...(item.spoken || [])];
  if (marked.includes(code) || marked.includes('universal')) return true;
  const text = [item.title, item.series, item.summary, item.languageName, item.subject,
    (item.tags || []).join(' '), item.event?.content].filter(Boolean).join('\n');
  return textMentionsLanguage(text, code);
}
