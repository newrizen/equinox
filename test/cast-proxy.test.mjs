// O servidor de entrega da transmissão (CastProxy.java): a TV pede ao celular, e o celular busca na fonte.
// A "internet" aqui é um servidor local; o Java roda de verdade, e o teste faz os pedidos como uma TV faria.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
let ready = true;
try { execFileSync('javac', ['-version'], { stdio: 'ignore' }); } catch { ready = false; }
const dir = mkdtempSync(join(tmpdir(), 'equinox-proxy-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
if (ready) {
  const src = 'android/java/io/github/equinoxnostr';
  execFileSync('javac', ['-encoding', 'UTF-8', '-d', join(dir, 'classes'), join(root, src, 'CastTransport.java'),
    join(root, src, 'CastProxy.java'), join(root, 'test/java/ProxyHarness.java')], { stdio: 'pipe' });
}
const java = (...args) => new Promise((resolve, reject) => {
  execFile('java', ['-cp', join(dir, 'classes'), 'io.github.equinoxnostr.ProxyHarness', ...args], { maxBuffer: 1 << 20 },
    (error, stdout) => (error ? reject(error) : resolve(stdout.trim())));
});

const movie = Buffer.from(Array.from({ length: 1000 }, (_, i) => (i * 7) % 251));
const seen = [];
const origin = createServer((req, res) => {
  seen.push({ url: req.url, agent: req.headers['user-agent'], range: req.headers.range, encoding: req.headers['accept-encoding'] });
  const path = req.url.split('?')[0];
  const send = (body, type = 'application/octet-stream') => {
    res.setHeader('accept-ranges', 'bytes');
    res.setHeader('content-type', type);
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (!range) { res.setHeader('content-length', body.length); res.end(body); return; }
    const from = range[1] === '' ? 0 : Number(range[1]);
    const to = range[2] === '' ? body.length - 1 : Math.min(Number(range[2]), body.length - 1);
    if (from >= body.length) { res.statusCode = 416; res.setHeader('content-range', `bytes */${body.length}`); res.end(); return; }
    res.statusCode = 206;
    res.setHeader('content-range', `bytes ${from}-${to}/${body.length}`);
    res.end(body.subarray(from, to + 1));
  };
  if (path === '/movie.mp4') send(movie);
  else if (path === '/cut.mp4') {
    // Uma fonte que derruba a conexão no meio do arquivo (só o começo é cortado; os pedaços seguintes vêm inteiros).
    const range = /^bytes=(\d+)-/.exec(req.headers.range || '');
    if (range && Number(range[1]) > 0) send(movie);
    else {
      res.setHeader('accept-ranges', 'bytes'); res.setHeader('content-length', movie.length);
      res.write(movie.subarray(0, 300));
      setTimeout(() => res.socket.destroy(), 30);
    }
  }
  else if (path === '/page') send(Buffer.from('<html></html>'), 'text/html; charset=utf-8');
  else if (path === '/gone.mp4') { res.statusCode = 404; res.end('x'); }
  else if (path === '/live/master.m3u8') {
    send(Buffer.from(['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x01', '#EXT-X-TARGETDURATION:4',
      '#EXTINF:4,', 'seg1.ts', '#EXTINF:4,', '../seg2.ts?x=1', '#EXTINF:4,', `http://127.0.0.1:${origin.address().port}/live/seg3.ts`, '#EXT-X-ENDLIST', ''].join('\n')),
    'application/vnd.apple.mpegurl');
  } else if (/\/seg\d\.ts$/.test(path)) send(Buffer.from(`segmento ${path}`));
  else if (path === '/live/key.bin') send(Buffer.alloc(16, 7));
  else { res.statusCode = 404; res.end(); }
});
test.before(async () => { await new Promise((r) => origin.listen(0, '127.0.0.1', r)); });
test.after(() => origin.close());
const base = () => `http://127.0.0.1:${origin.address().port}`;

/** Sobe o servidor de entrega para um vídeo; devolve o endereço e uma forma de encerrar. */
async function serve(path, mime, ...extra) {
  const child = spawn('java', ['-cp', join(dir, 'classes'), 'io.github.equinoxnostr.ProxyHarness', 'serve', `${base()}${path}`, mime, ...extra], { stdio: ['pipe', 'pipe', 'inherit'] });
  const line = await new Promise((resolve) => {
    let text = '';
    child.stdout.on('data', (c) => { text += c; if (text.includes('\n')) resolve(text.trim()); });
    child.on('exit', () => resolve(text.trim()));
  });
  return { line, stop: () => child.stdin.end() };
}

/** Pedido HTTP cru, como uma TV: devolve status, cabeçalhos e corpo. */
const ask = (url, { method = 'GET', headers = {} } = {}) => new Promise((resolve, reject) => {
  const req = request(url, { method, headers }, (res) => {
    const parts = [];
    res.on('data', (c) => parts.push(c));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
  });
  req.on('error', reject);
  req.end();
});

test('entrega: o vídeo inteiro, com CORS, o tipo declarado e o que a fonte exigiu (UA, sem compressão)', { skip: !ready }, async () => {
  const proxy = await serve('/movie.mp4', 'video/mp4');
  try {
    assert.match(proxy.line, /^http:\/\/127\.0\.0\.1:\d+\/v\/[0-9a-f]{32}\.mp4$/);
    const reply = await ask(proxy.line);
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.body, movie);
    assert.equal(reply.headers['content-type'], 'video/mp4', 'a fonte disse octet-stream: vale o tipo declarado');
    assert.equal(reply.headers['content-length'], '1000');
    assert.equal(reply.headers['accept-ranges'], 'bytes');
    assert.equal(reply.headers['access-control-allow-origin'], '*');
    assert.match(reply.headers['access-control-expose-headers'], /Content-Range/);
    assert.match(reply.headers['contentfeatures.dlna.org'], /DLNA\.ORG_OP=01/);
    assert.equal(reply.headers['transfermode.dlna.org'], 'Streaming');
    const upstream = seen.filter((s) => s.url === '/movie.mp4').at(-1);
    assert.equal(upstream.agent, 'TestAgent/1');
    assert.equal(upstream.encoding, 'identity');
  } finally { proxy.stop(); }
});

test('entrega: pedaços (Range), fora do arquivo, HEAD e OPTIONS', { skip: !ready }, async () => {
  const proxy = await serve('/movie.mp4', 'video/mp4');
  try {
    const part = await ask(proxy.line, { headers: { range: 'bytes=100-199' } });
    assert.equal(part.status, 206);
    assert.equal(part.headers['content-range'], 'bytes 100-199/1000');
    assert.deepEqual(part.body, movie.subarray(100, 200));
    const tail = await ask(proxy.line, { headers: { range: 'bytes=900-' } });
    assert.equal(tail.status, 206);
    assert.deepEqual(tail.body, movie.subarray(900));
    assert.equal((await ask(proxy.line, { headers: { range: 'bytes=5000-' } })).status, 416);
    // Intervalos múltiplos ou estranhos não são repassados: a TV recebe o arquivo todo.
    const odd = await ask(proxy.line, { headers: { range: 'bytes=0-1,5-6' } });
    assert.equal(odd.status, 200); assert.equal(odd.body.length, 1000);

    const head = await ask(proxy.line, { method: 'HEAD' });
    assert.equal(head.status, 200); assert.equal(head.headers['content-length'], '1000'); assert.equal(head.body.length, 0);
    assert.equal(head.headers['accept-ranges'], 'bytes');
    const options = await ask(proxy.line, { method: 'OPTIONS', headers: { origin: 'https://www.gstatic.com', 'access-control-request-headers': 'range' } });
    assert.equal(options.status, 204);
    assert.match(options.headers['access-control-allow-headers'], /Range/);
    assert.equal(options.headers['access-control-allow-origin'], '*');
  } finally { proxy.stop(); }
});

test('entrega: só quem sabe o código, só os métodos de leitura', { skip: !ready }, async () => {
  const proxy = await serve('/movie.mp4', 'video/mp4');
  try {
    const origin = new URL(proxy.line).origin;
    assert.equal((await ask(`${origin}/v/${'0'.repeat(32)}.mp4`)).status, 404);
    assert.equal((await ask(`${origin}/movie.mp4`)).status, 404);
    assert.equal((await ask(`${origin}/s/${'0'.repeat(32)}/1.ts`)).status, 404);
    assert.equal((await ask(`${origin}/`)).status, 404);
    assert.equal((await ask(proxy.line, { method: 'POST' })).status, 405);
    assert.equal((await ask(proxy.line, { method: 'DELETE' })).status, 405);
    assert.equal((await ask(`${proxy.line}?x=1`)).body.length, 1000, 'a TV pode acrescentar uma consulta');
  } finally { proxy.stop(); }
});

test('entrega: só atende a rede local (um cliente de fora é cortado sem resposta)', { skip: !ready }, async () => {
  const proxy = await serve('/movie.mp4', 'video/mp4', 'strict');
  try { await assert.rejects(ask(proxy.line), /socket hang up|ECONNRESET/); } finally { proxy.stop(); }
});

test('entrega: fonte que não serve vídeo falha já na preparação, com o motivo', { skip: !ready }, async () => {
  for (const [path, reason] of [['/page', 'source:page'], ['/gone.mp4', 'source:404']]) {
    const proxy = await serve(path, 'video/mp4');
    assert.equal(proxy.line, `erro ${reason}`);
    proxy.stop();
  }
});

test('HLS: a lista é reescrita e cada trecho, chave e sublista passam pelo celular', { skip: !ready }, async () => {
  const proxy = await serve('/live/master.m3u8', 'application/x-mpegURL');
  try {
    assert.match(proxy.line, /\/v\/[0-9a-f]{32}\.m3u8$/);
    const list = await ask(proxy.line);
    assert.equal(list.status, 200);
    assert.equal(list.headers['content-type'], 'application/vnd.apple.mpegurl');
    const text = list.body.toString();
    assert.ok(!text.includes('127.0.0.1:' + origin.address().port), `nenhum endereço da fonte sobra para a TV: ${text}`);
    const proxied = text.match(/http:\/\/127\.0\.0\.1:\d+\/s\/[0-9a-f]{32}\/\d+(\.[a-z]+)?/g);
    assert.equal(proxied.length, 4, text); // chave, três trechos
    assert.ok(text.includes('IV=0x01') && text.includes('#EXT-X-ENDLIST'), 'o resto da lista fica como estava');
    assert.match(text, /URI="http:\/\/127\.0\.0\.1:\d+\/s\/[0-9a-f]{32}\/1\.bin"/);
    const bodies = [];
    for (const url of proxied) { const part = await ask(url); assert.equal(part.status, 200, url); bodies.push(part.body.toString()); }
    assert.equal(bodies.filter((b) => b.startsWith('segmento ')).length, 3);
    assert.deepEqual(seen.filter((s) => /seg2/.test(s.url)).at(-1).url, '/seg2.ts?x=1', 'o caminho relativo é resolvido contra a lista');
    assert.equal((await ask(list.body.toString().match(/\/s\/[0-9a-f]{32}\/\d+/)[0].replace(/^/, new URL(proxy.line).origin))).status, 200);
    assert.equal((await ask(`${new URL(proxy.line).origin}/s/${proxied[0].split('/s/')[1].split('/')[0]}/999.ts`)).status, 404, 'só o que a lista citou');
  } finally { proxy.stop(); }
});

test('segurança: a fonte só pode ser https e nunca um endereço da rede local ou do próprio aparelho', { skip: !ready }, async () => {
  const blocked = ['10.0.0.1', '192.168.1.5', '172.16.9.9', '127.0.0.1', '169.254.1.1', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:192.168.0.1'];
  const open = ['8.8.8.8', '1.1.1.1', '2606:4700::1111', '203.0.113.9'];
  assert.deepEqual((await java('public', ...blocked)).split('\n'), blocked.map(() => 'bloqueado'));
  assert.deepEqual((await java('public', ...open)).split('\n'), open.map(() => 'publico'));
  assert.equal(await java('guard', 'http://exemplo.org/f.mp4'), 'source:scheme');
  assert.equal(await java('guard', 'https://usuario@exemplo.org/f.mp4'), 'source:scheme');
  assert.equal(await java('guard', 'https://127.0.0.1/f.mp4'), 'source:private');
  assert.equal(await java('guard', 'https://[::1]/f.mp4'), 'source:private');
  assert.equal(await java('guard', 'https://192.168.0.1:8080/f.mp4'), 'source:private');
  assert.equal(await java('guard', 'https://localhost/f.mp4'), 'source:private');
  assert.equal(await java('guard', 'https://8.8.8.8/f.mp4'), 'ok');
});

test('entrega: a fonte corta a conexão no meio e o celular retoma do mesmo byte, sem a TV perceber', { skip: !ready }, async () => {
  const proxy = await serve('/cut.mp4', 'video/mp4');
  try {
    const reply = await ask(proxy.line);
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.body, movie);
    assert.ok(seen.some((s) => s.url === '/cut.mp4' && s.range === 'bytes=300-999'), 'pediu só o que faltava');
  } finally { proxy.stop(); }
});
