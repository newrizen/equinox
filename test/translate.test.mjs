import test from 'node:test';
import assert from 'node:assert/strict';
import { chunkText, cleanInstance, normalizeSettings, translateText, translateWith, DEFAULT_INSTANCES } from '../src/core/translate.js';

const json = (body, ok = true) => ({ ok, json: async () => body });

test('chunkText: respeita o limite e não perde texto', () => {
  const long = 'Frase um. '.repeat(200).trim();
  const chunks = chunkText(`Olá\n\n${long}`, 300);
  assert.ok(chunks.every((c) => c.length <= 300), chunks.map((c) => c.length).join());
  assert.equal(chunks.join(' ').replace(/\s+/g, ' ').replace(/Olá /, 'Olá '), `Olá ${long}`.replace(/\s+/g, ' '));
  assert.deepEqual(chunkText('curto'), ['curto']);
});

test('cleanInstance e normalizeSettings: só https, sem barra final', () => {
  assert.equal(cleanInstance('https://lt.example/'), 'https://lt.example');
  assert.equal(cleanInstance('http://lt.example'), '');
  assert.equal(cleanInstance('https://u:p@lt.example'), '');
  assert.equal(cleanInstance('lixo'), '');
  const s = normalizeSettings({ provider: 'x', libre: { url: 'http://a', key: ' k ' } });
  assert.deepEqual(s, { provider: 'libre', libre: { url: '', key: 'k' }, lingva: { url: '' } });
});

test('LibreTranslate: POST /translate com JSON e chave opcional', async () => {
  let seen;
  const fetcher = async (url, init) => { seen = { url, init }; return json({ translatedText: 'Olá' }); };
  assert.equal(await translateWith('libre', 'https://lt.example', 'Hello', 'pt', { key: 'abc', fetcher }), 'Olá');
  assert.equal(seen.url, 'https://lt.example/translate');
  assert.deepEqual(JSON.parse(seen.init.body), { q: 'Hello', source: 'auto', target: 'pt', format: 'text', api_key: 'abc' });
});

test('Lingva: GET /api/v1/auto/alvo/texto, com o texto codificado', async () => {
  let seen;
  const fetcher = async (url) => { seen = url; return json({ translation: 'Hola' }); };
  assert.equal(await translateWith('lingva', 'https://lg.example', 'a/b ?', 'es', { fetcher }), 'Hola');
  assert.equal(seen, 'https://lg.example/api/v1/auto/es/a%2Fb%20%3F');
});

test('translateText: tenta a próxima instância se uma falha e guarda em cache', async () => {
  const calls = [];
  const fetcher = async (url) => {
    calls.push(url);
    if (url.startsWith(DEFAULT_INSTANCES.lingva[0])) throw new TypeError('offline');
    return json({ translation: 'Bom dia' });
  };
  const settings = { provider: 'lingva' };
  assert.equal(await translateText('Good morning', 'pt', settings, fetcher), 'Bom dia');
  assert.equal(calls.length, 2);
  assert.equal(await translateText('Good morning', 'pt', settings, fetcher), 'Bom dia');
  assert.equal(calls.length, 2, 'segunda vez vem do cache');
  await assert.rejects(translateText('Outro texto', 'pt', settings, async () => json({}, false)));
});
