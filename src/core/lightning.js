// Pagamentos Lightning: LNURL-pay (LUD-06/16), zap (NIP-57) e Nostr Wallet Connect (NIP-47).
// Nada aqui envia dinheiro sozinho: quem paga é a carteira (por link `lightning:`) ou a carteira NWC que a pessoa conectou.
import { bech32 } from '@scure/base';
import { finalizeEvent, getPublicKey } from 'nostr-tools/pure';
import * as nip44 from 'nostr-tools/nip44';
import * as nip04 from 'nostr-tools/nip04';
import { normalizeRelay } from './relays.js';
import { safeHttpsUrl } from './sources.js';
import { t } from './i18n.js';

export const AMOUNTS = [21, 100, 500, 1000, 5000];
export const NWC_KINDS = { info: 13194, request: 23194, response: 23195 };
const HEX = /^[0-9a-f]{64}$/;
const DOMAIN_USER = /^([a-z0-9._+-]{1,64})@((?:[a-z0-9-]+\.)+[a-z]{2,63})$/i;
const BOLT11 = /^ln(bc|tb|bcrt|tbs)([0-9]*)([munp]?)1[0-9a-z]{40,}$/i;

/** Endereço https de onde saem os dados de pagamento (LUD-16 `nome@domínio` ou LUD-06 `lnurl1…`). */
export function lnurlEndpoint(target) {
  const value = String(target || '').trim();
  const address = DOMAIN_USER.exec(value);
  if (address) return `https://${address[2].toLowerCase()}/.well-known/lnurlp/${encodeURIComponent(address[1])}`;
  if (/^lnurl1/i.test(value)) {
    try {
      const { words } = bech32.decode(value.toLowerCase(), 3000);
      const url = new TextDecoder().decode(bech32.fromWords(words));
      return safeHttpsUrl(url) ? url : '';
    } catch { return ''; }
  }
  return '';
}

const jsonOf = async (url, fetchFn) => {
  const response = await fetchFn(url, { headers: { accept: 'application/json' }, redirect: 'error' });
  if (!response.ok) throw new Error(t('The wallet service answered {status}.', { status: response.status }));
  return response.json();
};

/** Pede os limites e o callback do serviço de pagamento. */
export async function fetchPayParams(target, fetchFn = fetch) {
  const endpoint = lnurlEndpoint(target);
  if (!endpoint) throw new Error(t('This Lightning address is not valid.'));
  const data = await jsonOf(endpoint, fetchFn);
  if (data?.status === 'ERROR') throw new Error(String(data.reason || t('The wallet service refused the request.')).slice(0, 200));
  const callback = safeHttpsUrl(data?.callback)?.href;
  if (data?.tag !== 'payRequest' || !callback) throw new Error(t('The wallet service answered in an unknown format.'));
  const min = Math.max(1, Math.ceil(Number(data.minSendable) / 1000) || 1);
  const max = Math.floor(Number(data.maxSendable) / 1000) || 0;
  return {
    callback, minSats: min, maxSats: max || min,
    commentAllowed: Math.max(0, Number(data.commentAllowed) || 0),
    nostrPubkey: data.allowsNostr && HEX.test(data.nostrPubkey || '') ? data.nostrPubkey : '',
    lnurl: bech32.encode('lnurl', bech32.toWords(new TextEncoder().encode(endpoint)), 3000),
  };
}

/** Valor da fatura BOLT-11 em milissatoshis, ou null se não trouxer valor. */
export function invoiceMsats(invoice) {
  const match = BOLT11.exec(String(invoice || '').trim());
  if (!match || !match[2]) return null;
  const units = { '': 1e11, m: 1e8, u: 1e5, n: 1e2, p: 0.1 };
  return Math.round(Number(match[2]) * units[match[3].toLowerCase()]);
}

/** Zap request (NIP-57, kind 9734): vai no callback, não nos relays. */
export async function buildZapRequest({ signer, recipient, event = null, relays, msats, lnurl, comment = '', now = Math.floor(Date.now() / 1000) }) {
  const tags = [['relays', ...relays.slice(0, 5)], ['amount', String(msats)], ['lnurl', lnurl], ['p', recipient]];
  if (event?.id) {
    tags.push(['e', event.id], ['k', String(event.kind)]);
    const d = event.tags?.find((tag) => tag[0] === 'd')?.[1];
    if (event.kind >= 30000 && event.kind < 40000 && d !== undefined) tags.push(['a', `${event.kind}:${event.pubkey}:${d}`]);
  }
  return signer.signEvent({ kind: 9734, created_at: now, tags, content: comment });
}

/** Fatura para `sats` satoshis. Confere se o valor da fatura é o pedido antes de devolvê-la. */
export async function requestInvoice({ params, sats, zapRequest = null, comment = '', fetchFn = fetch, onReply = null }) {
  if (!Number.isInteger(sats) || sats < params.minSats || sats > params.maxSats) {
    throw new Error(t('Choose an amount between {min} and {max} sats.', { min: params.minSats, max: params.maxSats }));
  }
  const url = new URL(params.callback);
  url.searchParams.set('amount', String(sats * 1000));
  if (zapRequest && params.nostrPubkey) url.searchParams.set('nostr', JSON.stringify(zapRequest));
  if (comment && params.commentAllowed) url.searchParams.set('comment', comment.slice(0, params.commentAllowed));
  const data = await jsonOf(url.href, fetchFn);
  if (data?.status === 'ERROR') throw new Error(String(data.reason || t('The wallet service refused the request.')).slice(0, 200));
  const invoice = String(data?.pr || '').trim();
  if (!BOLT11.test(invoice)) throw new Error(t('The wallet service answered in an unknown format.'));
  const got = invoiceMsats(invoice);
  if (got !== null && got !== sats * 1000) throw new Error(t('The invoice does not match the chosen amount, so it was not used.'));
  onReply?.(data);
  return invoice;
}

/** `nostr+walletconnect://<carteira>?relay=…&secret=…` (NIP-47). */
export function parseNwc(text) {
  const raw = String(text || '').trim().replace(/^nostr\+walletconnect:(?!\/\/)/i, 'nostr+walletconnect://');
  if (!/^nostr\+walletconnect:\/\//i.test(raw)) throw new Error(t('That is not a Nostr Wallet Connect link.'));
  let url;
  try { url = new URL(raw.replace(/^nostr\+walletconnect:/i, 'https:')); } catch { throw new Error(t('That is not a Nostr Wallet Connect link.')); }
  const wallet = (url.hostname || url.pathname.replace(/^\/+/, '')).toLowerCase();
  const secret = (url.searchParams.get('secret') || '').toLowerCase();
  const relays = url.searchParams.getAll('relay').map(normalizeRelay).filter(Boolean);
  if (!HEX.test(wallet) || !HEX.test(secret) || !relays.length) throw new Error(t('The link is missing the wallet, the secret or the relay.'));
  return { wallet, secret, relays: [...new Set(relays)].slice(0, 3), lud16: url.searchParams.get('lud16') || '' };
}

const hexBytes = (hex) => Uint8Array.from(hex.match(/../g).map((b) => parseInt(b, 16)));

/**
 * Paga uma fatura pela carteira NWC. `pool` precisa de `querySync`, `publish` e `subscribeMany`.
 * Devolve `{ preimage }`; lança erro com a mensagem da carteira se ela recusar ou não responder.
 */
export async function payWithNwc({ connection, invoice, pool, timeoutMs = 60000, now = () => Math.floor(Date.now() / 1000) }) {
  const secret = hexBytes(connection.secret);
  const client = getPublicKey(secret);
  const info = (await pool.querySync(connection.relays, { kinds: [NWC_KINDS.info], authors: [connection.wallet], limit: 1 }, { maxWait: 4000 }).catch(() => []))[0];
  const encryptionTag = info?.tags?.find((tag) => tag[0] === 'encryption')?.[1] || '';
  const modern = encryptionTag.split(/\s+/).includes('nip44_v2');
  const seal = (text) => (modern ? nip44.v2.encrypt(text, nip44.v2.utils.getConversationKey(secret, connection.wallet)) : nip04.encrypt(secret, connection.wallet, text));
  const open = (text) => (modern ? nip44.v2.decrypt(text, nip44.v2.utils.getConversationKey(secret, connection.wallet)) : nip04.decrypt(secret, connection.wallet, text));
  const request = finalizeEvent({
    kind: NWC_KINDS.request, created_at: now(),
    tags: [['p', connection.wallet], ...(modern ? [['encryption', 'nip44_v2']] : [])],
    content: await seal(JSON.stringify({ method: 'pay_invoice', params: { invoice } })),
  }, secret);
  return new Promise((resolve, reject) => {
    let subscription;
    let done = false;
    const finish = (action) => { if (done) return; done = true; clearTimeout(timer); try { subscription?.close(); } catch { /* já fechada */ } action(); };
    const timer = setTimeout(() => finish(() => reject(new Error(t('The wallet did not answer in time. Check it before trying again, so you do not pay twice.')))), timeoutMs);
    subscription = pool.subscribeMany(connection.relays, { kinds: [NWC_KINDS.response], authors: [connection.wallet], '#e': [request.id], '#p': [client] }, {
      async onevent(ev) {
        try {
          const reply = JSON.parse(await open(ev.content));
          if (reply.error) finish(() => reject(new Error(String(reply.error.message || reply.error.code || t('The wallet refused the payment.')).slice(0, 200))));
          else if (reply.result?.preimage) finish(() => resolve({ preimage: String(reply.result.preimage) }));
        } catch { /* resposta ilegível: espera a próxima ou o tempo */ }
      },
    });
    Promise.allSettled(pool.publish(connection.relays, request, { maxWait: 8000 })).then((results) => {
      const sent = results.some((r) => r.status === 'fulfilled' && !/^(connection failure|connection skipped|duplicate url)/.test(String(r.value)));
      if (!sent) finish(() => reject(new Error(t('Could not reach the wallet relay.'))));
    });
  });
}
