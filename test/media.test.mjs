import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseSource, SOURCE_LABELS } from '../src/core/sources.js';
import { buildVideoEvent, parseVideoEvent, formFromEvent, detectCategory, classify, CATEGORIES } from '../src/core/video-event.js';
import { postTitle } from '../src/core/selection.js';
import { MEDIA_SERVERS, normalizeServer, fileMime, hashFile, blossomAuth, authHeader, uploadMedia, discoverNip96, readNip96, userServers, findServer, neutralName } from '../src/core/media.js';
import { inCategory } from '../src/core/catalog.js';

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

test('documentários: categoria depois de Animação, hashtags e publicação', () => {
  assert.deepEqual(Object.keys(CATEGORIES), ['filme', 'serie', 'curta', 'outro', 'anime', 'animacao', 'liveaction', 'documentario', 'entrevista']);
  assert.equal(detectCategory(['serie', 'documentary']), 'documentario');
  const built = buildVideoEvent({ title: 'Doc', category: 'serie', style: 'documentario', links: 'https://vimeo.com/76979871', series: 'Planeta', season: '1', episode: '2', hashtags: 'film natureza' }, 100, 'd1');
  const item = parseVideoEvent({ ...built, id: '1'.repeat(64), pubkey: '2'.repeat(64) });
  assert.equal(item.category, 'documentario');
  assert.equal(item.episode, 2);
  assert.equal(item.format, 'serie');
  assert.ok(!item.tags.includes('film'), 'sinônimo de outra categoria é descartado');
});

test('categorias: formato e tipo separados, curtas e publicações antigas', () => {
  const link = 'https://youtu.be/dQw4w9WgXcQ';
  const make = (form, d = 'k') => parseVideoEvent({ ...buildVideoEvent({ title: 'T', links: link, ...form }, 100, d), id: '1'.repeat(64), pubkey: '2'.repeat(64) });
  const short = make({ category: 'curta', style: 'animacao', series: 'X', episode: '1' });
  assert.deepEqual([short.format, short.style, short.category, short.series, short.episode], ['curta', 'animacao', 'animacao', '', null]);
  assert.deepEqual([inCategory(short, 'curta'), inCategory(short, 'animacao'), inCategory(short, 'filme')], [true, true, false]);
  for (const bad of [{ category: 'anime' }, { category: 'filme', style: 'serie' }, { category: '__proto__' }]) assert.throws(() => make(bad), JSON.stringify(bad));
  assert.deepEqual(classify(['anime']), { format: '', style: 'anime', category: 'anime' });
  assert.deepEqual(classify(['movie', 'shortfilm']), { format: 'curta', style: '', category: 'curta' });
  // Uma publicação antiga só com "anime" ganha um formato ao ser editada.
  const old = (extra) => ({ kind: 34235, created_at: 1, content: '', pubkey: '2'.repeat(64), id: '1'.repeat(64), tags: [['d', 'a'], ['title', 'A'], ['t', 'anime'], ['r', link], ...extra] });
  assert.deepEqual([formFromEvent(old([])).category, formFromEvent(old([])).style], ['filme', 'anime']);
  assert.equal(formFromEvent(old([['episode', '3']])).category, 'serie');
});

test('envio: Primal primeiro; pomf2 e AnonDrop (externos) logo acima de "outro servidor"', () => {
  assert.deepEqual(MEDIA_SERVERS.map((s) => s.id), ['primal', 'blossom.band', 'nostrcheck', 'nostrmedia', 'libermedia', 'pomf2', 'anondrop', 'custom']);
  assert.deepEqual(MEDIA_SERVERS.filter((s) => s.warn).map((s) => s.name), ['Pomf - Lain.la (External)', 'AnonDrop (External)']);
  assert.equal(MEDIA_SERVERS[0].name, 'Primal Blossom');
});

test('envio: Pomf não assina nada e manda o arquivo com nome genérico', async () => {
  const sent = [];
  const server = findServer('pomf2');
  const run = (reply, extra = {}) => uploadMedia({ file: Object.assign(new Blob([new Uint8Array([1, 2, 3, 4])]), { name: 'ferias da familia.MP4' }), mime: 'video/mp4', server,
    sign: async () => assert.fail('não deveria assinar'), send: async (request) => { sent.push(request); return reply; }, ...extra });
  const result = await run({ status: 200, text: JSON.stringify({ success: true, files: [{ url: 'https://pomf2.lain.la/f/abc.mp4' }] }) });
  assert.deepEqual(result, { url: 'https://pomf2.lain.la/f/abc.mp4', mime: 'video/mp4', sha256: '', size: 4, protocol: 'pomf' });
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].method, sent[0].url, sent[0].fileField, sent[0].fileName, sent[0].headers], ['POST', 'https://pomf2.lain.la/upload.php', 'files[]', 'equinox.mp4', {}]);
  await assert.rejects(run({ status: 200, text: JSON.stringify({ success: false, description: 'cheio' }) }), /cheio/);
  await assert.rejects(run({ status: 413, text: JSON.stringify({ success: false, description: 'too big' }) }), /too large.*too big/);
  await assert.rejects(run({ status: 200, text: JSON.stringify({ success: true, files: [{ url: 'http://x.example/a.mp4' }] }) }), /https/);
  const before = sent.length;
  await assert.rejects(run({}, { hasher: async () => ({ sha256: 'a'.repeat(64), size: 1024 ** 3 + 1 }) }), /1\.00 GB limit of Pomf - Lain\.la/);
  assert.equal(sent.length, before);
  assert.equal(neutralName('sem-extensao', 'video/x-estranho'), 'equinox');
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
  assert.equal(MEDIA_SERVERS[0].id, 'primal');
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

const putOk = { status: 200, text: JSON.stringify({ url: `https://midia.example/${hash}.mp4`, sha256: hash }) };
const encodingOf = (request) => (/[+/=]/.test(request.headers.Authorization.slice(6)) ? 'base64' : 'ambos');

test('upload: Blossom faz a pré-checagem do BUD-06 e envia o PUT com o hash', async () => {
  const sent = [];
  const result = await uploadMedia({ file, mime: 'video/mp4', server: { url: 'https://midia.example', protocol: 'blossom' }, sign,
    send: async (request) => { sent.push(request); return request.method === 'HEAD' ? { status: 200, text: '' } : putOk; } });
  assert.deepEqual(sent.map((r) => r.method), ['HEAD', 'PUT']);
  assert.equal(sent[0].url, 'https://midia.example/upload');
  assert.equal(sent[0].file, undefined);
  assert.deepEqual([sent[0].headers['X-SHA-256'], sent[0].headers['X-Content-Type'], sent[0].headers['X-Content-Length']], [hash, 'video/mp4', '4']);
  assert.equal(sent[1].headers['X-SHA-256'], hash);
  assert.equal(sent[1].file, file);
  assert.deepEqual(result, { url: `https://midia.example/${hash}.mp4`, mime: 'video/mp4', sha256: hash, size: 4, protocol: 'blossom' });
});

test('upload: autorização recusada no PUT troca a codificação; 400 já pré-aprovado não reenvia', async () => {
  const run = async (head, puts) => {
    const sent = [];
    const outcome = await uploadMedia({ file, mime: 'video/mp4', server: { url: 'https://midia.example', protocol: 'blossom' }, sign,
      send: async (request) => { if (request.method === 'HEAD') return head; sent.push(request); return puts[sent.length - 1]; } })
      .then(() => 'ok', (error) => error.message);
    return [sent, outcome];
  };
  const [retried, first] = await run({ status: 404, text: '' }, [{ status: 401, text: '' }, putOk]);
  assert.equal(first, 'ok');
  assert.equal(retried.length, 2);
  assert.doesNotMatch(retried[1].headers.Authorization.slice(6), /[+/=]/);
  assert.equal(encodingOf(retried[1]), 'ambos');
  const [once, message] = await run({ status: 200, text: '' }, [{ status: 400, text: 'unsupported file type' }]);
  assert.equal(once.length, 1);
  assert.match(message, /400.*unsupported file type/);
  // Se as duas codificações falham, vale o motivo da primeira.
  const [, kept] = await run({ status: 404, text: '' }, [{ status: 401, text: '', reason: 'conta necessária' }, { status: 401, text: '', reason: 'invalid base64' }]);
  assert.match(kept, /conta necessária/);
});

test('upload: lista de servidores da pessoa (kind 10063)', () => {
  const me = '1'.repeat(64);
  const list = (created_at, ...urls) => ({ kind: 10063, pubkey: me, created_at, tags: urls.map((u) => ['server', u]) });
  assert.deepEqual(userServers([list(1, 'https://velho.example'), list(2, 'https://a.example/', 'http://inseguro.example', 'sem-protocolo.example', 'https://b.example/caminho', 'https://a.example'),
    { ...list(3, 'https://outro.example'), pubkey: '2'.repeat(64) }], me), ['https://a.example', 'https://b.example']);
  assert.deepEqual(userServers([], me), []);
});

test('upload: recusa, resposta adulterada e link inseguro viram erro', async () => {
  const run = (response) => uploadMedia({ file, mime: 'video/mp4', server: { url: 'https://midia.example', protocol: 'blossom' }, sign, send: async (request) => (request.method === 'HEAD' ? { status: 200, text: '' } : response) });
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
      if (request.method === 'HEAD') return { status: 404, text: '' };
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
    sign: async (x) => { signed++; return x; }, send: async (request) => { assert.equal(request.method, 'HEAD'); return { status: 404, text: '' }; },
    fetcher: async () => { throw new TypeError('CORS'); } }), (error) => error.unsupported === true && /HEAD .* HTTP 404/.test(error.log.join()));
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

test('envio: AnonDrop não assina, manda o campo "file" e aceita respostas em JSON ou texto', async () => {
  const sent = [];
  const server = findServer('anondrop');
  const run = (reply) => uploadMedia({ file: Object.assign(new Blob([new Uint8Array([1, 2, 3])]), { name: 'capa.PNG' }), mime: 'image/png', server,
    sign: async () => assert.fail('não deveria assinar'), send: async (request) => { sent.push(request); return reply; } });
  const a = await run({ status: 200, text: JSON.stringify({ success: true, data: { file: { url: 'https://gcc.anondrop.net/abc/capa.png' } } }) });
  assert.equal(a.url, 'https://gcc.anondrop.net/abc/capa.png');
  assert.equal((await run({ status: 200, text: 'https://gcc.anondrop.net/xyz\n' })).url, 'https://gcc.anondrop.net/xyz');
  assert.deepEqual([sent[0].method, sent[0].url, sent[0].fileField, sent[0].fileName], ['POST', 'https://gcc.anondrop.net/upload', 'file', 'equinox.png']);
  await assert.rejects(run({ status: 200, text: 'ok' }), /Unreadable|https/);
  await assert.rejects(run({ status: 200, text: 'http://gcc.anondrop.net/x' }), /Unreadable|https/);
});

test('fontes: BitChute (página do vídeo ou /embed/) vira o player incorporado oficial', () => {
  for (const link of ['https://www.bitchute.com/video/UGlrF9o9b-Q/', 'https://bitchute.com/video/UGlrF9o9b-Q', 'https://www.bitchute.com/embed/UGlrF9o9b-Q/']) {
    const source = parseSource(link);
    assert.deepEqual([source.type, source.player, source.id, source.url, source.embed],
      ['bitchute', 'iframe', 'UGlrF9o9b-Q', 'https://www.bitchute.com/video/UGlrF9o9b-Q/', 'https://www.bitchute.com/embed/UGlrF9o9b-Q/'], link);
  }
  for (const link of ['https://www.bitchute.com/channel/exemplo/', 'https://www.bitchute.com/video/', 'https://www.bitchute.com/video/a/b/',
    'http://www.bitchute.com/video/UGlrF9o9b-Q/', 'https://bitchute.com.exemplo.com/video/UGlrF9o9b-Q/', 'https://www.bitchute.com/video/curto/']) assert.equal(parseSource(link), null, link);
  assert.equal(SOURCE_LABELS.bitchute, 'BitChute');
});
