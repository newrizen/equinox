// Ponte com o código Android. No navegador (desenvolvimento) nada é persistido em disco.
import { t } from '../core/i18n.js';

const native = window.EquinoxNative;
const token = document.querySelector('meta[name="equinox-token"]')?.content;

const pending = new Map();
window.__equinoxSignerResult = (response) => {
  const job = pending.get(response.id);
  if (!job) return;
  pending.delete(response.id);
  if (response.error) job.reject(new Error(t(response.error)));
  else job.resolve(response);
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

export const bridge = {
  isAndroid: Boolean(native),
  signerAvailable: () => Boolean(native?.signerAvailable(token)),
  getPublicKey: () => signerCall((id) => native.signerGetPublicKey(token, id)),
  sign: (json, pubkey, pkg) => signerCall((id) => native.signerSignEvent(token, id, json, pubkey, pkg)),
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
  /** Libera o seletor de arquivos do Android para o próximo toque. */
  allowFilePicker: () => native?.allowFilePicker(token),
  setSecureScreen: (on) => native?.setSecureScreen(token, on),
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
