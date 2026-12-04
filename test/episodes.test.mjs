import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEpisodeLines, episodeText, commonExtras, baseTitle } from '../src/core/episodes.js';

test('lista de episódios: numeração, temporadas por linha em branco e padrões', () => {
  assert.deepEqual(parseEpisodeLines('a\nb\n c \n', '', ''), [
    { season: 1, episode: 1, link: 'a' }, { season: 1, episode: 2, link: 'b' }, { season: 1, episode: 3, link: 'c' }]);
  assert.deepEqual(parseEpisodeLines('\n\na\nb\n\n\nc\r\nd\n\n', '2', '5'), [
    { season: 2, episode: 5, link: 'a' }, { season: 2, episode: 6, link: 'b' },
    { season: 3, episode: 5, link: 'c' }, { season: 3, episode: 6, link: 'd' }]);
  assert.deepEqual(parseEpisodeLines('   \n', '1', '1'), []);
  assert.deepEqual(parseEpisodeLines('a', 'x', '-3'), [{ season: 1, episode: 1, link: 'a' }]);
});

test('lista de episódios: texto para editar e fontes em comum', () => {
  const item = (season, episode, ...urls) => ({ season, episode, title: `Série · Episódio ${episode}`, series: 'Série', sources: urls.map((url) => ({ url })) });
  const items = [item(2, 1, 'c', 'x'), item(1, 2, 'b', 'x', 'y'), item(1, 1, 'a', 'x')];
  assert.equal(episodeText(items), 'a\nb\n\nc');
  assert.deepEqual(commonExtras(items), ['x']);
  assert.deepEqual(commonExtras([]), []);
  assert.equal(baseTitle(items[0]), 'Série');
  assert.equal(baseTitle({ title: 'Qualquer', series: 'S' }), 'S');
  assert.equal(baseTitle({ title: 'A · B · Ep 3', series: 'S' }), 'A · B');
});
