import test from 'node:test';
import assert from 'node:assert/strict';
import { planEpisodes, blocksFromItems, commonExtras, baseTitle } from '../src/core/episodes.js';

test('episódios: um bloco por temporada, numeração a partir do primeiro e linhas em branco ignoradas', () => {
  assert.deepEqual(planEpisodes([{ season: '', first: '', text: 'a\n\nb\n c \n' }]), [
    { season: 1, episode: 1, link: 'a', alternates: [] }, { season: 1, episode: 2, link: 'b', alternates: [] }, { season: 1, episode: 3, link: 'c', alternates: [] }]);
  assert.deepEqual(planEpisodes([{ season: '2', first: '5', text: 'a\nb' }, { season: '3', first: '1', text: 'c' }]).map((e) => [e.season, e.episode, e.link]),
    [[2, 5, 'a'], [2, 6, 'b'], [3, 1, 'c']]);
  assert.deepEqual(planEpisodes([{ season: 'x', first: '-3', text: 'a' }, { text: '  \n' }]).map((e) => [e.season, e.episode]), [[1, 1]]);
});

test('episódios: depois do primeiro endereço da linha vêm só as alternativas daquele episódio', () => {
  const [one, two] = planEpisodes([{ season: '1', first: '1', text: 'a b, c\nd' }]);
  assert.deepEqual([one.link, one.alternates, one.episode], ['a', ['b', 'c'], 1]);
  assert.deepEqual([two.link, two.alternates, two.episode], ['d', [], 2]);
});

test('episódios: blocos para editar e fontes em comum', () => {
  const item = (season, episode, ...urls) => ({ season, episode, title: `Série · Episódio ${episode}`, series: 'Série', sources: urls.map((url) => ({ url })) });
  const items = [item(2, 4, 'c', 'x'), item(1, 2, 'b', 'x', 'y'), item(1, 1, 'a', 'x')];
  assert.deepEqual(blocksFromItems(items), [{ season: '1', first: '1', text: 'a\nb' }, { season: '2', first: '4', text: 'c' }]);
  assert.deepEqual(commonExtras(items), ['x']);
  // Um episódio que carrega os endereços de outros episódios não os transforma em "fontes em comum".
  const messy = [item(1, 1, 'a', 'b', 'c'), item(1, 2, 'b', 'a', 'c'), item(1, 3, 'c', 'a', 'b')];
  assert.deepEqual(commonExtras(messy), []);
  assert.deepEqual(commonExtras([item(1, 1, 'a', 'x')]), []);
  assert.equal(baseTitle(items[0]), 'Série');
  assert.equal(baseTitle({ title: 'Qualquer', series: 'S' }), 'S');
});
