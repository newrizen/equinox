import test from 'node:test';
import assert from 'node:assert/strict';
import { generateSecretKey, getPublicKey, finalizeEvent, verifyEvent } from 'nostr-tools/pure';
import * as nip19 from 'nostr-tools/nip19';
import { parseSource, pickArchiveFiles } from '../src/core/sources.js';
import { buildVideoEvent, parseVideoEvent } from '../src/core/video-event.js';
import { Catalog, groupSeries } from '../src/core/catalog.js';
import { AmberSigner, LocalSigner, decodeNsec, normalizePubkey } from '../src/core/signers.js';
import { normalizeRelay } from '../src/core/relays.js';
import { archiveSearchUrl, archiveDocToItem } from '../src/core/archive-search.js';

const YT = 'dQw4w9WgXcQ';
const sk = generateSecretKey();
const sign = (tpl, key = sk) => finalizeEvent(tpl, key);
const video = (extra = {}, key = sk) => sign(buildVideoEvent(
  { title: 'T', category: 'filme', links: `https://youtu.be/${YT}`, ...extra }, 1000, extra.d || 'x'), key);

test('YouTube: formatos aceitos', () => {
  for (const u of [`https://youtu.be/${YT}`, `https://www.youtube.com/watch?v=${YT}&t=3`,
    `https://m.youtube.com/shorts/${YT}`, `https://youtube.com/live/${YT}`, `https://www.youtube-nocookie.com/embed/${YT}`]) {
    assert.equal(parseSource(u)?.id, YT, u);
  }
  assert.equal(parseSource('https://youtube.com/watch?v=curto'), null);
  assert.equal(parseSource('https://youtube.com/@canal'), null);
});

test('links inseguros ou desconhecidos são recusados', () => {
  for (const u of ['http://pomf2.lain.la/f/a.mp4', 'javascript:alert(1)', 'file:///sdcard/a.mp4',
    'https://user:pw@example.com/a.mp4', 'https://example.com/pagina', 'https://pomf2.lain.la/f/a.png', '', null]) {
    assert.equal(parseSource(u), null, String(u));
  }
});

test('domínios parecidos não são tratados como a fonte original', () => {
  assert.equal(parseSource(`https://youtube.com.evil.example/watch?v=${YT}`), null);
  assert.equal(parseSource('https://evilarchive.org/details/x'), null);
});

test('Odysee', () => {
  assert.equal(parseSource('https://odysee.com/@canal:a/video:b').embed, 'https://odysee.com/$/embed/@canal:a/video:b');
  assert.equal(parseSource('https://odysee.com/$/embed/video:b').url, 'https://odysee.com/video:b');
  assert.equal(parseSource('https://odysee.com/@canal:a'), null);
  assert.equal(parseSource('https://odysee.com/$/settings'), null);
});

test('Internet Archive, pomf2 e mídia Nostr', () => {
  assert.equal(parseSource('https://archive.org/details/abc').player, 'archive');
  assert.equal(parseSource('https://archive.org/download/abc/f%20ilme.mp4').player, 'video');
  assert.equal(parseSource('https://pomf2.lain.la/f/abc123.webm').type, 'pomf');
  assert.equal(parseSource('https://video.nostr.build/abc.mp4').type, 'nostr');
  const hash = 'a'.repeat(64);
  assert.equal(parseSource(`https://blossom.example/${hash}`), null);
  assert.equal(parseSource(`https://blossom.example/${hash}`, { mime: 'video/mp4' }).type, 'nostr');
});

test('arquivos do Archive: um por episódio, em ordem natural, preferindo MP4', () => {
  const files = pickArchiveFiles('item', { files: [
    { name: 'ep10.mkv' }, { name: 'ep10.mp4', original: 'ep10.mkv', format: 'h.264' },
    { name: 'ep2.ogv', original: 'ep2.avi' }, { name: 'ep2.mp4', original: 'ep2.avi', format: '512Kb MPEG4' },
    { name: 'capa.jpg' }, { name: 'x y#.mp4' }, { name: 'segredo.mp4', private: 'true' },
  ] });
  assert.deepEqual(files.map((f) => f.label), ['ep2', 'ep10', 'x y#']);
  assert.ok(files[0].src.endsWith('/ep2.mp4'));
  assert.ok(files[2].src.endsWith('/x%20y%23.mp4'));
  assert.deepEqual(pickArchiveFiles('item', {}), []);
});

test('publicar e ler de volta (série com várias fontes)', () => {
  const ev = sign(buildVideoEvent({ title: 'Ep 1', category: 'anime', series: 'Minha Série', season: '1', episode: '2',
    links: `https://youtu.be/${YT}\nhttps://pomf2.lain.la/f/a.mp4`, hashtags: '#Ação, mecha' }));
  assert.ok(verifyEvent(ev));
  const item = parseVideoEvent(ev);
  assert.equal(item.category, 'anime');
  assert.deepEqual([item.series, item.season, item.episode], ['Minha Série', 1, 2]);
  assert.deepEqual(item.sources.map((s) => s.type), ['youtube', 'pomf']);
  assert.ok(item.tags.includes('ação'));
});

test('selo de conteúdo livre: opcional e preservado na leitura', () => {
  const marked = video({ free: true });
  assert.ok(marked.tags.some((t) => t[0] === 'free-content'));
  assert.equal(parseVideoEvent(marked).free, true);
  assert.equal(parseVideoEvent(video()).free, false);
});

test('formulário inválido gera erro legível', () => {
  assert.throws(() => buildVideoEvent({ title: '', category: 'filme', links: 'x' }), /título/);
  assert.throws(() => video({ links: 'https://example.com/pagina' }), /não aceito/);
  assert.throws(() => video({ category: 'serie', episode: 'um' }), /números/);
  assert.throws(() => video({ image: 'http://x.com/a.jpg' }), /https/);
});

test('evento NIP-71 de outro cliente, com fallback e sem extensão', () => {
  const item = parseVideoEvent(sign({ kind: 21, created_at: 5, content: 'desc', tags: [
    ['title', 'Externo'], ['t', 'Movie'],
    ['imeta', `url https://blossom.example/${'b'.repeat(64)}`, 'm video/mp4', 'fallback https://mirror.example/v.mp4', 'duration 61.5', 'image https://i.example/a.jpg'],
  ] }));
  assert.equal(item.category, 'filme');
  assert.equal(item.duration, 61.5);
  assert.deepEqual(item.sources[0].fallbacks, ['https://mirror.example/v.mp4']);
  assert.equal(item.image, 'https://i.example/a.jpg');
});

test('evento sem fonte tocável é ignorado', () => {
  assert.equal(parseVideoEvent(sign({ kind: 21, created_at: 1, content: 'nada', tags: [['title', 'x']] })), null);
  assert.equal(parseVideoEvent(sign({ kind: 1, created_at: 1, content: `https://youtu.be/${YT}`, tags: [] })), null);
});

test('catálogo: versão nova substitui, exclusão só vale se for do autor', () => {
  const c = new Catalog();
  const v1 = video({ title: 'v1' });
  const v2 = sign({ ...buildVideoEvent({ title: 'v2', category: 'filme', links: `https://youtu.be/${YT}` }, 2000, 'x') });
  c.addEvent(v2); c.addEvent(v1);
  assert.deepEqual(c.list().map((i) => i.title), ['v2']);
  c.addEvent(sign({ kind: 5, created_at: 3000, content: '', tags: [['e', v2.id]] }, generateSecretKey()));
  assert.equal(c.list().length, 1);
  c.addEvent(sign({ kind: 5, created_at: 3000, content: '', tags: [['a', parseVideoEvent(v2).address]] }));
  assert.equal(c.list().length, 0);
  assert.equal(c.addEvent(v1), false, 'não pode ressuscitar');
});

test('catálogo: filtros de NSFW, autor silenciado e busca sem acento', () => {
  const c = new Catalog();
  c.addEvent(video({ title: 'Ação total', d: 'a' }));
  c.addEvent(video({ title: 'Adulto', nsfw: true, d: 'b' }));
  assert.deepEqual(c.list().map((i) => i.title), ['Ação total']);
  assert.equal(c.list({ showNsfw: true }).length, 2);
  assert.equal(c.list({ query: 'acao' }).length, 1);
  assert.equal(c.list({ muted: new Set([getPublicKey(sk)]) }).length, 0);
});

test('séries: agrupa por autor e ordena episódios', () => {
  const mk = (ep, key, d) => parseVideoEvent(video({ category: 'serie', series: 'S', episode: String(ep), d }, key));
  const other = generateSecretKey();
  const groups = groupSeries([mk(2, sk, 'a'), mk(1, sk, 'b'), mk(1, other, 'c')]);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0].episodes.map((e) => e.episode), [1, 2]);
});

test('login por nsec', async () => {
  const signer = new LocalSigner(`  ${nip19.nsecEncode(sk)}\n`);
  assert.equal(signer.pubkey, getPublicKey(sk));
  assert.ok(verifyEvent(await signer.signEvent({ kind: 1, created_at: 1, content: '', tags: [] })));
  assert.throws(() => decodeNsec(nip19.npubEncode(signer.pubkey)), /npub/);
  assert.throws(() => decodeNsec('nsec1errado'), /inválida/);
  assert.ok(!JSON.stringify(signer).includes(Buffer.from(sk).toString('hex')));
});

test('Amber: aceita assinatura correta e recusa adulterada', async () => {
  const pubkey = getPublicKey(sk);
  assert.equal(normalizePubkey(nip19.npubEncode(pubkey)), pubkey);
  const tpl = { kind: 1, created_at: 10, content: 'oi', tags: [['t', 'a']] };
  const fake = (mutate, key = sk) => new AmberSigner(
    { sign: async (json) => { const { pubkey: _, ...u } = JSON.parse(json); return { event: JSON.stringify(sign(mutate(u), key)) }; } },
    pubkey, 'com.greenart7c3.nostrsigner');
  assert.ok(await fake((u) => u).signEvent(tpl));
  await assert.rejects(fake((u) => ({ ...u, content: 'outro' })).signEvent(tpl), /não confere/);
  await assert.rejects(fake((u) => u, generateSecretKey()).signEvent(tpl), /não confere/);
  await assert.rejects(new AmberSigner({ sign: async () => ({ result: 'abc' }) }, pubkey, 'p').signEvent(tpl), /não devolveu/);
});

test('relays: só wss', () => {
  assert.equal(normalizeRelay('nos.lol/'), 'wss://nos.lol');
  assert.equal(normalizeRelay('ws://nos.lol'), null);
  assert.equal(normalizeRelay('https://nos.lol'), null);
});

test('busca no Archive não deixa o usuário injetar operadores', () => {
  const q = new URL(archiveSearchUrl('filme', 'a) OR collection:(x')).searchParams.get('q');
  assert.ok(q.endsWith('title:(a collection x)'), q);
  assert.equal(archiveDocToItem({ identifier: '../x' }, 'filme'), null);
  assert.equal(archiveDocToItem({ identifier: 'ok', description: '<b>oi</b>' }, 'filme').summary, 'oi');
});
