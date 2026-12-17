// O transporte de TV do app (CastTransport.java) contra servidores locais: um "Chromecast" TLS com
// certificado próprio, um respondedor SSDP e um reprodutor DLNA. O formato dos bytes é conferido por
// uma segunda implementação, independente, escrita aqui.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createSocket } from 'node:dgram';
import { createServer as createTls } from 'node:tls';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
let ready = true;
try { execFileSync('javac', ['-version'], { stdio: 'ignore' }); execFileSync('openssl', ['version'], { stdio: 'ignore' }); } catch { ready = false; }
const dir = mkdtempSync(join(tmpdir(), 'equinox-cast-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
if (ready) {
  execFileSync('javac', ['-encoding', 'UTF-8', '-d', join(dir, 'classes'),
    join(root, 'android/java/io/github/equinoxnostr/CastTransport.java'), join(root, 'test/java/CastHarness.java')], { stdio: 'pipe' });
}
const java = (...args) => new Promise((resolve, reject) => {
  execFile('java', ['-cp', join(dir, 'classes'), 'io.github.equinoxnostr.CastHarness', ...args], { maxBuffer: 1 << 20 },
    (error, stdout) => (error ? reject(error) : resolve(stdout.trim())));
});
const b64 = (s) => Buffer.from(s).toString('base64');
const text = (b64) => Buffer.from(b64, 'base64').toString('utf8');

// ---- Protobuf do CastMessage, escrito de novo e à mão, só para o teste ----
const varint = (n) => { const out = []; while (n > 127) { out.push((n & 127) | 128); n >>>= 7; } out.push(n); return Buffer.from(out); };
const field = (n, s) => { const b = Buffer.from(s); return Buffer.concat([varint((n << 3) | 2), varint(b.length), b]); };
const frame = (source, destination, namespace, payload) => {
  const body = Buffer.concat([Buffer.from([0x08, 0x00]), field(2, source), field(3, destination), field(4, namespace), Buffer.from([0x28, 0x00]), field(6, payload)]);
  return Buffer.concat([Buffer.from([body.length >>> 24, body.length >>> 16, body.length >>> 8, body.length].map((x) => x & 255)), body]);
};
const parse = (buffer) => {
  const out = {}; let at = 0;
  while (at < buffer.length) {
    const tag = buffer[at++]; const f = tag >> 3;
    if ((tag & 7) === 0) { at++; continue; }
    let length = 0, shift = 0, b;
    do { b = buffer[at++]; length |= (b & 127) << shift; shift += 7; } while (b & 128);
    out[f] = buffer.subarray(at, at + length).toString(); at += length;
  }
  return { source: out[2], destination: out[3], namespace: out[4], payload: out[6] };
};

test('CastMessage: os bytes são os do protocolo, nos dois sentidos', { skip: !ready }, async () => {
  const payload = '{"type":"LOAD","title":"Ação ✓"}';
  const body = frame('sender-0', 'receiver-0', 'urn:x-cast:com.google.cast.media', payload).subarray(4);
  assert.equal(await java('encode', 'sender-0', 'receiver-0', 'urn:x-cast:com.google.cast.media', Buffer.from(payload).toString('base64')), body.toString('hex'));
  const decoded = (await java('decode', body.toString('hex'))).split(' ');
  assert.deepEqual([decoded[0], decoded[1], decoded[2], text(decoded[3])], ['sender-0', 'receiver-0', 'urn:x-cast:com.google.cast.media', payload]);
  assert.equal(await java('decode', '0a'), 'invalida');
  assert.equal(await java('decode', '1280'), 'invalida');
  assert.equal(await java('decode', ''), 'binario');
});

test('só endereços IP da rede local são aceitos', { skip: !ready }, async () => {
  const out = (await java('local', '192.168.1.20', '10.0.0.5', '172.16.4.1', '169.254.3.3', 'fe80::1', '8.8.8.8', '127.0.0.1', 'example.com', 'localhost', '192.168.1.1/x', '', '0.0.0.0')).split('\n');
  assert.deepEqual(out, ['ok', 'ok', 'ok', 'ok', 'ok', 'recusado', 'recusado', 'recusado', 'recusado', 'recusado', 'recusado', 'recusado']);
});

test('Chromecast: TLS com certificado próprio, quadros, PING respondido e fila de mensagens', { skip: !ready }, async () => {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'),
    '-days', '2', '-subj', '/CN=Chromecast-Teste'], { stdio: 'ignore' });
  const got = [];
  const server = createTls({ key: readFileSync(join(dir, 'k.pem')), cert: readFileSync(join(dir, 'c.pem')) }, (socket) => {
    let pending = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= 4 && pending.length >= 4 + pending.readUInt32BE(0)) {
        const size = pending.readUInt32BE(0);
        got.push(parse(pending.subarray(4, 4 + size)));
        pending = pending.subarray(4 + size);
      }
    });
    // PING do receptor (deve ser respondido sozinho), uma mensagem partida em dois pedaços e uma de lixo binário.
    socket.write(frame('receiver-0', 'sender-0', 'urn:x-cast:com.google.cast.tp.heartbeat', '{"type":"PING"}'));
    const status = frame('receiver-0', 'sender-0', 'urn:x-cast:com.google.cast.receiver', '{"type":"RECEIVER_STATUS","status":{}}');
    socket.write(status.subarray(0, 9));
    setTimeout(() => { socket.write(status.subarray(9)); }, 100);
    setTimeout(() => { const lixo = Buffer.alloc(8); lixo.writeUInt32BE(0x7fffffff, 0); socket.write(lixo); }, 400);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const out = (await java('link', String(server.address().port))).split('\n');
  server.close();
  assert.ok(got.some((m) => m.namespace === 'urn:x-cast:com.google.cast.tp.connection' && m.payload === '{"type":"CONNECT"}' && m.source === 'sender-0' && m.destination === 'receiver-0'), 'CONNECT');
  assert.ok(got.some((m) => m.namespace === 'urn:x-cast:com.google.cast.tp.heartbeat' && m.payload === '{"type":"PONG"}' && m.destination === 'receiver-0'), 'PONG');
  const [message, closed] = out;
  const [source, namespace, payload] = message.split(' ');
  assert.deepEqual([source, namespace, text(payload)], ['receiver-0', 'urn:x-cast:com.google.cast.receiver', '{"type":"RECEIVER_STATUS","status":{}}']);
  assert.equal(closed, 'closed network'); // quadro absurdo derruba a conexão em vez de alocar memória
  assert.equal(out.length, 2, 'o PING não vai para a interface');
});

test('DLNA: busca SSDP, descrição do aparelho e comandos SOAP', { skip: !ready }, async () => {
  const requests = [];
  const player = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, action: req.headers.soapaction, type: req.headers['content-type'], body });
      if (req.url === '/desc.xml') {
        res.setHeader('content-type', 'text/xml');
        res.end(`<?xml version="1.0"?><root xmlns="urn:schemas-upnp-org:device-1-0"><device><friendlyName>TV da Sala &amp; Cia</friendlyName><serviceList>
          <service><serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType><controlURL>/rc</controlURL></service>
          <service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType><controlURL>/avt/control</controlURL></service>
          </serviceList></device></root>`);
      } else if (req.url === '/evil.xml') {
        res.end('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]><root><friendlyName>&a;</friendlyName></root>');
      } else if (req.url === '/other.xml') {
        res.end('<root><friendlyName>Outro</friendlyName><service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType><controlURL>http://8.8.8.8/x</controlURL></service></root>');
      } else if (req.url === '/ctl/RenderingControl1' && /GetVolume/.test(req.headers.soapaction || '')) {
        res.end('<s:Envelope><s:Body><u:GetVolumeResponse><CurrentVolume>30</CurrentVolume></u:GetVolumeResponse></s:Body></s:Envelope>');
      } else if (req.url === '/ctl/RenderingControl1' && /GetMute/.test(req.headers.soapaction || '')) {
        res.end('<s:Envelope><s:Body><u:GetMuteResponse><CurrentMute>0</CurrentMute></u:GetMuteResponse></s:Body></s:Envelope>');
      } else if (req.url === '/avt/control' && /Seek/.test(req.headers.soapaction || '')) {
        res.statusCode = 500; res.end('<s:Fault/>');
      } else if (req.url === '/avt/control' && /GetPositionInfo/.test(req.headers.soapaction || '')) {
        res.end('<s:Envelope><s:Body><u:GetPositionInfoResponse><Track>1</Track><TrackDuration>1:30:05</TrackDuration><RelTime>0:01:02.500</RelTime></u:GetPositionInfoResponse></s:Body></s:Envelope>');
      } else if (req.url === '/avt/control' && /GetTransportInfo/.test(req.headers.soapaction || '')) {
        res.end('<s:Envelope><s:Body><u:GetTransportInfoResponse><CurrentTransportState>PAUSED_PLAYBACK</CurrentTransportState></u:GetTransportInfoResponse></s:Body></s:Envelope>');
      } else if (req.url === '/avt/control' && /#Stop/.test(req.headers.soapaction || '') && requests.some((r) => /#Pause/.test(r.action || ''))) {
        res.statusCode = 500; res.end('<s:Envelope><s:Body><s:Fault><detail><UPnPError><errorCode>701</errorCode></UPnPError></detail></s:Fault></s:Body></s:Envelope>');
      } else res.end('<ok/>');
    });
  });
  await new Promise((r) => player.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${player.address().port}`;

  const udp = createSocket('udp4');
  udp.on('message', (msg, remote) => {
    if (!/M-SEARCH/.test(msg.toString())) return;
    udp.send(`HTTP/1.1 200 OK\r\nCACHE-CONTROL: max-age=60\r\nLOCATION: ${base}/desc.xml\r\nST: urn:schemas-upnp-org:service:AVTransport:1\r\n\r\n`, remote.port, remote.address);
  });
  await new Promise((r) => udp.bind(0, '127.0.0.1', r));
  assert.equal(await java('ssdp', String(udp.address().port)), `TV da Sala & Cia ${base}/avt/control`);
  udp.close();

  assert.equal(await java('describe', `${base}/evil.xml`), 'sem-renderer');   // DOCTYPE recusado (XXE)
  assert.equal(await java('describe', `${base}/other.xml`), 'sem-renderer');   // controle em outro host
  assert.equal(await java('describe', `${base}/nada`), 'sem-renderer');

  const control = `${base}/avt/control`;
  const media = 'https://exemplo.org/f.mp4?a=1&b=<2>';
  assert.equal(await java('dlna', control, 'load', media, 'video/mp4', b64('Título "& <b>'), '0'), '200');
  const load = requests.at(-1);
  assert.equal(load.method, 'POST'); assert.equal(load.action, '"urn:schemas-upnp-org:service:AVTransport:1#SetAVTransportURI"');
  assert.match(load.type, /text\/xml/);
  assert.ok(load.body.includes('<CurrentURI>https://exemplo.org/f.mp4?a=1&amp;b=&lt;2&gt;</CurrentURI>'), load.body);
  assert.ok(load.body.includes('&lt;dc:title&gt;Título &amp;quot;&amp;amp; &amp;lt;b&amp;gt;&lt;/dc:title&gt;'), 'título escapado duas vezes (XML dentro de XML)');
  assert.ok(load.body.includes('protocolInfo=&quot;http-get:*:video/mp4:DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000&quot;'));
  assert.equal(await java('dlna', control, 'play', '-', '-', 'LQ==', '0'), '200');
  assert.ok(requests.at(-1).body.includes('<u:Play') && requests.at(-1).body.includes('<Speed>1</Speed>'));
  assert.equal(await java('dlna', control, 'seek', '-', '-', 'LQ==', '3725.9'), '500');
  assert.ok(requests.at(-1).body.includes('<Target>1:02:05</Target>') && requests.at(-1).body.includes('REL_TIME'));
  assert.equal(await java('dlna', control, 'pause', '-', '-', 'LQ==', '0'), '200');
  // O estado da TV: posição, duração e situação (o que o app pergunta a cada poucos segundos).
  assert.equal(await java('info', control), '62.5|5405.0|PAUSED_PLAYBACK');
  assert.equal(await java('clock', 'NOT_IMPLEMENTED'), '-1.0');
  // Falhas trazem o código UPnP (701 faz o app parar e tentar de novo).
  assert.equal(await java('fault', control, 'stop', '-', 'video/mp4'), '500 701');
  // O servidor de entrega do celular, em http na rede local, é aceito; http para qualquer outro lugar, não.
  assert.equal(await java('dlna', control, 'load', 'http://127.0.0.1:4000/v/abc.mp4', 'video/mp4', 'dA==', '0'), '200');
  assert.equal(await java('dlna', control, 'load', 'https://exemplo.org/f.m3u8', 'application/x-mpegURL', 'dA==', '0'), '200');
  assert.ok(requests.at(-1).body.includes('http-get:*:application/vnd.apple.mpegurl:'), 'HLS usa o tipo que as TVs conhecem');
  assert.match(await java('dlna', control, 'load', 'http://8.8.8.8/f.mp4', 'video/mp4', 'dA==', '0'), /^erro/);
  // A interface não escolhe o texto do pedido, nem manda mídia em http para fora da rede local.
  assert.match(await java('dlna', control, 'format', '-', '-', 'LQ==', '0'), /^erro/);
  assert.match(await java('dlna', control, 'load', 'http://x/f.mp4', 'video/mp4', 'dA==', '0'), /^erro/);
  assert.match(await java('dlna', control, 'load', 'https://x/f.mp4', 'video/mp4"><x', 'dA==', '0'), /^erro/);
  assert.match(await java('dlna', 'http://8.8.8.8/control', 'stop', '-', '-', 'LQ==', '0'), /^erro/);
  assert.match(await java('dlna', 'https://127.0.0.1/control', 'stop', '-', '-', 'LQ==', '0'), /^erro/);
  // Volume e mudo: o controle é o RenderingControl com o mesmo nome do AVTransport; sobe/desce a partir do nível atual.
  const tvControl = `${base}/ctl/AVTransport1`;
  assert.equal(await java('dlna', tvControl, 'volume', '-', '-', 'LQ==', '5'), '200');
  const sets = requests.filter((r) => r.url === '/ctl/RenderingControl1' && /Set/.test(r.action || ''));
  assert.ok(sets[0].body.includes('<DesiredVolume>35</DesiredVolume>') && sets[0].body.includes('<Channel>Master</Channel>'), sets[0].body);
  assert.ok(sets[1].body.includes('<DesiredMute>0</DesiredMute>'), 'subir o volume tira do mudo');
  assert.equal(await java('dlna', tvControl, 'volume', '-', '-', 'LQ==', '-40'), '200');
  assert.ok(requests.filter((r) => /SetVolume/.test(r.action || '')).at(-1).body.includes('<DesiredVolume>0</DesiredVolume>'), 'não passa de zero');
  assert.equal(await java('dlna', tvControl, 'mute', '-', '-', 'LQ==', '0'), '200');
  assert.ok(requests.filter((r) => /SetMute/.test(r.action || '')).at(-1).body.includes('<DesiredMute>1</DesiredMute>'));
  assert.match(await java('dlna', control, 'mute', '-', '-', 'LQ==', '0'), /^erro/); // sem como achar o controle de volume
  player.close();
});
