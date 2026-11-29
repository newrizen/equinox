// Apoio ao teste de interface: gera eventos assinados e simula a assinatura do signer.
import { generateSecretKey, getPublicKey, finalizeEvent, verifyEvent } from 'nostr-tools/pure';
import * as nip19 from 'nostr-tools/nip19';
import { buildVideoEvent } from '../src/core/video-event.js';

const [command, arg, keyHex] = process.argv.slice(2);
const hex = (b) => Buffer.from(b).toString('hex');
const bytes = (s) => Uint8Array.from(Buffer.from(s, 'hex'));
const out = (v) => process.stdout.write(JSON.stringify(v));

if (command === 'fixtures') {
  const user = generateSecretKey();
  const other = generateSecretKey();
  const t = Math.floor(Date.now() / 1000) - 1000;
  const make = (n, form) => finalizeEvent(buildVideoEvent(form, t + n, `fx${n}`), other);
  const yt = 'https://youtu.be/dQw4w9WgXcQ';
  out({
    nsec: nip19.nsecEncode(user), secret: hex(user), pubkey: getPublicKey(user),
    newcomer: getPublicKey(generateSecretKey()),
    events: [
      finalizeEvent({ kind: 0, created_at: t, tags: [], content: JSON.stringify({ name: 'Autor Teste', lud16: 'autor@carteira.example' }) }, other),
      make(1, { title: 'Filme do Arquivo', category: 'filme', links: 'https://archive.org/details/item-teste', summary: 'Sinopse de teste.' }),
      make(2, { title: 'Piloto', category: 'serie', series: 'Série Teste', season: '1', episode: '1', links: yt }),
      make(3, { title: 'Segundo', category: 'serie', series: 'Série Teste', season: '1', episode: '2', links: 'https://odysee.com/@canal:a/video:b' }),
      make(4, { title: 'Anime Direto', category: 'anime', links: `https://pomf2.lain.la/f/teste.webm\n${yt}` }),
      make(5, { title: '<img src=x onerror="window.pwned=1">', category: 'filme', links: yt }),
      make(6, { title: 'ADULTO ESCONDIDO', category: 'filme', links: yt, nsfw: true }),
      make(7, { title: 'Espelho Nostr', category: 'filme', links: 'https://media.example/quebrado.webm' }),
      make(8, { title: 'Mudo Universal', category: 'filme', links: yt, language: 'universal' }),
      ...[
        ['[filme] Comédia PT-BR\nhttps://youtu.be/dQw4w9WgXcQ', []],
        ['Post Kinostr\nhttps://i.example/a.jpg https://youtu.be/dQw4w9WgXcQ', [['t', 'kinostr']]],
        ['Kinostr sem imagem https://youtu.be/dQw4w9WgXcQ', [['t', 'kinostr']]],
        ['[Animação] Post Marcado\nhttps://youtu.be/dQw4w9WgXcQ', []],
        ['[filme] Post Adulto https://youtu.be/dQw4w9WgXcQ', [['content-warning', '18']]],
      ].map(([content, tags], n) => finalizeEvent({ kind: 1, created_at: t + 20 + n, content, tags }, other)),
      finalizeEvent({ kind: 21, created_at: t + 30, content: '', tags: [['title', 'NIP-71 Alheio'], ['t', 'movie'], ['imeta', 'url https://a.example/v.mp4']] }, other),
    ],
  });
} else if (command === 'sign') {
  const { pubkey, ...template } = JSON.parse(arg);
  out(finalizeEvent(template, bytes(keyHex)));
} else if (command === 'verify') {
  out(verifyEvent(JSON.parse(arg)));
}
