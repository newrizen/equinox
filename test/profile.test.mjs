import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProfileEvent, profileForm, parseProfile, latestEvent, lightningTarget } from '../src/core/profile.js';

const previous = {
  kind: 0, created_at: 1000, tags: [['i', 'github:fulano', 'prova']],
  content: JSON.stringify({ name: 'fulano', displayName: 'Antigo', display_name: 'Antigo', picture: 'http://velho.example/a.jpg', lud06: 'x', campo_de_outro_app: { a: 1 } }),
};

test('perfil: editar mantém campos desconhecidos, tags e valores não alterados', () => {
  const ev = buildProfileEvent({ ...profileForm(previous), display_name: 'Novo', lud16: 'fulano@carteira.example' }, 500, previous);
  const data = parseProfile(ev);
  assert.equal(ev.kind, 0);
  assert.ok(ev.created_at > previous.created_at, 'mais novo mesmo com relógio atrasado');
  assert.deepEqual(ev.tags, previous.tags);
  assert.deepEqual(data.campo_de_outro_app, { a: 1 });
  assert.deepEqual([data.display_name, data.displayName, data.lud16, data.picture, data.lud06], ['Novo', 'Novo', 'fulano@carteira.example', 'http://velho.example/a.jpg', 'x']);
});

test('perfil: apagar um campo o remove; valores novos são validados', () => {
  assert.ok(!('name' in parseProfile(buildProfileEvent({ ...profileForm(previous), name: ' ' }, 2000, previous))));
  for (const bad of [{ picture: 'http://x.example/b.jpg' }, { website: 'javascript:alert(1)' }, { lud16: 'sem-arroba' }, { lud16: 'a@b.com?amount=1' }, { nip05: 'x y@z.com' }]) {
    assert.throws(() => buildProfileEvent({ ...profileForm(previous), ...bad }, 2000, previous), JSON.stringify(bad));
  }
  assert.deepEqual(parseProfile(buildProfileEvent({ name: 'nova' }, 2000)), { name: 'nova' });
  assert.deepEqual(parseProfile({ content: 'não é json' }), {});
  assert.deepEqual(parseProfile({ content: '[1]' }), {});
  assert.equal(latestEvent([{ created_at: 1 }, { created_at: 3 }, { created_at: 2 }]).created_at, 3);
});

test('doação: só aceita endereço Lightning ou LNURL bem formados', () => {
  assert.equal(lightningTarget({ lud16: ' Equinox@Libernet.app ' }), 'equinox@libernet.app');
  const lnurl = `lnurl1${'q'.repeat(60)}`;
  assert.equal(lightningTarget({ lud06: lnurl.toUpperCase() }), lnurl);
  for (const bad of [{}, { lud16: 'a@b' }, { lud16: 'a@b.com?x=1' }, { lud16: 'a b@c.com' }, { lud16: 'javascript:alert(1)' }, { lud16: 7 }, { lud06: 'https://x.com' }]) {
    assert.equal(lightningTarget(bad), '', JSON.stringify(bad));
  }
});
