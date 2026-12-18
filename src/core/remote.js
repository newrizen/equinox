// Receptor de TV pareado por código, pelos relays Nostr. Módulo sem DOM (coberto por test/remote.test.mjs).
//
// A TV (ou caixa) com o Equinox em modo receptor mostra um código. Quem digita o código no celular acha a TV e vira
// um aparelho de confiança dela. Depois disso o celular só manda o LINK do vídeo e os comandos (tocar, pausar,
// avançar, parar); a TV abre o link com o player do próprio app. A TV devolve o estado a cada 2 s.
//
// Tudo viaja em eventos efêmeros (kind 21777) cifrados com NIP-44 entre as chaves dos dois aparelhos. Os relays só
// veem quem fala com quem. A chave de cada aparelho é própria do Equinox: não é a conta Nostr da pessoa.
import { finalizeEvent, getPublicKey } from 'nostr-tools/pure';
import * as nip44 from 'nostr-tools/nip44';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

export const KIND_MESSAGE = 21777; // efêmero: os relays repassam e não guardam
export const KIND_BEACON = 30777; // endereçável: "a TV desta chave está esperando este código"
export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // sem 0, 1, I, L e O, que se confundem na tela
export const CODE_LENGTH = 8;
export const CODE_LIFETIME = 10 * 60 * 1000;
export const STATE_EVERY = 2000;

const textBytes = (text) => new TextEncoder().encode(text);
const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Código novo: 8 caracteres de um alfabeto de 31 (cerca de 40 bits). */
export function newCode(random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  let code = '';
  // Descarta valores que enviesariam a escolha (31 não divide 256).
  while (code.length < CODE_LENGTH) {
    for (const byte of random(16)) {
      if (byte < 248 && code.length < CODE_LENGTH) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
    }
  }
  return code;
}

/** O que a pessoa digitou, sem espaços, hífens nem diferença de maiúsculas. Vazio se não for um código. */
export function normalizeCode(text) {
  const clean = String(text || '').toUpperCase().replace(/[\s-]/g, '');
  return clean.length === CODE_LENGTH && [...clean].every((ch) => CODE_ALPHABET.includes(ch)) ? clean : '';
}

export const formatCode = (code) => `${code.slice(0, 4)}-${code.slice(4)}`;

/** Marca pública do código: os relays veem isto, nunca o código. */
export const codeTag = (code) => bytesToHex(sha256(textBytes(`equinox-tv:${code}`)));

/**
 * Liga o protocolo aos relays. `bus` é o que o resto do módulo usa, o que permite testar sem rede:
 * publish(event), subscribe(filter, onEvent) -> função que fecha, query(filter, ms) -> eventos.
 */
export function relayBus(pool, relays) {
  return {
    async publish(event) {
      const results = await Promise.allSettled(pool.publish(relays, event, { maxWait: 6000 }));
      if (!results.some((r) => r.status === 'fulfilled')) throw new Error('relays');
    },
    subscribe(filter, onEvent) {
      const closer = pool.subscribeMany(relays, filter, { onevent: onEvent });
      return () => closer.close();
    },
    query: (filter, ms = 6000) => pool.querySync(relays, filter, { maxWait: ms }),
  };
}

/** Uma conversa cifrada entre este aparelho e outro. */
function channel(secret, peer) {
  const key = nip44.getConversationKey(secret, peer);
  const me = getPublicKey(secret);
  return {
    me,
    seal(message) {
      return finalizeEvent({
        kind: KIND_MESSAGE, created_at: nowSeconds(), tags: [['p', peer]],
        content: nip44.encrypt(JSON.stringify(message), key),
      }, secret);
    },
    open(event) {
      try {
        const message = JSON.parse(nip44.decrypt(event.content, key));
        return message && typeof message === 'object' ? message : null;
      } catch { return null; }
    },
  };
}

const safeText = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');

/** Lado da TV: mostra o código, aceita pareamentos e entrega os comandos dos aparelhos de confiança. */
export class RemoteReceiver {
  /**
   * @param {object} o
   * @param {object} o.bus
   * @param {Uint8Array} o.secret chave deste aparelho
   * @param {Array<{pub:string,name:string}>} [o.trusted] celulares já pareados
   * @param {(list) => void} [o.onTrusted] chamado quando a lista de confiança muda
   * @param {(code:string) => void} [o.onCode] chamado a cada código novo
   * @param {(message:object, from:string) => void} o.onCommand
   * @param {(device:{pub:string,name:string}) => void} [o.onPaired]
   */
  constructor({ bus, secret, name = '', trusted = [], onTrusted = () => {}, onCode = () => {}, onCommand, onPaired = () => {}, lifetime = CODE_LIFETIME }) {
    this.bus = bus;
    this.secret = secret;
    this.pub = getPublicKey(secret);
    this.name = safeText(name, 60);
    this.trusted = new Map(trusted.map((d) => [d.pub, d.name]));
    this.onTrusted = onTrusted;
    this.onCode = onCode;
    this.onCommand = onCommand;
    this.onPaired = onPaired;
    this.lifetime = lifetime;
    this.seen = new Set();
    this.wrong = 0;
    this.code = '';
    this.controller = '';
  }

  start() {
    this.stopListening = this.bus.subscribe({ kinds: [KIND_MESSAGE], '#p': [this.pub] }, (event) => this.#receive(event));
    this.renew();
  }

  stop() {
    this.stopListening?.();
    clearTimeout(this.renewTimer);
  }

  /** Código novo (e a vez do anterior acaba). */
  renew() {
    clearTimeout(this.renewTimer);
    this.code = newCode();
    this.wrong = 0;
    this.onCode(this.code);
    const beacon = finalizeEvent({
      kind: KIND_BEACON, created_at: nowSeconds(),
      tags: [['d', codeTag(this.code)], ['expiration', String(nowSeconds() + Math.ceil(this.lifetime / 1000) + 60)]],
      content: '',
    }, this.secret);
    this.bus.publish(beacon).catch(() => {});
    this.renewTimer = setTimeout(() => this.renew(), this.lifetime);
    this.renewTimer.unref?.();
  }

  devices() { return [...this.trusted].map(([pub, name]) => ({ pub, name })); }

  forget(pub) {
    if (this.trusted.delete(pub)) this.onTrusted(this.devices());
  }

  /** Manda o estado ao aparelho que está comandando a TV. */
  report(state) {
    if (this.controller) this.#send(this.controller, { t: 'state', ...state });
  }

  #send(peer, message) {
    this.bus.publish(channel(this.secret, peer).seal(message)).catch(() => {});
  }

  #receive(event) {
    if (!event || this.seen.has(event.id) || event.pubkey === this.pub) return;
    this.seen.add(event.id);
    if (this.seen.size > 500) this.seen.delete(this.seen.values().next().value);
    const message = channel(this.secret, event.pubkey).open(event);
    if (!message) return;
    const from = event.pubkey;

    if (message.t === 'pair') {
      if (this.code && message.code === this.code) {
        this.trusted.set(from, safeText(message.name, 60) || 'Celular');
        this.onTrusted(this.devices());
        this.#send(from, { t: 'paired', name: this.name || '' });
        this.onPaired({ pub: from, name: this.trusted.get(from) });
        this.renew(); // um código vale para um pareamento só
      } else {
        this.#send(from, { t: 'refused' });
        // Quem erra o código várias vezes perde a vez: o código muda.
        if (++this.wrong >= 5) this.renew();
      }
      return;
    }
    if (!this.trusted.has(from)) return;
    if (message.t === 'load' || message.t === 'hello') this.controller = from;
    this.onCommand(message, from);
  }
}

/** Lado do celular: acha a TV pelo código e vira aparelho de confiança dela. Devolve { pubkey, name }. */
export async function pairWithCode({ bus, secret, code, name, timeout = 15000 }) {
  const clean = normalizeCode(code);
  if (!clean) throw new Error('code');
  const beacons = (await bus.query({ kinds: [KIND_BEACON], '#d': [codeTag(clean)] }, 6000))
    .filter((e) => e.kind === KIND_BEACON).sort((a, b) => b.created_at - a.created_at);
  const tv = beacons[0]?.pubkey;
  if (!tv) throw new Error('notfound');
  const talk = channel(secret, tv);
  return new Promise((resolve, reject) => {
    let close = () => {};
    const timer = setTimeout(() => { close(); reject(new Error('timeout')); }, timeout);
    close = bus.subscribe({ kinds: [KIND_MESSAGE], '#p': [talk.me], authors: [tv] }, (event) => {
      const message = talk.open(event);
      if (message?.t === 'paired') { clearTimeout(timer); close(); resolve({ pubkey: tv, name: safeText(message.name, 60) }); }
      else if (message?.t === 'refused') { clearTimeout(timer); close(); reject(new Error('refused')); }
    });
    bus.publish(talk.seal({ t: 'pair', code: clean, name: safeText(name, 60) })).catch(() => { clearTimeout(timer); close(); reject(new Error('relays')); });
  });
}

/**
 * Sessão com uma TV pareada: mesma forma da CastSession e da DlnaSession (state, position(), play, pause, seek, stop,
 * onStatus, onClose), para o resto do app não precisar saber a diferença.
 */
export class RemoteSession {
  constructor({ bus, secret, tv, timeout = 25000, silence = 12000, watch = 2000 }) {
    this.bus = bus;
    this.talk = channel(secret, tv);
    this.tv = tv;
    this.timeout = timeout;
    this.silence = silence;
    this.watch = watch;
    this.state = 'connecting';
    this.time = 0;
    this.duration = 0;
    this.stamp = Date.now();
    this.heardAt = Date.now();
    this.controllable = false;
    this.onStatus = () => {};
    this.onClose = () => {};
  }

  position() {
    const extra = this.state === 'playing' ? (Date.now() - this.stamp) / 1000 : 0;
    return this.duration ? Math.min(this.duration, this.time + extra) : this.time + extra;
  }

  #send(message) { this.bus.publish(this.talk.seal(message)).catch(() => {}); }

  #apply(message) {
    this.heardAt = Date.now();
    if (typeof message.time === 'number' && message.time >= 0) { this.time = message.time; this.stamp = Date.now(); }
    if (typeof message.duration === 'number' && message.duration > 0) this.duration = message.duration;
    this.controllable = Boolean(message.controllable);
    this.state = ['playing', 'paused', 'buffering', 'loading', 'idle', 'ended', 'error'].includes(message.state) ? message.state : this.state;
    this.onStatus({ state: this.state, time: this.time, duration: this.duration });
  }

  async start({ url, mime, title, at = 0 }) {
    this.stopListening = this.bus.subscribe({ kinds: [KIND_MESSAGE], '#p': [this.talk.me], authors: [this.tv] }, (event) => {
      const message = this.talk.open(event);
      if (message?.t !== 'state' || this.over) return;
      this.#apply(message);
      if (this.state === 'ended') this.#end('ended');
      else if (this.state === 'error') this.#end(this.started ? 'error' : `tv-error${message.why ? `:${safeText(message.why, 40)}` : ''}`);
      else if (this.state === 'idle' && this.started) this.#end('stopped'); // parou pelo controle remoto da TV
      else if (this.state === 'playing' || this.state === 'paused') { this.started = true; this.#wake?.(); }
    });
    this.#send({ t: 'load', url, mime: safeText(mime, 80), title: safeText(title, 200), at: Math.max(0, Math.floor(at)) });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.#wake = null; reject(new Error('remote:timeout')); }, this.timeout);
      this.#wake = () => { clearTimeout(timer); this.#wake = null; resolve(); };
      this.#fail = (error) => { clearTimeout(timer); this.#wake = null; reject(error); };
    }).catch((error) => { this.stopListening?.(); throw error; });
    if (this.over) return;
    this.heardAt = Date.now();
    this.timer = setInterval(() => {
      if (!this.over && Date.now() - this.heardAt > this.silence) this.#end('timeout');
    }, this.watch);
    this.timer.unref?.();
  }

  #wake = null;
  #fail = null;

  #end(reason) {
    if (this.over) return;
    if (!this.started) { this.#fail?.(new Error(`remote:${reason}`)); }
    this.over = true;
    clearInterval(this.timer);
    this.stopListening?.();
    this.state = reason === 'ended' ? 'ended' : 'idle';
    this.onClose(reason);
  }

  volume(delta) { if (delta > 0) this.muted = false; this.#send({ t: 'volume', delta: Math.max(-100, Math.min(100, Math.round(delta))) }); return true; }
  mute() { this.muted = !this.muted; this.#send({ t: 'mute' }); return true; }

  play() { this.#send({ t: 'play' }); this.#local('playing'); }
  pause() { this.#send({ t: 'pause' }); this.#local('paused'); }
  seek(seconds) {
    const at = Math.max(0, seconds);
    this.#send({ t: 'seek', at });
    this.time = at;
    this.stamp = Date.now();
  }

  #local(state) {
    this.time = this.position();
    this.stamp = Date.now();
    this.state = state;
    this.onStatus({ state, time: this.time, duration: this.duration });
  }

  stop() {
    if (this.over) return;
    this.#send({ t: 'stop' });
    this.#end('stopped');
  }
}
