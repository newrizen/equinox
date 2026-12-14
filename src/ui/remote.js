// TVs com o Equinox em modo receptor, pareadas por código (lado do celular). O protocolo está em core/remote.js.
import { SimplePool } from 'nostr-tools/pool';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { h, toast } from './dom.js';
import { load, save } from './store.js';
import { t } from '../core/i18n.js';
import { DEFAULT_RELAYS, normalizeRelay } from '../core/relays.js';
import { RemoteSession, pairWithCode, relayBus, normalizeCode } from '../core/remote.js';

let pool = null;

/** Relays do encontro: os padrões (que a TV e o celular sempre têm em comum) mais os da pessoa. */
export const remoteRelays = () => [...new Set([...DEFAULT_RELAYS, ...load('relays', DEFAULT_RELAYS)].map(normalizeRelay))];
export const remoteBus = () => { pool ||= new SimplePool({ enablePing: true, enableReconnect: true }); return relayBus(pool, remoteRelays()); };

const KEY = 'equinox:deviceKey';

/** A chave deste aparelho no protocolo: própria do Equinox, criada na primeira vez; não é a conta Nostr da pessoa. */
export function deviceSecret() {
  try {
    const stored = localStorage.getItem(KEY);
    if (stored && /^[0-9a-f]{64}$/.test(stored)) return hexToBytes(stored);
  } catch { /* sem armazenamento: vale a chave desta sessão */ }
  const secret = generateSecretKey();
  try { localStorage.setItem(KEY, bytesToHex(secret)); } catch { /* idem */ }
  return secret;
}

export const deviceName = () => `${t('Phone')} ${getPublicKey(deviceSecret()).slice(0, 4).toUpperCase()}`;

/** As TVs pareadas deste celular: { pubkey, name }. */
export const remoteTvs = () => load('remoteTvs', []).filter((d) => d && /^[0-9a-f]{64}$/.test(d.pubkey));
export const rememberTv = (device) => save('remoteTvs', [device, ...remoteTvs().filter((d) => d.pubkey !== device.pubkey)].slice(0, 12));
export const forgetTv = (pubkey) => save('remoteTvs', remoteTvs().filter((d) => d.pubkey !== pubkey));

/** O aparelho no formato da conexão com a TV (tvlink). */
export const tvDevice = ({ pubkey, name }) => ({ kind: 'remote', key: `remote:${pubkey}`, name, pubkey });

export const remoteSession = (device) => new RemoteSession({ bus: remoteBus(), secret: deviceSecret(), tv: device.pubkey });

/** Texto do erro de pareamento. */
function pairFailure(error) {
  const reason = String(error?.message || '');
  if (reason === 'code') return t('That code does not look right. It has 8 letters and numbers.');
  if (reason === 'notfound') return t('No TV is waiting for this code. Check the code on the TV screen; it changes after a few minutes.');
  if (reason === 'refused') return t('The TV did not accept the code. Use the new code shown on the TV screen.');
  return t('Could not reach the TV through the relays. Check the internet connection on both devices and try again.');
}

/** Janela para digitar o código mostrado na TV. `done(device)` recebe a TV pareada. */
export function pairDialog(done) {
  const previous = document.activeElement;
  const close = () => { backdrop.remove(); previous?.focus?.(); };
  const input = h('input', { type: 'text', inputmode: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', maxlength: '9', placeholder: 'ABCD-EFGH', 'aria-label': t('Code shown on the TV'), class: 'code-input' });
  const status = h('p', { class: 'muted', role: 'status' });
  const go = h('button', { type: 'submit', class: 'btn primary' }, t('Pair'));
  const cancel = h('button', { type: 'button', class: 'btn', onclick: close }, t('Cancel'));
  let busy = false;
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!normalizeCode(input.value)) { status.textContent = pairFailure(new Error('code')); return; }
    busy = true; go.disabled = true;
    status.textContent = t('Looking for the TV…');
    try {
      const found = await pairWithCode({ bus: remoteBus(), secret: deviceSecret(), code: input.value, name: deviceName() });
      const device = tvDevice({ pubkey: found.pubkey, name: found.name || t('TV') });
      rememberTv({ pubkey: device.pubkey, name: device.name });
      close();
      toast(t('Paired with {name}.', { name: device.name }));
      done(device);
    } catch (error) {
      status.textContent = pairFailure(error);
      busy = false; go.disabled = false;
    }
  } }, input, h('div', { class: 'actions even' }, go, cancel));
  const backdrop = h('div', { class: 'modal-backdrop', onkeydown: (e) => { if (e.key === 'Escape') close(); } },
    h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'pair-title' },
      h('h2', { id: 'pair-title' }, t('Pair with a code')),
      h('p', null, t('On the TV, open Equinox in receiver mode and type here the code it shows.')),
      form, status));
  document.body.append(backdrop);
  input.focus();
}
