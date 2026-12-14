// Textos da interface. O inglês é o idioma principal e serve de chave; o português fica em i18n-pt.js.
import { PT } from './i18n-pt.js';
import { ES } from './i18n-es.js';

export const UI_LANGUAGES = { en: 'English', pt: 'Português', es: 'Español' };
let current = 'en';

/** O idioma da interface para uma lista de preferências do aparelho ou do navegador ("pt-BR", "es-419", "en-US"...). */
export function detectUiLanguage(preferred) {
  for (const tag of Array.isArray(preferred) ? preferred : [preferred]) {
    const primary = String(tag || '').toLowerCase().split(/[-_]/)[0];
    if (Object.hasOwn(UI_LANGUAGES, primary)) return primary;
  }
  return 'en';
}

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
