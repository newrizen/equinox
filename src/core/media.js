// Envio de vídeos e imagens a servidores de mídia do Nostr: Blossom (BUD-02/BUD-11) e,
// para servidores mais antigos, NIP-96 (com autorização NIP-98).
import { sha256 } from '@noble/hashes/sha2.js';
import { safeHttpsUrl, mimeFromPath } from './sources.js';
import { t } from './i18n.js';

export const UPLOAD_STAGES = {
  checking: 'Checking the server…',
  reading: 'Preparing the file… {percent}%',
  signing: 'Waiting for the signature…',
  uploading: 'Uploading… {percent}%',
};

export const BLOSSOM_AUTH_KIND = 24242;
export const HTTP_AUTH_KIND = 27235;

// "auto": o app pergunta ao servidor qual protocolo ele aceita.
// As notas repetem o que cada serviço anunciava quando a versão foi feita; podem mudar.
export const MEDIA_SERVERS = [
  { id: 'libermedia', name: 'LiberMedia', url: 'https://media.libernet.app', protocol: 'auto', site: 'https://media.libernet.app',
    note: 'Preferred. Equinox could not confirm that LiberMedia accepts uploads from other apps. If it refuses, upload on its website and paste the link here.' },
  { id: 'blossom.band', name: 'blossom.band (nostr.build)', url: 'https://blossom.band', protocol: 'blossom',
    note: 'Its page announces free uploads of up to 20 MiB per file; larger files need a plan. Files with GPS data are rejected.' },
  { id: 'primal', name: 'Primal', url: 'https://blossom.primal.net', protocol: 'blossom', note: 'Limits are set by the provider.' },
  { id: 'nostrcheck', name: 'nostrcheck.me', url: 'https://cdn.nostrcheck.me', protocol: 'blossom', note: 'Limits are set by the provider.' },
  { id: 'nostrmedia', name: 'Nostrmedia', url: 'https://nostrmedia.com', protocol: 'blossom',
    note: 'Requires a paid plan. Direct uploads go up to 125 MB.' },
  { id: 'custom', name: 'Other server', url: '', protocol: 'auto', note: 'Any Blossom or NIP-96 server.' },
];

export const findServer = (id) => MEDIA_SERVERS.find((s) => s.id === id) || MEDIA_SERVERS[0];

/** Endereço de um servidor digitado pela pessoa: só https, e sempre a raiz do domínio. */
export function normalizeServer(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const url = safeHttpsUrl(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
  return url && url.hostname.includes('.') ? url.origin : null;
}

const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' };
const IMAGE_BY_EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };

/** Tipo de um arquivo escolhido, ou '' se o Equinox não o envia. `kind`: "video" ou "image". */
export function fileMime(file, kind) {
  const declared = String(file?.type || '').toLowerCase();
  const name = String(file?.name || '');
  if (kind === 'image') {
    const mime = declared || IMAGE_BY_EXT[name.split('.').pop().toLowerCase()] || '';
    return Object.hasOwn(IMAGE_TYPES, mime) ? mime : '';
  }
  if (/^video\/[a-z0-9.+-]+$/.test(declared)) return declared;
  const guessed = mimeFromPath(name);
  return guessed.startsWith('video/') ? guessed : '';
}

export function formatSize(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

/** SHA-256 lido em pedaços, para um vídeo grande não precisar caber na memória. */
export async function hashFile(file, onProgress = () => {}, signal = null, step = 4 * 1024 * 1024) {
  const hash = sha256.create();
  for (let at = 0; at < file.size; at += step) {
    if (signal?.aborted) throw cancelled();
    hash.update(new Uint8Array(await file.slice(at, at + step).arrayBuffer()));
    onProgress(Math.min(1, (at + step) / file.size));
  }
  return [...hash.digest()].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Autorização de envio, válida só para este arquivo e este servidor, por uma hora. */
export function blossomAuth(hash, server, now) {
  return {
    kind: BLOSSOM_AUTH_KIND,
    created_at: now - 10, // precisa estar no passado para o servidor
    tags: [['t', 'upload'], ['x', hash], ['server', new URL(server).hostname], ['expiration', String(now + 3600)]],
    content: 'Equinox: upload',
  };
}

export function httpAuth(url, method, hash, now) {
  return { kind: HTTP_AUTH_KIND, created_at: now, tags: [['u', url], ['method', method], ['payload', hash]], content: '' };
}

export function authHeader(event, urlSafe = false) {
  const bytes = new TextEncoder().encode(JSON.stringify(event));
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  const encoded = btoa(binary);
  return `Nostr ${urlSafe ? encoded.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : encoded}`;
}

const cancelled = () => Object.assign(new Error(t('Upload canceled.')), { cancelled: true });
const unsupported = () => Object.assign(new Error(t('This server did not accept uploads from the app, or it is unreachable.')), { unsupported: true });

export const REFUSALS = {
  401: 'The server refused the authorization.',
  402: 'The server requires payment for this upload.',
  403: 'The server refused this upload. It may require an account or a paid plan.',
  413: 'The file is too large for this server.',
  415: 'The server does not accept this type of file.',
  429: 'Too many uploads. Try again later.',
};

function refusal(response) {
  let detail = response.reason || '';
  if (!detail) {
    try { const body = JSON.parse(response.text); detail = body.message || body.error || ''; } catch { /* sem detalhe */ }
  }
  const base = REFUSALS[response.status] ? t(REFUSALS[response.status]) : t('The server answered with an error ({status}).', { status: response.status });
  return new Error(detail && typeof detail === 'string' ? `${base} (${detail.slice(0, 160)})` : base);
}

function readJson(text) {
  try { return JSON.parse(text); } catch { throw new Error(t('Unreadable reply from the media server.')); }
}

function publicUrl(raw) {
  const url = safeHttpsUrl(raw);
  if (!url) throw new Error(t('The media server did not return a usable https link.'));
  return url.href;
}

export function readBlossom(text) {
  const data = readJson(text);
  return { url: publicUrl(data?.url), sha256: /^[0-9a-f]{64}$/.test(data?.sha256) ? data.sha256 : '' };
}

export function readNip96(text) {
  const data = readJson(text);
  if (data?.status === 'error') throw new Error(String(data.message || t('The media server did not return a usable https link.')).slice(0, 160));
  const tags = Array.isArray(data?.nip94_event?.tags) ? data.nip94_event.tags : [];
  const value = (name) => tags.find((tag) => tag[0] === name)?.[1];
  const hash = value('x') || value('ox') || '';
  return { url: publicUrl(value('url')), sha256: /^[0-9a-f]{64}$/.test(hash) ? hash : '' };
}

const related = (a, b) => a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);

/** Endereço de envio de um servidor NIP-96, ou null se ele não anunciar o protocolo. */
export async function discoverNip96(server, fetcher) {
  try {
    const response = await fetcher(`${server}/.well-known/nostr/nip96.json`, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) return null;
    const apiUrl = (await response.json())?.api_url;
    if (typeof apiUrl !== 'string' || !apiUrl) return null;
    const url = safeHttpsUrl(new URL(apiUrl, server).href);
    // O arquivo e a autorização não são enviados a um domínio que a pessoa não escolheu.
    return url && related(url.hostname, new URL(server).hostname) ? url.href : null;
  } catch { return null; }
}

async function acceptsBlossom(server, fetcher) {
  try {
    const response = await fetcher(`${server}/upload`, { method: 'OPTIONS', signal: AbortSignal.timeout(8000) });
    return response.status !== 404;
  } catch { return false; } // sem CORS ou fora do ar
}

/**
 * Envia um arquivo.
 * `server`: { url, protocol }; `sign(template)` assina; `send(request)` faz o POST/PUT com progresso
 * e resolve com { status, text, reason }; `onStage(nome, fração)` acompanha o andamento.
 */
export async function uploadMedia({ file, mime, server, sign, send, fetcher = (...args) => fetch(...args), onStage = () => {}, signal = null, clock = () => Math.floor(Date.now() / 1000) }) {
  if (!file?.size) throw new Error(t('The file is empty.'));
  const stop = () => { if (signal?.aborted) throw cancelled(); };

  let protocol = server.protocol;
  let apiUrl = null;
  if (protocol === 'auto') {
    onStage('checking');
    apiUrl = await discoverNip96(server.url, fetcher);
    if (apiUrl) protocol = 'nip96';
    else if (await acceptsBlossom(server.url, fetcher)) protocol = 'blossom';
    else { stop(); throw unsupported(); }
  }
  stop();

  const hash = await hashFile(file, (fraction) => onStage('reading', fraction), signal);
  onStage('signing');
  const template = protocol === 'nip96' ? httpAuth(apiUrl, 'POST', hash, clock()) : blossomAuth(hash, server.url, clock());
  const event = await sign(template);
  stop();

  const attempt = (urlSafe) => {
    onStage('uploading', 0);
    const headers = { Authorization: authHeader(event, urlSafe) };
    const onProgress = (fraction) => onStage('uploading', fraction);
    if (protocol === 'nip96') {
      const body = new FormData();
      body.append('size', String(file.size));
      body.append('content_type', mime);
      body.append('file', file, file.name || 'upload');
      return send({ method: 'POST', url: apiUrl, headers, body, onProgress, signal });
    }
    return send({ method: 'PUT', url: `${server.url}/upload`, headers: { ...headers, 'Content-Type': mime, 'X-SHA-256': hash }, body: file, onProgress, signal });
  };

  let response = await attempt(false);
  // A versão atual do Blossom pede base64url; muitos servidores ainda só leem o base64 comum.
  // O padrão vai primeiro e, se a autorização for recusada, tenta o outro.
  if (protocol === 'blossom' && (response.status === 400 || response.status === 401)) response = await attempt(true);
  if (response.status < 200 || response.status >= 300) throw refusal(response);

  const result = protocol === 'nip96' ? readNip96(response.text) : readBlossom(response.text);
  // Num envio Blossom o servidor não pode alterar o arquivo.
  if (protocol === 'blossom' && result.sha256 && result.sha256 !== hash) throw new Error(t('The server returned a different file from the one sent.'));
  return { url: result.url, mime, sha256: result.sha256, size: file.size, protocol };
}

/** Envio com progresso. Sem tempo limite: um vídeo grande pode demorar; há o botão Cancelar. */
export function xhrSend({ method, url, headers, body, onProgress, signal }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(cancelled()); return; }
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.upload.addEventListener('progress', (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); });
    xhr.addEventListener('load', () => resolve({ status: xhr.status, text: xhr.responseText, reason: xhr.getResponseHeader('X-Reason') }));
    xhr.addEventListener('error', () => reject(new Error(t('The upload failed: no connection, or the server blocked the app.'))));
    xhr.addEventListener('abort', () => reject(cancelled()));
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(body);
  });
}
