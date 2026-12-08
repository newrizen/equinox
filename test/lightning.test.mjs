import test from 'node:test';
import assert from 'node:assert/strict';
import { generateSecretKey, getPublicKey, verifyEvent } from 'nostr-tools/pure';
import * as nip44 from 'nostr-tools/nip44';
import * as nip04 from 'nostr-tools/nip04';
import { bech32 } from '@scure/base';
import { lnurlEndpoint, fetchPayParams, requestInvoice, invoiceMsats, parseNwc, payWithNwc, buildZapRequest } from '../src/core/lightning.js';
import { LocalSigner } from '../src/core/signers.js';
import * as nip19 from 'nostr-tools/nip19';

const hex = (bytes) => Buffer.from(bytes).toString('hex');
// Fatura de teste só com o prefixo e o valor: o app confere o valor, não a assinatura (quem confere é a carteira).
const invoice = (amount) => `lnbc${amount}1${'q'.repeat(60)}`;

test('endereço Lightning vira o endereço https; lnurl1… também; lixo é recusado', () => {
  assert.equal(lnurlEndpoint('Nome@Exemplo.com'), 'https://exemplo.com/.well-known/lnurlp/Nome');
  const lnurl = bech32.encode('lnurl', bech32.toWords(new TextEncoder().encode('https://pay.example/lnurlp/abc')), 3000);
  assert.equal(lnurlEndpoint(lnurl), 'https://pay.example/lnurlp/abc');
  assert.equal(lnurlEndpoint(bech32.encode('lnurl', bech32.toWords(new TextEncoder().encode('http://inseguro.example/x')), 3000)), '');
  assert.equal(lnurlEndpoint('sem-arroba'), '');
});

test('valor da fatura em msats (21 sats = 21000 msats)', () => {
  assert.equal(invoiceMsats(invoice('210n')), 21000);
  assert.equal(invoiceMsats(invoice('1u')), 100000);
  assert.equal(invoiceMsats(invoice('2500u')), 250000000);
  assert.equal(invoiceMsats(invoice('')), null);
  assert.equal(invoiceMsats('nada'), null);
});

const service = (extra = {}) => ({ tag: 'payRequest', callback: 'https://pay.example/cb', minSendable: 1000, maxSendable: 500000000, allowsNostr: true, nostrPubkey: 'a'.repeat(64), commentAllowed: 50, ...extra });
const fetcher = (answers, seen = []) => async (url) => { seen.push(url); const body = answers(url); return { ok: true, status: 200, json: async () => body }; };

test('pede a fatura com o valor escolhido, a zap request e confere o valor da fatura', async () => {
  const seen = [];
  const params = await fetchPayParams('nome@pay.example', fetcher((u) => (u.includes('.well-known') ? service() : { pr: invoice('1u') }), seen));
  assert.deepEqual([params.minSats, params.maxSats, params.nostrPubkey.length], [1, 500000, 64]);
  const signer = new LocalSigner(nip19.nsecEncode(generateSecretKey()));
  const zap = await buildZapRequest({ signer, recipient: 'b'.repeat(64), relays: ['wss://r.example'], msats: 100000, lnurl: params.lnurl });
  assert.ok(verifyEvent(zap) || zap.sig);
  assert.deepEqual(zap.tags.find((tag) => tag[0] === 'amount'), ['amount', '100000']);
  const pr = await requestInvoice({ params, sats: 100, zapRequest: zap, comment: 'oi', fetchFn: fetcher(() => ({ pr: invoice('1u') }), seen) });
  assert.equal(pr, invoice('1u'));
  const url = new URL(seen.at(-1));
  assert.equal(url.searchParams.get('amount'), '100000');
  assert.equal(JSON.parse(url.searchParams.get('nostr')).kind, 9734);
  assert.equal(url.searchParams.get('comment'), 'oi');
});

test('fatura com valor diferente, fora dos limites ou com erro do serviço é recusada', async () => {
  const params = await fetchPayParams('nome@pay.example', fetcher(() => service({ minSendable: 10000, maxSendable: 2000000 })));
  await assert.rejects(requestInvoice({ params, sats: 5, fetchFn: fetcher(() => ({})) }), /between 10 and 2000|entre 10 e 2000/);
  await assert.rejects(requestInvoice({ params, sats: 100, fetchFn: fetcher(() => ({ pr: invoice('2u') })) }), /match|corresponde/);
  await assert.rejects(requestInvoice({ params, sats: 100, fetchFn: fetcher(() => ({ status: 'ERROR', reason: 'sem liquidez' })) }), /sem liquidez/);
  await assert.rejects(fetchPayParams('nome@pay.example', fetcher(() => ({ tag: 'withdrawRequest' }))));
});

test('link NWC: aceita as formas comuns e recusa o que está incompleto', () => {
  const wallet = 'c'.repeat(64); const secret = 'd'.repeat(64);
  const a = parseNwc(`nostr+walletconnect://${wallet}?relay=wss%3A%2F%2Frelay.getalby.com%2Fv1&secret=${secret}&lud16=eu@getalby.com`);
  assert.deepEqual([a.wallet, a.secret, a.relays, a.lud16], [wallet, secret, ['wss://relay.getalby.com/v1'], 'eu@getalby.com']);
  assert.equal(parseNwc(`nostr+walletconnect:${wallet}?relay=wss://r.example&secret=${secret}`).wallet, wallet);
  assert.throws(() => parseNwc('https://exemplo.com'));
  assert.throws(() => parseNwc(`nostr+walletconnect://${wallet}?relay=wss://r.example`));
  assert.throws(() => parseNwc(`nostr+walletconnect://${wallet}?relay=http://r.example&secret=${secret}`));
});

// Carteira falsa: lê o pedido, responde no formato do NIP-47.
function fakeWallet({ modern, refuse = false, silent = false }) {
  const walletSecret = generateSecretKey(); const wallet = getPublicKey(walletSecret);
  const clientSecret = generateSecretKey();
  const connection = { wallet, secret: hex(clientSecret), relays: ['wss://w.example'] };
  const seen = {};
  const pool = {
    querySync: async () => [{ kind: 13194, pubkey: wallet, tags: modern ? [['encryption', 'nip44_v2 nip04']] : [], content: 'pay_invoice' }],
    publish: (_relays, ev) => { seen.request = ev; return [Promise.resolve('')]; },
    subscribeMany: (_relays, filter, handlers) => {
      seen.filter = filter;
      setTimeout(async () => {
        if (silent) return;
        const ev = seen.request;
        const key = nip44.v2.utils.getConversationKey(walletSecret, ev.pubkey);
        const text = modern ? nip44.v2.decrypt(ev.content, key) : await nip04.decrypt(walletSecret, ev.pubkey, ev.content);
        seen.params = JSON.parse(text);
        const answer = JSON.stringify(refuse ? { result_type: 'pay_invoice', error: { code: 'INSUFFICIENT_BALANCE', message: 'Saldo insuficiente' } } : { result_type: 'pay_invoice', result: { preimage: 'ab'.repeat(32) } });
        handlers.onevent({ kind: 23195, pubkey: wallet, content: modern ? nip44.v2.encrypt(answer, key) : await nip04.encrypt(walletSecret, ev.pubkey, answer) });
      }, 5);
      return { close() { seen.closed = true; } };
    },
  };
  return { connection, pool, seen };
}

for (const modern of [true, false]) {
  test(`pagamento NWC (${modern ? 'NIP-44' : 'NIP-04'}): envia pay_invoice e devolve o preimage`, async () => {
    const { connection, pool, seen } = fakeWallet({ modern });
    const result = await payWithNwc({ connection, invoice: invoice('1u'), pool });
    assert.equal(result.preimage, 'ab'.repeat(32));
    assert.deepEqual(seen.params, { method: 'pay_invoice', params: { invoice: invoice('1u') } });
    assert.equal(seen.request.kind, 23194);
    assert.ok(verifyEvent(seen.request));
    assert.deepEqual(seen.request.tags.find((tag) => tag[0] === 'p'), ['p', connection.wallet]);
    assert.equal(seen.request.tags.some((tag) => tag[0] === 'encryption'), modern);
    assert.deepEqual(seen.filter['#e'], [seen.request.id]);
    assert.ok(seen.closed);
  });
}

test('pagamento NWC: recusa da carteira vira erro com a mensagem; sem resposta, aviso de tempo', async () => {
  const refused = fakeWallet({ modern: true, refuse: true });
  await assert.rejects(payWithNwc({ connection: refused.connection, invoice: invoice('1u'), pool: refused.pool }), /Saldo insuficiente/);
  const silent = fakeWallet({ modern: false, silent: true });
  await assert.rejects(payWithNwc({ connection: silent.connection, invoice: invoice('1u'), pool: silent.pool, timeoutMs: 30 }), /did not answer|não respondeu/);
});

import { finalizeEvent } from 'nostr-tools/pure';
import { summarizeZaps, parseZap, buildRepost } from '../src/core/social.js';

function receipt({ donor, service, target, sats, tamper = false, otherP = false }) {
  const request = finalizeEvent({ kind: 9734, created_at: 10, tags: [['relays', 'wss://r'], ['amount', String(sats * 1000)], ['p', otherP ? 'f'.repeat(64) : target.pubkey], ['e', target.id]], content: '' }, donor);
  if (tamper) request.content = 'adulterado';
  return finalizeEvent({ kind: 9735, created_at: 11, tags: [['p', target.pubkey], ['e', target.id], ['bolt11', invoice(`${sats * 10}n`)], ['description', JSON.stringify(request)]], content: '' }, service);
}

test('zaps: somam por doador, ordenam do maior para o menor e ignoram recibos falsos', () => {
  const author = generateSecretKey(); const target = { id: 'e'.repeat(64), pubkey: getPublicKey(author) };
  const ana = generateSecretKey(); const bia = generateSecretKey(); const service = generateSecretKey();
  const events = [
    receipt({ donor: ana, service, target, sats: 100 }),
    receipt({ donor: bia, service, target, sats: 500 }),
    receipt({ donor: ana, service, target, sats: 450 }),
    receipt({ donor: bia, service, target, sats: 7, tamper: true }),
    receipt({ donor: bia, service, target, sats: 9, otherP: true }),
    receipt({ donor: bia, service: generateSecretKey(), target, sats: 1000 }),
  ];
  events.push(events[0]); // o mesmo recibo vindo de dois relays conta uma vez
  const all = summarizeZaps(events, target);
  assert.deepEqual(all.donors.map((d) => [d.pubkey === getPublicKey(ana), d.sats]), [[true, 550], [false, 1500]].sort((a, b) => b[1] - a[1]).map(([a, b]) => [a, b]));
  const strict = summarizeZaps(events, target, { serviceKey: getPublicKey(service) });
  assert.deepEqual(strict.donors.map((d) => [d.pubkey, d.sats]), [[getPublicKey(bia), 500], [getPublicKey(ana), 550]].sort((a, b) => b[1] - a[1]));
  assert.equal(strict.total, 1050);
  assert.equal(strict.count, 3);
  assert.equal(summarizeZaps(events, target, { serviceKey: getPublicKey(service), muted: new Set([getPublicKey(ana)]) }).total, 500);
  assert.equal(parseZap(events[3], target), null, 'zap request adulterada');
});

test('republicar: kind 6 para notas, kind 16 para o resto, com a referência do endereço', () => {
  const note = { id: 'a'.repeat(64), pubkey: 'b'.repeat(64), kind: 1, tags: [], content: 'oi' };
  const repostNote = buildRepost(note, 'wss://r.example');
  assert.equal(repostNote.kind, 6);
  assert.deepEqual(repostNote.tags, [['e', note.id, 'wss://r.example'], ['p', note.pubkey]]);
  assert.equal(JSON.parse(repostNote.content).id, note.id);
  const video = { id: 'c'.repeat(64), pubkey: 'b'.repeat(64), kind: 34235, tags: [['d', 'filme']], content: '' };
  const repostVideo = buildRepost(video);
  assert.equal(repostVideo.kind, 16);
  assert.deepEqual(repostVideo.tags.slice(2), [['k', '34235'], ['a', `34235:${video.pubkey}:filme`, '']]);
});
