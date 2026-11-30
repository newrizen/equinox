// O envio de verdade: a lógica em JavaScript com o transporte em Java do app, por HTTP,
// contra um servidor local que confere assinatura, hash e corpo. As regras de cada modo
// foram tiradas do código-fonte dos servidores; não é o servidor de nenhum provedor.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { finalizeEvent, generateSecretKey, verifyEvent } from 'nostr-tools/pure';
import { uploadMedia, mediaFailure } from '../src/core/media.js';

const root = fileURLToPath(new URL('..', import.meta.url));
let hasJava = true;
try { execFileSync('javac', ['-version'], { stdio: 'ignore' }); } catch { hasJava = false; }

const dir = mkdtempSync(join(tmpdir(), 'equinox-transport-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
if (hasJava) {
  execFileSync('javac', ['-encoding', 'UTF-8', '-d', join(dir, 'classes'),
    join(root, 'android/java/io/github/equinoxnostr/MediaTransport.java'), join(root, 'test/java/TransportHarness.java')], { stdio: 'pipe' });
}

const java = (...args) => new Promise((resolve, reject) => {
  execFile('java', ['-cp', join(dir, 'classes'), 'io.github.equinoxnostr.TransportHarness', ...args],
    { maxBuffer: 1 << 20 }, (error, stdout) => (error ? reject(error) : resolve(stdout.trim().split(' '))));
});
const decode = (word) => Buffer.from(word.slice(1), 'base64').toString('utf8');

const send = (path) => async ({ method, url, headers, file, mime, fields, fileField = 'file' }) => {
  const out = await java('send', method, url, file ? path : '-', mime || '-',
    fields ? Object.entries(fields).map(([k, v]) => `${k}=${v}`).join('&') : '-', fileField, ...Object.entries(headers).flat());
  if (out[0] === 'failure') throw mediaFailure({ failure: out[1], percent: Number(out[2]), detail: decode(out[3]) });
  return { status: Number(out[1]), reason: decode(out[2]), text: decode(out[3]) };
};

const key = generateSecretKey();
const sign = async (template) => finalizeEvent({ ...template }, key);
const sha = (data) => createHash('sha256').update(data).digest('hex');

/** `encoding`: "standard" (como o servidor do Primal) ou "urlsafe" (BUD-11 ao pé da letra). */
async function mediaServer({ encoding = 'standard', maxBytes = Infinity, head = true, putRefusal = 401 } = {}) {
  const log = [];
  const server = createServer((req, res) => {
    const chunks = [];
    const reply = (status, body = '', headers = {}) => {
      log.push({ method: req.method, url: req.url, status, headers: req.headers, body: Buffer.concat(chunks) });
      res.writeHead(status, headers);
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    const authorized = (hash) => {
      const token = String(req.headers.authorization || '').slice(6);
      const shape = encoding === 'standard' ? /^[A-Za-z0-9+/]+={0,2}$/ : /^[A-Za-z0-9_-]+$/;
      if (!shape.test(token) || (encoding === 'standard' && token.length % 4)) return 'invalid base64 token';
      const event = JSON.parse(Buffer.from(token, encoding === 'standard' ? 'base64' : 'base64url'));
      const tag = (name) => event.tags.find((x) => x[0] === name)?.[1];
      if (!verifyEvent(event) || event.kind !== 24242 || tag('t') !== 'upload') return 'invalid event';
      return tag('x') === hash ? '' : 'wrong x tag';
    };
    if (req.url === '/.well-known/nostr/nip96.json') return reply(404);
    if (req.method === 'HEAD') {
      if (!head) return reply(404);
      if (!req.headers.authorization) return reply(401, '', { 'X-Reason': 'missing authorization' });
      const problem = authorized(req.headers['x-sha-256']);
      if (problem) return reply(401, '', { 'X-Reason': problem });
      if (Number(req.headers['x-content-length']) > maxBytes) return reply(413, '', { 'X-Reason': `max ${maxBytes} bytes` });
      return reply(200);
    }
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const problem = authorized(sha(body));
      if (problem) return reply(putRefusal, problem); // motivo em texto puro, como no Primal
      return reply(201, JSON.stringify({ url: `https://cdn.example/${sha(body)}.mp4`, sha256: sha(body), size: body.length }));
    });
    return undefined;
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  test.after(() => server.close());
  return { url: `http://127.0.0.1:${server.address().port}`, log };
}

const video = join(dir, 'video grande.mp4');
const bytes = Buffer.alloc(3 * 1024 * 1024 + 123);
for (let i = 0; i < bytes.length; i++) bytes[i] = i % 253;
writeFileSync(video, bytes);

async function upload(server, extra = {}) {
  return uploadMedia({ file: { name: 'video grande.mp4', size: bytes.length }, mime: 'video/mp4',
    server: { url: server.url, protocol: 'blossom', ...extra }, sign, send: send(video),
    fetcher: async () => ({ ok: false }),
    hasher: async () => { const [sha256, size] = await java('digest', video); return { sha256, size: Number(size) }; } });
}

test('transporte: o SHA-256 calculado em Java confere', { skip: !hasJava }, async () => {
  assert.deepEqual(await java('digest', video), [sha(bytes), String(bytes.length)]);
});

test('transporte: vídeo chega inteiro a um servidor que só lê base64 comum', { skip: !hasJava }, async () => {
  const server = await mediaServer({ encoding: 'standard' });
  const result = await upload(server);
  assert.equal(result.sha256, sha(bytes));
  assert.deepEqual(server.log.map((r) => [r.method, r.status]), [['HEAD', 200], ['PUT', 201]]);
  const put = server.log[1];
  assert.ok(put.body.equals(bytes));
  assert.equal(put.headers['content-type'], 'video/mp4');
  assert.equal(put.headers['content-length'], String(bytes.length));
  assert.equal(put.headers['x-sha-256'], sha(bytes));
});

test('transporte: servidor que exige base64url é descoberto antes de o arquivo ser enviado', { skip: !hasJava }, async () => {
  const server = await mediaServer({ encoding: 'urlsafe' });
  await upload(server, { protocol: 'auto' });
  assert.deepEqual(server.log.map((r) => [r.method, r.status]), [['HEAD', 401], ['HEAD', 401], ['HEAD', 200], ['PUT', 201]]);
});

test('transporte: sem BUD-06, a codificação é trocada depois da recusa', { skip: !hasJava }, async () => {
  const server = await mediaServer({ encoding: 'urlsafe', head: false });
  await upload(server);
  assert.deepEqual(server.log.map((r) => [r.method, r.status]), [['HEAD', 404], ['PUT', 401], ['PUT', 201]]);
});

test('transporte: arquivo grande demais é recusado sem ser enviado, com o motivo do servidor', { skip: !hasJava }, async () => {
  const server = await mediaServer({ maxBytes: 1000 });
  await assert.rejects(upload(server), (error) => {
    assert.match(error.message, /too large.*max 1000 bytes/);
    assert.match(error.log.join('\n'), /HEAD .*\/upload \[base64\] → HTTP 413 · max 1000 bytes/);
    assert.doesNotMatch(error.log.join('\n'), /Nostr ey/);
    return true;
  });
  assert.deepEqual(server.log.map((r) => r.method), ['HEAD']);
});

test('transporte: recusa em texto puro aparece para a pessoa', { skip: !hasJava }, async () => {
  // Com 400: no Java de computador (não no do Android) o corpo de um 401 se perde em envios.
  const server = await mediaServer({ head: false, putRefusal: 400 });
  const failing = send(video);
  await assert.rejects(uploadMedia({ file: { size: bytes.length }, mime: 'video/mp4', server: { url: server.url, protocol: 'blossom' },
    sign, send: failing, hasher: async () => 'a'.repeat(64) }), /error \(400\).*wrong x tag/);
});

test('transporte: multipart do NIP-96 entrega os campos e o arquivo', { skip: !hasJava }, async () => {
  let received;
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      received = await new Response(Buffer.concat(chunks), { headers: { 'content-type': req.headers['content-type'] } }).formData();
      res.writeHead(201);
      res.end('{}');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  test.after(() => server.close());
  const reply = await send(video)({ method: 'POST', url: `http://127.0.0.1:${server.address().port}/api`, headers: {}, file: {}, mime: 'video/mp4', fields: { size: '7', content_type: 'video/mp4' } });
  assert.equal(reply.status, 201);
  assert.equal(received.get('size'), '7');
  assert.equal(received.get('content_type'), 'video/mp4');
  assert.equal(received.get('file').name, 'video grande.mp4');
  assert.ok(Buffer.from(await received.get('file').arrayBuffer()).equals(bytes));
});

test('transporte: envio no formato Pomf, só com o campo do arquivo', { skip: !hasJava }, async () => {
  let received;
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      received = await new Response(Buffer.concat(chunks), { headers: { 'content-type': req.headers['content-type'] } }).formData();
      res.writeHead(200);
      res.end(JSON.stringify({ success: true, files: [{ url: 'https://pomf2.lain.la/f/abc.mp4' }] }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  test.after(() => server.close());
  const result = await uploadMedia({ file: { name: 'a.mp4', size: bytes.length }, mime: 'video/mp4',
    server: { name: 'pomf', url: `http://127.0.0.1:${server.address().port}`, protocol: 'pomf', maxBytes: 1024 ** 3 },
    sign: async () => assert.fail('não deveria assinar'), send: send(video), hasher: async () => ({ sha256: sha(bytes), size: bytes.length }) });
  assert.equal(result.url, 'https://pomf2.lain.la/f/abc.mp4');
  assert.deepEqual([...received.keys()], ['files[]']);
  assert.ok(Buffer.from(await received.get('files[]').arrayBuffer()).equals(bytes));
  await assert.rejects(send(video)({ method: 'POST', url: 'http://127.0.0.1:1/x', headers: {}, file: {}, mime: 'video/mp4', fields: {}, fileField: 'outro' }), (e) => e.code === 'blocked');
});

test('transporte: conexão recusada vira um erro legível', { skip: !hasJava }, async () => {
  await assert.rejects(send(video)({ method: 'HEAD', url: 'http://127.0.0.1:1/upload', headers: {} }), (error) => error.code === 'connect');
});

test('transporte: só https, métodos e cabeçalhos previstos', { skip: !hasJava }, async () => {
  const allowed = async (...args) => (await java(...args))[0] === 'allowed';
  assert.ok(await allowed('check', 'PUT', 'https://midia.example/upload', 'true'));
  assert.ok(await allowed('check', 'HEAD', 'https://midia.example/upload', 'false'));
  assert.ok(await allowed('check', 'GET', 'https://midia.example/.well-known/nostr/nip96.json', 'false'));
  for (const args of [['PUT', 'http://midia.example/upload', 'true'], ['PUT', 'https://u:s@midia.example/upload', 'true'],
    ['GET', 'https://midia.example/segredo', 'false'], ['PUT', 'https://midia.example/upload', 'false'],
    ['DELETE', 'https://midia.example/a', 'false'], ['HEAD', 'file:///etc/passwd', 'false']]) {
    assert.equal(await allowed('check', ...args), false, args.join(' '));
  }
  assert.ok(await allowed('header', 'Authorization', 'Nostr abc='));
  assert.equal(await allowed('header', 'Cookie', 'a=b'), false);
  assert.equal(await allowed('header', 'Content-Type', 'video/mp4\r\nCookie: a=b'), false);
});
