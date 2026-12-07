import test from 'node:test';
import assert from 'node:assert/strict';
import { generateSecretKey, getPublicKey, finalizeEvent } from 'nostr-tools/pure';
import * as nip19 from 'nostr-tools/nip19';
import { buildReaction, buildComment, buildThread, summarizeReactions, reactionContent, isCommentOn, isDeleted, threadFilters, parentId } from '../src/core/social.js';
import { classifyQuery, resolveNip05, profileMatches } from '../src/core/lookup.js';
import { normalizeStore, upsertAccount, removeAccount } from '../src/core/accounts.js';
import { buildVideoEvent, parseVideoEvent } from '../src/core/video-event.js';

const [ana, bia, caio] = [1, 2, 3].map(() => { const sk = generateSecretKey(); return { sk, pk: getPublicKey(sk) }; });
const sign = (template, who) => finalizeEvent({ ...template }, who.sk);
const note = (who, content, tags = [], at = 100) => sign({ kind: 1, created_at: at, content, tags }, who);
const video = parseVideoEvent(sign(buildVideoEvent({ title: 'V', category: 'filme', links: 'https://youtu.be/dQw4w9WgXcQ' }, 100, 'v1'), ana));
const post = parseVideoEvent(note(ana, 'P https://i.example/c.jpg https://youtu.be/dQw4w9WgXcQ', [['t', 'kinostr']]));
const names = (list) => list.map((tag) => tag[0]).join('');

test('reação: tags do NIP-25, inclusive "a" em títulos editáveis', () => {
  const r = buildReaction(video, '🔥', 5, 'wss://r.example');
  assert.equal(r.kind, 7);
  assert.equal(names(r.tags), 'eapk');
  assert.deepEqual(r.tags.find((t) => t[0] === 'k'), ['k', '34235']);
  assert.equal(names(buildReaction(post, '👍', 5).tags), 'epk');
  for (const bad of ['oi', '', '1', '#', '<b>', '🔥 oi']) assert.throws(() => buildReaction(post, bad, 5), bad);
  for (const good of ['❤️', '👨‍👩‍👧', '🇧🇷', '👍🏽', '1️⃣']) buildReaction(post, good, 5);
});

test('reação: "+" e "-" viram 👍 e 👎; texto e emoji personalizado sem imagem são ignorados', () => {
  const ev = (content, tags = []) => ({ content, tags });
  assert.equal(reactionContent(ev('+')).key, '👍');
  assert.equal(reactionContent(ev('')).key, '👍');
  assert.equal(reactionContent(ev('-')).key, '👎');
  assert.equal(reactionContent(ev('compre já')), null);
  assert.equal(reactionContent(ev(':x:')), null);
  assert.equal(reactionContent(ev(':x:', [['emoji', 'x', 'http://a.example/x.png']])), null);
  assert.equal(reactionContent(ev(':x:', [['emoji', 'x', 'https://a.example/x.png']])).image, 'https://a.example/x.png');
});

test('reações: uma por pessoa e emoji, só no alvo, marcando as minhas', () => {
  const r = (who, content, target = post, at = 1) => sign(buildReaction(target, '👍', at), who) && sign({ ...buildReaction(target, '👍', at), content }, who);
  const other = note(bia, 'outro');
  const events = [r(bia, '+'), r(bia, '👍', post, 2), r(caio, '👍'), r(caio, '🔥'), r(bia, '😂', other)];
  const summary = summarizeReactions(events, post, { me: bia.pk });
  assert.deepEqual(summary.map((g) => [g.key, g.count, g.mine.length]), [['👍', 2, 2], ['🔥', 1, 0]]);
  assert.deepEqual(summarizeReactions(events, post, { muted: new Set([caio.pk]) }).map((g) => [g.key, g.count]), [['👍', 1]]);
});

test('comentário em post de texto é kind 1 com marcadores do NIP-10', () => {
  const first = sign(buildComment(post, ' oi ', 10), bia);
  assert.equal(first.kind, 1);
  assert.equal(first.content, 'oi');
  assert.deepEqual(first.tags.filter((t) => t[0] === 'e'), [['e', post.id, '', 'root', ana.pk]]);
  const reply = sign(buildComment(post, 'resposta', 11, first), caio);
  assert.deepEqual(reply.tags.filter((t) => t[0] === 'e').map((t) => [t[1], t[3]]), [[post.id, 'root'], [first.id, 'reply']]);
  assert.deepEqual(reply.tags.filter((t) => t[0] === 'p').map((t) => t[1]), [bia.pk, ana.pk]);
  const thread = buildThread([reply, first], post);
  assert.deepEqual(thread.map((n) => [n.event.id, n.parent]), [[first.id, null], [reply.id, first.id]]);
});

test('comentário em vídeo do Equinox é kind 1111 com escopo do NIP-22', () => {
  const first = sign(buildComment(video, 'ótimo', 10), bia);
  assert.equal(first.kind, 1111);
  assert.equal(names(first.tags), 'AKPaekp');
  assert.deepEqual(first.tags.find((t) => t[0] === 'K'), ['K', '34235']);
  const reply = sign(buildComment(video, 'concordo', 11, first), caio);
  assert.equal(reply.kind, 1111);
  assert.equal(parentId(reply), first.id);
  assert.deepEqual(reply.tags.find((t) => t[0] === 'k'), ['k', '1111']);
  assert.deepEqual(reply.tags.find((t) => t[0] === 'A')[1], video.address);
  assert.deepEqual(buildThread([first, reply], video).map((n) => n.parent), [null, first.id]);
  // Uma resposta kind 1 de outro app continua sendo respondida com kind 1.
  const foreign = note(caio, 'de outro app', [['e', video.id, '', 'root']]);
  assert.equal(buildComment(video, 'x', 12, foreign).kind, 1);
  assert.ok(threadFilters(video).some((f) => f['#A']?.[0] === video.address));
});

test('conversa: menções, citações e assuntos alheios ficam de fora', () => {
  const mention = note(bia, 'veja isto', [['e', post.id, '', 'mention']]);
  const quote = note(bia, 'citando', [['q', post.id]]);
  const elsewhere = note(bia, 'x', [['e', 'f'.repeat(64), '', 'root']]);
  const wrongKind = sign({ kind: 1111, created_at: 1, content: 'x', tags: [['E', post.id], ['e', post.id]] }, bia);
  assert.deepEqual(buildThread([mention, quote, elsewhere, wrongKind], post), []);
  assert.ok(isCommentOn(note(bia, 'antigo', [['e', post.id]]), post), 'esquema posicional');
});

test('post que já é resposta: mostra só as respostas a ele, em qualquer profundidade', () => {
  const root = note(caio, 'raiz');
  const mid = parseVideoEvent(note(ana, 'M https://i.example/c.jpg https://youtu.be/dQw4w9WgXcQ', [['t', 'kinostr'], ['e', root.id, '', 'root', caio.pk]]));
  const child = sign(buildComment(mid, 'filho', 10), bia);
  assert.deepEqual(child.tags.filter((t) => t[0] === 'e').map((t) => [t[1], t[3]]), [[root.id, 'root'], [mid.id, 'reply']]);
  const grandchild = sign(buildComment(mid, 'neto', 11, child), caio);
  const sibling = note(bia, 'irmão do post', [['e', root.id, '', 'root']]);
  assert.deepEqual(buildThread([grandchild, child, sibling], mid).map((n) => n.event.id), [child.id, grandchild.id]);
});

test('exclusão só vale se for do autor; texto vazio ou enorme é recusado', () => {
  const c = sign(buildComment(post, 'a', 1), bia);
  const del = (who) => sign({ kind: 5, created_at: 2, content: '', tags: [['e', c.id]] }, who);
  assert.ok(!isDeleted(c, [del(caio)]));
  assert.ok(isDeleted(c, [del(bia)]));
  assert.throws(() => buildComment(post, '   ', 1));
  assert.throws(() => buildComment(post, 'x'.repeat(4001), 1));
});

test('busca: reconhece usuário, nota, endereço, NIP-05 e @; nsec nunca é pesquisada', () => {
  const npub = nip19.npubEncode(ana.pk);
  assert.equal(classifyQuery(` nostr:${npub} `).pubkey, ana.pk);
  assert.equal(classifyQuery(npub.toUpperCase()).pubkey, ana.pk);
  assert.equal(classifyQuery(nip19.nprofileEncode({ pubkey: ana.pk, relays: ['ws://inseguro.example', 'wss://a.example'] })).relays.join(), 'wss://a.example');
  assert.equal(classifyQuery(nip19.noteEncode(post.id)).id, post.id);
  assert.equal(classifyQuery(nip19.neventEncode({ id: post.id })).id, post.id);
  const naddr = nip19.naddrEncode({ kind: 34235, pubkey: ana.pk, identifier: 'v1' });
  assert.equal(classifyQuery(`https://njump.me/${naddr}`).identifier, 'v1');
  assert.equal(classifyQuery(post.id).type, 'hex');
  assert.deepEqual(classifyQuery('@Ana@Exemplo.com'), { type: 'nip05', name: 'ana', domain: 'exemplo.com' });
  assert.equal(classifyQuery('ana@exemplo.com').type, 'nip05');
  assert.deepEqual(classifyQuery('@ana'), { type: 'handle', name: 'ana' });
  assert.equal(classifyQuery('o poderoso chefão').type, 'text');
  assert.equal(classifyQuery('npub1errado').type, 'invalid');
  const nsec = nip19.nsecEncode(ana.sk);
  for (const secret of [nsec, nsec.slice(0, 12), `nostr:${nsec}`, `https://x.example/${nsec}`]) assert.equal(classifyQuery(secret).type, 'secret', secret);
  assert.ok(profileMatches({ display_name: 'João da Silva' }, 'joao'));
});

test('NIP-05: devolve a chave só com resposta bem formada e sem redirecionamento', async () => {
  let options;
  const reply = (body) => async (url, o) => { options = o; return { ok: true, json: async () => body }; };
  assert.equal(await resolveNip05('ana', 'a.example', reply({ names: { ana: ana.pk } })), ana.pk);
  assert.equal(options.redirect, 'error');
  assert.equal(await resolveNip05('constructor', 'a.example', reply({ names: {} })), null);
  assert.equal(await resolveNip05('ana', 'a.example', reply({ names: { ana: 'npub1x' } })), null);
  assert.equal(await resolveNip05('ana', 'a.example', async () => { throw new Error('rede'); }), null);
});

test('contas: migra o formato antigo, não duplica e escolhe a próxima ao sair', () => {
  const pubkeyOf = (nsec) => { const d = nip19.decode(nsec); return getPublicKey(d.data); };
  const nsec = nip19.nsecEncode(ana.sk);
  let store = normalizeStore({ method: 'nsec', nsec }, pubkeyOf);
  assert.deepEqual([store.accounts.length, store.active], [1, ana.pk]);
  store = upsertAccount(store, { method: 'amber', pubkey: bia.pk, packageName: 'com.x.y' });
  store = upsertAccount(store, { method: 'amber', pubkey: bia.pk, packageName: 'com.x.z' });
  assert.deepEqual([store.accounts.length, store.active], [2, bia.pk]);
  assert.deepEqual(normalizeStore(JSON.parse(JSON.stringify(store)), pubkeyOf), store);
  assert.equal(removeAccount(store, bia.pk).active, ana.pk);
  assert.equal(removeAccount(store, ana.pk).active, bia.pk);
  const damaged = normalizeStore({ active: 'x', accounts: [null, { method: 'nsec', nsec: 'ruim' }, store.accounts[1]] }, pubkeyOf);
  assert.deepEqual([damaged.accounts.length, damaged.active], [1, bia.pk]);
  assert.deepEqual(normalizeStore(null, pubkeyOf), { accounts: [], active: null, nwc: {} });
});

test('contas: o link NWC fica com a conta, sai com ela e some se a conta não existe', () => {
  const ana = { pk: 'a'.repeat(64) };
  const pubkeyOf = () => ana.pk;
  const store = normalizeStore({ accounts: [{ method: 'nsec', nsec: 'x' }], active: ana.pk, nwc: { [ana.pk]: 'nostr+walletconnect://x', ['b'.repeat(64)]: 'nostr+walletconnect://y', [ana.pk + '1']: 5 } }, pubkeyOf);
  assert.deepEqual(store.nwc, { [ana.pk]: 'nostr+walletconnect://x' });
  const other = upsertAccount(store, { method: 'amber', pubkey: 'c'.repeat(64), packageName: 'p' });
  assert.equal(other.nwc[ana.pk], 'nostr+walletconnect://x', 'entrar noutra conta não apaga a carteira da primeira');
  assert.deepEqual(removeAccount(other, ana.pk).nwc, {});
});
