import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseSource, SOURCE_LABELS } from '../src/core/sources.js';
import { buildVideoEvent, parseVideoEvent, detectCategory, CATEGORIES } from '../src/core/video-event.js';
import { markerCategory, postTitle, SEARCH_TERMS } from '../src/core/selection.js';
import { MEDIA_SERVERS, normalizeServer, fileMime, hashFile, blossomAuth, authHeader, uploadMedia, discoverNip96, readNip96 } from '../src/core/media.js';

test('fontes: Vimeo, incluindo vídeo não listado', () => {
  for (const link of ['https://vimeo.com/76979871', 'https://www.vimeo.com/76979871', 'https://player.vimeo.com/video/76979871',
    'https://vimeo.com/channels/staffpicks/76979871', 'https://vimeo.com/groups/curtas/videos/76979871', 'https://vimeo.com/showcase/123456/video/76979871']) {
    const s = parseSource(link);
    assert.equal(s?.type, 'vimeo', link);
    assert.equal(s.embed, 'https://player.vimeo.com/video/76979871?playsinline=1&dnt=1');
  }
  for (const link of ['https://vimeo.com/76979871/abc123def4', 'https://player.vimeo.com/video/76979871?h=abc123def4&autoplay=1']) {
    assert.equal(parseSource(link).embed, 'https://player.vimeo.com/video/76979871?h=abc123def4&playsinline=1&dnt=1', link);
    assert.equal(parseSource(link).url, 'https://vimeo.com/76979871/abc123def4');
  }
  for (const link of ['https://vimeo.com/', 'https://vimeo.com/usuario', 'https://player.vimeo.com/video/76979871?h="><x']) assert.equal(parseSource(link), null, link);
});

test('fontes: Dailymotion e OK.ru', () => {
  for (const link of ['https://www.dailymotion.com/video/x8abc12', 'https://dai.ly/x8abc12', 'https://www.dailymotion.com/embed/video/x8abc12',
    'https://www.dailymotion.com/video/x8abc12_titulo-antigo', 'https://geo.dailymotion.com/player.html?video=x8abc12', 'https://geo.dailymotion.com/player/x1y2z.html?video=x8abc12']) {
    const s = parseSource(link);
    assert.equal(s?.embed, 'https://www.dailymotion.com/embed/video/x8abc12', link);
    assert.equal(s.url, 'https://www.dailymotion.com/video/x8abc12');
  }
  for (const link of ['https://ok.ru/video/1234567890123', 'https://m.ok.ru/video/1234567890123', 'https://ok.ru/videoembed/1234567890123', 'https://odnoklassniki.ru/video/1234567890123']) {
    assert.equal(parseSource(link)?.embed, 'https://ok.ru/videoembed/1234567890123', link);
  }
  for (const link of ['https://ok.ru/profile/1234567890', 'https://www.dailymotion.com/usuario', 'https://ok.ru.exemplo.com/video/1234567890',
    'https://dailymotion.com.exemplo.com/video/x8abc12', 'http://ok.ru/video/1234567890123']) assert.notEqual(parseSource(link)?.type, 'okru', link);
  assert.equal(parseSource('https://dailymotion.com.exemplo.com/video/x8abc12'), null);
  assert.deepEqual([SOURCE_LABELS.vimeo, SOURCE_LABELS.dailymotion, SOURCE_LABELS.okru], ['Vimeo', 'Dailymotion', 'OK.ru']);
});

test('documentários: categoria depois de Animação, marcadores, hashtags e publicação', () => {
  assert.deepEqual(Object.keys(CATEGORIES), ['filme', 'serie', 'anime', 'animacao', 'documentario']);
  for (const text of ['[documentario] A', '[Documentário] A', '[DOCUMENTARIOS] A', '[documentary] A']) assert.equal(markerCategory(text), 'documentario', text);
  assert.equal(markerCategory('um documentario sem colchetes'), '');
  assert.equal(postTitle('[Documentário] O Rio https://youtu.be/dQw4w9WgXcQ').title, 'O Rio');
  assert.ok(SEARCH_TERMS.includes('documentario'));
  assert.equal(detectCategory(['serie', 'documentary']), 'documentario');
  const built = buildVideoEvent({ title: 'Doc', category: 'documentario', links: 'https://vimeo.com/76979871', series: 'Planeta', season: '1', episode: '2', hashtags: 'film natureza' }, 100, 'd1');
  const item = parseVideoEvent({ ...built, id: '1'.repeat(64), pubkey: '2'.repeat(64) });
  assert.equal(item.category, 'documentario');
  assert.equal(item.episode, 2);
  assert.ok(!item.tags.includes('film'), 'sinônimo de outra categoria é descartado');
});

test('upload: arquivo enviado sem extensão continua tocável e leva hash e tamanho', () => {
  const url = 'https://midia.example/s/AbC123';
  const form = { title: 'Meu', category: 'filme', links: url, uploads: { [url]: { mime: 'video/mp4', sha256: 'a'.repeat(64), size: 42 } } };
  const built = buildVideoEvent(form, 100, 'd2');
  assert.deepEqual(built.tags.find((x) => x[0] === 'imeta'), ['imeta', `url ${url}`, 'm video/mp4', `x ${'a'.repeat(64)}`, 'size 42']);
  assert.equal(parseVideoEvent({ ...built, id: '1'.repeat(64), pubkey: '2'.repeat(64) }).sources[0].player, 'video');
  assert.throws(() => buildVideoEvent({ ...form, uploads: {} }, 100, 'd3'));
});

test('upload: servidores, tipos de arquivo e hash em pedaços', async () => {
  assert.equal(MEDIA_SERVERS[0].id, 'libermedia');
  assert.ok(MEDIA_SERVERS.every((s) => s.id === 'custom' || s.url.startsWith('https://')));
  assert.equal(normalizeServer('midia.example/caminho?x=1'), 'https://midia.example');
  for (const bad of ['', 'http://midia.example', 'javascript:alert(1)', 'localhost', 'https://usuario:senha@midia.example']) assert.equal(normalizeServer(bad), null, bad);
  assert.equal(fileMime({ type: '', name: 'a.MP4' }, 'video'), 'video/mp4');
  assert.equal(fileMime({ type: 'image/svg+xml', name: 'a.svg' }, 'image'), '');
  assert.equal(fileMime({ type: 'text/html', name: 'a.html' }, 'video'), '');
  const data = new Uint8Array(1000).map((_, i) => i % 251);
  assert.equal(await hashFile(new Blob([data]), () => {}, null, 64), createHash('sha256').update(data).digest('hex'));
});

test('upload: autorização Blossom limitada ao arquivo, ao servidor e ao prazo', () => {
  const auth = blossomAuth('b'.repeat(64), 'https://midia.example', 1000);
  assert.equal(auth.kind, 24242);
  assert.ok(auth.created_at < 1000);
  assert.deepEqual(auth.tags, [['t', 'upload'], ['x', 'b'.repeat(64)], ['server', 'midia.example'], ['expiration', '4600']]);
  const event = { content: 'ção >>>???' };
  assert.deepEqual(JSON.parse(Buffer.from(authHeader(event).slice(6), 'base64').toString('utf8')), event);
  assert.doesNotMatch(authHeader(event, true).slice(6), /[+/=]/);
  assert.deepEqual(JSON.parse(Buffer.from(authHeader(event, true).slice(6), 'base64url').toString('utf8')), event);
});

const file = new Blob([new Uint8Array([1, 2, 3, 4])]);
const hash = createHash('sha256').update(new Uint8Array([1, 2, 3, 4])).digest('hex');
const sign = async (template) => ({ ...template, id: 'x', sig: 'y' });
const json = (body, status = 200) => ({ ok: status < 300, status, json: async () => body });

test('upload: Blossom envia PUT com o hash e tenta base64url se a autorização for recusada', async () => {
  const sent = [];
  const result = await uploadMedia({ file, mime: 'video/mp4', server: { url: 'https://midia.example', protocol: 'blossom' }, sign,
    send: async (request) => {
      sent.push(request);
      return sent.length === 1 ? { status: 401, text: '' } : { status: 200, text: JSON.stringify({ url: `https://midia.example/${hash}.mp4`, sha256: hash }) };
    } });
  assert.equal(sent.length, 2);
  assert.equal(sent[0].method, 'PUT');
  assert.equal(sent[0].url, 'https://midia.example/upload');
  assert.equal(sent[0].headers['X-SHA-256'], hash);
  assert.deepEqual(result, { url: `https://midia.example/${hash}.mp4`, mime: 'video/mp4', sha256: hash, size: 4, protocol: 'blossom' });
});

test('upload: recusa, resposta adulterada e link inseguro viram erro', async () => {
  const run = (response) => uploadMedia({ file, mime: 'video/mp4', server: { url: 'https://midia.example', protocol: 'blossom' }, sign, send: async () => response });
  await assert.rejects(run({ status: 413, text: '', reason: 'max 20MB' }), /too large.*max 20MB/);
  await assert.rejects(run({ status: 200, text: JSON.stringify({ url: 'https://midia.example/a.mp4', sha256: 'c'.repeat(64) }) }), /different file/);
  await assert.rejects(run({ status: 200, text: JSON.stringify({ url: 'http://midia.example/a.mp4' }) }), /https/);
  await assert.rejects(run({ status: 200, text: '<html>' }), /Unreadable/);
});

test('upload: modo automático usa NIP-96 quando o servidor anuncia', async () => {
  const sent = [];
  const result = await uploadMedia({ file, mime: 'video/mp4', server: { url: 'https://midia.example', protocol: 'auto' }, sign,
    fetcher: async () => json({ api_url: '/api/nip96' }),
    send: async (request) => {
      sent.push(request);
      return { status: 201, text: JSON.stringify({ status: 'success', nip94_event: { tags: [['url', 'https://cdn.midia.example/a.mp4'], ['ox', hash]] } }) };
    } });
  assert.equal(result.protocol, 'nip96');
  assert.equal(sent[0].url, 'https://midia.example/api/nip96');
  const auth = JSON.parse(Buffer.from(sent[0].headers.Authorization.slice(6), 'base64'));
  assert.equal(auth.kind, 27235);
  assert.deepEqual(auth.tags.slice(0, 2), [['u', 'https://midia.example/api/nip96'], ['method', 'POST']]);
});

test('upload: automático sem protocolo compatível não assina nem envia nada', async () => {
  let signed = 0;
  await assert.rejects(uploadMedia({ file, mime: 'video/mp4', server: { url: 'https://midia.example', protocol: 'auto' },
    sign: async (x) => { signed++; return x; }, send: async () => assert.fail('não deveria enviar'),
    fetcher: async () => { throw new TypeError('CORS'); } }), (error) => error.unsupported === true);
  assert.equal(signed, 0);
});

test('upload: NIP-96 não pode apontar a autorização para outro domínio', async () => {
  for (const apiUrl of ['https://outro.example/api', 'http://midia.example/api', 'https://midia.example.outro.example/api']) {
    assert.equal(await discoverNip96('https://midia.example', async () => json({ api_url: apiUrl })), null, apiUrl);
  }
  assert.equal(await discoverNip96('https://midia.example', async () => json({ api_url: 'https://api.midia.example/up' })), 'https://api.midia.example/up');
  assert.throws(() => readNip96(JSON.stringify({ status: 'error', message: 'cheio' })), /cheio/);
});

test('upload: cancelar interrompe antes da assinatura', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(uploadMedia({ file, mime: 'video/mp4', server: { url: 'https://midia.example', protocol: 'blossom' }, signal: controller.signal,
    sign: async () => assert.fail('não deveria assinar'), send: async () => assert.fail('não deveria enviar') }), (e) => e.cancelled === true);
});
