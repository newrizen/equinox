// Apoio ao teste de interface: gera eventos assinados e simula a assinatura do signer.
import { generateSecretKey, getPublicKey, finalizeEvent, verifyEvent } from 'nostr-tools/pure';
import * as nip19 from 'nostr-tools/nip19';
import { buildVideoEvent, parseVideoEvent } from '../src/core/video-event.js';
import { buildComment, buildReaction } from '../src/core/social.js';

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
  const fan = generateSecretKey();
  const second = generateSecretKey();
  const target = parseVideoEvent(make(7, { title: 'Espelho Nostr', category: 'filme', links: 'https://media.example/quebrado.webm' }));
  const first = finalizeEvent(buildComment(target, 'Comentário do fã', t + 40), fan);
  const fanNpub = nip19.npubEncode(getPublicKey(fan));
  const authorNpub = nip19.npubEncode(getPublicKey(other));
  const animeAddress = nip19.naddrEncode({ kind: 34235, pubkey: getPublicKey(other), identifier: 'fx4' });
  const answer = finalizeEvent(buildComment(target, `Resposta do autor <img src=x onerror="window.pwned=1"> veja (https://exemplo.org/coment), nostr:${fanNpub}. E nostr:${animeAddress}`, t + 41, first), other);
  // Recibos de zap (NIP-57) do "Espelho Nostr": o serviço de pagamento da carteira do autor assina; um recibo de outro serviço deve ser ignorado.
  const service = generateSecretKey();
  const rogue = generateSecretKey();
  const donorTwo = generateSecretKey();
  const donorThree = generateSecretKey();
  const receipt = (donor, issuer, sats, n) => {
    const request = finalizeEvent({ kind: 9734, created_at: t + n, tags: [['relays', 'wss://x'], ['amount', String(sats * 1000)], ['p', getPublicKey(other)], ['e', target.id]], content: '' }, donor);
    return finalizeEvent({ kind: 9735, created_at: t + n, tags: [['p', getPublicKey(other)], ['e', target.id], ['bolt11', `lnbc${sats * 10}n1${'q'.repeat(60)}`], ['description', JSON.stringify(request)]], content: '' }, issuer);
  };
  const zaps = [receipt(fan, service, 100, 50), receipt(fan, service, 400, 51), receipt(donorTwo, service, 300, 52), receipt(donorThree, service, 50, 53), receipt(user, service, 20, 54), receipt(donorThree, rogue, 9999, 55)];
  const social = [first, answer, ...zaps,
    finalizeEvent(buildReaction(target, '🔥', t + 42), fan),
    finalizeEvent(buildReaction(first, '❤️', t + 43), other),
    finalizeEvent({ kind: 0, created_at: t, tags: [], content: JSON.stringify({ display_name: 'Fã Número Um', name: 'fa', picture: 'https://img.example/fa.png', about: `Fã de ${authorNpub} e de https://fa.example/blog.` }) }, fan),
  ];
  out({
    nsec: nip19.nsecEncode(user), secret: hex(user), pubkey: getPublicKey(user),
    profile: finalizeEvent({ kind: 0, created_at: t + 86400 * 2, tags: [], content: JSON.stringify({ name: 'Eu Mesmo', picture: 'https://img.example/eu.png', lud16: 'eumesmo@carteira.example' }) }, user),
    newcomer: getPublicKey(generateSecretKey()),
    service: getPublicKey(service),
    second: { nsec: nip19.nsecEncode(second), pubkey: getPublicKey(second) },
    author: { pubkey: getPublicKey(other), npub: nip19.npubEncode(getPublicKey(other)) },
    mirror: { id: first.tags.find((x) => x[0] === 'e')[1] },
    events: [
      finalizeEvent({ kind: 0, created_at: t, tags: [], content: JSON.stringify({ name: 'Autor Teste', lud16: 'autor@carteira.example', picture: 'https://img.example/autor.png',
        banner: 'https://img.example/capa.png', nip05: 'autor@autor.example', about: 'Bio do autor.', website: 'https://autor.example' }) }, other),
      make(1, { title: 'Filme do Arquivo', category: 'filme', country: 'BR', image: 'https://img.example/f1.png', hashtags: 'aventura mar', links: 'https://archive.org/details/item-teste', summary: `Sinopse de teste. Veja https://exemplo.org/obra), com nostr:${authorNpub}.` }),
      make(2, { title: 'Piloto', category: 'serie', series: 'Série Teste', season: '1', episode: '1', links: yt }),
      make(3, { title: 'Segundo', category: 'serie', series: 'Série Teste', season: '1', episode: '2', links: 'https://odysee.com/@canal:a/video:b' }),
      make(4, { title: 'Anime Direto', category: 'filme', style: 'anime', country: 'US', image: 'https://img.example/f4.png', hashtags: 'Aventura #mar', links: `https://pomf2.lain.la/f/teste.webm\n${yt}` }),
      make(5, { title: '<img src=x onerror="window.pwned=1">', category: 'filme', links: yt }),
      make(6, { title: 'ADULTO ESCONDIDO', category: 'filme', links: yt, nsfw: true }),
      target.event,
      ...social,
      make(8, { title: 'Mudo Universal', category: 'filme', links: yt, language: 'universal' }),
      ...[
        ['Comédia PT-BR\nhttps://i.example/a.jpg https://youtu.be/dQw4w9WgXcQ', [['t', 'kinostr']]],
        ['Post Kinostr\nhttps://i.example/a.jpg https://youtu.be/dQw4w9WgXcQ', [['t', 'kinostr']]],
        ['Kinostr sem imagem https://youtu.be/dQw4w9WgXcQ', [['t', 'kinostr']]],
        ['Post Marcado\nhttps://i.example/a.jpg https://youtu.be/dQw4w9WgXcQ', [['t', 'kinostr'], ['t', 'animacao']]],
        ['Post Adulto https://i.example/a.jpg https://youtu.be/dQw4w9WgXcQ', [['t', 'kinostr'], ['content-warning', '18']]],
      ].map(([content, tags], n) => finalizeEvent({ kind: 1, created_at: t + 20 + n, content, tags }, other)),
      finalizeEvent({ kind: 21, created_at: t + 30, content: '', tags: [['title', 'NIP-71 Alheio'], ['t', 'movie'], ['imeta', 'url https://a.example/v.mp4']] }, other),
    ],
  });
} else if (command === 'sign') {
  const { pubkey, ...template } = JSON.parse(arg);
  out(finalizeEvent(template, bytes(keyHex)));
} else if (command === 'proposalfor') {
  // Uma proposta recebida: DM de outra pessoa para `arg` (a conta de teste), e um perfil dela com endereço Lightning.
  const { buildDirectMessages } = await import('../src/core/dm.js');
  const { proposalTags, proposalContent } = await import('../src/core/proposal.js');
  const { LocalSigner } = await import('../src/core/signers.js');
  const sender = generateSecretKey();
  const signer = new LocalSigner(nip19.nsecEncode(sender));
  const base = { id: 'e'.repeat(64), title: 'Filme Alheio' };
  const sent = await buildDirectMessages({ signer, to: arg, text: proposalContent({ text: 'Topa uma legenda em português?', title: base.title }), tags: proposalTags({ type: 'proposal', base }), copy: false });
  // A conta de teste (chave em nsec ou hex) também ganha um perfil com endereço Lightning, para poder cobrar.
  const key = keyHex.startsWith('nsec') ? nip19.decode(keyHex).data : bytes(keyHex);
  // E uma cobrança dessa pessoa, com fatura BOLT-11 (500 sats), na mesma conversa.
  const bill = await buildDirectMessages({ signer, to: arg, text: proposalContent({ text: 'Segue a fatura', title: base.title, extra: 'lnbc5000n1' + 'q'.repeat(60) }), tags: proposalTags({ type: 'invoice', root: sent.id, base, sats: 500, bolt11: 'lnbc5000n1' + 'q'.repeat(60) }), copy: false, now: Math.floor(Date.now() / 1000) + 2 });
  out({
    invoice: bill.wrap,
    wrap: sent.wrap, from: signer.pubkey, root: sent.id, sender: nip19.nsecEncode(sender),
    profile: finalizeEvent({ kind: 0, created_at: Math.floor(Date.now() / 1000) + 5, tags: [], content: JSON.stringify({ name: 'Eu Mesmo', picture: 'https://img.example/eu.png', lud16: 'eumesmo@carteira.example' }) }, key),
  });
} else if (command === 'unwrapid') {
  // O id da mensagem interna de um embrulho enviado para a conta `keyHex` (nsec).
  const { unwrapGift } = await import('../src/core/notes.js');
  const { LocalSigner } = await import('../src/core/signers.js');
  const opened = await unwrapGift(JSON.parse(arg), new LocalSigner(keyHex));
  out({ id: opened?.rid || '' });
} else if (command === 'declinefor') {
  // A outra pessoa recusa uma fatura: `arg` = { to, root, target }, `keyHex` = nsec de quem recusa.
  const { buildDirectMessages } = await import('../src/core/dm.js');
  const { proposalTags, proposalContent } = await import('../src/core/proposal.js');
  const { LocalSigner } = await import('../src/core/signers.js');
  const { to, root, target } = JSON.parse(arg);
  const signer = new LocalSigner(keyHex);
  const base = { id: 'e'.repeat(64), title: 'Filme Alheio' };
  const sent = await buildDirectMessages({ signer, to, text: proposalContent({ title: base.title, extra: '✕' }), tags: proposalTags({ type: 'decline', root, base, target }), copy: false, now: Math.floor(Date.now() / 1000) + 3 });
  out({ wrap: sent.wrap });
} else if (command === 'verify') {
  out(verifyEvent(JSON.parse(arg)));
}
