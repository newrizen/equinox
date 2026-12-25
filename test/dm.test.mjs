import test from 'node:test';
import assert from 'node:assert/strict';
import { generateSecretKey, getPublicKey, verifyEvent } from 'nostr-tools/pure';
import * as nip19 from 'nostr-tools/nip19';
import * as nip44 from 'nostr-tools/nip44';
import { LocalSigner } from '../src/core/signers.js';
import { buildDirectMessage, dmRelaysFrom } from '../src/core/dm.js';
import { unwrapGift } from '../src/core/notes.js';

const nsec = (secret) => nip19.nsecEncode(secret);

test('mensagem direta NIP-17: o destinatário abre embrulho, selo e mensagem; o selo é da pessoa', async () => {
  const mine = generateSecretKey();
  const theirs = generateSecretKey();
  const to = getPublicKey(theirs);
  const signer = new LocalSigner(nsec(mine));
  const wrap = await buildDirectMessage({ signer, to, text: '  Gostei do app!  ', now: 1_800_000_000, random: () => 0.5 });
  assert.equal(wrap.kind, 1059);
  assert.ok(verifyEvent(wrap));
  assert.deepEqual(wrap.tags, [['p', to]]);
  assert.notEqual(wrap.pubkey, signer.pubkey, 'o embrulho usa uma chave descartável');
  assert.ok(wrap.created_at < 1_800_000_000 && wrap.created_at > 1_800_000_000 - 2 * 86400);
  const seal = JSON.parse(nip44.v2.decrypt(wrap.content, nip44.v2.utils.getConversationKey(theirs, wrap.pubkey)));
  assert.equal(seal.kind, 13);
  assert.equal(seal.pubkey, signer.pubkey);
  assert.ok(verifyEvent(seal));
  const rumor = JSON.parse(nip44.v2.decrypt(seal.content, nip44.v2.utils.getConversationKey(theirs, seal.pubkey)));
  assert.equal(rumor.kind, 14);
  assert.equal(rumor.pubkey, signer.pubkey);
  assert.equal(rumor.content, 'Gostei do app!');
  assert.deepEqual(rumor.tags, [['p', to]]);
  assert.equal(rumor.sig, undefined, 'a mensagem interna não é assinada');
});

test('mensagem direta: vazia ou longa demais é recusada', async () => {
  const signer = new LocalSigner(nsec(generateSecretKey()));
  const to = getPublicKey(generateSecretKey());
  await assert.rejects(buildDirectMessage({ signer, to, text: '   ' }));
  await assert.rejects(buildDirectMessage({ signer, to, text: 'x'.repeat(4001) }));
});

test('relays de mensagem: usa a lista mais recente (kind 10050) ou o reserva', () => {
  const pk = 'a'.repeat(64);
  const ev = (created_at, urls, pubkey = pk) => ({ kind: 10050, pubkey, created_at, tags: urls.map((u) => ['relay', u]), content: '' });
  assert.deepEqual(dmRelaysFrom([ev(1, ['wss://velho.example']), ev(5, ['wss://novo.example', 'https://x.example'])], pk, ['wss://r']), ['wss://novo.example']);
  assert.deepEqual(dmRelaysFrom([ev(5, ['wss://x.example'], 'b'.repeat(64))], pk, ['wss://r']), ['wss://r']);
  assert.deepEqual(dmRelaysFrom([], pk, ['wss://r']), ['wss://r']);
});

test('notas: unwrapGift lê remetente, data real e texto; outra chave não abre', async () => {
  const mine = generateSecretKey();
  const theirs = generateSecretKey();
  const sender = new LocalSigner(nsec(mine));
  const reader = new LocalSigner(nsec(theirs));
  const wrap = await buildDirectMessage({ signer: sender, to: reader.pubkey, text: 'Oi!', now: 1_800_000_000, random: () => 0.9 });
  assert.notEqual(wrap.created_at, 1_800_000_000);
  assert.deepEqual(await unwrapGift(wrap, reader), { from: sender.pubkey, at: 1_800_000_000, text: 'Oi!' });
  assert.equal(await unwrapGift(wrap, new LocalSigner(nsec(generateSecretKey()))), null);
});
