// Legendas: o <track> só entende WebVTT, e os itens do Internet Archive costumam trazer .srt.

/** SubRip (.srt) em WebVTT. */
export function srtToVtt(text) {
  const body = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim()
    .replace(/(\d{1,2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
    .replace(/(^|\n)(\d{1,2}:\d{2}),(\d{3})/g, '$1$2.$3');
  return `WEBVTT\n\n${body}\n`;
}

const LANGUAGES = {
  pt: 'Português', por: 'Português', ptbr: 'Português (Brasil)', 'pt-br': 'Português (Brasil)', 'pt_br': 'Português (Brasil)',
  en: 'English', eng: 'English', es: 'Español', spa: 'Español', fr: 'Français', fre: 'Français', fra: 'Français',
  de: 'Deutsch', ger: 'Deutsch', deu: 'Deutsch', it: 'Italiano', ita: 'Italiano', ja: '日本語', jpn: '日本語',
  ru: 'Русский', rus: 'Русский', zh: '中文', chi: '中文', zho: '中文', ko: '한국어', kor: '한국어',
};

/** "filme.pt-BR.srt" em { stem: "filme", lang: "pt-br", label: "Português (Brasil)" }; sem código de idioma, lang vazio. */
export function subtitleInfo(name) {
  const stem = String(name).split('/').pop().replace(/\.(srt|vtt)$/i, '');
  const found = /^(.*?)[._\s-]+([A-Za-z]{2,3}(?:[-_][A-Za-z]{2,4})?)$/.exec(stem);
  const code = found?.[2]?.toLowerCase() || '';
  if (found && LANGUAGES[code]) return { stem: found[1], lang: code.replace('_', '-'), label: LANGUAGES[code] };
  return { stem, lang: '', label: '' };
}
