import { h, toast } from './dom.js';
import { t, uiLanguage } from '../core/i18n.js';
import { load, save } from './store.js';
import { translateText, cachedTranslation, normalizeSettings, DEFAULT_INSTANCES, PROVIDERS } from '../core/translate.js';

export const translationSettings = () => normalizeSettings(load('translation', null));

/** Textos que a pessoa escolheu ver traduzidos; sobrevivem a um redesenho da tela. */
const shown = new Set();

/**
 * Botão "Traduzir" para um parágrafo: troca o conteúdo pela tradução e volta ao original.
 * `render(texto)` devolve os nós do texto (links, menções) e é usado para os dois.
 */
export function translationControl(paragraph, source, render) {
  const text = String(source || '').trim();
  if (!text) return null;
  const button = h('button', { type: 'button', class: 'link translate-btn', 'data-state': 'idle' }, `🌐 ${t('Translate')}`);
  const paint = (content) => { paragraph.replaceChildren(...[].concat(render(content)).flat(Infinity)); };
  const set = (state, label) => { button.dataset.state = state; button.textContent = label; };
  const showOriginal = () => { paint(text); set('idle', `🌐 ${t('Translate')}`); shown.delete(text); };
  const showTranslation = (done) => { paint(done); set('done', t('Show original')); shown.add(text); paragraph.dataset.translated = 'true'; };
  button.run = async () => {
    if (button.dataset.state === 'loading') return;
    if (button.dataset.state === 'done') { showOriginal(); delete paragraph.dataset.translated; return; }
    set('loading', t('Translating…'));
    try { showTranslation(await translateText(text, uiLanguage(), translationSettings())); } catch {
      set('idle', `🌐 ${t('Translate')}`);
      toast(t('Could not translate. Try another service or instance in Settings.'));
    }
  };
  button.addEventListener('click', () => button.run());
  const already = shown.has(text) && cachedTranslation(text, uiLanguage(), translationSettings());
  if (already) showTranslation(already);
  return button;
}

/** Tradução de uma lista de botões, um por vez. */
export async function translateAll(buttons) {
  const pending = buttons.filter((button) => button.dataset.state === 'idle');
  if (!pending.length) { for (const button of buttons) if (button.dataset.state === 'done') await button.run(); return; }
  for (const button of pending) await button.run();
}

/** Ajustes: serviço, instância e chave opcional. */
export function translationSettingsBox() {
  const current = translationSettings();
  const write = () => save('translation', normalizeSettings({
    provider: provider.value,
    libre: { url: libreUrl.value, key: libreKey.value },
    lingva: { url: lingvaUrl.value },
  }));
  const provider = h('select', { 'aria-label': t('Translation service'), onchange: write },
    ...PROVIDERS.map((id) => h('option', { value: id, selected: current.provider === id }, id === 'libre' ? 'LibreTranslate' : `Lingva (${t('uses Google')})`)));
  const libreUrl = h('input', { type: 'url', value: current.libre.url, placeholder: DEFAULT_INSTANCES.libre[0], 'aria-label': t('LibreTranslate instance'), onchange: write });
  const libreKey = h('input', { type: 'password', value: current.libre.key, placeholder: t('API key (optional)'), 'aria-label': t('LibreTranslate API key'), autocomplete: 'off', onchange: write });
  const lingvaUrl = h('input', { type: 'url', value: current.lingva.url, placeholder: DEFAULT_INSTANCES.lingva[0], 'aria-label': t('Lingva instance'), onchange: write });
  return h('div', { class: 'translation-settings' },
    h('p', { class: 'muted' }, t('Translate comments, descriptions and proposal chats. Free public services: no payment and no account. Leave the address empty to use the public ones.')),
    h('label', null, t('Translation service'), provider),
    h('label', null, t('LibreTranslate instance'), libreUrl),
    h('label', null, t('LibreTranslate API key'), libreKey),
    h('label', null, t('Lingva instance'), lingvaUrl),
    h('p', { class: 'muted' }, t('Lingva sends the text to Google through a proxy. LibreTranslate is open source and does not.')));
}
