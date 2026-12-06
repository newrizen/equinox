// Dois modos de login: chave local (nsec) e signer externo NIP-55 (Amber).
import { finalizeEvent, getPublicKey, verifyEvent } from 'nostr-tools/pure';
import * as nip19 from 'nostr-tools/nip19';
import * as nip44 from 'nostr-tools/nip44';
import { t } from './i18n.js';

export function decodeNsec(text) {
  const value = String(text || '').trim().replace(/^nostr:/, '');
  if (value.startsWith('npub1')) throw new Error(t('This is a public key (npub). Paste the private key (nsec).'));
  try {
    const decoded = nip19.decode(value);
    if (decoded.type !== 'nsec') throw new Error();
    getPublicKey(decoded.data); // valida o escalar
    return decoded.data;
  } catch {
    throw new Error(t('Invalid nsec. Check that you copied the whole key.'));
  }
}

/** Aceita pubkey em hex ou npub (signers diferentes respondem de formas diferentes). */
export function normalizePubkey(value) {
  const v = String(value || '').trim();
  if (/^[0-9a-f]{64}$/i.test(v)) return v.toLowerCase();
  try {
    const decoded = nip19.decode(v);
    if (decoded.type === 'npub') return decoded.data;
  } catch { /* cai no erro abaixo */ }
  throw new Error(t('The signer returned an invalid public key.'));
}

export class LocalSigner {
  #secret;
  constructor(nsec) {
    this.#secret = decodeNsec(nsec);
    this.pubkey = getPublicKey(this.#secret);
    this.method = 'nsec';
  }
  async signEvent(template) {
    return finalizeEvent({ ...template }, this.#secret);
  }
  /** NIP-44 da pessoa para ela mesma (usado nas listas privadas). */
  async nip44Encrypt(text, peer = this.pubkey) {
    return nip44.v2.encrypt(text, nip44.v2.utils.getConversationKey(this.#secret, peer));
  }
  async nip44Decrypt(text, peer = this.pubkey) {
    return nip44.v2.decrypt(text, nip44.v2.utils.getConversationKey(this.#secret, peer));
  }
}

export class AmberSigner {
  /** @param {{sign: (json: string, pubkey: string, pkg: string) => Promise<{result?: string, event?: string}>}} bridge */
  constructor(bridge, pubkey, packageName) {
    this.bridge = bridge;
    this.pubkey = normalizePubkey(pubkey);
    this.packageName = packageName;
    this.method = 'amber';
  }
  async signEvent(template) {
    const unsigned = { ...template, pubkey: this.pubkey };
    const response = await this.bridge.sign(JSON.stringify(unsigned), this.pubkey, this.packageName);
    if (!response?.event) throw new Error(t('The signer did not return the signed event.'));
    let signed;
    try { signed = JSON.parse(response.event); } catch { throw new Error(t('Unreadable reply from the signer.')); }
    // Nunca confie na resposta: o evento precisa ser exatamente o que foi pedido.
    const same = signed.pubkey === this.pubkey && signed.kind === template.kind &&
      signed.created_at === template.created_at && signed.content === template.content &&
      JSON.stringify(signed.tags) === JSON.stringify(template.tags);
    if (!same || !verifyEvent(signed)) throw new Error(t('The signature returned by the signer does not match.'));
    return signed;
  }
  /** NIP-44 pelo signer (NIP-55 `nip44_encrypt`/`nip44_decrypt`); sem `peer`, a própria chave é o par. */
  async #crypt(type, text, peer = this.pubkey) {
    const response = await this.bridge.crypt(type, String(text), normalizePubkey(peer), this.pubkey, this.packageName);
    if (typeof response?.result !== 'string' || !response.result) throw new Error(t('The signer did not return the result.'));
    return response.result;
  }
  nip44Encrypt(text, peer) { return this.#crypt('nip44_encrypt', text, peer); }
  nip44Decrypt(text, peer) { return this.#crypt('nip44_decrypt', text, peer); }
}
