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
  const opened = await unwrapGift(wrap, reader);
  assert.deepEqual([opened.from, opened.at, opened.text, opened.body, opened.to], [sender.pubkey, 1_800_000_000, 'Oi!', 'Oi!', reader.pubkey]);
  assert.match(opened.rid, /^[0-9a-f]{64}$/);
  assert.equal(await unwrapGift(wrap, new LocalSigner(nsec(generateSecretKey()))), null);
});

import { proposalTags, proposalContent, parseProposal, threadsOf, bodyOf } from '../src/core/proposal.js';
import { buildDirectMessages } from '../src/core/dm.js';
test('proposta: DM com contexto, cópia para quem enviou, resposta e cobrança viram uma conversa', async () => {
  const a = new LocalSigner(nsec(generateSecretKey()));
  const b = new LocalSigner(nsec(generateSecretKey()));
  const base = { address: `34235:${b.pubkey}:filme`, id: 'c'.repeat(64), title: 'Nosferatu' };
  const content = proposalContent({ text: 'Posso legendar?', title: base.title, link: 'https://x/n', extra: '⚡ 500 sats' });
  assert.equal(bodyOf(content), 'Posso legendar?');
  const sent = await buildDirectMessages({ signer: a, to: b.pubkey, text: content, tags: proposalTags({ type: 'proposal', base, zap: 500 }), now: 1_800_000_000 });
  assert.ok(sent.copy && sent.copy.tags[0][1] === a.pubkey, 'cópia para quem enviou');
  // quem recebeu abre a mensagem
  const got = await unwrapGift(sent.wrap, b);
  const proposal = parseProposal(got);
  assert.deepEqual([proposal.type, proposal.root, proposal.text, proposal.zap, proposal.base.title, proposal.base.address], ['proposal', sent.id, 'Posso legendar?', 500, 'Nosferatu', base.address]);
  // quem enviou revê a sua própria
  const mine = parseProposal(await unwrapGift(sent.copy, a));
  assert.deepEqual([mine.id, mine.from, mine.to], [sent.id, a.pubkey, b.pubkey]);
  const reply = await buildDirectMessages({ signer: b, to: a.pubkey, text: 'Pode, obrigado', tags: proposalTags({ type: 'reply', root: sent.id, base }), now: 1_800_000_100 });
  const invoice = await buildDirectMessages({ signer: b, to: a.pubkey, text: proposalContent({ title: base.title }), tags: proposalTags({ type: 'invoice', root: sent.id, base, sats: 2100 }), now: 1_800_000_200 });
  const messages = [proposal, parseProposal(await unwrapGift(reply.copy, b)), parseProposal(await unwrapGift(invoice.copy, b))];
  const [thread] = threadsOf(messages, a.pubkey);
  assert.deepEqual([thread.messages.length, thread.peer, thread.initiator, thread.base.title, thread.last.sats], [3, b.pubkey, a.pubkey, 'Nosferatu', 2100]);
  assert.equal(threadsOf(messages, b.pubkey)[0].peer, a.pubkey);
});

test('proposta: cobrança sem valor válido ou resposta sem raiz são ignoradas', () => {
  const ok = { from: 'a'.repeat(64), at: 1, rid: 'b'.repeat(64), body: 'x', to: 'c'.repeat(64) };
  assert.equal(parseProposal({ ...ok, tags: [['equinox', 'invoice'], ['e', 'd'.repeat(64), '', 'root'], ['amount', '0']] }), null);
  assert.equal(parseProposal({ ...ok, tags: [['equinox', 'reply']] }), null);
  assert.equal(parseProposal({ ...ok, tags: [['p', 'c'.repeat(64)]] }), null);
});

test('cobrança com fatura BOLT-11: vale só se o valor da fatura for o cobrado', () => {
  const ok = { from: 'a'.repeat(64), at: 1, rid: 'b'.repeat(64), body: 'x', to: 'c'.repeat(64) };
  const tags = (amount, bolt11) => [['equinox', 'invoice'], ['e', 'd'.repeat(64), '', 'root'], ['amount', amount], ['bolt11', bolt11]];
  const invoice = 'lnbc5000n1' + 'q'.repeat(60);
  assert.equal(parseProposal({ ...ok, tags: tags('500', invoice) }).bolt11, invoice);
  assert.equal(parseProposal({ ...ok, tags: tags('600', invoice) }).bolt11, '', 'valor diferente do cobrado');
  assert.equal(parseProposal({ ...ok, tags: tags('500', 'não é fatura') }).bolt11, '');
  assert.deepEqual(proposalTags({ type: 'invoice', root: 'd'.repeat(64), sats: 500, bolt11: invoice }).slice(-2), [['amount', '500'], ['bolt11', invoice]]);
});

test('recusar fatura: a mensagem aponta a fatura cancelada', () => {
  const ok = { from: 'a'.repeat(64), at: 1, rid: 'b'.repeat(64), body: '✕', to: 'c'.repeat(64) };
  const tags = proposalTags({ type: 'decline', root: 'd'.repeat(64), target: 'e'.repeat(64) });
  assert.deepEqual(tags.slice(-1), [['e', 'e'.repeat(64), '', 'invoice']]);
  const parsed = parseProposal({ ...ok, tags });
  assert.equal(parsed.type, 'decline');
  assert.equal(parsed.target, 'e'.repeat(64));
  assert.equal(parseProposal({ ...ok, tags: [['equinox', 'decline'], ['e', 'd'.repeat(64), '', 'root']] }), null, 'sem fatura alvo');
});
