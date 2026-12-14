import test from 'node:test';
import assert from 'node:assert/strict';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import {
  newCode, normalizeCode, formatCode, codeTag, CODE_ALPHABET,
  RemoteReceiver, RemoteSession, pairWithCode, KIND_MESSAGE, KIND_BEACON,
} from '../src/core/remote.js';

/** Relays de mentira, na memória: eventos efêmeros só chegam a quem já estava ouvindo; os endereçáveis ficam guardados. */
function hub() {
  const subs = new Set();
  const stored = [];
  const matches = (filter, e) => (!filter.kinds || filter.kinds.includes(e.kind))
    && (!filter.authors || filter.authors.includes(e.pubkey))
    && Object.entries(filter).every(([k, v]) => !k.startsWith('#') || e.tags.some((tag) => tag[0] === k.slice(1) && v.includes(tag[1])));
  return {
    stored,
    bus() {
      return {
        async publish(event) {
          if (event.kind === KIND_BEACON) stored.push(event);
          for (const sub of [...subs]) if (matches(sub.filter, event)) queueMicrotask(() => sub.onEvent(event));
        },
        subscribe(filter, onEvent) { const sub = { filter, onEvent }; subs.add(sub); return () => subs.delete(sub); },
        async query(filter) { return stored.filter((e) => matches(filter, e)); },
      };
    },
  };
}
// Os relógios internos não seguram o processo; o teste os espera.
const keep = setInterval(() => {}, 1000);
test.after(() => clearInterval(keep));
const tick = (ms = 5) => new Promise((resolve) => { setTimeout(resolve, ms); });

function tvWith(relays, extra = {}) {
  const commands = [];
  const paired = [];
  const secret = generateSecretKey();
  const receiver = new RemoteReceiver({
    bus: relays.bus(), secret, name: 'Sala', onCommand: (m, from) => commands.push({ m, from }), onPaired: (d) => paired.push(d), ...extra,
  });
  receiver.start();
  return { receiver, commands, paired, secret };
}

test('código: 8 caracteres do alfabeto sem ambiguidade, e a digitação é perdoada', () => {
  const code = newCode();
  assert.equal(code.length, 8);
  assert.ok([...code].every((c) => CODE_ALPHABET.includes(c)));
  assert.ok(!/[01ILO]/.test(CODE_ALPHABET));
  assert.equal(normalizeCode(` ${formatCode('ABCD2345').toLowerCase()} `), 'ABCD2345');
  assert.equal(normalizeCode('ABCD234'), '');
  assert.equal(normalizeCode('ABCD234O'), '');
  assert.equal(new Set(Array.from({ length: 50 }, () => newCode())).size, 50);
  assert.notEqual(codeTag('ABCD2345'), 'ABCD2345');
});

test('pareamento: o código certo vale uma vez só e a TV passa a confiar no celular', async () => {
  const relays = hub();
  const tv = tvWith(relays);
  const code = tv.receiver.code;
  const phone = generateSecretKey();
  const found = await pairWithCode({ bus: relays.bus(), secret: phone, code: formatCode(code).toLowerCase(), name: 'Pixel' });
  assert.equal(found.pubkey, tv.receiver.pub);
  assert.equal(found.name, 'Sala');
  assert.deepEqual(tv.paired, [{ pub: getPublicKey(phone), name: 'Pixel' }]);
  assert.notEqual(tv.receiver.code, code, 'o código muda depois de usado');
  // O código antigo já não acha a TV nova... mas o sinal velho ainda existe nos relays: a TV recusa.
  await assert.rejects(pairWithCode({ bus: relays.bus(), secret: generateSecretKey(), code, name: 'Outro' }), /refused/);
  assert.equal(tv.receiver.devices().length, 1);
  tv.receiver.stop();
});

test('pareamento: código que não existe, ou errado, não pareia', async () => {
  const relays = hub();
  const tv = tvWith(relays);
  await assert.rejects(pairWithCode({ bus: relays.bus(), secret: generateSecretKey(), code: '22222222', name: 'X' }), /notfound/);
  await assert.rejects(pairWithCode({ bus: relays.bus(), secret: generateSecretKey(), code: 'curto', name: 'X' }), /code/);
  assert.equal(tv.receiver.devices().length, 0);
  tv.receiver.stop();
});

test('pareamento: errar o código várias vezes troca o código', async () => {
  const relays = hub();
  const tv = tvWith(relays);
  const first = tv.receiver.code;
  const bus = relays.bus();
  // Alguém que sabe a marca do código mas não o código: manda pareamentos com código errado.
  for (let i = 0; i < 5; i++) {
    // Reaproveita pairWithCode trocando o código dentro do pedido: usa um código válido na forma, mas errado.
    await pairWithCode({ bus: { ...bus, query: async () => [relays.stored.find((e) => e.kind === KIND_BEACON)] }, secret: generateSecretKey(), code: '33333333', name: 'X' }).catch(() => {});
  }
  assert.notEqual(tv.receiver.code, first);
  assert.equal(tv.receiver.devices().length, 0);
  tv.receiver.stop();
});

test('comandos: só de aparelhos pareados; o estado volta para quem comanda', async () => {
  const relays = hub();
  const tv = tvWith(relays);
  const phone = generateSecretKey();
  await pairWithCode({ bus: relays.bus(), secret: phone, code: tv.receiver.code, name: 'Pixel' });
  const stranger = generateSecretKey();
  const strange = new RemoteSession({ bus: relays.bus(), secret: stranger, tv: tv.receiver.pub, timeout: 80 });
  await assert.rejects(strange.start({ url: 'https://x.org/a.mp4', title: 'Intruso' }), /timeout/);
  await tick();
  assert.equal(tv.commands.length, 0, 'quem não está pareado é ignorado');

  const session = new RemoteSession({ bus: relays.bus(), secret: phone, tv: tv.receiver.pub, timeout: 500, silence: 150, watch: 20 });
  const started = session.start({ url: 'https://x.org/a.mp4', mime: 'video/mp4', title: 'Filme', at: 42.7 });
  await tick();
  assert.equal(tv.commands.length, 1);
  assert.deepEqual({ ...tv.commands[0].m }, { t: 'load', url: 'https://x.org/a.mp4', mime: 'video/mp4', title: 'Filme', at: 42 });
  tv.receiver.report({ state: 'playing', time: 42, duration: 3600, controllable: true });
  await started;
  assert.equal(session.state, 'playing');
  assert.equal(session.duration, 3600);
  assert.ok(session.position() >= 42);

  session.pause(); session.seek(100); session.play();
  await tick();
  assert.deepEqual(tv.commands.slice(1).map((c) => c.m.t), ['pause', 'seek', 'play']);
  assert.equal(tv.commands[2].m.at, 100);

  // Silêncio da TV (desligou, perdeu a rede): a sessão acaba sozinha.
  const closed = new Promise((resolve) => { session.onClose = resolve; });
  assert.equal(await closed, 'timeout');
  tv.receiver.stop();
});

test('sessão: o fim do vídeo, o "parar" da TV e o erro da TV encerram do jeito certo', async () => {
  const relays = hub();
  const tv = tvWith(relays);
  const phone = generateSecretKey();
  await pairWithCode({ bus: relays.bus(), secret: phone, code: tv.receiver.code, name: 'Pixel' });
  const run = async (finalState, expected) => {
    const session = new RemoteSession({ bus: relays.bus(), secret: phone, tv: tv.receiver.pub, timeout: 500, silence: 5000 });
    const started = session.start({ url: 'https://x.org/a.mp4' });
    await tick();
    tv.receiver.report({ state: 'playing', time: 1, controllable: true });
    await started;
    const closed = new Promise((resolve) => { session.onClose = resolve; });
    tv.receiver.report(finalState);
    assert.equal(await closed, expected);
  };
  await run({ state: 'ended', time: 3600 }, 'ended');
  await run({ state: 'idle' }, 'stopped');
  await run({ state: 'error', why: 'media' }, 'error');

  const bad = new RemoteSession({ bus: relays.bus(), secret: phone, tv: tv.receiver.pub, timeout: 500 });
  const failing = bad.start({ url: 'https://x.org/b.mp4' });
  await tick();
  tv.receiver.report({ state: 'error', why: 'format' });
  await assert.rejects(failing, /remote:tv-error:format/);

  const stopping = new RemoteSession({ bus: relays.bus(), secret: phone, tv: tv.receiver.pub, timeout: 500 });
  const going = stopping.start({ url: 'https://x.org/c.mp4' });
  await tick();
  tv.receiver.report({ state: 'playing', time: 0 });
  await going;
  let reason = null;
  stopping.onClose = (r) => { reason = r; };
  stopping.stop();
  await tick();
  assert.equal(reason, 'stopped');
  assert.ok(tv.commands.some((c) => c.m.t === 'stop'));
  tv.receiver.stop();
});

test('esquecer um celular tira a confiança dele', async () => {
  const relays = hub();
  const saved = [];
  const tv = tvWith(relays, { onTrusted: (list) => saved.push(list) });
  const phone = generateSecretKey();
  await pairWithCode({ bus: relays.bus(), secret: phone, code: tv.receiver.code, name: 'Pixel' });
  assert.equal(saved.at(-1).length, 1);
  tv.receiver.forget(getPublicKey(phone));
  assert.equal(saved.at(-1).length, 0);
  const session = new RemoteSession({ bus: relays.bus(), secret: phone, tv: tv.receiver.pub, timeout: 60 });
  await assert.rejects(session.start({ url: 'https://x.org/a.mp4' }), /timeout/);
  assert.equal(tv.commands.length, 0);
  tv.receiver.stop();
});

test('o receptor volta a confiar nos celulares guardados', async () => {
  const relays = hub();
  const phone = generateSecretKey();
  const tv = tvWith(relays, { trusted: [{ pub: getPublicKey(phone), name: 'Pixel' }] });
  const session = new RemoteSession({ bus: relays.bus(), secret: phone, tv: tv.receiver.pub, timeout: 300 });
  const started = session.start({ url: 'https://x.org/a.mp4' });
  await tick();
  assert.equal(tv.commands.length, 1);
  tv.receiver.report({ state: 'playing', time: 0 });
  await started;
  session.stop();
  tv.receiver.stop();
});
