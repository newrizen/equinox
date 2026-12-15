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
  processing: 'File sent. Waiting for the server to answer…',
};

export const BLOSSOM_AUTH_KIND = 24242;
export const SERVER_LIST_KIND = 10063; // BUD-03: servidores de mídia escolhidos pela pessoa
export const HTTP_AUTH_KIND = 27235;

// "auto": o app pergunta ao servidor qual protocolo ele aceita.
// As notas repetem o que cada serviço anunciava quando a versão foi feita; podem mudar.
export const MEDIA_SERVERS = [
  { id: 'primal', name: 'Primal Blossom', url: 'https://blossom.primal.net', protocol: 'blossom', note: 'Limits are set by the provider. The current estimate is that it supports uploads of more than 3 GB per video. The total storage per account could not be determined.' },
  { id: 'blossom.band', name: 'blossom.band (nostr.build)', url: 'https://blossom.band', protocol: 'blossom',
    note: 'Its page announces free uploads of up to 20 MiB per file; larger files need a plan. Files with GPS data are rejected.' },
  { id: 'nostrcheck', name: 'nostrcheck.me', url: 'https://cdn.nostrcheck.me', protocol: 'blossom', note: 'Limits are set by the provider.' },
  { id: 'nostrmedia', name: 'Nostrmedia', url: 'https://nostrmedia.com', protocol: 'blossom',
    note: 'Requires a paid plan. Direct uploads go up to 125 MB.' },
  { id: 'libermedia', name: 'LiberMedia', url: 'https://media.libernet.app', protocol: 'auto', site: 'https://media.libernet.app',
    note: 'LiberMedia\'s published app uploads through its own signed-in website, and Equinox has not confirmed that it accepts other apps. If it refuses, upload on its website and paste the link here.' },
  { id: 'pomf2', name: 'Pomf - Lain.la (External)', url: 'https://pomf2.lain.la', protocol: 'pomf', maxBytes: 1024 ** 3, warn: true,
    note: 'Please do not overdo uploads. The limit is 1 GB per file. This is not a Nostr server, so it is more likely to go offline.' },
  { id: 'anondrop', name: 'AnonDrop (External)', url: 'https://gcc.anondrop.net', protocol: 'anondrop', warn: true,
    note: 'AnonDrop is not a Nostr server and is run by a third party. AnonDrop does not play videos or images here; it is only for upload and download. Free files stay only while they are being used, so videos nobody watches may disappear, but uploads are scanned for malicious content.' },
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

/** Servidores da lista kind 10063 mais recente, na ordem escolhida pela pessoa. */
export function userServers(events, pubkey) {
  const latest = (events || []).filter((ev) => ev.kind === SERVER_LIST_KIND && ev.pubkey === pubkey)
    .sort((a, b) => b.created_at - a.created_at)[0];
  const urls = (latest?.tags || []).filter((tag) => tag[0] === 'server')
    .map((tag) => (/^https:/i.test(String(tag[1] || '')) ? normalizeServer(tag[1]) : null));
  return [...new Set(urls.filter(Boolean))].slice(0, 5);
}

// Falhas do envio nativo (MediaTransport.java).
export const MEDIA_FAILURES = {
  dns: 'The server address was not found. Check your connection.',
  connect: 'Could not connect to the server.',
  tls: 'The secure connection to the server failed.',
  timeout: 'The server took too long to answer.',
  dropped: 'The connection dropped while sending ({percent}% sent). The server may have refused the file.',
  network: 'The connection to the server failed.',
  file: 'Could not read the chosen file. Choose it again, or download it to the phone first.',
  image: 'Could not prepare the image.',
  blocked: 'Equinox blocked this request for safety.',
};

export function mediaFailure({ failure, detail = '', percent = 0 }) {
  if (failure === 'cancelled') return cancelled();
  const message = t(MEDIA_FAILURES[failure] || MEDIA_FAILURES.network, { percent });
  return Object.assign(new Error(message), { code: failure, technical: String(detail).slice(0, 200) });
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

function serverMessage(response) {
  if (response.reason) return String(response.reason);
  const text = String(response.text || '').trim();
  try {
    const body = JSON.parse(text);
    const message = body.message || body.error || body.description;
    return typeof message === 'string' ? message : '';
  } catch {
    // Alguns servidores (como o do Primal) respondem o motivo em texto puro.
    return text && !text.startsWith('<') ? text : '';
  }
}

function refusal(response) {
  const detail = serverMessage(response).slice(0, 160);
  const base = REFUSALS[response.status] ? t(REFUSALS[response.status]) : t('The server answered with an error ({status}).', { status: response.status });
  return new Error(detail ? `${base} (${detail})` : base);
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

/** Resposta do software Pomf: {success, files: [{url}]} ou {success: false, description}. */
export function readPomf(text) {
  const data = readJson(text);
  if (data?.success === false) throw new Error(String(data.description || t('The media server did not return a usable https link.')).slice(0, 160));
  return { url: publicUrl(data?.files?.[0]?.url), sha256: '' };
}

/** AnonDrop: a resposta não é documentada. Aceita JSON (url, link, file…) ou texto com o endereço https. */
export function readAnondrop(text) {
  const raw = String(text || '').trim();
  let found = '';
  try {
    const walk = (value, depth = 0) => {
      if (found || depth > 4 || value == null) return;
      if (typeof value === 'string') { if (/^https:\/\//i.test(value.trim())) found = value.trim(); return; }
      if (typeof value !== 'object') return;
      for (const key of ['url', 'link', 'direct', 'direct_url', 'download', 'download_url', 'file', 'files', 'data', 'result']) walk(value[key], depth + 1);
      for (const item of Array.isArray(value) ? value : Object.values(value)) walk(item, depth + 1);
    };
    walk(JSON.parse(raw));
  } catch { /* texto puro */ }
  if (!found) found = /https:\/\/[^\s"'<>]+/.exec(raw)?.[0] || '';
  if (!found) throw new Error(t('Unreadable reply from the media server.'));
  return { url: publicUrl(found), sha256: '' };
}

const EXTENSIONS = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/x-matroska': 'mkv', 'video/3gpp': '3gp',
};

/** Nome genérico: o nome original do arquivo pode revelar algo sobre a pessoa. */
export function neutralName(name, mime) {
  const own = /\.([a-z0-9]{1,5})$/i.exec(String(name || ''))?.[1]?.toLowerCase();
  const extension = EXTENSIONS[mime] || own;
  return extension ? `equinox.${extension}` : 'equinox';
}

export const tooLarge = (server, size) => (server.maxBytes && size > server.maxBytes
  ? t('This file is larger than the {limit} limit of {name}.', { limit: formatSize(server.maxBytes), name: t(server.name) })
  : '');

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

const ok = (response) => response?.status >= 200 && response.status < 300;

/**
 * Envia um arquivo.
 * `server`: { url, protocol }; `sign(template)` assina; `onStage(nome, fração)` acompanha o andamento.
 * `send({ method, url, headers, file?, fields?, mime?, onProgress?, signal })` resolve com
 * { status, text, reason }. `hasher(onProgress, signal)` devolve o SHA-256, ou { sha256, size }
 * quando o preparo muda o arquivo. Os erros levam em `log` o que cada pedido respondeu.
 */
export async function uploadMedia({ file, mime, server, sign, send, hasher = (onProgress, abort) => hashFile(file, onProgress, abort), fetcher = (...args) => fetch(...args), onStage = () => {}, signal = null, clock = () => Math.floor(Date.now() / 1000) }) {
  const log = [];
  const stop = () => { if (signal?.aborted) throw cancelled(); };

  // Cada pedido ao servidor fica anotado, sem o cabeçalho de autorização.
  const call = async (request, label = '') => {
    const line = `${request.method} ${request.url}${label}`;
    try {
      const response = await send({ signal, onProgress: () => {}, ...request });
      const message = serverMessage(response).replace(/\s+/g, ' ').slice(0, 160);
      log.push(`${line} → HTTP ${response.status}${message && !ok(response) ? ` · ${message}` : ''}`);
      return response;
    } catch (error) {
      if (!error.cancelled) log.push(`${line} → ${error.code || 'error'}${error.technical ? ` · ${error.technical}` : ''}`);
      throw error;
    }
  };
  const tryCall = async (request, label) => {
    try { return await call(request, label); } catch (error) {
      if (error.cancelled) throw error;
      return null;
    }
  };

  try {
    let protocol = server.protocol;
    let apiUrl = null;
    const uploadUrl = `${server.url}/upload`;
    if (protocol === 'auto') {
      // O Blossom vem primeiro: o NIP-96 está marcado como obsoleto nos NIPs.
      onStage('checking');
      const probe = await tryCall({ method: 'HEAD', url: uploadUrl, headers: {} });
      const answers = [400, 401, 402, 403, 411, 413, 415].includes(probe?.status);
      if (!answers) apiUrl = await discoverNip96(server.url, fetcher);
      stop();
      if (apiUrl) protocol = 'nip96';
      else if (answers || ok(probe)) protocol = 'blossom';
      else throw unsupported();
    }
    stop();

    const prepared = await hasher((fraction) => onStage('reading', fraction), signal);
    const hash = typeof prepared === 'string' ? prepared : prepared.sha256;
    const size = typeof prepared === 'string' ? file.size : prepared.size;
    if (!size) throw new Error(t('The file is empty.'));
    if (tooLarge(server, size)) throw new Error(tooLarge(server, size));
    stop();

    // Pomf não é um servidor do Nostr: não há assinatura nem autorização.
    if (protocol === 'pomf') {
      onStage('uploading', 0);
      const reply = await call({ method: 'POST', url: `${server.url}/upload.php`, headers: {}, file, mime, fields: {},
        fileField: 'files[]', fileName: neutralName(file.name, mime),
        onProgress: (fraction) => (fraction >= 1 ? onStage('processing') : onStage('uploading', fraction)) });
      if (!ok(reply)) throw refusal(reply);
      return { url: readPomf(reply.text).url, mime, sha256: '', size, protocol };
    }
    // AnonDrop também não é do Nostr: envio anônimo, sem assinatura.
    if (protocol === 'anondrop') {
      onStage('uploading', 0);
      const reply = await call({ method: 'POST', url: `${server.url}/upload`, headers: {}, file, mime, fields: {},
        fileField: 'file', fileName: neutralName(file.name, mime),
        onProgress: (fraction) => (fraction >= 1 ? onStage('processing') : onStage('uploading', fraction)) });
      if (!ok(reply)) throw refusal(reply);
      return { url: readAnondrop(reply.text).url, mime, sha256: '', size, protocol };
    }
    onStage('signing');
    const template = protocol === 'nip96' ? httpAuth(apiUrl, 'POST', hash, clock()) : blossomAuth(hash, server.url, clock());
    const event = await sign(template);
    stop();

    const label = (urlSafe) => (protocol === 'blossom' ? ` [${urlSafe ? 'base64url' : 'base64'}]` : '');
    const attempt = (urlSafe) => {
      onStage('uploading', 0);
      const headers = { Authorization: authHeader(event, urlSafe) };
      const onProgress = (fraction) => (fraction >= 1 ? onStage('processing') : onStage('uploading', fraction));
      if (protocol === 'nip96') {
        return call({ method: 'POST', url: apiUrl, headers, file, mime, fields: { size: String(size), content_type: mime }, onProgress }, label(urlSafe));
      }
      return call({ method: 'PUT', url: uploadUrl, headers: { ...headers, 'Content-Type': mime, 'X-SHA-256': hash }, file, mime, onProgress }, label(urlSafe));
    };

    // BUD-11 pede base64url, mas há servidores em uso (como o do Primal) que só leem o base64
    // comum. A pré-checagem do BUD-06 mostra qual vale sem enviar o arquivo.
    let urlSafe = false;
    let confirmed = false;
    if (protocol === 'blossom') {
      onStage('checking');
      const check = (safe) => tryCall({
        method: 'HEAD',
        url: uploadUrl,
        headers: { Authorization: authHeader(event, safe), 'X-SHA-256': hash, 'X-Content-Type': mime, 'X-Content-Length': String(size) },
      }, label(safe));
      let answer = await check(false);
      if (answer?.status === 400 || answer?.status === 401) {
        const other = await check(true);
        if (ok(other) || [402, 403, 413, 415].includes(other?.status)) { urlSafe = true; answer = other; }
      }
      confirmed = ok(answer);
      // Recusas que não dependem do corpo: melhor saber antes de enviar um vídeo inteiro.
      if ([402, 403, 413, 415].includes(answer?.status)) throw refusal(answer);
      stop();
    }

    let response = await attempt(urlSafe);
    if (protocol === 'blossom' && (response.status === 401 || (response.status === 400 && !confirmed))) {
      const other = await attempt(!urlSafe);
      if (ok(other)) response = other;
    }
    if (!ok(response)) throw refusal(response);

    const result = protocol === 'nip96' ? readNip96(response.text) : readBlossom(response.text);
    // Num envio Blossom o servidor não pode alterar o arquivo.
    if (protocol === 'blossom' && result.sha256 && result.sha256 !== hash) throw new Error(t('The server returned a different file from the one sent.'));
    return { url: result.url, mime, sha256: result.sha256, size, protocol };
  } catch (error) {
    if (!error.cancelled) error.log = [...log];
    throw error;
  }
}

/** Envio pelo navegador (desenvolvimento). No Android o envio é nativo. */
export function xhrSend({ method, url, headers, file, fields, fileField = 'file', fileName, onProgress, signal }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(cancelled()); return; }
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    let body = file;
    if (fields) {
      body = new FormData();
      for (const [name, value] of Object.entries(fields)) body.append(name, value);
      body.append(fileField, file, fileName || file.name || 'upload');
    }
    // Sem tempo limite para o arquivo: um vídeo grande pode demorar; há o botão Cancelar.
    if (!file) xhr.timeout = 15000;
    else xhr.upload.addEventListener('progress', (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); });
    const failed = () => reject(Object.assign(new Error(t('The upload failed: no connection, or the server blocked the app.')), { code: 'network' }));
    xhr.addEventListener('load', () => resolve({ status: xhr.status, text: xhr.responseText, reason: xhr.getResponseHeader('X-Reason') }));
    xhr.addEventListener('error', failed);
    xhr.addEventListener('timeout', failed);
    xhr.addEventListener('abort', () => reject(cancelled()));
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(file ? body : null);
  });
}
