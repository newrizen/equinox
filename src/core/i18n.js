// Textos da interface. O inglês é o idioma principal e serve de chave; o português fica em i18n-pt.js.
import { PT } from './i18n-pt.js';
import { ES } from './i18n-es.js';

export const UI_LANGUAGES = { en: 'English', pt: 'Português', es: 'Español' };
let current = 'en';

export function setUiLanguage(code) {
  current = Object.hasOwn(UI_LANGUAGES, code) ? code : 'en';
  return current;
}

export const uiLanguage = () => current;

/** Traduz `text` e preenche marcadores como {name}. */
export function t(text, vars) {
  const table = current === 'pt' ? PT : current === 'es' ? ES : null;
  const out = table && Object.hasOwn(table, text) ? table[text] : text;
  return vars ? out.replace(/\{(\w+)\}/g, (all, key) => (Object.hasOwn(vars, key) ? String(vars[key]) : all)) : out;
}
