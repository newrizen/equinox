// Transmissão para a TV sem o SDK do Google: o protocolo Cast V2 (Chromecast) e o DLNA/UPnP.
// Aqui só há lógica pura; sockets e rede ficam no Android (CastService.java).

export const APP_ID = 'CC1AD845'; // Default Media Receiver, o receptor genérico do Google
const BACKDROP_APP_ID = 'E8C28D3C'; // a tela de descanso do Chromecast, que não toca nada
export const NS = {
  connection: 'urn:x-cast:com.google.cast.tp.connection',
  receiver: 'urn:x-cast:com.google.cast.receiver',
  media: 'urn:x-cast:com.google.cast.media',
};

const MIME_BY_EXTENSION = {
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', mov: 'video/quicktime',
  ogv: 'video/ogg', avi: 'video/x-msvideo', m3u8: 'application/x-mpegURL', mp3: 'audio/mpeg', m4a: 'audio/mp4',
};

/** O tipo declarado pela fonte, ou o deduzido da extensão. */
export function guessMime(url, declared) {
  if (declared && /^[a-z]+\/[a-z0-9.+-]{1,100}$/i.test(declared)) return declared;
  try {
    const extension = new URL(url).pathname.split('.').pop().toLowerCase();
    return MIME_BY_EXTENSION[extension] || 'video/mp4';
  } catch { return 'video/mp4'; }
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Sessão com um Chromecast. `transport.open(host, port, handlers)` devolve
 * { send(destination, namespace, body), close() } e chama handlers.onMessage({source, namespace, payload})
 * e handlers.onClose(reason).
 */
export class CastSession {
  constructor(transport, { timeout = 15000, poll = 2000 } = {}) {
    this.transport = transport;
    this.timeout = timeout;
    this.poll = poll;
    this.waiting = new Set();
    this.requestId = 0;
    this.state = 'connecting';
    this.time = 0;
    this.duration = 0;
    this.stamp = Date.now();
    this.onStatus = () => {};
    this.onClose = () => {};
  }

  /** Posição estimada, entre uma atualização e outra da TV. */
  position() {
    const extra = this.state === 'playing' ? (Date.now() - this.stamp) / 1000 : 0;
    return this.duration ? Math.min(this.duration, this.time + extra) : this.time + extra;
  }

  async start({ host, port, url, mime, title, at = 0 }) {
    this.link = await this.transport.open(host, port, {
      onMessage: (message) => this.#message(message),
      onClose: (reason) => this.#closed(reason),
    });
    this.link.send('receiver-0', NS.connection, { type: 'CONNECT' });

    this.link.send('receiver-0', NS.receiver, { type: 'LAUNCH', appId: APP_ID, requestId: ++this.requestId });
    let launched;
    try {
      launched = await this.#until((m) => m.body.type === 'LAUNCH_ERROR'
        || (m.body.type === 'RECEIVER_STATUS' && this.#app(m.body, true)));
    } catch (error) {
      // Receptores que não são do Google (caixas Android, apps receptores) podem abrir o próprio player em vez do
      // Default Media Receiver: usa o aplicativo que a TV disse estar aberto, se houver algum.
      const fallback = this.#app(this.lastReceiver || {});
      if (error.message !== 'timeout' || !fallback) throw error;
      launched = { body: { type: 'RECEIVER_STATUS', status: { applications: [fallback] } } };
    }
    if (launched.body.type === 'LAUNCH_ERROR') throw new Error(`launch:${launched.body.reason || ''}`);
    const app = this.#app(launched.body);
    this.transportId = app.transportId;
    this.sessionId = app.sessionId;
    this.link.send(this.transportId, NS.connection, { type: 'CONNECT' });

    this.link.send(this.transportId, NS.media, {
      type: 'LOAD', requestId: ++this.requestId, sessionId: this.sessionId, autoplay: true, currentTime: at,
      media: { contentId: url, contentType: guessMime(url, mime), streamType: 'BUFFERED', metadata: { metadataType: 0, title } },
      customData: {},
    });
    // Receptores simples respondem devagar (precisam abrir o vídeo antes) e podem mandar o estado sem `media`.
    const loaded = await this.#until((m) => m.body.type === 'LOAD_FAILED' || m.body.type === 'INVALID_REQUEST'
      || m.body.type === 'LOAD_CANCELLED'
      || (m.body.type === 'MEDIA_STATUS' && (m.body.status?.[0]?.media || m.body.status?.[0]?.playerState)), this.timeout * 2);
    if (loaded.body.type !== 'MEDIA_STATUS') {
      const detail = loaded.body.reason || loaded.body.detailedErrorCode || '';
      throw new Error(`load:${loaded.body.type}${detail ? `:${detail}` : ''}`);
    }
    // Pediu-se "autoplay"; um receptor que ignora isso fica parado no primeiro quadro.
    if (this.state === 'paused' || (this.state === 'idle' && loaded.body.status[0].idleReason == null)) this.play();

    this.timer = setInterval(() => {
      if (this.link) this.link.send(this.transportId, NS.media, { type: 'GET_STATUS', requestId: ++this.requestId });
    }, this.poll);
    this.timer.unref?.();
  }

  /** O aplicativo aberto na TV: o Default Media Receiver; com `strict` falso, qualquer um (menos a tela de descanso). */
  #app(body, strict = false) {
    const apps = body.status?.applications?.filter((a) => a.transportId) || [];
    return apps.find((a) => a.appId === APP_ID) || (strict ? undefined : apps.find((a) => a.appId !== BACKDROP_APP_ID));
  }

  #message({ namespace, payload }) {
    let body;
    try { body = JSON.parse(payload); } catch { return; }
    if (!body || typeof body !== 'object') return;
    const message = { namespace, body };
    if (namespace === NS.receiver && body.type === 'RECEIVER_STATUS') this.lastReceiver = body;
    if (namespace === NS.media && body.type === 'MEDIA_STATUS') this.#status(body.status?.[0]);
    // O receptor foi encerrado (outra pessoa assumiu a TV, ou a TV foi desligada).
    if (namespace === NS.receiver && body.type === 'RECEIVER_STATUS' && this.transportId
        && !body.status?.applications?.some((a) => a.transportId === this.transportId)) {
      this.#closed('stopped');
    }
    for (const waiter of [...this.waiting]) waiter(message);
  }

  #status(entry) {
    if (!entry) return;
    this.mediaSessionId = entry.mediaSessionId ?? this.mediaSessionId;
    this.time = entry.currentTime ?? this.time;
    this.duration = entry.media?.duration ?? this.duration;
    this.stamp = Date.now();
    const map = { PLAYING: 'playing', PAUSED: 'paused', BUFFERING: 'buffering', IDLE: 'idle' };
    this.state = map[entry.playerState] || this.state;
    if (this.state === 'idle' && entry.idleReason === 'FINISHED') this.state = 'ended';
    if (this.state === 'idle' && entry.idleReason === 'ERROR') this.state = 'error';
    this.onStatus({ state: this.state, time: this.time, duration: this.duration });
  }

  #until(predicate, limit = this.timeout) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiting.delete(check); reject(new Error('timeout')); }, limit);
      const check = (message) => {
        if (!predicate(message)) return;
        clearTimeout(timer);
        this.waiting.delete(check);
        resolve(message);
      };
      check.fail = (error) => { clearTimeout(timer); this.waiting.delete(check); reject(error); };
      this.waiting.add(check);
    });
  }

  #closed(reason) {
    if (this.over) return;
    this.over = true;
    clearInterval(this.timer);
    for (const waiter of [...this.waiting]) waiter.fail?.(new Error(reason));
    this.link?.close();
    this.link = null;
    this.onClose(reason);
  }

  #media(type, extra = {}) {
    if (!this.link || this.mediaSessionId === undefined) return;
    this.link.send(this.transportId, NS.media, { type, mediaSessionId: this.mediaSessionId, requestId: ++this.requestId, ...extra });
  }

  /** Volume do aparelho (0 a 1): o receptor guarda o nível, e o último RECEIVER_STATUS diz qual é. */
  #volume(extra) {
    if (!this.link) return false;
    if (!this.lastReceiver) this.lastReceiver = { status: {} };
    if (!this.lastReceiver.status) this.lastReceiver.status = {};
    if (!this.lastReceiver.status.volume) this.lastReceiver.status.volume = {};
    this.link.send('receiver-0', NS.receiver, { type: 'SET_VOLUME', requestId: ++this.requestId, volume: extra });
    const now = this.lastReceiver?.status?.volume;
    if (now) Object.assign(now, extra);
    return true;
  }

  volume(delta) {
    const now = this.lastReceiver?.status?.volume?.level;
    const level = Math.min(1, Math.max(0, (typeof now === 'number' ? now : 0.5) + delta / 100));
    return this.#volume({ level, muted: false });
  }

  mute() { return this.#volume({ muted: !this.muted }); }

  get muted() { return Boolean(this.lastReceiver?.status?.volume?.muted); }

  play() { this.#media('PLAY'); }
  pause() { this.#media('PAUSE'); }
  seek(seconds) { this.#media('SEEK', { currentTime: Math.max(0, seconds) }); this.time = Math.max(0, seconds); this.stamp = Date.now(); }

  /** Encerra o receptor na TV e a conexão. */
  stop() {
    if (this.link && this.sessionId) this.link.send('receiver-0', NS.receiver, { type: 'STOP', sessionId: this.sessionId, requestId: ++this.requestId });
    this.#closed('stopped');
  }
}

/**
 * Sessão com um aparelho DLNA. `call(action, params)` devolve { ok, status, code, time, duration, state }
 * (ou lança): é o SOAP do Android. Além de comandar, ela pergunta à TV a cada `poll` ms onde o vídeo está
 * ("info"): assim o relógio, o fim do vídeo e o "parei pelo controle remoto" vêm da TV, não de estimativa.
 * Aparelhos que não respondem a essa pergunta continuam funcionando pela estimativa.
 */
export class DlnaSession {
  constructor(call, { poll = 2000 } = {}) {
    this.call = call;
    this.poll = poll;
    this.state = 'connecting';
    this.time = 0;
    this.duration = 0;
    this.stamp = Date.now();
    this.onStatus = () => {};
    this.onClose = () => {};
  }

  position() {
    const extra = this.state === 'playing' ? (Date.now() - this.stamp) / 1000 : 0;
    return this.duration ? Math.min(this.duration, this.time + extra) : this.time + extra;
  }

  #set(state) {
    this.time = this.position();
    this.stamp = Date.now();
    this.state = state;
    this.onStatus({ state, time: this.time, duration: this.duration });
  }

  async #run(action, params) {
    const reply = await this.call(action, params);
    if (!reply?.ok) throw new Error(reply?.error || (reply?.code ? `upnp ${reply.code}` : `http ${reply?.status ?? ''}`.trim()));
  }

  async start({ url, mime, title, at = 0 }) {
    const media = { uri: url, mime: guessMime(url, mime), title };
    // Muitas TVs só aceitam um vídeo novo depois de parar o que estavam tocando.
    await this.call('stop', {}).catch(() => {});
    let reply = await this.call('load', media);
    if (!reply?.ok && reply?.code === 701) {
      // 701: "transição não permitida". Parar de novo e dar um instante à TV costuma resolver.
      await this.call('stop', {}).catch(() => {});
      await wait(300);
      reply = await this.call('load', media);
    }
    if (!reply?.ok) throw new Error(reply?.error || (reply?.code ? `upnp ${reply.code}` : `http ${reply?.status ?? ''}`.trim()));
    await this.#run('play', {});
    this.time = 0;
    this.#set('playing');
    // Alguns aparelhos só aceitam o seek depois que começam a tocar.
    if (at > 2) { await wait(1500); await this.#run('seek', { seconds: at }).catch(() => {}); this.time = at; this.stamp = Date.now(); }
    this.failures = 0;
    this.timer = setInterval(() => this.#ask(), this.poll);
    this.timer.unref?.();
  }

  async #ask() {
    if (this.over || this.asking) return;
    this.asking = true;
    try {
      const info = await this.call('info', {});
      if (this.over) return;
      if (!info?.ok) throw new Error('info');
      this.failures = 0;
      this.answered = true;
      const states = { PLAYING: 'playing', PAUSED_PLAYBACK: 'paused', PAUSED_RECORDING: 'paused', TRANSITIONING: 'buffering', STOPPED: 'idle', NO_MEDIA_PRESENT: 'idle' };
      const state = states[info.state] || this.state;
      if (info.duration > 0) this.duration = info.duration;
      if (state === 'playing') this.heard = true;
      if (state === 'idle') {
        // Depois de tocar, parar é o fim do vídeo ou alguém ter parado na TV. O tempo vale o último que se viu:
        // muitas TVs voltam o relógio a zero ao parar.
        if (this.heard) {
          const finished = this.duration > 0 && this.time >= this.duration - 3;
          // Parou antes do fim: a TV desistiu do vídeo (ou alguém parou nela). A interface avisa, em vez de sumir calada.
          this.tvStopped = !finished;
          this.#end(finished ? 'ended' : 'stopped');
        }
        return;
      }
      if (info.time >= 0 && state !== 'buffering') { this.time = info.time; this.stamp = Date.now(); }
      this.state = state;
      this.onStatus({ state, time: this.time, duration: this.duration });
    } catch {
      // Só desiste de uma TV que já respondeu antes e agora calou: a que nunca respondeu não sabe essa pergunta.
      if (this.answered && ++this.failures >= 5) this.#end('timeout');
    } finally {
      this.asking = false;
    }
  }

  #end(reason) {
    if (this.over) return;
    this.over = true;
    clearInterval(this.timer);
    this.state = reason === 'ended' ? 'ended' : 'idle';
    this.onClose(reason);
  }

  /** Volume e mudo da TV (RenderingControl); resolve falso quando a TV não deixa. */
  #muteReply(reply) {
    if (reply?.state === 'muted') this.muted = true;
    else if (reply?.state === 'unmuted') this.muted = false;
    return Boolean(reply?.ok);
  }

  volume(delta) { return this.call('volume', { seconds: delta }).then((reply) => this.#muteReply(reply), () => false); }
  mute() { return this.call('mute', {}).then((reply) => this.#muteReply(reply), () => false); }
  /** Pergunta à TV se está no mudo (para pintar o botão certo desde o começo). */
  readMute() { return this.call('mute-state', {}).then((reply) => this.#muteReply(reply), () => false); }

  play() { this.#run('play', {}).then(() => this.#set('playing'), () => {}); }
  pause() { this.#run('pause', {}).then(() => this.#set('paused'), () => {}); }
  seek(seconds) {
    this.#run('seek', { seconds: Math.max(0, seconds) }).then(() => { this.time = Math.max(0, seconds); this.stamp = Date.now(); }, () => {});
  }

  stop() {
    if (this.over) return;
    this.#run('stop', {}).catch(() => {});
    this.#end('stopped');
  }
}
