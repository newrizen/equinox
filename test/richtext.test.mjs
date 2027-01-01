import test from 'node:test';
import assert from 'node:assert/strict';
import * as nip19 from 'nostr-tools/nip19';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { tokenize } from '../src/core/richtext.js';

const pubkey = getPublicKey(generateSecretKey());
const npub = nip19.npubEncode(pubkey);
const naddr = nip19.naddrEncode({ kind: 34235, pubkey, identifier: 'abc', relays: ['wss://relay.example', 'ws://inseguro.example'] });
const kinds = (text) => tokenize(text).map((p) => p.type);

test('texto puro passa sem mudança', () => {
  assert.deepEqual(tokenize('Olá, mundo'), [{ type: 'text', text: 'Olá, mundo' }]);
  assert.deepEqual(tokenize(''), []);
  assert.deepEqual(tokenize(null), []);
});

test('links https viram link; pontuação final fica de fora, parêntese do próprio endereço fica', () => {
  const link = (text) => tokenize(text).find((p) => p.type === 'link');
  assert.equal(link('veja https://exemplo.org/obra.').text, 'https://exemplo.org/obra');
  assert.equal(link('(https://exemplo.org/obra), certo?').text, 'https://exemplo.org/obra');
  assert.equal(link('https://pt.wikipedia.org/wiki/Filme_(1999)!').text, 'https://pt.wikipedia.org/wiki/Filme_(1999)');
  assert.equal(link('http://exemplo.org/inseguro'), undefined, 'só https é clicável');
  assert.equal(link('javascript:alert(1) https://exemplo.org/a').href, 'https://exemplo.org/a');
});

test('npub, nprofile e nostr: viram pessoa; o texto em volta é preservado', () => {
  const parts = tokenize(`oi nostr:${npub}, tudo bem?`);
  assert.deepEqual(parts.map((p) => p.type), ['text', 'npub', 'text']);
  assert.equal(parts[1].pubkey, pubkey);
  assert.equal(parts[0].text, 'oi ');
  assert.equal(parts[2].text, ', tudo bem?');
  assert.equal(kinds(npub)[0], 'npub');
  const profile = tokenize(nip19.nprofileEncode({ pubkey, relays: ['wss://relay.example'] }))[0];
  assert.deepEqual([profile.type, profile.pubkey], ['npub', pubkey]);
  assert.equal(profile.relays.length, 1);
});

test('naddr vira título e as dicas de relay só aceitam wss', () => {
  const [piece] = tokenize(`nostr:${naddr}`);
  assert.deepEqual([piece.type, piece.kind, piece.pubkey, piece.identifier], ['naddr', 34235, pubkey, 'abc']);
  assert.ok(piece.relays.length === 1 && piece.relays[0].startsWith('wss://relay.example'), String(piece.relays));
});

test('link de compartilhamento do njump vira pessoa ou título', () => {
  assert.equal(tokenize(`https://njump.me/${npub}`)[0].type, 'npub');
  assert.equal(tokenize(`https://njump.me/${naddr}`)[0].type, 'naddr');
  assert.equal(tokenize(`https://jumble.social/notes/${naddr}`)[0].type, 'naddr');
  assert.equal(tokenize(`https://jumble.social/users/${npub}`)[0].type, 'npub');
});

test('entidades inválidas, coladas em palavras ou truncadas continuam texto', () => {
  const broken = `${npub.slice(0, -3)}xyz`;
  assert.deepEqual(kinds(broken), ['text']);
  assert.deepEqual(kinds(`abc${npub}`), ['text']);
  assert.deepEqual(kinds(`${npub}abc`), ['text']);
  assert.deepEqual(kinds('npub1curto'), ['text']);
  assert.deepEqual(kinds(nip19.nsecEncode(generateSecretKey())), ['text'], 'uma nsec colada nunca vira pílula nem link');
});

test('texto hostil não vira marcação: só tipos conhecidos, e o conteúdo fica como texto', () => {
  const parts = tokenize('<img src=x onerror=alert(1)> https://exemplo.org/"onmouseover="x');
  assert.ok(parts.every((p) => ['text', 'link', 'npub', 'naddr'].includes(p.type)));
  assert.equal(parts.map((p) => (p.type === 'text' ? p.text : p.text || '')).join('').includes('<img'), true);
  const link = parts.find((p) => p.type === 'link');
  assert.ok(!link.href.includes('"'));
});

test('entrada gigante é processada em tempo razoável', () => {
  const started = Date.now();
  tokenize(`${'npub1'.repeat(20000)} ${'a'.repeat(200000)} https://${'a'.repeat(100000)}`);
  assert.ok(Date.now() - started < 2000);
});

test('isVideoLink: só https com extensão de vídeo', async () => {
  const { isVideoLink } = await import('../src/core/richtext.js');
  assert.equal(isVideoLink('https://x.example/a/clip.mp4?x=1'), true);
  assert.equal(isVideoLink('https://x.example/clip.WEBM'), true);
  assert.equal(isVideoLink('http://x.example/clip.mp4'), false);
  assert.equal(isVideoLink('https://x.example/foto.png'), false);
  assert.equal(isVideoLink('não é link'), false);
});
