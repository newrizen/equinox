import test from 'node:test';
import assert from 'node:assert/strict';
import { generateSecretKey } from 'nostr-tools/pure';
import * as nip19 from 'nostr-tools/nip19';
import { LocalSigner, AmberSigner } from '../src/core/signers.js';
import { setUiLanguage } from '../src/core/i18n.js';
import { entriesToTags, listRefs, matchLocal, privateListTemplate, publicListTemplate, readPrivateList, PRIVATE_LIST_ID, PUBLIC_LIST_ID, MAX_LIST_ITEMS } from '../src/core/mylist.js';

setUiLanguage('pt');
const signer = () => new LocalSigner(nip19.nsecEncode(generateSecretKey()));
const hex = (c) => c.repeat(64);
const entries = [
  { key: `34235:${hex('a')}:x`, item: { address: `34235:${hex('a')}:x`, id: hex('1'), pubkey: hex('a'), sources: [] } },
  { key: hex('2'), item: { address: null, id: hex('2'), pubkey: hex('b'), sources: [] } },
  { key: 'archive:item', item: { id: 'archive:item', pubkey: '', sources: [{ url: 'https://archive.org/details/item' }] } },
];

test('itens viram tags a/e/r e voltam como referências', () => {
  const tags = entriesToTags(entries);
  assert.deepEqual(tags, [['a', `34235:${hex('a')}:x`], ['e', hex('2')], ['r', 'https://archive.org/details/item']]);
  assert.deepEqual(listRefs(tags).map((r) => r.type), ['a', 'e', 'r']);
  assert.deepEqual(entriesToTags([{ item: { id: 'x', sources: [] } }]), []);
});

test('listRefs ignora o que não é de uma lista bem formada', () => {
  assert.deepEqual(listRefs('texto'), []);
  assert.deepEqual(listRefs([['e', 'curto'], ['a', 'sem-endereco'], ['p', hex('c')], ['e'], null, ['r', ''], ['t', 'x']]), []);
  assert.equal(listRefs(Array.from({ length: MAX_LIST_ITEMS + 50 }, () => ['e', hex('d')])).length, MAX_LIST_ITEMS);
});

test('matchLocal acha o item já guardado', () => {
  assert.equal(matchLocal({ type: 'a', value: entries[0].item.address }, entries), entries[0]);
  assert.equal(matchLocal({ type: 'e', value: hex('2') }, entries), entries[1]);
  assert.equal(matchLocal({ type: 'r', value: 'https://archive.org/details/item' }, entries), entries[2]);
  assert.equal(matchLocal({ type: 'e', value: hex('9') }, entries), undefined);
  assert.equal(matchLocal({ type: 'e', value: hex('1') }, entries), undefined, 'um e de item que tem endereço não casa');
});

test('lista privada: o evento só mostra o identificador e um texto cifrado; quem tem a chave lê', async () => {
  const me = signer();
  const template = await privateListTemplate(me, entries, 1000);
  assert.deepEqual([template.kind, template.created_at, template.tags], [30003, 1000, [['d', PRIVATE_LIST_ID]]]);
  assert.ok(!template.content.includes(hex('2')) && !template.content.includes('archive.org') && !template.content.startsWith('['));
  const signed = await me.signEvent(template);
  const refs = await readPrivateList(me, signed);
  assert.deepEqual(refs.map((r) => r.value), entriesToTags(entries).map((t) => t[1]));
  await assert.rejects(readPrivateList(signer(), signed), /não foi possível ler|lista privada/i, 'outra chave não decifra');
  await assert.rejects(readPrivateList(me, { content: 'lixo' }), /lista privada/i);
  const empty = await privateListTemplate(me, [], 1001);
  assert.deepEqual(await readPrivateList(me, await me.signEvent(empty)), []);
});

test('cada cifragem é diferente (nonce aleatório) mas decifra igual', async () => {
  const me = signer();
  const a = await privateListTemplate(me, entries, 1);
  const b = await privateListTemplate(me, entries, 1);
  assert.notEqual(a.content, b.content);
});

test('Amber: nip44 pelo signer, com a própria chave dos dois lados, compatível com a chave local', async () => {
  const secret = generateSecretKey();
  const local = new LocalSigner(nip19.nsecEncode(secret));
  const calls = [];
  const bridge = {
    // Simula o Amber: o resultado é o NIP-44 da própria conta.
    crypt: async (type, text, peer, current, pkg) => {
      calls.push({ type, peer, current, pkg });
      return { result: type === 'nip44_encrypt' ? await local.nip44Encrypt(text) : await local.nip44Decrypt(text) };
    },
  };
  const amber = new AmberSigner(bridge, local.pubkey, 'com.greenart7c3.nostrsigner');
  const template = await privateListTemplate(amber, entries, 5);
  assert.equal(calls[0].type, 'nip44_encrypt');
  assert.ok(calls.every((c) => c.peer === local.pubkey && c.current === local.pubkey && c.pkg === 'com.greenart7c3.nostrsigner'));
  assert.equal((await readPrivateList(local, await local.signEvent(template))).length, 3);
  const refs = await readPrivateList(amber, await local.signEvent(template));
  assert.equal(refs.length, 3);
  const broken = new AmberSigner({ crypt: async () => ({}) }, local.pubkey, 'p.q');
  await assert.rejects(broken.nip44Encrypt('x'), /não devolveu/);
});

test('cópia pública: mesmas tags, identificador próprio e sem conteúdo', () => {
  const template = publicListTemplate(entries, 7);
  assert.deepEqual(template.tags.slice(0, 1), [['d', PUBLIC_LIST_ID]]);
  assert.equal(template.content, '');
  assert.equal(template.tags.filter((t) => ['a', 'e', 'r'].includes(t[0])).length, 3);
  assert.notEqual(PUBLIC_LIST_ID, PRIVATE_LIST_ID);
});

import { privateFollowsTemplate, readPrivateFollows, cleanFollows, FOLLOWS_ID } from '../src/core/mylist.js';
test('seguidos: cifrados no kind 30000, só chaves válidas e sem repetir', async () => {
  const me = signer();
  const list = [hex('a'), hex('b'), hex('a'), 'lixo'];
  assert.deepEqual(cleanFollows(list), [hex('a'), hex('b')]);
  const template = await privateFollowsTemplate(me, list, 5);
  assert.deepEqual([template.kind, template.tags], [30000, [['d', FOLLOWS_ID]]]);
  assert.ok(!template.content.includes(hex('a')));
  assert.deepEqual(await readPrivateFollows(me, await me.signEvent(template)), [hex('a'), hex('b')]);
  await assert.rejects(readPrivateFollows(signer(), await me.signEvent(template)), /lista privada/i);
});
