// Ponte com o código Android. No navegador (desenvolvimento) nada é persistido em disco.
import { t } from '../core/i18n.js';
import { mediaFailure } from '../core/media.js';

const native = window.EquinoxNative;

// No navegador (sem o app Android): Screen Wake Lock enquanto o vídeo toca, quando o navegador permite.
let wakeLock = null;
let wantAwake = false;
async function keepAwake(on) {
  wantAwake = on;
  try {
    if (on && !wakeLock && navigator.wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) {
      const lock = wakeLock; wakeLock = null; await lock.release();
    }
  } catch { /* sem permissão ou sem suporte: segue sem */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && wantAwake) keepAwake(true); });
const token = document.querySelector('meta[name="equinox-token"]')?.content;

const pending = new Map();
window.__equinoxSignerResult = (response) => {
  const job = pending.get(response.id);
  if (!job) return;
  pending.delete(response.id);
  if (response.error) job.reject(new Error(t(response.error)));
  else job.resolve(response);
};

// Envio de arquivos: o Android lê o arquivo, calcula o SHA-256 e fala com o servidor.
const mediaJobs = new Map();
window.__equinoxMedia = (message) => {
  const job = mediaJobs.get(message.id);
  if (!job) return;
  if ('progress' in message) { job.onProgress?.(message.progress); return; }
  mediaJobs.delete(message.id);
  job.done(message);
};

function mediaCall(start, { onProgress, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(mediaFailure({ failure: 'cancelled' })); return; }
    const id = `up-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const abort = () => native.mediaCancel(token, id);
    mediaJobs.set(id, {
      onProgress,
      done: (message) => {
        signal?.removeEventListener('abort', abort);
        if (message.failure) reject(mediaFailure(message));
        else resolve(message);
      },
    });
    signal?.addEventListener('abort', abort, { once: true });
    start(id);
  });
}

/** GET JSON pelo Android (sem CORS), no formato mínimo de `Response` que o código de pagamento usa. */
async function nativeJson(url) {
  const reply = await mediaCall((id) => native.lnurlGet(token, id, url));
  return { ok: reply.status >= 200 && reply.status < 300, status: reply.status, json: async () => JSON.parse(reply.text) };
}

const nativeMedia = {
  /** Abre o seletor do Android. null = a pessoa desistiu. */
  async pick(kind) {
    try {
      const picked = await mediaCall((id) => native.mediaPick(token, id, kind));
      return { handle: picked.handle, name: picked.name, type: picked.type, size: picked.size };
    } catch (error) {
      if (error.cancelled) return null;
      throw error;
    }
  },
  /** SHA-256 do arquivo; `cleanImage` redesenha antes uma foto JPEG, sem metadados. */
  async prepare(file, cleanImage, onProgress, signal) {
    const done = await mediaCall((id) => native.mediaPrepare(token, id, file.handle, cleanImage), { onProgress, signal });
    return { sha256: done.sha256, size: done.size };
  },
  send({ method, url, headers, file, fields, fileField, fileName, mime, onProgress, signal }) {
    const spec = JSON.stringify({ method, url, headers, file: file?.handle, fields, fileField, fileName, mime });
    return mediaCall((id) => native.mediaRequest(token, id, spec), { onProgress, signal });
  },
  release: (file) => native.mediaRelease(token, file.handle),
};

// TVs na rede local: o Android procura e abre os sockets; o protocolo está em core/cast.js.
const castHandlers = new Map();
window.__equinoxCast = (message) => castHandlers.get(message.id)?.(message);
const castId = (kind) => `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const nativeCast = {
  /** Procura TVs por cerca de 8 s. Devolve a função que cancela a busca. */
  scan(onDevice, onDone) {
    const id = castId('scan');
    castHandlers.set(id, (m) => {
      if (m.event === 'device') onDevice(m.device);
      else if (m.event === 'done') { castHandlers.delete(id); onDone(); }
    });
    native.castScan(token, id);
    return () => { castHandlers.delete(id); native.castStopScan(token); };
  },
  /** Transporte do CastSession: um socket TLS com o Chromecast. */
  transport: {
    open(host, port, handlers) {
      return new Promise((resolve, reject) => {
        const id = castId('link');
        let opened = false;
        const link = {
          send: (destination, namespace, body, source = 'sender-0') => native.castSend(token, id, source, destination, namespace, JSON.stringify(body)),
          close: () => native.castClose(token, id),
        };
        castHandlers.set(id, (m) => {
          if (m.event === 'open') { opened = true; resolve(link); }
          else if (m.event === 'message') handlers.onMessage({ source: m.source, namespace: m.namespace, payload: m.payload });
          else if (m.event === 'closed') {
            castHandlers.delete(id);
            if (opened) handlers.onClose(m.reason); else reject(new Error(m.reason));
          }
        });
        native.castOpen(token, id, host, port);
      });
    },
  },
  /**
   * Prepara a entrega do vídeo: o celular busca a fonte e a serve em http na rede local, para a TV abrir.
   * Devolve { url, mime }; falha com Error('wifi' | 'source...' | 'network').
   */
  serve: (url, mime, host) => new Promise((resolve, reject) => {
    const id = castId('serve');
    const timer = setTimeout(() => { castHandlers.delete(id); reject(new Error('source:timeout')); }, 30000);
    castHandlers.set(id, (m) => {
      clearTimeout(timer);
      castHandlers.delete(id);
      if (m.event === 'served') resolve({ url: m.url, mime: m.mime });
      else reject(new Error(m.reason || 'network'));
    });
    native.castServe(token, id, url, mime, host);
  }),
  unserve: () => native.castUnserve(token),
  /** Mantém a transmissão viva em segundo plano, com notificação (o app antigo não tem: ignora). */
  keep: (on, tv = '', title = '', playing = false) => { try { native.castKeep?.(token, on, tv, title, playing); } catch { /* sem notificação */ } },
  /** Comando DLNA para o aparelho em `control`. */
  dlna: (control) => (action, params = {}) => new Promise((resolve) => {
    const id = castId('dlna');
    const timer = setTimeout(() => { castHandlers.delete(id); resolve({ ok: false, error: 'timeout' }); }, 15000);
    castHandlers.set(id, (m) => { clearTimeout(timer); castHandlers.delete(id); resolve({ ok: m.ok === true, status: m.status, error: m.error, code: m.code, time: m.time, duration: m.duration, state: m.state }); });
    native.castDlna(token, id, control, action, params.uri || '', params.mime || '', params.title || '', params.seconds || 0);
  }),
};

// O Android só abre uma tela do signer por vez, então os pedidos formam uma fila.
let queue = Promise.resolve();
function signerCall(start) {
  const run = () => new Promise((resolve, reject) => {
    const id = `eq-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(t('The signer did not respond.')));
    }, 120000);
    pending.set(id, {
      resolve: (v) => { clearTimeout(timer); resolve(v); },
      reject: (e) => { clearTimeout(timer); reject(e); },
    });
    start(id);
  });
  const result = queue.then(run);
  queue = result.catch(() => {});
  return result;
}

let memorySession = null;

// Texto de páginas do Rumble, buscado pelo Android (a WebView esbarra no CORS).
const textHandlers = new Map();
window.__equinoxText = (message) => { textHandlers.get(message.id)?.(message); };
const nativeText = (url, body) => new Promise((resolve, reject) => {
  const id = castId('text');
  const timer = setTimeout(() => { textHandlers.delete(id); reject(new Error('timeout')); }, 15000);
  textHandlers.set(id, (message) => {
    clearTimeout(timer);
    textHandlers.delete(id);
    if (message.ok) resolve(message.text); else reject(new Error('fetch'));
  });
  if (body == null) native.fetchText(token, id, url); else native.fetchPost(token, id, url, body);
});

export const bridge = {
  isAndroid: Boolean(native),
  signerAvailable: () => Boolean(native?.signerAvailable(token)),
  getPublicKey: () => signerCall((id) => native.signerGetPublicKey(token, id)),
  sign: (json, pubkey, pkg) => signerCall((id) => native.signerSignEvent(token, id, json, pubkey, pkg)),
  /** NIP-55 nip44_encrypt / nip44_decrypt: `peer` é a chave do outro lado (aqui, a própria) e `current`, a conta. */
  crypt: (type, text, peer, current, pkg) => signerCall((id) => native.signerCrypt(token, id, type, text, peer, current, pkg)),
  loadSession() {
    const raw = native ? native.loadSession(token) : memorySession;
    return raw ? JSON.parse(raw) : null;
  },
  saveSession(session) {
    const raw = JSON.stringify(session);
    if (!native) { memorySession = raw; return true; }
    return native.saveSession(token, raw);
  },
  clearSession() {
    memorySession = null;
    native?.clearSession(token);
  },
  /** null no navegador, onde o envio usa as APIs da própria página. */
  media: native ? nativeMedia : null,
  /** null no navegador: só o app Android alcança a rede local. */
  cast: native?.castScan && native.castServe ? nativeCast : null,
  /** Texto de uma página do Rumble: pelo Android, que não tem CORS; no navegador, pelo `fetch` da página. */
  async fetchText(url) {
    if (native?.fetchText) return nativeText(url);
    const response = await fetch(url);
    if (!response.ok) throw new Error('fetch');
    return response.text();
  },
  /** O mesmo por POST com corpo JSON (InnerTube do YouTube). */
  async postText(url, body) {
    if (native?.fetchPost) return nativeText(url, body);
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    if (!response.ok) throw new Error('fetch');
    return response.text();
  },
  /** `fetch` para os serviços de pagamento: se o WebView falhar (CORS), tenta pelo Android. */
  async lnurlFetch(url, init) {
    try { return await fetch(url, init); } catch (error) {
      if (!(error instanceof TypeError) || !native?.lnurlGet) throw error;
      try { return await nativeJson(url); } catch { throw error; }
    }
  },
  setSecureScreen: (on) => native?.setSecureScreen(token, on),
  /** "none", "video" ou "embed": permite ao Android sair do app em janela flutuante. */
  /** Há som saindo do aparelho? (Para saber se um player de terceiros, que não diz nada, está tocando. Fora do app, não há como saber: vale "sim".) */
  /** TV (ou caixa que se anuncia como TV): o app abre como receptor. */
  isTelevision: () => Boolean(native?.isTelevision?.(token)),
  /** Receptor ligado: tela acesa e vídeo que começa sozinho. */
  setReceiver: (on) => native?.setReceiver?.(token, Boolean(on)),
  audioActive: () => (native?.audioActive ? Boolean(native.audioActive(token)) : true),
  setPlayback: (mode) => { if (native) native.setPlayback?.(token, mode); else keepAwake(mode === 'video' || mode === 'embed'); },
  async copyText(text) {
    if (native) return native.copyText(token, text);
    try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
  },
  /** Abre o app do signer (Amber) na tela inicial dele. false = não encontrado. */
  openSigner: () => Boolean(native?.openSigner(token)),
  /** Entrega um endereço Lightning à carteira instalada. false = nenhuma carteira abriu. */
  openLightning(target) {
    if (native) return Boolean(native.openLightning(token, target));
    window.open(`lightning:${target}`, '_blank', 'noopener');
    return true;
  },
  openExternal(url) {
    if (native) native.openExternal(token, url);
    else window.open(url, '_blank', 'noopener');
  },
};
