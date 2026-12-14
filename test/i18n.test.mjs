import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PT } from '../src/core/i18n-pt.js';
import { ES } from '../src/core/i18n-es.js';
import { t, setUiLanguage, uiLanguage, detectUiLanguage } from '../src/core/i18n.js';
import { CATEGORIES, FORMAT_SINGULAR, STYLE_SINGULAR } from '../src/core/video-event.js';
import { LANGUAGES } from '../src/core/languages.js';
import { ARCHIVE_SHELVES } from '../src/core/archive-search.js';
import { MEDIA_SERVERS, UPLOAD_STAGES, REFUSALS, MEDIA_FAILURES } from '../src/core/media.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const files = ['src/ui', 'src/core'].flatMap((dir) => readdirSync(new URL(`../${dir}`, import.meta.url))
  .filter((f) => f.endsWith('.js') && f !== 'i18n-pt.js' && f !== 'i18n-es.js').map((f) => `${dir}/${f}`));
const code = files.map(read).join('\n');

function usedKeys() {
  const keys = new Set();
  // Literais passados direto a t(), inclusive os dois ramos de um ternário.
  for (const [, key] of code.matchAll(/\bt\(\s*'((?:[^'\\]|\\.)+)'/g)) keys.add(key);
  for (const [, a, b] of code.matchAll(/\bt\([^()'?]+\?\s*'([^']+)'\s*:\s*'([^']+)'/g)) { keys.add(a); keys.add(b); }
  for (const [, key] of read('android/java/io/github/equinoxnostr/NativeBridge.java').matchAll(/fail\(id, "([^"]+)"\)/g)) keys.add(key);
  const constants = [CATEGORIES, FORMAT_SINGULAR, STYLE_SINGULAR, LANGUAGES, UPLOAD_STAGES, REFUSALS, MEDIA_FAILURES].flatMap(Object.values);
  constants.push(...MEDIA_SERVERS.map((s) => s.note), 'Other server', 'From your Nostr media server list.');
  return [...keys, ...constants, ...Object.values(ARCHIVE_SHELVES).map((s) => s.label)];
}

test('i18n: todo texto usado tem tradução para o português', () => {
  const keys = usedKeys();
  assert.ok(keys.length > 150, `poucas chaves encontradas: ${keys.length}`);
  assert.deepEqual([...new Set(keys.filter((k) => !Object.hasOwn(PT, k)))], []);
});

test('i18n: o espanhol cobre as mesmas chaves do português', () => {
  assert.deepEqual(Object.keys(PT).filter((k) => !Object.hasOwn(ES, k)), []);
  assert.deepEqual(Object.keys(ES).filter((k) => !Object.hasOwn(PT, k)), []);
  setUiLanguage('es');
  assert.equal(t('Settings'), 'Ajustes');
  assert.equal(t('Donate to Equinox'), 'Incentivar');
  assert.equal(t('Note ID'), 'Note ID');
  setUiLanguage('en');
});

test('i18n: as traduções mantêm os mesmos marcadores', () => {
  const marks = (s) => (s.match(/\{\w+\}/g) || []).sort().join();
  for (const table of [PT, ES]) for (const [en, tr] of Object.entries(table)) assert.equal(marks(tr), marks(en), en);
});

test('i18n: inglês é o padrão, português é opcional e idioma desconhecido volta ao inglês', () => {
  assert.equal(uiLanguage(), 'en');
  assert.equal(t('Settings'), 'Settings');
  setUiLanguage('pt');
  assert.equal(t('Settings'), 'Ajustes');
  assert.equal(t('Published by {name}', { name: '$& {x}' }), 'Publicado por $& {x}');
  assert.equal(setUiLanguage('xx'), 'en');
});

test('idioma do aparelho: a primeira preferência aceita vale; outras caem no inglês', () => {
  assert.equal(detectUiLanguage(['pt-BR', 'en-US']), 'pt');
  assert.equal(detectUiLanguage(['fr-FR', 'es-419', 'en']), 'es');
  assert.equal(detectUiLanguage(['PT_pt']), 'pt');
  assert.equal(detectUiLanguage(['en-GB', 'pt-BR']), 'en');
  assert.equal(detectUiLanguage(['fr-FR', 'de']), 'en');
  assert.equal(detectUiLanguage([]), 'en');
  assert.equal(detectUiLanguage(undefined), 'en');
  assert.equal(detectUiLanguage('es-AR'), 'es');
});
