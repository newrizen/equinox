// Tradução de textos por serviços gratuitos: LibreTranslate (código aberto) e Lingva (faz a consulta ao Google por você).
// Nenhuma chave é obrigatória; as instâncias públicas são de voluntários, então cada serviço tem uma lista para tentar em ordem.

export const PROVIDERS = ['libre', 'lingva'];

/** Instâncias públicas conhecidas. O usuário pode trocar pela sua própria em Ajustes. */
export const DEFAULT_INSTANCES = {
  libre: ['https://translate.terraprint.co', 'https://lt.vern.cc'],
  lingva: ['https://lingva.ml', 'https://translate.plausibility.cloud', 'https://lingva.lunar.icu'],
};

export const DEFAULT_SETTINGS = { provider: 'libre', libre: { url: '', key: '' }, lingva: { url: '' } };

const CHUNK = 800;
const TIMEOUT = 15000;

/** Só https e sem usuário na URL; devolve a base sem barra no fim, ou '' se não servir. */
export function cleanInstance(value) {
  try {
    const url = new URL(String(value || '').trim());
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch { return ''; }
}

/** Mescla o que foi salvo com o padrão, descartando valores inválidos. */
export function normalizeSettings(saved) {
  const s = saved && typeof saved === 'object' ? saved : {};
  return {
    provider: PROVIDERS.includes(s.provider) ? s.provider : DEFAULT_SETTINGS.provider,
    libre: { url: cleanInstance(s.libre?.url), key: String(s.libre?.key || '').trim().slice(0, 200) },
    lingva: { url: cleanInstance(s.lingva?.url) },
  };
}

/** Instância escolhida pela pessoa, se houver; senão, as públicas em ordem. */
export const instancesFor = (settings) => {
  const custom = settings[settings.provider].url;
  return custom ? [custom] : DEFAULT_INSTANCES[settings.provider];
};

/** Divide o texto em pedaços de até `max` caracteres, preferindo quebras de linha e fim de frase. */
export function chunkText(text, max = CHUNK) {
  const pieces = [];
  for (const line of String(text).split('\n')) {
    if (line.length <= max) { pieces.push(line); continue; }
    let rest = line;
    while (rest.length > max) {
      const head = rest.slice(0, max);
      const cut = Math.max(head.search(/[.!?…]\s+\S*$/) >= 0 ? head.search(/[.!?…]\s+\S*$/) + 1 : -1, head.lastIndexOf(' '));
      const at = cut > max / 3 ? cut : max;
      pieces.push(rest.slice(0, at).trim());
      rest = rest.slice(at).trim();
    }
    pieces.push(rest);
  }
  const chunks = [];
  let current = '';
  for (const piece of pieces) {
    const joined = current ? `${current}\n${piece}` : piece;
    if (joined.length > max && current) { chunks.push(current); current = piece; } else current = joined;
  }
  if (current || !chunks.length) chunks.push(current);
  return chunks;
}

const withTimeout = (fetcher, url, init) => {
  const control = new AbortController();
  const timer = setTimeout(() => control.abort(), TIMEOUT);
  return fetcher(url, { ...init, signal: control.signal }).finally(() => clearTimeout(timer));
};

/** Uma tradução por uma instância. Lança erro se o serviço não responder como esperado. */
export async function translateWith(provider, base, text, target, { key = '', fetcher = fetch } = {}) {
  if (!text.trim()) return text;
  if (provider === 'lingva') {
    const response = await withTimeout(fetcher, `${base}/api/v1/auto/${encodeURIComponent(target)}/${encodeURIComponent(text)}`, { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error('translate');
    const data = await response.json();
    if (typeof data?.translation !== 'string' || !data.translation) throw new Error('translate');
    return data.translation;
  }
  const body = { q: text, source: 'auto', target, format: 'text', ...(key ? { api_key: key } : {}) };
  const response = await withTimeout(fetcher, `${base}/translate`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error('translate');
  const data = await response.json();
  if (typeof data?.translatedText !== 'string') throw new Error('translate');
  return data.translatedText;
}

const cache = new Map();

/** Traduz um texto inteiro (em pedaços). Tenta cada instância em ordem; guarda o resultado para não repetir. */
export async function translateText(text, target, settings, fetcher = fetch) {
  const source = String(text || '').trim();
  if (!source) return '';
  const config = normalizeSettings(settings);
  const bases = instancesFor(config);
  const id = `${config.provider}|${bases.join(',')}|${target}|${source}`;
  if (cache.has(id)) return cache.get(id);
  let lastError = new Error('translate');
  for (const base of bases) {
    try {
      const out = [];
      for (const chunk of chunkText(source)) out.push(await translateWith(config.provider, base, chunk, target, { key: config.libre.key, fetcher }));
      const done = out.join('\n');
      cache.set(id, done);
      return done;
    } catch (error) { lastError = error; }
  }
  throw lastError;
}

/** Já traduzido antes (sem rede)? */
export function cachedTranslation(text, target, settings) {
  const config = normalizeSettings(settings);
  return cache.get(`${config.provider}|${instancesFor(config).join(',')}|${target}|${String(text || '').trim()}`) || '';
}
