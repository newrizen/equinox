// Idioma do conteúdo, gravado como rótulo NIP-32. Ver docs/PROTOCOL.md.
import { t } from './i18n.js';

export const LANGUAGES = {
  universal: 'Universal',
  pt: 'Portuguese',
  en: 'English',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  it: 'Italian',
  ja: 'Japanese',
  ko: 'Korean',
  zh: 'Chinese',
  ru: 'Russian',
  ar: 'Arabic',
  hi: 'Hindi',
  other: 'Other',
};

const ISO = 'ISO-639-1';
const OWN = 'equinox-language';
export const LANGUAGE_NAMESPACES = [ISO, OWN];

export function languageTags(code, otherName = '') {
  if (!Object.hasOwn(LANGUAGES, code)) return [];
  const namespace = code === 'universal' || code === 'other' ? OWN : ISO;
  const tags = [['L', namespace], ['l', code, namespace]];
  const name = String(otherName).trim().slice(0, 60);
  if (code === 'other' && name) tags.push(['language-name', name]);
  return tags;
}

export function readLanguage(tags) {
  const label = tags.find((t) => t[0] === 'l' && LANGUAGE_NAMESPACES.includes(t[2]));
  if (!label) return { language: '', languageName: '' };
  const language = Object.hasOwn(LANGUAGES, label[1]) ? label[1] : 'other';
  const custom = tags.find((t) => t[0] === 'language-name')?.[1];
  // Código ISO que não está na lista é mostrado como "Outro (código)".
  const languageName = language === 'other' ? String(custom || (label[1] === 'other' ? '' : label[1])).slice(0, 60) : '';
  return { language, languageName };
}

export function languageText(item) {
  if (!item.language) return '';
  return item.language === 'other' && item.languageName ? item.languageName : t(LANGUAGES[item.language]);
}
