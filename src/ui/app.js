import { SimplePool } from 'nostr-tools/pool';
import * as nip19 from 'nostr-tools/nip19';
import { h, toast } from './dom.js';
import { bridge } from './native.js';
import { load, save } from './store.js';
import { createPlayer } from './player.js';
import { Catalog, groupSeries, keyOf, seriesKey, compareEpisodes } from '../core/catalog.js';
import { VIDEO_KINDS, CATEGORIES, buildVideoEvent, parseVideoEvent, formFromEvent, isEditable } from '../core/video-event.js';
import { LANGUAGES, languageText } from '../core/languages.js';
import { FILTER_LANGUAGES, matchesLanguage } from '../core/language-filter.js';
import { naddrFor, shareLink } from '../core/share.js';
import { LocalSigner, AmberSigner, normalizePubkey } from '../core/signers.js';
import { DEFAULT_RELAYS, normalizeRelay } from '../core/relays.js';
import { SOURCE_LABELS, parseSource } from '../core/sources.js';
import { STREMSTR_TAG, STREMSTR_RELAYS, SEARCH_RELAYS, SEARCH_TERMS } from '../core/selection.js';
import { ARCHIVE_SHELVES, archiveSearchUrl, archiveDocToItem } from '../core/archive-search.js';

const root = document.getElementById('app');
const nav = document.getElementById('nav');
const pool = new SimplePool();
pool.trackRelays = true; // para saber quais relays têm cada título (dicas do naddr)
const acceptedBy = new Map();
let catalog = new Catalog();
const profiles = new Map();
const settings = {
  relays: load('relays', DEFAULT_RELAYS),
  showNsfw: load('showNsfw', false),
  language: load('contentLanguage', ''), // '' = Geral
  muted: new Set(load('muted', [])),
};

if (!Object.hasOwn(FILTER_LANGUAGES, settings.language)) settings.language = '';

let signer = null;
let stack = [{ name: 'login' }];
let player = null;
let subscriptions = [];
let loading = false;
let renderTimer = null;

// ---------- Rede ----------

function startFeed() {
  subscriptions.forEach((s) => s.close());
  subscriptions = [];
  loading = true;
  // Cada consulta diz em quais relays roda.
  const queries = [
    [readRelays(), { kinds: [1], '#t': [STREMSTR_TAG], limit: 500 }],
    [settings.relays, { kinds: VIDEO_KINDS, '#t': ['equinox'], limit: 500 }],
    ...SEARCH_TERMS.map((term) => [SEARCH_RELAYS, { kinds: [1], search: term, limit: 200 }]),
  ];
  if (signer) queries.push([settings.relays, { kinds: [1, ...VIDEO_KINDS], authors: [signer.pubkey], limit: 300 }]);
  let remaining = queries.length;
  for (const [relays, filter] of queries) {
    let done = false;
    subscriptions.push(pool.subscribeMany(relays, filter, {
      maxWait: 7000,
      onevent: (ev) => { if (catalog.addEvent(ev)) scheduleRender(); },
      oneose: () => {
        if (done) return;
        done = true;
        if (--remaining === 0) { loading = false; loadDeletions(); scheduleRender(); }
      },
    }));
  }
}

// Relays do usuário mais os que o Stremstr consulta. Publicações continuam só nos do usuário.
const readRelays = () => [...new Set([...settings.relays, ...STREMSTR_RELAYS].map(normalizeRelay))];

async function loadDeletions() {
  const authors = [...new Set([...catalog.items.values()].map((i) => i.pubkey))].slice(0, 500);
  if (!authors.length) return;
  const events = await pool.querySync(readRelays(), { kinds: [5], authors, limit: 500 }, { maxWait: 6000 });
  events.forEach((ev) => catalog.addEvent(ev));
  scheduleRender();
}

async function publish(template) {
  if (!signer) throw new Error('Entre com nsec ou Amber para publicar.');
  const event = await signer.signEvent(template);
  const results = await Promise.allSettled(pool.publish(settings.relays, event, { maxWait: 8000 }));
  // O pool resolve com texto de erro quando não consegue conectar.
  const accepted = settings.relays.filter((_, i) => results[i]?.status === 'fulfilled' && !/^(connection failure|connection skipped|duplicate url)/.test(results[i].value));
  const ok = accepted.length;
  acceptedBy.set(event.id, accepted);
  if (!ok) throw new Error('Nenhum relay aceitou o evento. Confira os relays e a conexão.');
  return { event, ok };
}

// Primeiro os relays que sabidamente têm o evento; só na falta deles, os configurados.
function relayHints(item) {
  const known = [...(acceptedBy.get(item.event.id) || []), ...[...(pool.seenOn.get(item.event.id) || [])].map((r) => r.url)];
  return known.length ? known : settings.relays;
}

async function copy(text, message) {
  toast((await bridge.copyText(text)) ? message : 'Não consegui copiar.');
}

async function profileName(pubkey) {
  if (!profiles.has(pubkey)) {
    profiles.set(pubkey, pool.get(readRelays(), { kinds: [0], authors: [pubkey] }, { maxWait: 4000 })
      .then((ev) => {
        const meta = JSON.parse(ev?.content || '{}');
        return String(meta.display_name || meta.name || '').slice(0, 60);
      })
      .catch(() => ''));
  }
  return (await profiles.get(pubkey)) || `${nip19.npubEncode(pubkey).slice(0, 12)}…`;
}

// ---------- Navegação ----------

const view = () => stack[stack.length - 1];

function go(name, params = {}) { stack.push({ name, ...params }); render(); window.scrollTo(0, 0); }
function tab(name) { stack = name === 'home' ? [{ name }] : [{ name: 'home' }, { name }]; render(); window.scrollTo(0, 0); }
function back() {
  if (stack.length < 2) return false;
  stack.pop();
  render();
  return true;
}
window.__equinoxBack = back;
window.__equinoxPause = () => player?.pause();
document.addEventListener('visibilitychange', () => { if (document.hidden) player?.pause(); });

const NAV = [['home', '◐', 'Início'], ['search', '⌕', 'Buscar'], ['publish', '＋', 'Publicar'], ['mylist', '★', 'Minha lista'], ['settings', '☰', 'Ajustes']];

// Só as telas de listagem são redesenhadas quando chegam eventos, para
// não reiniciar o vídeo nem apagar o que está sendo digitado.
function scheduleRender() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => {
    if (view().name === 'home') render();
    else if (view().name === 'search') view().refresh?.();
  }, 350);
}

function render() {
  player?.destroy();
  player = null;
  const current = view();
  bridge.setSecureScreen(current.name === 'login');
  nav.hidden = current.name === 'login';
  nav.replaceChildren(...NAV.map(([name, icon, label]) => h('button', {
    'aria-current': current.name === name ? 'page' : null, onclick: () => tab(name),
  }, h('span', { 'aria-hidden': 'true' }, icon), label)));
  root.replaceChildren(screens[current.name](current));
}

// ---------- Componentes ----------

function poster(item) {
  const box = h('span', { class: 'thumb' }, h('span', { class: 'thumb-title', 'aria-hidden': 'true' }, item.title));
  if (item.image) {
    box.append(h('img', { src: item.image, alt: '', loading: 'lazy', onerror: (e) => e.target.remove() }));
  }
  return box;
}

function card(item) {
  const meta = item.episodes ? `${item.episodes.length} episódio${item.episodes.length > 1 ? 's' : ''}`
    : [item.year, item.sources[0] && SOURCE_LABELS[item.sources[0].type]].filter(Boolean).join(' · ');
  return h('button', { class: 'card', onclick: () => go('detail', { item }) },
    poster(item), h('strong', null, item.title), h('small', null, meta));
}

const FREE_LABEL = 'Conteúdo autoral, de domínio público ou licença livre.';

// O selo é uma declaração de quem publicou; o app não tem como verificá-la.
const freeSeal = () => h('button', {
  type: 'button', class: 'seal', title: FREE_LABEL, 'aria-label': `Selo: ${FREE_LABEL}`,
  onclick: () => toast(`${FREE_LABEL} Declaração de quem publicou.`),
}, h('span', { 'aria-hidden': 'true' }, '✓'));

const grid = (items) => h('div', { class: 'grid' }, items.map(card));
const row = (title, items) => items.length ? h('section', null, h('h2', null, title), h('div', { class: 'row' }, items.slice(0, 20).map(card))) : null;
const header = (title) => h('header', { class: 'top' }, h('button', { class: 'icon', 'aria-label': 'Voltar', onclick: back }, '‹'), h('h1', null, title));

const visible = (opts = {}) => catalog.list({ showNsfw: settings.showNsfw, muted: settings.muted, language: settings.language, ...opts });
const languageNotice = () => (settings.language ? `Filtro de idioma ativo: ${FILTER_LANGUAGES[settings.language]} (mude em Ajustes).` : null);

function archiveShelf(shelf, text = '') {
  const box = h('div', { class: 'shelf' }, h('p', { class: 'muted' }, 'Carregando do Internet Archive…'));
  const { language } = settings;
  let page = 1;
  const items = [];
  const fetchPage = async () => {
    try {
      const response = await fetch(archiveSearchUrl(shelf, text, page, settings.showNsfw, language));
      if (!response.ok) throw new Error();
      const docs = (await response.json()).response?.docs || [];
      items.push(...docs.map((d) => archiveDocToItem(d, shelf)).filter((i) => i && (settings.showNsfw || !i.nsfw) && matchesLanguage(i, language)));
      box.replaceChildren(items.length ? grid(items) : h('p', { class: 'muted' }, language ? 'Nada encontrado no Internet Archive neste idioma.' : 'Nada encontrado no Internet Archive.'),
        docs.length === 30 ? h('button', { class: 'btn ghost wide', onclick: () => { page++; fetchPage(); } }, 'Carregar mais') : '');
    } catch {
      box.replaceChildren(h('p', { class: 'muted' }, 'Não consegui falar com o Internet Archive.'),
        h('button', { class: 'btn ghost', onclick: fetchPage }, 'Tentar de novo'));
    }
  };
  fetchPage();
  return box;
}

// As prateleiras ficam em cache para não serem baixadas de novo a cada redesenho.
const shelves = {};
const cachedShelf = (name) => (shelves[`${name}:${settings.showNsfw}:${settings.language}`] ||= archiveShelf(name));
const ARCHIVE_TABS = { documentario: 'Documentário', internet: 'Internet', classicos: 'Clássicos' };

// ---------- Telas ----------

const screens = {
  login() {
    const input = h('input', { type: 'password', placeholder: 'nsec1…', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': 'Chave privada nsec' });
    const withNsec = (e) => {
      e.preventDefault();
      try {
        const next = new LocalSigner(input.value);
        if (!bridge.saveSession({ method: 'nsec', nsec: input.value.trim() })) toast('Não consegui salvar a chave. Ela valerá só até fechar o app.');
        input.value = '';
        enter(next);
      } catch (error) { toast(error.message); }
    };
    const amberButton = h('button', { class: 'btn primary wide', onclick: async () => {
      if (!bridge.signerAvailable()) { toast(bridge.isAndroid ? 'Nenhum signer NIP-55 encontrado. Instale o Amber.' : 'O Amber só funciona no app Android.'); return; }
      amberButton.disabled = true;
      try {
        const response = await bridge.getPublicKey();
        const next = new AmberSigner(bridge, normalizePubkey(response.result), response.package);
        bridge.saveSession({ method: 'amber', pubkey: next.pubkey, packageName: next.packageName });
        enter(next);
      } catch (error) { toast(error.message); } finally { amberButton.disabled = false; }
    } }, 'Entrar com Amber');
    return h('div', { class: 'login' },
      h('img', { src: 'logo.svg', alt: '', class: 'logo' }),
      h('h1', null, 'Equinox'),
      h('p', null, 'Filmes, séries e anime no Nostr.'),
      amberButton,
      h('p', { class: 'hint' }, 'Recomendado: sua chave privada nunca entra no Equinox.'),
      h('form', { onsubmit: withNsec }, input, h('button', { class: 'btn wide', type: 'submit' }, 'Entrar com nsec')),
      h('p', { class: 'hint' }, 'A nsec é cifrada com o Android Keystore e fica só neste aparelho.'),
      h('button', { class: 'btn ghost wide', onclick: () => enter(null) }, 'Explorar sem entrar'));
  },

  home(state) {
    const selected = state.category || '';
    const chips = h('div', { class: 'chips' }, [['', 'Tudo'], ...Object.entries(CATEGORIES), ...Object.entries(ARCHIVE_TABS)].map(([key, label]) =>
      h('button', { class: 'chip', 'aria-pressed': String(selected === key), onclick: () => { state.category = key; render(); } }, label)));
    const page = h('div', null, h('header', { class: 'top brand' }, h('img', { src: 'logo.svg', alt: '' }), h('h1', null, 'Equinox'),
      h('button', { class: 'icon', 'aria-label': 'Atualizar', onclick: () => { startFeed(); toast('Atualizando…'); } }, '↻')), chips);
    if (settings.language) page.append(h('p', { class: 'muted' }, languageNotice()));
    // Com muitas abas, a barra volta ao começo a cada redesenho: mantém a aba escolhida visível.
    requestAnimationFrame(() => {
      const on = chips.querySelector('[aria-pressed="true"]')?.getBoundingClientRect();
      const bar = chips.getBoundingClientRect();
      if (on) chips.scrollLeft += on.left + on.width / 2 - (bar.left + bar.width / 2);
    });

    if (Object.hasOwn(ARCHIVE_TABS, selected)) {
      const classics = selected === 'classicos';
      const shelf = classics ? state.shelf || 'filme' : selected;
      page.append(h('p', { class: 'muted' }, 'Direto do Internet Archive. Os direitos de cada obra variam: confira a página do item.'));
      if (classics) {
        page.append(h('div', { class: 'chips' }, Object.entries(ARCHIVE_SHELVES).filter(([, s]) => s.classic).map(([key, s]) =>
          h('button', { class: 'chip', 'aria-pressed': String(shelf === key), onclick: () => { state.shelf = key; render(); } }, s.label))));
      }
      page.append(cachedShelf(shelf));
      return page;
    }

    const items = visible(selected ? { category: selected } : {});
    const categorized = groupSeries(items);
    if (!categorized.length) {
      page.append(h('div', { class: 'empty' },
        h('p', null, loading ? 'Buscando vídeos nos relays…' : 'Ainda não há títulos desta categoria nos seus relays.'),
        loading ? null : h('button', { class: 'btn primary', onclick: () => { state.category = 'classicos'; render(); } }, 'Ver os Clássicos'),
        loading ? null : h('button', { class: 'btn ghost', onclick: () => tab('publish') }, 'Publicar o primeiro')));
    } else {
      const hero = categorized.find((i) => i.image) || categorized[0];
      page.append(h('button', { class: 'hero', onclick: () => go('detail', { item: hero }) },
        poster(hero), h('span', { class: 'hero-text' }, h('small', null, CATEGORIES[hero.category]), h('strong', null, hero.title))));
      if (selected) page.append(grid(categorized));
      else page.append(...Object.entries(CATEGORIES).map(([key, label]) => row(label, categorized.filter((i) => i.category === key))).filter(Boolean));
    }
    return page;
  },

  search(state) {
    const results = h('div');
    const refresh = () => {
      const q = (state.query || '').trim();
      const found = q ? groupSeries(visible({ query: q })) : [];
      results.replaceChildren(!q ? h('p', { class: 'muted' }, 'Busque por título, série ou hashtag.')
        : found.length ? grid(found) : h('p', { class: 'muted' }, 'Nenhum resultado nos vídeos carregados dos relays.'));
      if (settings.language) results.append(h('p', { class: 'muted' }, languageNotice()));
    };
    state.refresh = refresh;
    const input = h('input', { type: 'search', placeholder: 'Buscar…', 'aria-label': 'Buscar', value: state.query || '', oninput: (e) => { state.query = e.target.value; archive.replaceChildren(archiveButton); refresh(); } });
    const archive = h('div');
    const archiveButton = h('button', { class: 'btn ghost wide', onclick: () => {
      if (!input.value.trim()) { toast('Digite o que procurar.'); return; }
      archive.replaceChildren(...Object.entries(ARCHIVE_SHELVES).flatMap(([key, s]) => [h('h2', null, `Internet Archive: ${s.label}`), archiveShelf(key, input.value)]));
    } }, 'Buscar também no Internet Archive');
    archive.append(archiveButton);
    refresh();
    return h('div', null, h('header', { class: 'top' }, h('h1', null, 'Buscar')), input, results, archive);
  },

  detail(state) {
    const { item } = state;
    // Recalcula os episódios para incluir os que chegaram depois.
    const key = seriesKey(item);
    const episodes = key ? [...catalog.items.values()].filter((i) => seriesKey(i) === key && (settings.showNsfw || !i.nsfw) && (i.id === item.id || matchesLanguage(i, settings.language))).sort(compareEpisodes) : [];
    if (key && !episodes.length) episodes.push(...(item.episodes || [item]));
    const chosen = state.active || episodes[0] || item;
    const active = catalog.get(keyOf(chosen)) || chosen;
    player = createPlayer(active, keyOf(active));

    const saved = load('mylist', []);
    const savedKey = keyOf(active);
    let inList = saved.some((e) => e.key === savedKey);
    const listButton = h('button', { class: 'btn', onclick: () => {
      const list = load('mylist', []).filter((e) => e.key !== savedKey);
      inList = !inList;
      if (inList) list.unshift({ key: savedKey, item: { ...active, episodes: null } });
      save('mylist', list);
      listButton.textContent = inList ? '★ Na minha lista' : '☆ Minha lista';
    } }, inList ? '★ Na minha lista' : '☆ Minha lista');

    const author = h('p', { class: 'muted' });
    if (active.pubkey) {
      author.textContent = 'Publicado por …';
      profileName(active.pubkey).then((name) => { author.textContent = `Publicado por ${name}`; });
    } else author.textContent = 'Fonte: Internet Archive';

    const actions = [listButton];
    if (active.event && active.address) {
      actions.push(
        h('button', { class: 'btn ghost', onclick: () => copy(naddrFor(active, relayHints(active)), 'naddr copiado.') }, 'Copiar naddr'),
        h('button', { class: 'btn ghost', onclick: () => copy(shareLink(naddrFor(active, relayHints(active))), 'Link copiado.') }, 'Copiar link'));
    }
    if (active.pubkey && signer?.pubkey === active.pubkey) {
      if (isEditable(active)) {
        actions.push(h('button', { class: 'btn ghost', onclick: () => go('publish', { editing: active.event }) }, 'Editar'));
      }
      actions.push(h('button', { class: 'btn ghost', onclick: async (e) => {
        const button = e.currentTarget;
        if (button.dataset.armed !== '1') { button.dataset.armed = '1'; button.textContent = 'Toque de novo para excluir'; return; }
        const tags = [['e', active.id], ['k', String(active.kind)]];
        if (active.address) tags.push(['a', active.address]);
        try {
          const { event } = await publish({ kind: 5, created_at: now(), tags, content: '' });
          catalog.addEvent(event);
          toast('Pedido de exclusão enviado. Nem todo relay é obrigado a apagar.');
          back();
        } catch (error) { toast(error.message); }
      } }, 'Excluir publicação'));
    } else if (active.pubkey) {
      actions.push(h('button', { class: 'btn ghost', onclick: () => {
        settings.muted.add(active.pubkey);
        save('muted', [...settings.muted]);
        toast('Autor silenciado neste aparelho.');
        back();
      } }, 'Silenciar autor'));
      if (signer) {
        const reason = h('select', { 'aria-label': 'Motivo da denúncia' }, [['', 'Denunciar…'], ['illegal', 'Conteúdo ilegal'], ['nudity', 'Nudez sem aviso'], ['spam', 'Spam'], ['malware', 'Link malicioso'], ['other', 'Outro motivo']]
          .map(([value, label]) => h('option', { value }, label)));
        reason.addEventListener('change', async () => {
          if (!reason.value) return;
          try {
            await publish({ kind: 1984, created_at: now(), tags: [['e', active.id, reason.value], ['p', active.pubkey]], content: '' });
            toast('Denúncia enviada.');
          } catch (error) { toast(error.message); }
          reason.value = '';
        });
        actions.push(reason);
      }
    }

    return h('div', null, header(item.series || item.title), player.element,
      h('h2', { class: 'title' }, active.title), author,
      active.language ? h('p', { class: 'muted' }, `Idioma: ${languageText(active)}`) : null,
      h('div', { class: 'actions' }, actions),
      active.summary || active.free ? h('div', { class: 'description' },
        active.free ? freeSeal() : null,
        active.summary ? h('p', { class: 'summary' }, active.summary) : null) : null,
      episodes.length > 1 ? h('section', null, h('h2', null, 'Episódios'), episodes.map((ep) => h('button', {
        class: 'file', 'aria-pressed': String(ep.id === active.id), onclick: () => { state.active = ep; render(); window.scrollTo(0, 0); },
      }, `T${ep.season ?? 1}${ep.episode === null ? '' : ` E${ep.episode}`} · ${ep.title}`))) : null);
  },

  publish(state) {
    if (!signer) {
      return h('div', { class: 'empty' }, h('h1', null, 'Publicar'), h('p', null, 'Entre com Amber ou nsec para publicar.'),
        h('button', { class: 'btn primary', onclick: logout }, 'Fazer login'));
    }
    const editing = state.editing || null;
    const form = (state.form ||= editing ? formFromEvent(editing) : { category: 'filme', language: '' });
    const field = (label, name, el) => {
      el.value = form[name] || el.value || '';
      el.addEventListener('input', () => { form[name] = el.value; });
      return h('label', null, label, el);
    };
    const detected = h('ul', { class: 'detected' });
    const links = field('Links do vídeo (um por linha; o primeiro é o preferido)', 'links', h('textarea', { rows: '3', placeholder: 'https://…' }));
    const linkInput = links.querySelector('textarea');
    // Na edição, links que já estavam no evento continuam válidos mesmo sem extensão.
    const knownSources = editing ? parseVideoEvent(editing).sources : [];
    const preview = () => {
      const lines = (form.links || '').split(/\s+/).filter(Boolean);
      detected.replaceChildren(...lines.map((link, index) => {
        const source = knownSources.find((s) => s.url === link) || parseSource(link);
        const name = source ? SOURCE_LABELS[source.type] : 'Link não aceito';
        return h('li', { class: source ? 'ok' : 'bad' },
          h('span', null, `${source ? '✓' : '✗'} ${index + 1}. ${name}${source && index === 0 ? ' (preferido)' : ''}`),
          source && index > 0 ? h('button', { type: 'button', class: 'chip', 'aria-label': `Tornar o link ${index + 1} preferido`, onclick: () => {
            form.links = [link, ...lines.filter((_, n) => n !== index)].join('\n');
            linkInput.value = form.links;
            preview();
          } }, 'Tornar preferido') : null);
      }));
    };
    links.addEventListener('input', preview);
    const originField = field('Link da fonte original (opcional)', 'originUrl', h('input', { type: 'url', placeholder: 'https://…' }));
    const languageNameField = field('Qual idioma? (opcional)', 'languageName', h('input', { maxlength: '60' }));
    const language = field('Idioma', 'language', h('select', { 'aria-label': 'Idioma' }, h('option', { value: '' }, 'Não informado'),
      Object.entries(LANGUAGES).map(([value, label]) => h('option', { value }, label))));
    language.addEventListener('input', () => { languageNameField.hidden = form.language !== 'other'; });
    languageNameField.hidden = form.language !== 'other';
    const episodeBox = h('div', null,
      field('Nome da série (repita igual em todos os episódios)', 'series', h('input', {})),
      h('div', { class: 'pair' }, field('Temporada', 'season', h('input', { inputmode: 'numeric' })), field('Episódio', 'episode', h('input', { inputmode: 'numeric' }))));
    const category = field('Categoria', 'category', h('select', {}, Object.entries(CATEGORIES).map(([k, v]) => h('option', { value: k }, v === 'Anime' ? v : v.replace(/s$/, '')))));
    category.addEventListener('input', () => { episodeBox.hidden = form.category === 'filme'; });
    episodeBox.hidden = form.category === 'filme';
    const nsfw = h('input', { type: 'checkbox', checked: Boolean(form.nsfw), onchange: (e) => { form.nsfw = e.target.checked; } });
    const free = h('input', { type: 'checkbox', checked: Boolean(form.free), onchange: (e) => { form.free = e.target.checked; } });
    const submit = h('button', { class: 'btn primary wide', type: 'submit' }, editing ? 'Salvar alterações' : 'Publicar');
    preview();
    return h('div', null, editing ? header('Editar publicação') : h('header', { class: 'top' }, h('h1', null, 'Publicar')),
      h('p', { class: 'muted' }, 'Aceita YouTube, Odysee, Internet Archive, pomf e arquivos de vídeo https de servidores de mídia do Nostr. O Equinox publica o link, não envia o arquivo.'),
      h('form', { onsubmit: async (e) => {
        e.preventDefault();
        submit.disabled = true;
        try {
          if (editing) await assertLatest(editing);
          const { event, ok } = await publish(buildVideoEvent(form, now(), undefined, editing));
          catalog.addEvent(event);
          const saved = parseVideoEvent(event);
          if (editing) updateSavedEntry(saved);
          toast(`${editing ? 'Alterações salvas' : 'Publicado'} em ${ok} relay${ok > 1 ? 's' : ''}.`);
          state.form = null;
          // Se a pessoa saiu da tela enquanto o signer respondia, não a puxa de volta.
          if (view() !== state) return;
          stack = [{ name: 'home' }];
          go('detail', { item: saved, active: saved });
        } catch (error) { toast(error.message); submit.disabled = false; }
      } },
      field('Título', 'title', h('input', { maxlength: '200' })), category, episodeBox, language, languageNameField, links, detected, originField,
      field('Capa (link https, opcional)', 'image', h('input', { type: 'url' })),
      field('Sinopse', 'summary', h('textarea', { rows: '4' })),
      field('Hashtags', 'hashtags', h('input', { placeholder: 'acao ficcao' })),
      h('label', { class: 'check' }, nsfw, 'Conteúdo adulto ou sensível'),
      h('label', { class: 'check' }, free, FREE_LABEL),
      submit));
  },

  mylist() {
    const entries = load('mylist', []);
    const sync = signer ? h('div', { class: 'actions' },
      h('button', { class: 'btn ghost', onclick: backupList }, 'Salvar no Nostr'),
      h('button', { class: 'btn ghost', onclick: restoreList }, 'Restaurar do Nostr')) : null;
    return h('div', null, h('header', { class: 'top' }, h('h1', null, 'Minha lista')),
      entries.length ? grid(entries.map((e) => e.item)) : h('p', { class: 'muted' }, 'Toque em “☆ Minha lista” num título para guardá-lo aqui.'),
      sync, signer ? h('p', { class: 'muted' }, 'A cópia no Nostr é pública: qualquer pessoa pode ver o que você salvou.') : null);
  },

  settings() {
    const toggle = (key, label) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: settings[key], onchange: (e) => { settings[key] = e.target.checked; save(key, settings[key]); } }), label);
    const languageSelect = () => {
      const select = h('select', { 'aria-label': 'Idioma do conteúdo', onchange: () => { settings.language = select.value; save('contentLanguage', select.value); } },
        h('option', { value: '' }, 'Geral'), Object.entries(FILTER_LANGUAGES).map(([value, label]) => h('option', { value }, label)));
      select.value = settings.language;
      return h('label', null, 'Idioma do conteúdo', select);
    };
    const input = h('input', { placeholder: 'wss://relay.exemplo.com', 'aria-label': 'Novo relay', autocapitalize: 'off' });
    const setRelays = (relays) => {
      pool.close(settings.relays);
      settings.relays = relays;
      save('relays', relays);
      catalog = new Catalog();
      startFeed();
      render();
    };
    return h('div', null, h('header', { class: 'top' }, h('h1', null, 'Ajustes')),
      h('h2', null, 'Conta'),
      signer ? h('p', { class: 'key' }, nip19.npubEncode(signer.pubkey)) : null,
      h('p', { class: 'muted' }, signer ? `Login: ${signer.method === 'amber' ? 'Amber (NIP-55)' : 'nsec'}` : 'Navegando sem login.'),
      h('button', { class: 'btn', onclick: logout }, signer ? 'Sair e apagar o login deste aparelho' : 'Fazer login'),
      h('h2', null, 'Conteúdo'),
      languageSelect(),
      h('p', { class: 'muted' }, '“Geral” mostra tudo. Ao escolher um idioma, aparecem os títulos marcados nesse idioma ou como Universal e os que o citam no texto. Os demais ficam ocultos, menos na Minha lista.'),
      toggle('showNsfw', 'Mostrar conteúdo marcado como adulto (18+)'),
      settings.muted.size ? h('button', { class: 'btn ghost', onclick: () => { settings.muted.clear(); save('muted', []); render(); } }, `Reativar ${settings.muted.size} autor(es) silenciado(s)`) : null,
      h('h2', null, 'Relays'),
      h('p', { class: 'muted' }, `Além destes, a leitura usa os relays do Stremstr (${STREMSTR_RELAYS.join(', ')}) e de busca (${SEARCH_RELAYS.join(', ')}).`),
      h('ul', { class: 'relays' }, settings.relays.map((url) => h('li', null, h('span', null, url),
        h('button', { class: 'icon', 'aria-label': `Remover ${url}`, onclick: () => {
          if (settings.relays.length < 2) { toast('Mantenha pelo menos um relay.'); return; }
          setRelays(settings.relays.filter((r) => r !== url));
        } }, '×')))),
      h('form', { class: 'pair', onsubmit: (e) => {
        e.preventDefault();
        const url = normalizeRelay(input.value);
        if (!url) { toast('Use um endereço wss:// válido.'); return; }
        if (!settings.relays.includes(url)) setRelays([...settings.relays, url]);
      } }, input, h('button', { class: 'btn', type: 'submit' }, 'Adicionar')),
      h('button', { class: 'btn ghost', onclick: () => setRelays([...DEFAULT_RELAYS]) }, 'Restaurar relays padrão'),
      h('h2', null, 'Sobre'),
      h('p', { class: 'muted' }, `Equinox ${__APP_VERSION__}, software livre sob GPL-3.0-or-later. O app não hospeda vídeos nem tem servidor próprio: o conteúdo vem dos relays e das fontes que você acessa.`));
  },
};

// ---------- Ações ----------

const now = () => Math.floor(Date.now() / 1000);

// Evita que uma edição feita sobre uma cópia antiga apague outra mais nova (de outro aparelho).
async function assertLatest(previous) {
  const d = previous.tags.find((t) => t[0] === 'd')?.[1] || '';
  const found = await pool.querySync(settings.relays, { kinds: [previous.kind], authors: [previous.pubkey], '#d': [d] }, { maxWait: 4000 });
  found.forEach((ev) => catalog.addEvent(ev));
  const current = catalog.get(`${previous.kind}:${previous.pubkey}:${d}`);
  if (current && current.createdAt > previous.created_at) {
    throw new Error('Há uma versão mais nova desta publicação. Volte, abra-a de novo e edite.');
  }
}

function updateSavedEntry(item) {
  const key = keyOf(item);
  save('mylist', load('mylist', []).map((e) => (e.key === key ? { key, item } : e)));
}

const LIST_ID = 'equinox-lista';

async function backupList() {
  const entries = load('mylist', []);
  if (!entries.length) { toast('A lista está vazia. Nada foi enviado.'); return; }
  const tags = [['d', LIST_ID], ['title', 'Minha lista no Equinox']];
  for (const { item } of entries) {
    if (item.address) tags.push(['a', item.address]);
    else if (item.pubkey) tags.push(['e', item.id]);
    else tags.push(['r', item.sources[0].url]);
  }
  try {
    await publish({ kind: 30003, created_at: now(), tags, content: '' });
    toast('Lista salva no Nostr.');
  } catch (error) { toast(error.message); }
}

async function restoreList() {
  toast('Procurando sua lista…');
  const lists = await pool.querySync(settings.relays, { kinds: [30003], authors: [signer.pubkey], '#d': [LIST_ID] }, { maxWait: 6000 });
  const latest = lists.sort((a, b) => b.created_at - a.created_at)[0];
  if (!latest) { toast('Nenhuma lista encontrada.'); return; }
  const found = [];
  for (const [type, value] of latest.tags) {
    let filter = null;
    if (type === 'e') filter = { ids: [value] };
    if (type === 'a') {
      const [kind, author, ...d] = value.split(':');
      filter = { kinds: [Number(kind)], authors: [author], '#d': [d.join(':')] };
    }
    if (filter) {
      const events = await pool.querySync(settings.relays, filter, { maxWait: 4000 });
      const item = events.sort((a, b) => b.created_at - a.created_at).map(parseVideoEvent).find(Boolean);
      if (item) found.push({ key: keyOf(item), item });
    }
    if (type === 'r') {
      const source = parseSource(value);
      if (source?.type === 'archive') {
        const item = archiveDocToItem({ identifier: source.id }, 'filme');
        found.push({ key: item.id, item });
      }
    }
  }
  const merged = new Map([...load('mylist', []), ...found].map((e) => [e.key, e]));
  save('mylist', [...merged.values()]);
  toast(`${found.length} título(s) restaurado(s).`);
  if (view().name === 'mylist') render();
}

function enter(next) {
  signer = next;
  stack = [{ name: 'home' }];
  startFeed();
  render();
}

function logout() {
  bridge.clearSession();
  signer = null;
  subscriptions.forEach((s) => s.close());
  catalog = new Catalog();
  stack = [{ name: 'login' }];
  render();
}

function boot() {
  try {
    const session = bridge.loadSession();
    if (session?.method === 'nsec') { enter(new LocalSigner(session.nsec)); return; }
    if (session?.method === 'amber') { enter(new AmberSigner(bridge, session.pubkey, session.packageName)); return; }
  } catch {
    bridge.clearSession();
    toast('Não consegui recuperar o login. Entre novamente.');
  }
  render();
}

boot();
