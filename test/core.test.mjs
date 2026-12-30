import test from 'node:test';
import assert from 'node:assert/strict';
import { generateSecretKey, getPublicKey, finalizeEvent, verifyEvent } from 'nostr-tools/pure';
import * as nip19 from 'nostr-tools/nip19';
import { parseSource, pickArchiveFiles, archiveSubtitlesFor } from '../src/core/sources.js';
import { COUNTRIES, CATEGORIES, FORMAT_SINGULAR, linesOf, formTags, standardTag, addTag, buildVideoEvent, parseVideoEvent, formFromEvent } from '../src/core/video-event.js';
import { rumbleEmbedId, resolveRumble } from '../src/core/rumble.js';
import { srtToVtt, subtitleInfo } from '../src/core/subtitles.js';
import { parseBrowse, parseFeed, loadPlaylist, browseBody } from '../src/core/youtube-playlist.js';
import { parsePage, loadPeerTubePlaylist, playlistApi } from '../src/core/peertube-playlist.js';
import { playable, subtitlesOf, resolvePeerTube } from '../src/core/peertube-video.js';
import { isSpoiler, buildComment } from '../src/core/social.js';
import { isImageLink } from '../src/core/richtext.js';
import { notesFor, isUnread, unreadCount, baselineState, readState, pillText, noteFilter } from '../src/core/notes.js';
import { languageText } from '../src/core/languages.js';
import { naddrFor, shareLink } from '../src/core/share.js';
import { Catalog, groupSeries, blockPosts } from '../src/core/catalog.js';
import { AmberSigner, LocalSigner, decodeNsec, normalizePubkey } from '../src/core/signers.js';
import { normalizeRelay } from '../src/core/relays.js';
import { archiveSearchUrl, archiveDocToItem } from '../src/core/archive-search.js';
import { textMentionsLanguage, matchesLanguage, archiveLanguages } from '../src/core/language-filter.js';
import { setUiLanguage } from '../src/core/i18n.js';

// Estes testes conferem as mensagens em português; o inglês é testado em i18n.test.mjs.
setUiLanguage('pt');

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
  const ev = sign(buildVideoEvent({ title: 'Ep 1', category: 'serie', style: 'anime', series: 'Minha Série', season: '1', episode: '2',
    links: `https://youtu.be/${YT}\nhttps://pomf2.lain.la/f/a.mp4`, hashtags: '#Ação, mecha' }));
  assert.ok(verifyEvent(ev));
  const item = parseVideoEvent(ev);
  assert.equal(item.category, 'anime');
  assert.deepEqual([item.series, item.season, item.episode], ['Minha Série', 1, 2]);
  assert.deepEqual(item.sources.map((s) => s.type), ['youtube', 'pomf']);
  assert.ok(item.tags.includes('acao') && !item.tags.includes('ação'));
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
  assert.equal(parseVideoEvent(sign({ kind: 1, created_at: 1, content: `filme https://youtu.be/${YT}`, tags: [] })), null);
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
  assert.ok(q.endsWith('title:(a AND collection AND x)'), q);
  assert.equal(archiveDocToItem({ identifier: '../x' }, 'filme'), null);
  assert.equal(archiveDocToItem({ identifier: 'ok', description: '<b>oi</b>' }, 'filme').summary, 'oi');
});

const edit = (prev, changes, now = 5000) => sign(buildVideoEvent({ ...formFromEvent(prev), ...changes }, now, undefined, prev));

test('links do AnonDrop tocam como vídeo mesmo sem extensão; imagem não', () => {
  assert.equal(parseSource('https://gcc.anondrop.net/abc123').type, 'anondrop');
  assert.equal(parseSource('https://gcc.anondrop.net/abc123').mime, 'video/mp4');
  assert.equal(parseSource('https://gcc.anondrop.net/abc/filme.webm').mime, 'video/webm');
  assert.equal(parseSource('https://gcc.anondrop.net/abc/capa.png'), null);
  assert.equal(parseSource('https://gcc.anondrop.net/'), null);
  assert.equal(parseSource('https://notanondrop.net/abc'), null);
});

test('rótulo pomf', async () => {
  const { SOURCE_LABELS } = await import('../src/core/sources.js');
  assert.equal(SOURCE_LABELS.pomf, 'Pomf');
});

test('link original é separado das fontes de reprodução', () => {
  const item = parseVideoEvent(video({ originUrl: 'https://exemplo.org/obra' }));
  assert.equal(item.originUrl, 'https://exemplo.org/obra');
  assert.deepEqual(item.sources.map((s) => s.type), ['youtube']);
  assert.equal(parseVideoEvent(video({ originUrl: 'https://odysee.com/@c:a/v:b' })).sources.length, 1);
  assert.throws(() => video({ originUrl: 'javascript:alert(1)' }), /fonte/);
});

test('idioma: ISO, universal, outro e não informado', () => {
  const read = (extra) => parseVideoEvent(video(extra));
  assert.equal(languageText(read({ language: 'pt' })), 'Português');
  assert.equal(languageText(read({ language: 'universal' })), 'Universal');
  assert.equal(languageText(read({ language: 'other' })), 'Outro');
  assert.equal(languageText(read({ language: 'other', languageName: 'Tupi' })), 'Tupi');
  assert.equal(languageText(read({})), '');
  assert.ok(read({ language: 'pt' }).event.tags.some((t) => t.join() === 'l,pt,ISO-639-1'));
});

test('país de origem: rótulo NIP-32, só duas letras, e preservado na edição', () => {
  const ev = video({ country: 'br' });
  assert.deepEqual(ev.tags.filter((t) => t[0] === 'L' || t[0] === 'l').filter((t) => t[1] !== 'ISO-639-1' && t[2] !== 'ISO-639-1'), [['L', 'ISO-3166-1'], ['l', 'BR', 'ISO-3166-1']]);
  assert.equal(parseVideoEvent(ev).country, 'BR');
  assert.equal(parseVideoEvent(video({})).country, '');
  assert.throws(() => video({ country: 'Brasil' }), /país/i);
  assert.equal(formFromEvent(ev).country, 'BR');
  assert.equal(parseVideoEvent(edit(ev, { title: 'Outro' }, 10)).country, 'BR');
  assert.equal(parseVideoEvent(edit(ev, { country: 'US' }, 10)).country, 'US');
  assert.equal(parseVideoEvent(edit(ev, { country: '' }, 10)).country, '');
  for (const code of ['JP', 'ES', 'GB', 'IT', 'PT', 'AR', 'MX', 'DE', 'BE', 'AU', 'FR', 'KR', 'CN']) assert.equal(parseVideoEvent(video({ country: code })).country, code);
  assert.deepEqual(Object.keys(COUNTRIES), ['BR', 'US', 'JP', 'ES', 'GB', 'IT', 'PT', 'AR', 'MX', 'DE', 'BE', 'AU', 'FR', 'KR', 'CN', 'DK', 'RU', 'CA', 'IN', 'SE', 'NO', 'FI', 'PL', 'NL', 'IE', 'CH', 'AT', 'GR', 'TR', 'IR', 'IL', 'HK', 'TW', 'TH', 'NG', 'EG', 'ZA', 'CO', 'CL', 'NZ', 'HU', 'CZ', 'RO', 'UA']);
  // Um país que o app não lista (de outro cliente) sobrevive a uma edição sem mudança, com os rótulos originais.
  const foreign = { ...ev, tags: [...ev.tags.filter((t) => t[2] !== 'ISO-3166-1' && !(t[0] === 'L' && t[1] === 'ISO-3166-1')), ['L', 'ISO-3166-1'], ['l', 'JP', 'ISO-3166-1'], ['l', 'x', 'outro']] };
  assert.equal(parseVideoEvent(foreign).country, 'JP');
  const again = edit(foreign, { title: 'Outro' }, 10);
  assert.equal(parseVideoEvent(again).country, 'JP');
  assert.ok(again.tags.some((t) => t[0] === 'l' && t[1] === 'x' && t[2] === 'outro'), 'rótulos de outros espaços ficam');
  assert.equal(again.tags.filter((t) => t[0] === 'l' && t[2] === 'ISO-3166-1').length, 1);
});

test('link oficial: tag própria, separada do link da fonte, https e preservada na edição', () => {
  const ev = video({ originUrl: 'https://exemplo.org/obra', officialUrl: 'https://oficial.example/' });
  const item = parseVideoEvent(ev);
  assert.deepEqual([item.originUrl, item.officialUrl], ['https://exemplo.org/obra', 'https://oficial.example/']);
  assert.ok(ev.tags.some((t) => t[0] === 'official' && t[1] === 'https://oficial.example/'));
  assert.throws(() => video({ officialUrl: 'http://inseguro.example/' }), /oficial/);
  assert.equal(parseVideoEvent(video({})).officialUrl, '');
  const again = parseVideoEvent(edit(ev, { title: 'Outro' }, 10));
  assert.equal(again.officialUrl, 'https://oficial.example/');
  const cleared = parseVideoEvent(edit(ev, { officialUrl: '' }, 10));
  assert.equal(cleared.officialUrl, '');
});

test('edição mantém o endereço e a data original, e altera todos os campos', () => {
  const v1 = video({ language: 'pt', free: true, hashtags: 'curta cinema acao', summary: 'antes' });
  const v2 = edit(v1, { title: 'Novo', category: 'serie', style: 'anime', series: 'S', season: '2', episode: '3', language: 'ja',
    links: 'https://pomf2.lain.la/f/a.mp4', originUrl: 'https://exemplo.org/', image: 'https://i.example/c.jpg',
    summary: 'depois', hashtags: 'mecha', nsfw: true, free: false }, 10);
  const a = parseVideoEvent(v1), b = parseVideoEvent(v2);
  assert.equal(b.address, a.address);
  assert.equal(b.publishedAt, a.publishedAt);
  assert.ok(v2.created_at > v1.created_at, 'mesmo com relógio atrasado');
  assert.deepEqual([b.title, b.category, b.series, b.season, b.episode, b.language, b.summary, b.nsfw, b.free],
    ['Novo', 'anime', 'S', 2, 3, 'ja', 'depois', true, false]);
  assert.deepEqual([b.sources.map((s) => s.type), b.originUrl, b.image], [['pomf'], 'https://exemplo.org/', 'https://i.example/c.jpg']);
  assert.ok(!b.tags.includes('acao') && b.tags.includes('mecha'));
  const c = new Catalog(); c.addEvent(v1); c.addEvent(v2); c.addEvent(v1);
  assert.deepEqual(c.list({ showNsfw: true }).map((i) => i.title), ['Novo']);
});

test('salvar sem mudar nada não perde informações', () => {
  const hash = 'c'.repeat(64);
  const original = sign({ kind: 34236, created_at: 100, content: 'texto', tags: [
    ['d', 'abc'], ['title', 'Externo'], ['t', 'movie'], ['t', 'curta'], ['t', 'cinema'],
    ['imeta', `url https://blossom.example/${hash}`, 'm video/mp4', 'dim 720x1280', 'fallback https://m.example/v.mp4', 'image https://i.example/a.jpg'],
    ['imeta', 'url https://a.example/faixa.m4a', 'm audio/mp4'],
    ['content-warning', 'violência'], ['origin', 'vine', '123'], ['r', 'https://exemplo.org/artigo'],
    ['L', 'ISO-639-1'], ['l', 'sv', 'ISO-639-1'], ['text-track', 'x'], ['client', 'outro'],
  ] });
  const saved = edit(original, {});
  assert.equal(saved.kind, 34236);
  for (const tag of original.tags.filter((t) => t[0] !== 't')) {
    assert.ok(saved.tags.some((s) => JSON.stringify(s) === JSON.stringify(tag)), `perdeu ${tag.join(' ')}`);
  }
  assert.ok(['curta', 'cinema'].every((h) => parseVideoEvent(saved).tags.includes(h)));
  assert.equal(parseVideoEvent(saved).format, 'curta');
  assert.deepEqual(parseVideoEvent(saved).sources, parseVideoEvent(original).sources);
});

test('trocar a categoria remove sinônimos que mudariam a classificação', () => {
  const prev = video({ category: 'serie', style: 'anime', hashtags: 'animes series acao' });
  const changed = parseVideoEvent(edit(prev, { category: 'filme', style: '' }));
  assert.deepEqual([changed.format, changed.style, changed.category], ['filme', '', 'filme']);
  assert.ok(changed.tags.includes('acao'));
});

test('trocar a ordem muda a fonte preferida; kinds não endereçáveis não são editáveis', () => {
  const prev = video({ links: `https://youtu.be/${YT}\nhttps://pomf2.lain.la/f/a.mp4` });
  const swapped = edit(prev, { links: `https://pomf2.lain.la/f/a.mp4\nhttps://www.youtube.com/watch?v=${YT}` });
  assert.deepEqual(parseVideoEvent(swapped).sources.map((s) => s.type), ['pomf', 'youtube']);
  const regular = sign({ kind: 21, created_at: 1, content: '', tags: [['title', 'x'], ['imeta', 'url https://a.example/v.mp4']] });
  assert.throws(() => edit(regular, {}), /não pode ser editado/);
});

test('naddr e link de compartilhamento', () => {
  const item = parseVideoEvent(video({ d: 'meu-d' }));
  const naddr = naddrFor(item, ['wss://nos.lol/', 'wss://nos.lol', 'ws://inseguro.com', 'wss://a.example', 'wss://b.example', 'wss://c.example']);
  const { type, data } = nip19.decode(naddr);
  assert.equal(type, 'naddr');
  assert.deepEqual([data.kind, data.pubkey, data.identifier], [34235, item.pubkey, 'meu-d']);
  assert.deepEqual(data.relays, ['wss://nos.lol', 'wss://a.example', 'wss://b.example']);
  assert.equal(shareLink(naddr), `https://jumble.social/notes/${naddr}`);
  assert.equal(naddrFor(parseVideoEvent(edit(item.event, { title: 'z' })), ['wss://nos.lol']), naddrFor(item, ['wss://nos.lol']));
});

const post = (content, tags = []) => sign({ kind: 1, created_at: 50, content, tags });
const KINO = [['t', 'kinostr']];
const IMG = 'https://i.example/capa.jpg';

test('regra do Stremstr: #kinostr exige imagem E vídeo', () => {
  const ok = parseVideoEvent(post(`Meu filme\nSinopse\n${IMG}\nhttps://youtu.be/${YT}\n#kinostr`, KINO));
  assert.deepEqual([ok.title, ok.summary, ok.image, ok.category, ok.sources[0].type], ['Meu filme', 'Sinopse', IMG, 'filme', 'youtube']);
  assert.equal(parseVideoEvent(post(`X https://youtu.be/${YT}`, KINO)), null, 'sem imagem');
  assert.equal(parseVideoEvent(post(`X ${IMG}`, KINO)), null, 'sem vídeo');
  assert.equal(parseVideoEvent(post(`X ${IMG} https://youtu.be/${YT}`)), null, 'sem hashtag');
  assert.equal(parseVideoEvent(post(`X ${IMG} https://odysee.com/@a:1/b:2`, KINO)), null, 'o Stremstr não aceita só Odysee');
  assert.equal(parseVideoEvent(post(`X ${IMG} https://v.example/a.mp4`, [...KINO, ['t', 'anime']])).category, 'anime');
});

test('marcadores entre colchetes não selecionam mais nada', () => {
  for (const text of ['[Filme] A', '[ANIME] B', '[Série] E', '[curta] F', '[documentario] G']) {
    assert.equal(parseVideoEvent(post(`${text}\nhttps://youtu.be/${YT}`)), null, text);
  }
  assert.equal(parseVideoEvent(post(`${'[filme] A'} ${IMG} https://youtu.be/${YT}`)), null, 'sem #kinostr, o colchete não basta');
  // Com a regra do Stremstr, o texto entre colchetes é só texto.
  assert.equal(parseVideoEvent(post(`[Filme] Matrix\n${IMG} https://youtu.be/${YT}`, KINO)).title, '[Filme] Matrix');
});

test('catálogo: posts selecionados e publicações do Equinox; outros NIP-71 ficam fora', () => {
  const c = new Catalog();
  const foreign = sign({ kind: 21, created_at: 1, content: '', tags: [['title', 'Alheio'], ['t', 'movie'], ['imeta', 'url https://a.example/v.mp4']] });
  assert.equal(c.addEvent(foreign), false);
  assert.equal(c.addEvent(video()), true);
  const media = ` ${IMG} https://youtu.be/${YT}`;
  const p1 = post(`P${media}`, KINO);
  assert.equal(c.addEvent(p1), true);
  assert.equal(c.addEvent(post(`Q${media}`, [...KINO, ['content-warning', 'x']])), true);
  assert.equal(c.addEvent(post(`R${media}`, [...KINO, ['t', 'nsfw']])), true);
  assert.deepEqual(c.list().map((i) => i.title).sort(), ['P', 'T']);
  assert.equal(c.list({ showNsfw: true }).length, 4);
  c.addEvent(sign({ kind: 5, created_at: 99, content: '', tags: [['e', p1.id]] }));
  assert.deepEqual(c.list().map((i) => i.title), ['T']);
});

test('Internet Archive: seções, exclusão dos clássicos e filtro adulto', () => {
  const q = (shelf, adult) => new URL(archiveSearchUrl(shelf, '', 1, adult)).searchParams.get('q');
  assert.match(q('internet'), /-collection:\(feature_films OR classic_cartoons OR classic_tv OR tvnews OR tvarchive\)/);
  assert.match(q('documentario'), /subject:\(documentary/);
  assert.match(q('internet'), /-collection:\(deemphasize\).*-subject:\(porn/);
  assert.doesNotMatch(q('internet', true), /deemphasize|porn/);
  assert.equal(archiveDocToItem({ identifier: 'a', subject: ['drama', 'XXX'] }, 'internet').nsfw, true);
  assert.equal(archiveDocToItem({ identifier: 'a', collection: ['deemphasize'] }, 'internet').nsfw, true);
  assert.equal(archiveDocToItem({ identifier: 'a', title: 'Adulthood in Essex' }, 'internet').nsfw, false);
  assert.equal(archiveDocToItem({ identifier: 'a' }, 'animacao').category, 'animacao');
});

test('filtro de idioma: termos de português sem confundir com outras palavras', () => {
  for (const text of ['Dublado em Português', 'audio PORTUGUES', 'Filme [PT-BR]', 'legendas pt_BR', 'Cinema BR', '(pt) curta', '#br', 'Filme.2019.PT.1080p', 'Dublado PT 1080p', 'português']) {
    assert.ok(textMentionsLanguage(text, 'pt'), text);
  }
  for (const text of ['Aptidão', 'Brasil', 'Bruxas', 'Chapter script', 'Harry Potter Pt. 2', 'Kill Bill pt 1', 'Duna pt.II', 'Movie BRRip', 'Movie BR-Rip 720p',
    'veja https://site.com/br/pt', 'acesse exemplo.com.br', 'fulano@nostr.br', 'linha<br>nova', 'www.sapo.pt', 'portuguesa', 'br2049']) {
    assert.ok(!textMentionsLanguage(text, 'pt'), text);
  }
});

test('filtro de idioma: siglas ambíguas de outras línguas só entre colchetes', () => {
  assert.ok(!textMentionsLanguage('um filme de terror en la casa es it', 'en'));
  for (const code of ['es', 'de', 'it']) assert.ok(!textMentionsLanguage('um filme de terror en la casa es it', code), code);
  assert.ok(textMentionsLanguage('Movie [EN]', 'en'));
  assert.ok(textMentionsLanguage('audio en-US', 'en'));
  assert.ok(textMentionsLanguage('Película en Español', 'es'));
  assert.ok(textMentionsLanguage('中文字幕', 'zh'));
});

test('filtro de idioma: marcados no idioma ou universal, e Geral mostra tudo', () => {
  const item = (language, title = 'Sem pista') => ({ language, title, tags: [] });
  assert.ok(matchesLanguage(item('pt'), 'pt'));
  assert.ok(matchesLanguage(item('universal'), 'pt'));
  assert.ok(!matchesLanguage(item('en'), 'pt'));
  assert.ok(!matchesLanguage(item(''), 'pt'));
  assert.ok(matchesLanguage(item('en', 'Legendas PT-BR'), 'pt'));
  assert.ok(matchesLanguage(item('en'), ''));
  assert.ok(matchesLanguage({ title: 'x', tags: ['português'] }, 'pt'));
});

test('filtro de idioma no Internet Archive', () => {
  assert.deepEqual(archiveLanguages(['Portuguese', 'eng']), ['pt', 'en']);
  assert.deepEqual(archiveLanguages('zxx'), ['universal']);
  assert.ok(matchesLanguage(archiveDocToItem({ identifier: 'abc', title: 'Filme', language: 'por' }, 'internet'), 'pt'));
  assert.ok(!matchesLanguage(archiveDocToItem({ identifier: 'abc', title: 'Saga pt 2', language: 'eng' }, 'internet'), 'pt'));
  const query = new URL(archiveSearchUrl('internet', '', 1, false, 'pt')).searchParams;
  assert.match(query.get('q'), /language:\(por OR pt OR "pt-br"/);
  assert.ok(query.getAll('fl[]').includes('language'));
  assert.doesNotMatch(new URL(archiveSearchUrl('internet')).searchParams.get('q'), /language:/);
});

test('registro vazio de exclusão não é um título e some do catálogo', () => {
  const mk = (extra) => sign(buildVideoEvent({ title: 'Obra', category: 'filme', links: 'https://youtu.be/dQw4w9WgXcQ', ...extra }, 100, 'dd'));
  const tomb = { kind: 34235, created_at: 200, pubkey: mk({}).pubkey, tags: [['d', 'dd'], ['alt', 'Deleted video post']], content: '', id: 'x'.repeat(64), sig: 's' };
  assert.equal(parseVideoEvent(tomb), null);
  const c = new Catalog();
  assert.equal(c.addEvent(mk({})), true);
  assert.equal(c.addEvent(tomb), false);
});

test('o registro vazio tira o post que já estava no catálogo e impede a volta de cópias antigas', () => {
  const old = sign(buildVideoEvent({ title: 'Obra', category: 'filme', links: 'https://youtu.be/dQw4w9WgXcQ' }, 100, 'tt'));
  const tomb = { kind: 34235, created_at: 200, pubkey: old.pubkey, tags: [['d', 'tt'], ['t', 'equinox']], content: '', id: 'y'.repeat(64), sig: 's' };
  const c = new Catalog();
  c.addEvent(old); assert.equal(c.items.size, 1);
  c.addEvent(tomb); assert.equal(c.items.size, 0);
  assert.equal(c.addEvent(old), false, 'cópia antiga vinda de outro relay não volta');
});

test('post bloqueado neste aparelho não entra no catálogo', () => {
  const ev = sign(buildVideoEvent({ title: 'Obra', category: 'filme', links: 'https://youtu.be/dQw4w9WgXcQ' }, 100, 'bb'));
  blockPosts([ev.id]);
  assert.equal(new Catalog().addEvent(ev), false);
});

test('hashtags: "nome" e "#nome" viram a mesma "#nome" e a busca com # filtra só elas', () => {
  const make = (extra, d) => sign(buildVideoEvent({ title: 'Obra', category: 'filme', links: 'https://youtu.be/dQw4w9WgXcQ', ...extra }, 100, d));
  const a = parseVideoEvent(make({ hashtags: 'Nome #outra, #Terceira' }, 'a'));
  assert.deepEqual(a.tags.filter((x) => !['filme', 'equinox'].includes(x)), ['nome', 'outra', 'terceira']);
  // Evento de outro cliente com "#nome" no valor da tag t.
  const foreign = parseVideoEvent({ ...make({}, 'b'), tags: [...make({}, 'b').tags, ['t', '#Estrangeira']] });
  assert.ok(foreign.tags.includes('estrangeira'));
  const c = new Catalog();
  c.addEvent(make({ title: 'Com tag', hashtags: 'praia' }, 'c1'));
  c.addEvent(make({ title: 'Praia no título' }, 'c2'));
  const titles = (q) => c.list({ query: q }).map((i) => i.title).sort();
  assert.deepEqual(titles('#praia'), ['Com tag']);
  assert.deepEqual(titles('#PRAIA'), ['Com tag']);
  assert.deepEqual(titles('praia'), ['Com tag', 'Praia no título']);
  assert.deepEqual(titles('#inexistente'), []);
});

test('busca: sinopse inteira, idioma e país do título', () => {
  setUiLanguage('pt');
  const make = (extra, d) => sign(buildVideoEvent({ title: 'Obra', category: 'filme', links: 'https://youtu.be/dQw4w9WgXcQ', ...extra }, 100, d));
  const c = new Catalog();
  c.addEvent(make({ title: 'Um', summary: `${'Texto longo. '.repeat(60)}no fim fala de um farol esquecido.`, language: 'ja', country: 'JP' }, 'u1'));
  c.addEvent(make({ title: 'Dois', language: 'pt', country: 'BR' }, 'u2'));
  const titles = (q) => c.list({ query: q }).map((i) => i.title).sort();
  assert.deepEqual(titles('farol esquecido'), ['Um'], 'fim da sinopse');
  assert.deepEqual(titles('japonês'), ['Um'], 'nome do idioma no idioma do app');
  assert.deepEqual(titles('japanese'), ['Um']);
  assert.deepEqual(titles('Japão'), ['Um']);
  assert.deepEqual(titles('portuguese brasil'), ['Dois']);
  assert.deepEqual(titles('farol japão'), ['Um']);
  assert.deepEqual(titles('farol brasil'), []);
});

test('medalhas do Incentivar: faixas de sats', async () => {
  const { badgeFor } = await import('../src/core/badges.js');
  assert.deepEqual([0, 1, 9, 10, 99, 100, 999, 1000, 9999, 10000, 99999, 100000, 5e6].map(badgeFor),
    ['', '🥉', '🥉', '🥈', '🥈', '🥇', '🥇', '🏅', '🏅', '🎖️', '🎖️', '🏆', '🏆']);
});

test('Mais Engajados: ordem por total doado, empate pelo pagamento mais recente', async () => {
  const { rankByDonations } = await import('../src/core/engagement.js');
  const mk = (c) => ({ id: c.repeat(64), pubkey: '1'.repeat(64) });
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(mk);
  const totals = { [a.id]: { sats: 100, last: 10 }, [b.id]: { sats: 500, last: 5 }, [c.id]: { sats: 100, last: 20 } };
  assert.deepEqual(rankByDonations([a, b, c, d], totals).map((x) => x.id), [b.id, c.id, a.id]);
  const serie = { id: 'e'.repeat(64), episodes: [a, c] };
  assert.deepEqual(rankByDonations([serie, b], totals).map((x) => x.id), [b.id, serie.id]);
  assert.deepEqual(rankByDonations([b], {}), []);
});

test('medalhas: faixa (1 a 6) e lista de níveis', async () => {
  const { badgeLevel, BADGE_LEVELS } = await import('../src/core/badges.js');
  assert.deepEqual([0, 1, 10, 100, 1000, 10000, 100000].map(badgeLevel), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(BADGE_LEVELS.map((x) => x.emoji), ['🥉', '🥈', '🥇', '🏅', '🎖️', '🏆']);
});

test('hashtags para navegar: sem acentos, sem as de uma letra, sem repetição; o evento publicado não muda', () => {
  const ev = sign(buildVideoEvent({ title: 'Filme', category: 'filme', links: `https://youtu.be/${YT}`,
    hashtags: 'ação acao àquele e é È a Z mecha-grande ça 2' }));
  const item = parseVideoEvent(ev);
  assert.deepEqual(item.tags.filter((tag) => !['equinox', 'filme'].includes(tag)), ['acao', 'aquele', 'mecha-grande', 'ca', '2']);
  // As tags originais seguem no evento, e a edição as lê de lá.
  assert.ok(ev.tags.some((tag) => tag[0] === 't' && tag[1] === 'ação'));
  assert.ok(formFromEvent(ev).hashtags.includes('àquele'));
});

test('links: só a quebra de linha separa; espaço dentro do endereço fica no link', () => {
  assert.deepEqual(linesOf('  https://a.org/x \r\n\nhttps://b.org/meu video.mp4\n  '), ['https://a.org/x', 'https://b.org/meu video.mp4']);
  assert.deepEqual(linesOf(undefined), []);
  const source = parseSource('https://pomf2.lain.la/f/meu video.mp4');
  assert.equal(source.type, 'pomf');
  assert.equal(source.url, 'https://pomf2.lain.la/f/meu%20video.mp4');
  const ev = sign(buildVideoEvent({ title: 'Filme', category: 'filme', links: `https://pomf2.lain.la/f/meu video.mp4\nhttps://youtu.be/${YT}` }));
  assert.deepEqual(parseVideoEvent(ev).sources.map((s) => s.type), ['pomf', 'youtube']);
});

test('entrevista é um tipo: classifica pelas hashtags e aparece como categoria', () => {
  assert.equal(CATEGORIES.entrevista, 'Interviews');
  const ev = sign(buildVideoEvent({ title: 'Conversa', category: 'filme', style: 'entrevista', links: `https://youtu.be/${YT}` }));
  const item = parseVideoEvent(ev);
  assert.equal(item.category, 'entrevista');
  const tagged = parseVideoEvent({ ...ev, tags: [...ev.tags.filter((t) => t[0] !== 't'), ['t', 'Entrevistas']] });
  assert.ok(['entrevista', 'filme'].includes(tagged.category));
});

test('hashtags: pontos saem e "ficção científica" vira ficcaocientifica', () => {
  const ev = sign(buildVideoEvent({ title: 'Filme', category: 'filme', links: `https://youtu.be/${YT}`, hashtags: '. .acao ac.ao acao. a.' }));
  ev.tags.push(['t', 'Ficção Científica'], ['t', 'ficcao-cientifica'], ['t', 'FICÇÃO.CIENTÍFICA']);
  const tags = parseVideoEvent(ev).tags.filter((tag) => !['equinox', 'filme'].includes(tag));
  assert.deepEqual(tags, ['acao', 'ficcaocientifica']);
});

test('Internet Archive: o endereço colado não é trocado e os servidores dnNNNNNN.xx.archive.org tocam', () => {
  // details/ID/arquivo continua details (só a reprodução usa o link de download) e download continua download.
  const details = parseSource('https://archive.org/details/abc/Epis%C3%B3dio%2001.mp4');
  assert.equal(details.url, 'https://archive.org/details/abc/Epis%C3%B3dio%2001.mp4');
  assert.equal(details.src, 'https://archive.org/download/abc/Epis%C3%B3dio%2001.mp4');
  assert.equal(details.player, 'video');
  assert.equal(parseSource(details.url).url, details.url, 'ler de novo dá o mesmo');
  const download = parseSource('https://archive.org/download/abc/f.mp4');
  assert.equal(download.url, 'https://archive.org/download/abc/f.mp4');
  // Servidores de arquivos: seis dígitos e país de duas letras.
  const server = parseSource('https://dn721802.us.archive.org/35/items/meu-filme/video%20um.mp4?cnt=0');
  assert.equal(server.type, 'archive');
  assert.equal(server.player, 'video');
  assert.equal(server.src, 'https://dn721802.us.archive.org/35/items/meu-filme/video%20um.mp4?cnt=0');
  assert.equal(server.mime, 'video/mp4');
  assert.equal(server.id, 'meu-filme');
  assert.equal(parseSource('https://dn721802.br.archive.org/items/x/a.webm').type, 'archive');
  assert.equal(parseSource('https://dn72180.us.archive.org/35/items/x/a.mp4'), null, 'cinco dígitos não é servidor');
  assert.equal(parseSource('https://dn721802.us.archive.org/35/items/x/capa.jpg'), null, 'só vídeo');
  assert.equal(parseSource('https://dn721802.us.archive.org/'), null);
});

test('categoria Outro: entra no formulário depois de Curta e volta como Outro', () => {
  assert.deepEqual(Object.keys(FORMAT_SINGULAR), ['filme', 'serie', 'curta', 'outro']);
  const ev = sign(buildVideoEvent({ title: 'Coisa', category: 'outro', links: `https://youtu.be/${YT}` }));
  assert.equal(parseVideoEvent(ev).category, 'outro');
  assert.equal(CATEGORIES.outro, 'Others');
});

test('Internet Archive: sem MP4 toca os MKV, em lista, com as legendas do item', () => {
  const metadata = { files: [
    { name: 'ep1.mkv' }, { name: 'ep2.mkv' }, { name: 'capa.jpg' },
    { name: 'ep1.pt-BR.srt' }, { name: 'ep10.pt.srt' }, { name: 'ep1.en.vtt' }, { name: 'ep2.por.srt' }, { name: 'ep2.srt' }, { name: 'segredo.pt.srt', private: 'true' },
  ] };
  const list = pickArchiveFiles('item', metadata);
  assert.deepEqual(list.map((f) => [f.label, f.mime]), [['ep1', 'video/x-matroska'], ['ep2', 'video/x-matroska']]);
  assert.deepEqual(list[0].subtitles.map((x) => [x.lang, x.label, x.ext]), [['en', 'English', 'vtt'], ['pt-br', 'Português (Brasil)', 'srt']]);
  assert.deepEqual(list[1].subtitles.map((x) => x.lang), ['por', ''], 'cada episódio só com as legendas dele');
  assert.ok(list[0].subtitles[1].src.endsWith('/ep1.pt-BR.srt'));
  // Com um MP4 no item, o MKV fica de fora (o navegador toca o MP4).
  assert.deepEqual(pickArchiveFiles('item', { files: [{ name: 'a.mkv' }, { name: 'a.mp4', original: 'a.mkv' }] }).map((f) => f.mime), ['video/mp4']);
  // Um vídeo só: todas as legendas são dele.
  assert.equal(pickArchiveFiles('item', { files: [{ name: 'filme.mp4' }, { name: 'legenda-qualquer.srt' }] })[0].subtitles.length, 1);
  assert.deepEqual(archiveSubtitlesFor('item', metadata, 'ep2.mkv').map((x) => x.name), ['ep2.por.srt', 'ep2.srt']);
});

test('legendas: SRT vira WebVTT e o idioma sai do nome do arquivo', () => {
  assert.equal(srtToVtt('\uFEFF1\r\n00:00:01,500 --> 00:00:03,000\r\nOlá\r\n'), 'WEBVTT\n\n1\n00:00:01.500 --> 00:00:03.000\nOlá\n');
  assert.deepEqual(subtitleInfo('pasta/filme.pt.srt'), { stem: 'filme', lang: 'pt', label: 'Português' });
  assert.equal(subtitleInfo('filme.srt').lang, '');
  assert.equal(subtitleInfo('filme.xyz.srt').lang, '');
});

test('Rumble e PeerTube: links reconhecidos', async () => {
  const embed = parseSource('https://rumble.com/embed/v5abc12/?pub=4');
  assert.deepEqual([embed.type, embed.player, embed.embed], ['rumble', 'iframe', 'https://rumble.com/embed/v5abc12/']);
  const page = parseSource('https://rumble.com/v6xy9z0-meu-video-legal.html?e9s=src_v1');
  assert.deepEqual([page.type, page.player, page.url], ['rumble', 'rumble', 'https://rumble.com/v6xy9z0-meu-video-legal.html']);
  assert.equal(parseSource('https://rumble.com/c/CanalQualquer'), null);
  // O código do player não é o da página: sai do oEmbed (JSON, com barras escapadas) ou da página.
  assert.equal(rumbleEmbedId('{"html":"<iframe src=\\"https:\\/\\/rumble.com\\/embed\\/v7qwert\\/\\" ...>"}'), 'v7qwert');
  assert.equal(rumbleEmbedId('<link href="https://rumble.com/embed/v1aaaa/">'), 'v1aaaa');
  assert.equal(rumbleEmbedId('nada'), '');
  const asked = [];
  const fetchText = async (url) => { asked.push(url); if (url.includes('/api/Media/oembed.json')) throw new Error('cors'); return '<a href="https://rumble.com/embed/v9zzzzz/">'; };
  assert.equal(await resolveRumble('https://rumble.com/vabc-x.html', fetchText), 'v9zzzzz', 'sem oEmbed, usa a página');
  assert.equal(await resolveRumble('https://rumble.com/vabc-x.html', async () => { throw new Error('x'); }), 'v9zzzzz', 'guardado');
  assert.equal(await resolveRumble('https://rumble.com/voutro-y.html', async () => { throw new Error('x'); }), '');

  const w = parseSource('https://tankie.tube/w/9Yq8RZqkQmXz2Hn5qT4s7V?start=1m');
  assert.deepEqual([w.type, w.player, w.embed, w.url], ['peertube', 'iframe', 'https://tankie.tube/videos/embed/9Yq8RZqkQmXz2Hn5qT4s7V', 'https://tankie.tube/w/9Yq8RZqkQmXz2Hn5qT4s7V']);
  const uuid = '52a10666-3a18-4e73-93da-e8d3c12c305a';
  assert.equal(parseSource(`https://peertube.tv/videos/watch/${uuid}`).embed, `https://peertube.tv/videos/embed/${uuid}`);
  assert.equal(parseSource(`https://exemplo.org/videos/embed/${uuid}`).url, `https://exemplo.org/w/${uuid}`);
  assert.equal(parseSource('https://tankie.tube/w/p/playlist1234').player, 'ptlist');
  assert.equal(parseSource('https://tankie.tube/about'), null);
  // Um link de arquivo no caminho /w/ não vira PeerTube.
  assert.equal(parseSource('https://exemplo.org/w/arquivo.mp4').type, 'nostr');
});

test('formTags normaliza frases e descarta palavras soltas', () => {
  assert.deepEqual(formTags('Ficção Científica ficcao cientifica ficção-científica'), ['ficcaocientifica', 'ficcaocientifica', 'ficcaocientifica']);
  assert.deepEqual(formTags('baseado em fatos reais'), ['baseadoemfatosreais']);
  assert.deepEqual(formTags('educar educação educativo'), ['educacional', 'educacional', 'educacional']);
  assert.deepEqual(formTags('a o de da do em na no acao'), ['acao']);
});

test('busca: +18, 18+ e >18 listam adultos; () lista autorais e livres', () => {
  const c = new Catalog();
  const base = { publishedAt: 1, tags: [], pubkey: 'p', category: 'filmes' };
  c.items.set('a', { ...base, title: 'Adulto', nsfw: true });
  c.items.set('b', { ...base, title: 'Livre', free: true });
  c.items.set('c', { ...base, title: 'Comum' });
  const titles = (q, showNsfw = true) => c.list({ query: q, showNsfw }).map((i) => i.title);
  for (const q of ['+18', '18+', '>18']) assert.deepEqual(titles(q), ['Adulto']);
  for (const q of ['()', '(✓)', '✓', '(v)', '(V)']) assert.deepEqual(titles(q), ['Livre']);
  assert.deepEqual(titles('18+ adulto'), ['Adulto']);
  assert.deepEqual(titles('18+', false), []);
});

test('YouTube: link de playlist vira fonte ytlist; mixes e vídeos soltos não', () => {
  const list = 'PL71922DE34C9673BD';
  const a = parseSource(`https://www.youtube.com/watch?v=YdKzpV7sa10&list=${list}`);
  assert.equal(a.player, 'ytlist'); assert.equal(a.playlist, list); assert.equal(a.id, 'YdKzpV7sa10');
  const b = parseSource(`https://www.youtube.com/playlist?list=${list}`);
  assert.equal(b.player, 'ytlist'); assert.equal(b.id, ''); assert.match(b.embed, /videoseries\?list=PL71922DE34C9673BD/);
  assert.equal(parseSource('https://www.youtube.com/watch?v=YdKzpV7sa10&list=RDYdKzpV7sa10').player, 'iframe');
  assert.equal(parseSource('https://youtu.be/YdKzpV7sa10').player, 'iframe');
});

test('YouTube: lista pela InnerTube com continuação, ignorando vídeos indisponíveis', async () => {
  const video = (id, title, extra = {}) => ({ playlistVideoRenderer: { videoId: id, title: { runs: [{ text: title }] }, lengthText: { simpleText: '3:00' }, ...extra } });
  const next = (token) => ({ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token } } } });
  const pages = [
    { contents: { a: { contents: [video('aaaaaaaaaaa', 'Um'), video('bbbbbbbbbbb', 'Privado', { isPlayable: false }), next('T2')] } } },
    { onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: [video('ccccccccccc', 'Três')] } }] },
  ];
  const bodies = [];
  const post = async (url, body) => { bodies.push(JSON.parse(body)); return JSON.stringify(pages[bodies.length - 1]); };
  const out = await loadPlaylist('PLx', { post, get: async () => { throw new Error('sem feed'); } });
  assert.deepEqual(out.videos.map((v) => v.id), ['aaaaaaaaaaa', 'ccccccccccc']);
  assert.equal(out.partial, false);
  assert.equal(bodies[0].browseId, 'VLPLx'); assert.equal(bodies[1].continuation, 'T2');
  assert.equal(parseBrowse(pages[0]).videos[0].length, '3:00');
  assert.ok(browseBody('PLx').includes('VLPLx'));
});

test('YouTube: sem InnerTube, o feed RSS entrega a lista parcial', async () => {
  const xml = '<feed><entry><yt:videoId>aaaaaaaaaaa</yt:videoId><title>Um &amp; Dois</title></entry><entry><yt:videoId>bbbbbbbbbbb</yt:videoId><title>Tr&#39;s</title></entry></feed>';
  assert.deepEqual(parseFeed(xml).map((v) => v.title), ['Um & Dois', "Tr's"]);
  const out = await loadPlaylist('PLx', { post: async () => { throw new Error('x'); }, get: async () => xml });
  assert.equal(out.partial, true); assert.equal(out.videos.length, 2);
  assert.deepEqual(await loadPlaylist('PLx', { post: async () => '{}', get: async () => { throw new Error('x'); } }), { videos: [], partial: false });
});

test('busca: título primeiro, palavra inteira antes de pedaço', () => {
  const c = new Catalog();
  const base = { tags: [], pubkey: 'p', category: 'filmes' };
  c.items.set('1', { ...base, title: 'Outro filme', summary: 'cita dan da dan na sinopse', publishedAt: 9 });
  c.items.set('2', { ...base, title: 'Dan Da Dan', publishedAt: 1 });
  c.items.set('3', { ...base, title: 'Anos 90 no cinema', tags: ['anos90'], publishedAt: 5 });
  c.items.set('4', { ...base, title: 'Retrato', tags: ['anos'], publishedAt: 4 });
  c.items.set('5', { ...base, title: 'Nostalgia', tags: ['anos90'], publishedAt: 8 });
  const titles = (q) => c.list({ query: q }).map((i) => i.title);
  assert.deepEqual(titles('dan da dan'), ['Dan Da Dan', 'Outro filme']);
  assert.deepEqual(titles('anos'), ['Anos 90 no cinema', 'Retrato']);
  assert.deepEqual(titles('anos9'), ['Nostalgia', 'Anos 90 no cinema']);
  assert.deepEqual(titles('#anos'), ['Retrato']);
});

test('PeerTube: links de playlist viram fonte ptlist em qualquer instância', () => {
  const id = 'fW7WGXzbLRVUzNHJwSszWo';
  for (const path of [`/w/p/${id}`, `/videos/watch/playlist/${id}`, `/video-playlists/${id}`, `/video-playlists/embed/${id}`]) {
    const s = parseSource(`https://tankie.tube${path}`);
    assert.equal(s.player, 'ptlist', path); assert.equal(s.playlist, id); assert.equal(s.host, 'tankie.tube');
    assert.equal(s.url, `https://tankie.tube/w/p/${id}`);
  }
  assert.equal(parseSource(`https://tankie.tube/w/${id}`).player, 'iframe');
});

test('PeerTube: lista a playlist em páginas e pula vídeos apagados', async () => {
  const entry = (n) => ({ position: n, video: { shortUUID: `video${String(n).padStart(6, '0')}`, name: `V${n}`, duration: 3725 } });
  const urls = [];
  const get = async (url) => {
    urls.push(url);
    const start = Number(new URL(url).searchParams.get('start'));
    const data = Array.from({ length: Math.min(100, 130 - start) }, (_, i) => (start + i === 5 ? { position: 5, video: null } : entry(start + i)));
    return JSON.stringify({ total: 130, data });
  };
  const out = await loadPeerTubePlaylist('tankie.tube', 'abc12345', { get });
  assert.equal(urls.length, 2); assert.equal(out.videos.length, 129); assert.equal(out.partial, false);
  assert.equal(out.videos[0].length, '1:02:05'); assert.equal(parsePage({ data: [{ video: { uuid: 'u', name: 'N', duration: 65 } }], total: 1 }).videos[0].length, '1:05');
  assert.ok(playlistApi('h', 'x', 100).endsWith('/api/v1/video-playlists/x/videos?start=100&count=100'));
  assert.deepEqual(await loadPeerTubePlaylist('h', 'x', { get: async () => { throw new Error('x'); } }), { videos: [], partial: false });
});

test('notas: comentários, respostas, reações e mensagens privadas; contador 1 a 9+', () => {
  const me = 'a'.repeat(64); const other = 'b'.repeat(64); const muted = 'c'.repeat(64);
  const ev = (id, kind, extra = {}) => ({ id, kind, pubkey: other, created_at: 100, content: '', tags: [['p', me]], ...extra });
  const events = [
    ev('1', 7, { content: '❤️', tags: [['p', me], ['e', 'post1'], ['a', '34235:' + me + ':x']] }),
    ev('2', 1111, { content: 'ótimo', created_at: 200, tags: [['p', me], ['E', 'post1'], ['e', 'post1']] }),
    ev('3', 1, { content: 'oi', created_at: 150 }),
    ev('4', 1059, { pubkey: 'd'.repeat(64), created_at: 10 }),
    ev('5', 7, { pubkey: me }), ev('6', 7, { pubkey: muted }), ev('7', 7, { content: 'não é emoji' }),
    ev('8', 7, { tags: [['p', 'e'.repeat(64)]] }), ev('9', 9735, { tags: [['p', me], ['description', '{}']] }),
  ];
  const notes = notesFor(events, me, { muted: new Set([muted]) });
  assert.deepEqual(notes.map((n) => [n.id, n.type]), [['2', 'comment'], ['3', 'reply'], ['1', 'reaction'], ['4', 'message']]);
  assert.equal(notes.find((n) => n.id === '1').ref.address, `34235:${me}:x`);
  assert.equal(notes.find((n) => n.id === '2').ref.id, 'post1');
  const state = { since: 120, seen: [] };
  assert.deepEqual(notes.filter((n) => isUnread(n, state)).map((n) => n.id), ['2', '3']);
  assert.equal(unreadCount(notes, state), 2);
  assert.equal(unreadCount(notes, readState(notes, 300)), 0);
  // Mensagem privada aberta: vale a data e o remetente reais, não os do embrulho.
  const opened = notesFor(events, me, { unwrapped: new Map([['4', { from: other, at: 500, text: 'oi!' }]]) });
  const message = opened.find((n) => n.id === '4');
  assert.deepEqual([message.at, message.from, message.text], [500, other, 'oi!']);
  assert.equal(unreadCount(opened, state), 3);
  assert.ok(!notesFor(events, me, { unwrapped: new Map([['4', null]]) }).some((n) => n.id === '4'));
  assert.ok(!notesFor(events, me, { unwrapped: new Map([['4', { from: me, at: 500, text: '' }]]) }).some((n) => n.id === '4'));
  assert.deepEqual([0, 1, 9, 10, 250].map(pillText), ['', '1', '9', '9+', '9+']);
  assert.deepEqual(noteFilter(['x'], 1_000_000).kinds, [1, 6, 7, 16, 1111, 9735, 1059]);
});

test('hashtags digitadas: formato padrão sem acento, pontuação nem hífen', () => {
  assert.equal(standardTag('Ação!'), 'acao');
  assert.equal(standardTag('sci-fi'), 'scifi');
  assert.equal(standardTag('a.c.a.o'), 'acao');
  assert.equal(standardTag('de'), '');
  assert.equal(standardTag('educação'), 'educacional');
  let tags = [];
  for (const word of 'ficção científica Ação ação baseado em fatos reais'.split(' ')) tags = addTag(tags, word);
  assert.deepEqual(tags, ['ficcaocientifica', 'acao', 'baseadoemfatosreais']);
});

test('PeerTube: vídeo toca pelos arquivos da instância (MP4 por resolução, HLS se não houver)', async () => {
  const host = 'tankie.tube';
  const file = (res, url) => ({ resolution: { id: res }, fileUrl: url });
  const json = { files: [file(480, 'https://c.example/480.mp4'), file(2160, 'https://c.example/2160.mp4'), file(1080, 'https://c.example/1080.mp4'), file(720, '/static/720.mp4')] };
  assert.deepEqual(playable(json, host), { urls: ['https://c.example/1080.mp4', 'https://tankie.tube/static/720.mp4', 'https://c.example/480.mp4', 'https://c.example/2160.mp4'], mime: 'video/mp4' });
  assert.deepEqual(playable({ files: [], streamingPlaylists: [{ playlistUrl: 'https://c.example/master.m3u8' }] }, host), { urls: ['https://c.example/master.m3u8'], mime: 'application/vnd.apple.mpegurl' });
  assert.equal(playable({ files: [], streamingPlaylists: [] }, host), null);
  assert.equal(playable({ isLive: true, files: [file(720, 'https://c.example/a.mp4')] }, host), null);
  assert.deepEqual(subtitlesOf({ data: [{ captionPath: '/lazy-static/c/pt.vtt', language: { id: 'pt', label: 'Português' } }] }, host), [{ src: 'https://tankie.tube/lazy-static/c/pt.vtt', ext: 'vtt', lang: 'pt', label: 'Português' }]);
  const get = async (url) => {
    if (url.endsWith('/captions')) return JSON.stringify({ data: [{ captionPath: '/c.vtt', language: { id: 'en', label: 'English' } }] });
    return JSON.stringify(json);
  };
  const found = await resolvePeerTube(host, 'abc12345', { get });
  assert.equal(found.urls[0], 'https://c.example/1080.mp4'); assert.equal(found.subtitles.length, 1);
  assert.equal(await resolvePeerTube(host, 'abc12345', { get: async () => { throw new Error('x'); } }), null);
});

test('spoiler em comentário e links de imagem na descrição', () => {
  const item = { kind: 34235, id: 'i'.repeat(64), pubkey: 'p'.repeat(64), address: `34235:${'p'.repeat(64)}:x`, event: { kind: 34235, id: 'i'.repeat(64), pubkey: 'p'.repeat(64), tags: [] } };
  const plain = buildComment(item, 'oi', 1, null, '');
  const marked = buildComment(item, 'o final é...', 1, null, '', { spoiler: true });
  assert.ok(!isSpoiler(plain)); assert.ok(isSpoiler(marked));
  assert.deepEqual(marked.tags.at(-1), ['content-warning', 'spoiler']);
  assert.ok(!isSpoiler({ tags: [['content-warning', 'nudez']] }));
  assert.ok(isImageLink('https://exemplo.com/a/capa.JPG?x=1'));
  assert.ok(!isImageLink('http://exemplo.com/capa.jpg'));
  assert.ok(!isImageLink('https://exemplo.com/video.mp4'));
});

import { readOne as _readOne, isUnread as _isUnread, baselineState as _base } from '../src/core/notes.js';
test('nota tocada deixa de ser não lida, só ela', () => {
  const st = { since: 10, seen: [], read: [] };
  const a = { id: 'a', at: 20 }, b = { id: 'b', at: 21 };
  const next = _readOne(st, 'a');
  assert.equal(_isUnread(a, next), false);
  assert.equal(_isUnread(b, next), true);
});

import { DEFAULT_RELAYS } from '../src/core/relays.js';
test('relays padrão: sem damus nem wine, com os da LiberNet', () => {
  assert.ok(!DEFAULT_RELAYS.some((r) => /damus|nostr\.wine/.test(r)));
  assert.deepEqual(DEFAULT_RELAYS.slice(-2), ['wss://relay.libernet.app', 'wss://nexus.libernet.app']);
});
