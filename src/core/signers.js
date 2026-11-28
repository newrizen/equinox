// Dois modos de login: chave local (nsec) e signer externo NIP-55 (Amber).
import { finalizeEvent, getPublicKey, verifyEvent } from 'nostr-tools/pure';
import * as nip19 from 'nostr-tools/nip19';

export function decodeNsec(text) {
  const value = String(text || '').trim().replace(/^nostr:/, '');
  if (value.startsWith('npub1')) throw new Error('Isso é uma chave pública (npub). Cole a chave privada (nsec).');
  try {
    const decoded = nip19.decode(value);
    if (decoded.type !== 'nsec') throw new Error();
    getPublicKey(decoded.data); // valida o escalar
    return decoded.data;
  } catch {
    throw new Error('nsec inválida. Confira se copiou a chave inteira.');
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
  throw new Error('O signer devolveu uma chave pública inválida.');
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
    if (!response?.event) throw new Error('O signer não devolveu o evento assinado.');
    let signed;
    try { signed = JSON.parse(response.event); } catch { throw new Error('Resposta ilegível do signer.'); }
    // Nunca confie na resposta: o evento precisa ser exatamente o que foi pedido.
    const same = signed.pubkey === this.pubkey && signed.kind === template.kind &&
      signed.created_at === template.created_at && signed.content === template.content &&
      JSON.stringify(signed.tags) === JSON.stringify(template.tags);
    if (!same || !verifyEvent(signed)) throw new Error('A assinatura devolvida pelo signer não confere.');
    return signed;
  }
}
