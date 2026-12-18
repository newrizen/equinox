import test from 'node:test';
import assert from 'node:assert/strict';
import { APP_ID, NS, CastSession, DlnaSession, guessMime } from '../src/core/cast.js';

test('guessMime usa o tipo declarado ou a extensão', () => {
  assert.equal(guessMime('https://x.org/a.webm'), 'video/webm');
  assert.equal(guessMime('https://x.org/a/index.m3u8?x=1'), 'application/x-mpegURL');
  assert.equal(guessMime('https://x.org/a', 'video/x-matroska'), 'video/x-matroska');
  assert.equal(guessMime('https://x.org/a', 'texto <script>'), 'video/mp4');
  assert.equal(guessMime('não é url'), 'video/mp4');
});

/** Um Chromecast de mentira: responde como o receptor padrão responderia. */
function fakeChromecast({ failLaunch = false, failLoad = false, silent = false, app = null, bare = false } = {}) {
  const log = [];
  const device = { log, handlers: null, link: null, app: app || { appId: APP_ID, transportId: 'tr-1', sessionId: 'se-1' } };
  const reply = (namespace, body) => queueMicrotask(() => device.handlers.onMessage({ source: 'receiver-0', namespace, payload: JSON.stringify(body) }));
  device.transport = {
    async open(host, port, handlers) {
      device.handlers = handlers; device.host = host; device.port = port;
      device.link = {
        send(destination, namespace, body) {
          log.push({ destination, namespace, body });
          if (silent) return;
          if (body.type === 'LAUNCH') {
            if (failLaunch) reply(NS.receiver, { type: 'LAUNCH_ERROR', requestId: body.requestId });
            else if (!device.noLaunchReply) reply(NS.receiver, { type: 'RECEIVER_STATUS', requestId: body.requestId, status: { applications: [device.app] } });
          } else if (body.type === 'LOAD') {
            if (failLoad) reply(NS.media, { type: 'LOAD_FAILED', requestId: body.requestId });
            else if (bare) reply(NS.media, { type: 'MEDIA_STATUS', requestId: body.requestId, status: [{ mediaSessionId: 7, playerState: 'PLAYING', currentTime: body.currentTime }] });
            else reply(NS.media, { type: 'MEDIA_STATUS', requestId: body.requestId, status: [{ mediaSessionId: 7, playerState: 'PLAYING', currentTime: body.currentTime, media: { duration: 120 } }] });
          }
        },
        close() { device.closed = true; },
      };
      return device.link;
    },
  };
  return device;
}

const target = { host: '192.168.0.9', port: 8009, url: 'https://exemplo.org/f.mp4', mime: 'video/mp4', title: 'Filme', at: 30 };

test('Chromecast: conecta, abre o receptor padrão e carrega o vídeo', async () => {
  const tv = fakeChromecast();
  const session = new CastSession(tv.transport, { timeout: 500, poll: 3600000 });
  const seen = [];
  session.onStatus = (s) => seen.push(s);
  await session.start(target);
  assert.deepEqual(tv.log.map((m) => [m.destination, m.namespace, m.body.type]), [
    ['receiver-0', NS.connection, 'CONNECT'],
    ['receiver-0', NS.receiver, 'LAUNCH'],
    ['tr-1', NS.connection, 'CONNECT'],
    ['tr-1', NS.media, 'LOAD'],
  ]);
  const load = tv.log[3].body;
  assert.equal(tv.log[1].body.appId, 'CC1AD845');
  assert.deepEqual(load.media, { contentId: target.url, contentType: 'video/mp4', streamType: 'BUFFERED', metadata: { metadataType: 0, title: 'Filme' } });
  assert.equal(load.autoplay, true); assert.equal(load.currentTime, 30); assert.equal(load.sessionId, 'se-1');
  assert.equal(new Set(tv.log.map((m) => m.body.requestId).filter(Boolean)).size, 2);
  assert.equal(session.state, 'playing'); assert.equal(session.duration, 120);
  assert.equal(seen.at(-1).state, 'playing');

  session.pause(); session.play(); session.seek(61);
  const controls = tv.log.slice(4).map((m) => m.body);
  assert.deepEqual(controls.map((c) => c.type), ['PAUSE', 'PLAY', 'SEEK']);
  assert.ok(controls.every((c) => c.mediaSessionId === 7));
  assert.equal(controls[2].currentTime, 61);

  let closed = null;
  session.onClose = (reason) => { closed = reason; };
  session.stop();
  assert.equal(tv.log.at(-1).body.type, 'STOP'); assert.equal(tv.log.at(-1).body.sessionId, 'se-1');
  assert.equal(closed, 'stopped'); assert.equal(tv.closed, true);
});

test('Chromecast: atualizações da TV mudam o estado, e o fim do vídeo é percebido', async () => {
  const tv = fakeChromecast();
  const session = new CastSession(tv.transport, { timeout: 500, poll: 3600000 });
  await session.start(target);
  const push = (entry) => tv.handlers.onMessage({ source: 'tr-1', namespace: NS.media, payload: JSON.stringify({ type: 'MEDIA_STATUS', requestId: 0, status: [{ mediaSessionId: 7, ...entry }] }) });
  push({ playerState: 'PAUSED', currentTime: 44 });
  assert.equal(session.state, 'paused'); assert.equal(session.position(), 44);
  push({ playerState: 'IDLE', idleReason: 'FINISHED' });
  assert.equal(session.state, 'ended');
  session.stop();
});

test('Chromecast: recusas, silêncio, mensagens inválidas e queda da conexão', async () => {
  await assert.rejects(new CastSession(fakeChromecast({ failLaunch: true }).transport, { timeout: 200 }).start(target), /launch/);
  await assert.rejects(new CastSession(fakeChromecast({ failLoad: true }).transport, { timeout: 200 }).start(target), /load/);
  await assert.rejects(new CastSession(fakeChromecast({ silent: true }).transport, { timeout: 50 }).start(target), /timeout/);

  const tv = fakeChromecast();
  const session = new CastSession(tv.transport, { timeout: 500, poll: 3600000 });
  await session.start(target);
  tv.handlers.onMessage({ source: 'x', namespace: NS.media, payload: 'não é json' });
  tv.handlers.onMessage({ source: 'x', namespace: NS.media, payload: 'null' });
  let closed = null;
  session.onClose = (reason) => { closed = reason; };
  // Outra pessoa assumiu a TV: o nosso receptor sumiu da lista.
  tv.handlers.onMessage({ source: 'receiver-0', namespace: NS.receiver, payload: JSON.stringify({ type: 'RECEIVER_STATUS', status: { applications: [] } }) });
  assert.equal(closed, 'stopped');
  session.pause(); // depois de encerrada, não envia nada
  assert.ok(!tv.log.some((m) => m.body.type === 'PAUSE'));
});

test('Chromecast: a conexão cair durante a espera encerra com o motivo', async () => {
  const tv = fakeChromecast({ silent: true });
  const session = new CastSession(tv.transport, { timeout: 2000 });
  const started = session.start(target);
  await new Promise((r) => setTimeout(r, 10));
  tv.handlers.onClose('network');
  await assert.rejects(started, /network/);
});

test('DLNA: para o que tocava, carrega, toca e controla; o estado é o que foi pedido', async () => {
  const calls = [];
  const session = new DlnaSession(async (action, params) => { calls.push([action, params]); return { ok: true }; }, { poll: 3600000 });
  await session.start({ url: 'https://exemplo.org/f.webm', title: 'Filme', at: 0 });
  assert.deepEqual(calls, [['stop', {}], ['load', { uri: 'https://exemplo.org/f.webm', mime: 'video/webm', title: 'Filme' }], ['play', {}]]);
  assert.equal(session.state, 'playing');
  session.pause(); await new Promise((r) => setTimeout(r, 5));
  assert.equal(session.state, 'paused');
  session.seek(90); session.stop();
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(calls.slice(3).map((c) => c[0]), ['pause', 'seek', 'stop']);
  assert.equal(calls[4][1].seconds, 90);
});

test('DLNA: recusa do aparelho vira erro, com o código UPnP', async () => {
  await assert.rejects(new DlnaSession(async () => ({ ok: false, status: 500 })).start({ url: 'https://exemplo.org/f.mp4', title: 'x' }), /500/);
  await assert.rejects(new DlnaSession(async (a) => (a === 'load' ? { ok: false, status: 500, code: 714 } : { ok: true })).start({ url: 'https://exemplo.org/f.mp4', title: 'x' }), /upnp 714/);
});

test('DLNA: erro 701 ao carregar para, espera e tenta uma vez mais', async () => {
  const calls = [];
  let loads = 0;
  const session = new DlnaSession(async (action) => {
    calls.push(action);
    if (action === 'load' && ++loads === 1) return { ok: false, status: 500, code: 701 };
    return { ok: true };
  }, { poll: 3600000 });
  await session.start({ url: 'http://192.168.0.5:4000/v/a.mp4', title: 'x' });
  assert.deepEqual(calls, ['stop', 'load', 'stop', 'load', 'play']);
  session.stop();
});

/** Uma TV que responde "info" como um aparelho UPnP: o estado e o relógio são dela. */
function pollingTv() {
  const tv = { state: 'PLAYING', time: 10, duration: 100, down: false };
  const session = new DlnaSession(async (action) => {
    if (action !== 'info') return { ok: true };
    if (tv.down) throw new Error('rede');
    return { ok: true, state: tv.state, time: tv.time, duration: tv.duration };
  }, { poll: 5 });
  return { tv, session };
}
const later = (ms = 30) => new Promise((r) => setTimeout(r, ms));

test('DLNA: o relógio, o estado e a duração vêm da TV', async () => {
  const { tv, session } = pollingTv();
  const seen = [];
  session.onStatus = (s) => seen.push(s);
  await session.start({ url: 'https://exemplo.org/f.mp4', title: 'x' });
  await later();
  assert.equal(session.duration, 100);
  assert.ok(Math.abs(session.position() - 10) < 1);
  tv.state = 'PAUSED_PLAYBACK'; tv.time = 42;
  await later();
  assert.equal(session.state, 'paused');
  assert.ok(Math.abs(session.position() - 42) < 0.5);
  session.stop();
});

test('DLNA: parar na TV (ou o fim do vídeo) encerra a transmissão, com o motivo certo', async () => {
  for (const [time, reason] of [[40, 'stopped'], [99, 'ended']]) {
    const { tv, session } = pollingTv();
    let closed = null;
    session.onClose = (r) => { closed = r; };
    await session.start({ url: 'https://exemplo.org/f.mp4', title: 'x' });
    tv.time = time;
    await later();
    tv.state = 'STOPPED'; tv.time = 0; // muitas TVs zeram o relógio ao parar
    await later();
    assert.equal(closed, reason);
    assert.equal(Boolean(session.tvStopped), reason === 'stopped', 'só a parada antes do fim pede aviso na tela');
    assert.ok(session.position() >= time - 1, 'a posição guardada é a última vista, não zero');
  }
});

test('DLNA: uma TV que sempre respondeu e calou encerra; uma que nunca respondeu segue pela estimativa', async () => {
  const { tv, session } = pollingTv();
  let closed = null;
  session.onClose = (r) => { closed = r; };
  await session.start({ url: 'https://exemplo.org/f.mp4', title: 'x' });
  await later();
  tv.down = true;
  await later(80);
  assert.equal(closed, 'timeout');

  let silent = null;
  const mute = new DlnaSession(async (action) => { if (action === 'info') throw new Error('sem suporte'); return { ok: true }; }, { poll: 5 });
  mute.onClose = (r) => { silent = r; };
  await mute.start({ url: 'https://exemplo.org/f.mp4', title: 'x' });
  await later(80);
  assert.equal(silent, null);
  assert.equal(mute.state, 'playing');
  mute.stop();
});

test('Chromecast: o motivo da recusa acompanha o erro (para entender uma TV que não funciona)', async () => {
  const tv = fakeChromecast({ failLoad: true });
  const original = tv.transport.open;
  tv.transport.open = async (host, port, handlers) => {
    const link = await original(host, port, handlers);
    const send = link.send;
    link.send = (destination, namespace, body) => {
      if (body.type === 'LOAD') { tv.log.push({ destination, namespace, body }); queueMicrotask(() => handlers.onMessage({ source: 'x', namespace: NS.media, payload: JSON.stringify({ type: 'LOAD_FAILED', reason: 'INVALID_COMMAND', detailedErrorCode: 100 }) })); return; }
      send(destination, namespace, body);
    };
    return link;
  };
  await assert.rejects(new CastSession(tv.transport, { timeout: 200 }).start(target), /load:LOAD_FAILED:INVALID_COMMAND/);
});

test('Chromecast: receptor que não é do Google (caixa Android) serve com o aplicativo que ele abriu', async () => {
  // Abre o próprio player, com outro appId: depois do prazo do receptor padrão, vale o que a TV disse estar aberto.
  const box = fakeChromecast({ app: { appId: 'ABC12345', transportId: 'caixa-1', sessionId: 'sess-9' } });
  box.noLaunchReply = true;
  const original = box.transport.open;
  box.transport.open = async (host, port, handlers) => {
    const link = await original(host, port, handlers);
    // A caixa só informa o estado (com o app dela) logo depois de ser conectada, sem responder ao LAUNCH.
    queueMicrotask(() => handlers.onMessage({ source: 'receiver-0', namespace: NS.receiver, payload: JSON.stringify({ type: 'RECEIVER_STATUS', status: { applications: [box.app] } }) }));
    return link;
  };
  const session = new CastSession(box.transport, { timeout: 60, poll: 3600000 });
  await session.start(target);
  assert.equal(box.log.find((m) => m.body.type === 'LOAD').destination, 'caixa-1');
  assert.equal(session.state, 'playing');
  session.stop();
});

test('Chromecast: a tela de descanso do Chromecast não é tomada pelo player', async () => {
  const tv = fakeChromecast({ app: { appId: 'E8C28D3C', transportId: 'descanso', sessionId: 'x' } });
  await assert.rejects(new CastSession(tv.transport, { timeout: 60 }).start(target), /timeout/);
  assert.ok(!tv.log.some((m) => m.body.type === 'LOAD'), 'nada é carregado na tela de descanso');
});

test('Chromecast: um status sem `media` já conta como vídeo carregado; um receptor parado recebe o PLAY', async () => {
  const tv = fakeChromecast({ bare: true });
  const session = new CastSession(tv.transport, { timeout: 200, poll: 3600000 });
  await session.start(target);
  assert.equal(session.state, 'playing');
  session.stop();
});

test('volume: DLNA manda volume/mudo e diz se a TV deixou; Chromecast ajusta pelo nível do receptor', async () => {
  const calls = [];
  const dlna = new DlnaSession(async (action, params) => { calls.push([action, params]); return { ok: action !== 'mute' }; });
  assert.equal(await dlna.volume(5), true);
  assert.equal(await dlna.mute(), false, 'TV que recusa devolve falso (a tela avisa)');
  assert.deepEqual(calls, [['volume', { seconds: 5 }], ['mute', {}]]);
  // O mudo vem da resposta da TV: ligar, perguntar e desligar ao subir o volume.
  const states = [];
  const tvSide = new DlnaSession(async (action) => ({ ok: true, state: { mute: 'muted', 'mute-state': 'unmuted', volume: 'unmuted' }[action] }));
  await tvSide.mute(); states.push(tvSide.muted);
  await tvSide.readMute(); states.push(tvSide.muted);
  await tvSide.mute(); await tvSide.volume(5); states.push(tvSide.muted);
  assert.deepEqual(states, [true, false, false]);

  const tv = fakeChromecast();
  const cast = new CastSession(tv.transport);
  await cast.start({ host: '10.0.0.9', port: 8009, url: 'http://10.0.0.2/v.mp4', mime: 'video/mp4', title: 'x' });
  tv.log.length = 0;
  cast.lastReceiver = { status: { volume: { level: 0.5, muted: true } } };
  cast.volume(-10);
  cast.mute();
  const sent = tv.log.filter((m) => m.body.type === 'SET_VOLUME').map((m) => [m.destination, m.namespace, m.body.volume]);
  assert.deepEqual(sent[0], ['receiver-0', NS.receiver, { level: 0.4, muted: false }]);
  assert.deepEqual(sent[1], ['receiver-0', NS.receiver, { muted: true }]);
  assert.equal(cast.muted, true, 'o mudo do Chromecast vem do último estado do receptor');
  cast.mute();
  assert.equal(cast.muted, false);
  cast.stop();
});
