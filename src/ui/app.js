import { SimplePool } from 'nostr-tools/pool';
import * as nip19 from 'nostr-tools/nip19';
import { h, toast, icon } from './dom.js';
import { privateListTemplate, publicListTemplate, readPrivateList, privateFollowsTemplate, readPrivateFollows, cleanFollows, FOLLOWS_ID, FOLLOWS_KIND, listRefs, matchLocal, PRIVATE_LIST_ID, PUBLIC_LIST_ID, LIST_KIND } from '../core/mylist.js';
import { bridge } from './native.js';
import { load, save } from './store.js';
import { dock } from './dock.js';
import { Catalog, blockPosts, blockedPosts, groupSeries, keyOf, seriesKey, compareEpisodes } from '../core/catalog.js';
import { tvButton } from './tvlink.js';
import { receiverMode, setReceiverMode, showReceiver, receiverBack } from './receiver.js';
import { createProfileStore, avatar, picture, setBadgeSource, refreshBadges, markMedal } from './profiles.js';
import { BADGE_LEVELS, badgeFor, badgeLevel, donorTotals } from '../core/badges.js';
import { donationTotals, rankByDonations } from '../core/engagement.js';
import { createSocial } from './social.js';
import { richText } from './richtext.js';
import { createUploadPanel } from './uploader.js';
import { userServers, SERVER_LIST_KIND } from '../core/media.js';
import { classifyQuery, resolveNip05, profileMatches } from '../core/lookup.js';
import { normalizeStore, upsertAccount, removeAccount, findAccount } from '../core/accounts.js';
import { VIDEO_KINDS, linesOf, formTags, addTag, standardTag, CATEGORY_TAGS, CATEGORIES, COUNTRIES, FORMAT_SINGULAR, STYLE_SINGULAR, buildVideoEvent, parseVideoEvent, formFromEvent, isEditable, isSelected, addressOf, ignoredHashtags, redundantHashtags } from '../core/video-event.js';
import { planEpisodes, blocksFromItems, commonExtras, baseTitle, MAX_EPISODES } from '../core/episodes.js';
import { LANGUAGES, languageText } from '../core/languages.js';
import { FILTER_LANGUAGES, matchesLanguage } from '../core/language-filter.js';
import { naddrFor, shareLink } from '../core/share.js';
import { LocalSigner, AmberSigner, normalizePubkey } from '../core/signers.js';
import { DEFAULT_RELAYS, normalizeRelay } from '../core/relays.js';
import { SOURCE_LABELS, parseSource, safeHttpsUrl } from '../core/sources.js';
import { STREMSTR_TAG, STREMSTR_RELAYS, SEARCH_RELAYS } from '../core/selection.js';
import { ARCHIVE_SHELVES, archiveSearchUrl, archiveDocToItem } from '../core/archive-search.js';
import { noteFilter, notesFor, unwrapGift, readOne, isUnread, unreadCount, baselineState, readState, pillText } from '../core/notes.js';
import { translationControl, translateAll, translationSettingsBox } from './translate.js';
import { t, setUiLanguage, uiLanguage, detectUiLanguage, UI_LANGUAGES } from '../core/i18n.js';
import { buildRepost } from '../core/social.js';
import { AMOUNTS, fetchPayParams, buildZapRequest, requestInvoice, parseNwc, payWithNwc } from '../core/lightning.js';
import { buildProfileEvent, profileForm, parseProfile, latestEvent, lightningTarget } from '../core/profile.js';
import { readCachedEvents, writeCachedEvents, clearCachedEvents } from './cache.js';
import { buildDirectMessage, buildDirectMessages, dmRelaysFrom, DM_RELAYS_KIND, MAX_SUGGESTION } from '../core/dm.js';
import { PROPOSAL_MAX, MAX_REQUEST_SATS, proposalTags, proposalContent, parseProposal, threadsOf } from '../core/proposal.js';
import { SHARE_LINK_BASE } from '../core/share.js';
import { REPO_URL, EQUINOX_DONATION, EQUINOX_NPUB, EQUINOX_LIBERMEDIA, LIBERMEDIA_URL, MAKORE_URL, AMBER_RELEASES_URL, AMBER_FDROID_URL } from '../core/links.js';

const root = document.getElementById('app');
const nav = document.getElementById('nav');
const pool = new SimplePool();
pool.trackRelays = true; // para saber quais relays têm cada título (dicas do naddr)
const acceptedBy = new Map();
blockPosts(load('deletedPosts', []));
let catalog = new Catalog();
const profiles = createProfileStore((filter) => pool.querySync(readRelays(), filter, { maxWait: 4000 }));
let accounts = { accounts: [], active: null, nwc: {} };
const settings = {
  relays: load('relays', DEFAULT_RELAYS),
  showNsfw: load('showNsfw', false),
  language: load('contentLanguage', ''), // '' = todos os idiomas
  muted: new Set(load('muted', [])),
};

if (!Object.hasOwn(FILTER_LANGUAGES, settings.language)) settings.language = '';

// O inglês é o idioma principal; o português é escolhido em Ajustes.
function applyUiLanguage(code) {
  const language = setUiLanguage(code);
  document.documentElement.lang = language === 'pt' ? 'pt-BR' : language;
}
// Na primeira abertura, vale o idioma do aparelho (o navegador do app o repassa); depois, a escolha da pessoa em Ajustes.
{
  const chosen = load('uiLanguage', null);
  const language = Object.hasOwn(UI_LANGUAGES, chosen) ? chosen : detectUiLanguage(navigator.languages?.length ? navigator.languages : [navigator.language]);
  if (chosen === null) save('uiLanguage', language);
  applyUiLanguage(language);
}

let signer = null;
let stack = [{ name: 'login' }];
let social = null;
let subscriptions = [];
let loading = false;
let renderTimer = null;
let cacheTimer = null;

// Guarda os títulos para a próxima abertura; depois de uma pausa, para não gravar a cada evento.
function scheduleCacheSave() {
  clearTimeout(cacheTimer);
  cacheTimer = setTimeout(() => writeCachedEvents([...catalog.items.values()].map((i) => i.event).filter(Boolean)), 4000);
}

// Primeira abertura da sessão: mostra o que estava guardado enquanto os relays respondem.
async function restoreCache(target) {
  const events = await readCachedEvents();
  if (!events.length || target !== catalog) return;
  let added = 0;
  for (const ev of events) if (catalog.addEvent(ev)) added += 1;
  if (added) scheduleRender();
}

// ---------- Rede ----------

function startFeed() {
  refreshNotes();
  subscriptions.forEach((s) => s.close());
  subscriptions = [];
  loading = true;
  // Cada consulta diz em quais relays roda.
  const queries = [
    [readRelays(), { kinds: [1], '#t': [STREMSTR_TAG], limit: 500 }],
    [settings.relays, { kinds: VIDEO_KINDS, '#t': ['equinox'], limit: 500 }],
  ];
  if (signer) queries.push([settings.relays, { kinds: [1, ...VIDEO_KINDS], authors: [signer.pubkey], limit: 300 }]);
  let remaining = queries.length;
  for (const [relays, filter] of queries) {
    let done = false;
    subscriptions.push(pool.subscribeMany(relays, filter, {
      maxWait: 7000,
      onevent: (ev) => { if (catalog.addEvent(ev)) { scheduleRender(); scheduleCacheSave(); } },
      oneose: () => {
        if (done) return;
        done = true;
        if (--remaining === 0) { loading = false; loadDeletions(); scheduleRender(); scheduleCacheSave(); }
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
  scheduleCacheSave(); // grava já sem os títulos excluídos
}

async function publish(template, { grace = 1200 } = {}) {
  if (!signer) throw new Error(t('Sign in with nsec or Amber to publish.'));
  const event = await signer.signEvent(template);
  // Confirma assim que o primeiro relay aceitar; os outros continuam em segundo plano e entram em `acceptedBy` quando responderem.
  // O pool resolve com texto de erro quando não consegue conectar.
  const accepted = [];
  acceptedBy.set(event.id, accepted);
  const relays = settings.relays;
  const answers = pool.publish(relays, event, { maxWait: 8000 }).map((attempt, i) => attempt.then(
    (reply) => { const good = !/^(connection failure|connection skipped|duplicate url)/.test(String(reply)); if (good) accepted.push(relays[i]); return good; },
    () => false));
  const first = await new Promise((resolve) => {
    let pending = answers.length;
    if (!pending) resolve(false);
    answers.forEach((answer) => answer.then((good) => { if (good) resolve(true); else if (--pending === 0) resolve(false); }));
  });
  if (!first) throw new Error(t('No relay accepted the event. Check your relays and connection.'));
  // Uma folga curta para contar os outros relays; reações e comentários passam grace 0 e confirmam já.
  if (grace) await Promise.race([Promise.all(answers), new Promise((done) => setTimeout(done, grace))]);
  const ok = accepted.length;
  return { event, ok };
}

const commentRelays = (item) => [...new Set([...readRelays(), ...[...(pool.seenOn.get(item.id) || [])].map((r) => normalizeRelay(r.url)).filter(Boolean)])];

// Primeiro os relays que sabidamente têm o evento; só na falta deles, os configurados.
function relayHints(item) {
  const known = [...(acceptedBy.get(item.event.id) || []), ...[...(pool.seenOn.get(item.event.id) || [])].map((r) => r.url)];
  return known.length ? known : settings.relays;
}

async function copy(text, message) {
  toast((await bridge.copyText(text)) ? message : t('Could not copy.'));
}

const fetchProfileEvent = async (pubkey, maxWait) => latestEvent(
  (await pool.querySync(readRelays(), { kinds: [0], authors: [pubkey] }, { maxWait }))
    .filter((ev) => ev.pubkey === pubkey && ev.kind === 0));

/** Servidores de mídia que a conta publicou (kind 10063, BUD-03). */
const mediaServerList = async (pubkey) => userServers(
  await pool.querySync(settings.relays, { kinds: [SERVER_LIST_KIND], authors: [pubkey] }, { maxWait: 4000 }), pubkey);

const displayName = (profile, pubkey) => String(profile.display_name || profile.name || '').slice(0, 60)
  || `${nip19.npubEncode(pubkey).slice(0, 12)}…`;

/** "Doar ao Equinox" e o perfil do Equinox no LiberMedia, lado a lado e do mesmo tamanho. */
/** "Enviar sugestão": mensagem direta (NIP-17) para o perfil do Equinox. */
function suggestionBox() {
  const to = nip19.decode(EQUINOX_NPUB).data;
  const input = h('textarea', { maxlength: String(MAX_SUGGESTION), rows: '5', 'aria-label': t('Your suggestion'), placeholder: t('Write your suggestion for Equinox') });
  const send = h('button', { class: 'btn primary', type: 'submit' }, t('Send message'));
  const panel = h('form', { class: 'suggest-panel', hidden: true, onsubmit: async (e) => {
    e.preventDefault();
    if (!signer) { toast(t('Sign in with nsec or Amber to send a message.')); return; }
    if (!input.value.trim()) { toast(t('Write a message first.')); return; }
    send.disabled = true;
    send.textContent = t('Sending...');
    try {
      const listed = await pool.querySync([...new Set([...settings.relays, ...DEFAULT_RELAYS])], { kinds: [DM_RELAYS_KIND], authors: [to] }, { maxWait: 4000 }).catch(() => []);
      const relays = dmRelaysFrom(listed, to, [...new Set([...DEFAULT_RELAYS.slice(0, 3), ...settings.relays])]);
      const wrap = await buildDirectMessage({ signer, to, text: input.value, now: now() });
      const results = await Promise.allSettled(pool.publish(relays, wrap, { maxWait: 8000 }));
      if (!results.some((r) => r.status === 'fulfilled' && !/^(connection failure|connection skipped|duplicate url)/.test(r.value))) throw new Error(t('No relay accepted the message. Try again.'));
      input.value = '';
      panel.hidden = true;
      button.setAttribute('aria-expanded', 'false');
      toast(t('Message sent. Thank you!'));
    } catch (error) { toast(error.message); } finally { send.disabled = false; send.textContent = t('Send message'); }
  } }, input, send,
  h('p', { class: 'muted' }, t('Sent as a private direct message to the Equinox profile. Not an anonymous message: it carries your account.')));
  const button = h('button', { class: 'btn ghost wide', 'aria-expanded': 'false', onclick: () => {
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) input.focus();
  } }, t('Send suggestion'));
  return h('div', null, button, panel);
}

function equinoxSupport() {
  const pubkey = nip19.decode(EQUINOX_NPUB).data;
  const { button, panel } = donationParts(EQUINOX_DONATION, t('Donate to Equinox'), pubkey);
  const name = h('span', { class: 'ellipsis' }, 'Equinox');
  profiles.get(pubkey).then((meta) => { const given = String(meta.display_name || meta.name || '').slice(0, 40); if (given) name.textContent = given; });
  const profile = h('button', { type: 'button', class: 'btn ghost profile-link', 'aria-label': t('Open the Equinox profile on LiberMedia'),
    onclick: () => bridge.openExternal(EQUINOX_LIBERMEDIA) }, authorAvatar(pubkey, 'small'), name);
  return h('div', { class: 'donate' }, h('div', { class: 'actions even' }, button, profile), panel);
}

/** Botão que abre as opções de doação: valor, carteira instalada ou NWC, e copiar o endereço. */
function donation(target, label, pubkey) {
  const { button, panel } = donationParts(target, label, pubkey);
  return h('div', { class: 'donate' }, button, panel);
}

const nwcLink = () => (signer && accounts.nwc?.[signer.pubkey]) || '';
const nwcConnection = () => { try { return nwcLink() ? parseNwc(nwcLink()) : null; } catch { return null; } };

/** Gera a fatura no valor escolhido e a paga pela carteira NWC ou entrega à carteira instalada. */
// "Mais Engajados": total doado por título (zaps), buscado nos relays em segundo plano e guardados no aparelho.
let engagement = load('donations', {});
let engagementSync = 0;
async function syncEngagement() {
  if (Date.now() - engagementSync < 600000 || !catalog.items.size) return;
  engagementSync = Date.now();
  try {
    const items = [...catalog.items.values()].filter((i) => i.event || i.id).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 300);
    const events = [];
    for (let i = 0; i < items.length; i += 100) {
      const chunk = items.slice(i, i + 100);
      const addresses = chunk.map((x) => x.address).filter(Boolean);
      const found = await Promise.all([
        pool.querySync(readRelays(), { kinds: [9735], '#e': chunk.map((x) => x.id), limit: 1000 }, { maxWait: 6000 }),
        addresses.length ? pool.querySync(readRelays(), { kinds: [9735], '#a': addresses, limit: 1000 }, { maxWait: 6000 }) : [],
      ]);
      events.push(...found.flat());
    }
    // Só vale recibo emitido pelo serviço de pagamento do autor (descoberto pelo endereço Lightning do perfil dele).
    const serviceKeys = {};
    const authors = [...new Set(items.filter((i) => events.some((ev) => ev.kind === 9735 && ev.tags.some((tg) => (tg[0] === 'e' && tg[1] === i.id) || (tg[0] === 'a' && tg[1] === i.address)))).map((i) => i.pubkey))];
    await Promise.all(authors.map(async (author) => {
      try {
        const target = lightningTarget(await profiles.get(author));
        if (target) serviceKeys[author] = (await fetchPayParams(target, bridge.lnurlFetch)).nostrPubkey || '';
      } catch { /* sem chave do serviço, os recibos desse autor não contam */ }
    }));
    engagement = donationTotals(events, items, { muted: settings.muted, serviceKeys });
    save('donations', engagement);
    if (view().name === 'home' && !view().category) render();
  } catch { /* sem rede: ficam os pontos já guardados */ }
}

// Medalhas do "Incentivar": total doado ao Equinox por pessoa (recibos NIP-57 achados nos relays; guardado no aparelho).
const badgeTotals = new Map(Object.entries(load('badgeTotals', {})));
setBadgeSource((pubkey) => badgeFor(badgeTotals.get(pubkey) || 0));
let badgeSync = 0;

/** Janelinha de agradecimento: aparece uma vez quando a conta ativa ganha uma medalha nova (ou sobe de faixa). */
function showMedalThanks() {
  if (!signer || document.querySelector('.modal-backdrop')) return;
  const sats = badgeTotals.get(signer.pubkey) || 0;
  const level = badgeLevel(sats);
  const seenKey = `medalSeen:${signer.pubkey}`;
  if (!level || level <= Number(load(seenKey, 0))) return;
  save(seenKey, level);
  const number = (n) => n.toLocaleString(uiLanguage());
  const range = (r) => (Number.isFinite(r.max)
    ? t('From {from} to {to} sats', { from: number(r.min), to: number(r.max) })
    : t('{from} sats or more', { from: number(r.min) }));
  const previous = document.activeElement;
  const close = () => { backdrop.remove(); previous?.focus?.(); };
  const ok = h('button', { type: 'button', class: 'btn', onclick: close }, t('Got it'));
  const backdrop = h('div', { class: 'modal-backdrop', onclick: (e) => { if (e.target === backdrop) close(); } },
    h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'medal-title' },
      h('h2', { id: 'medal-title' }, t('Thank you for supporting Equinox!')),
      h('p', null, t('Your support keeps the app free and open source. As a thank-you, a medal now appears at the corner of your profile picture, based on the total you gave with Incentivar.')),
      h('p', { class: 'medal-yours' }, `${BADGE_LEVELS[level - 1].emoji} `, t('Your medal: {range}', { range: range(BADGE_LEVELS[level - 1]) })),
      h('h3', null, t('Medal levels')),
      h('ul', { class: 'medal-levels' }, BADGE_LEVELS.map((r, i) => h('li', { class: i === level - 1 ? 'mine' : '' }, h('span', null, r.emoji), ` ${range(r)}`))),
      ok));
  document.body.append(backdrop);
  ok.focus();
}
async function syncBadges() {
  if (Date.now() - badgeSync < 60000) return;
  badgeSync = Date.now();
  try {
    const equinox = nip19.decode(EQUINOX_NPUB).data;
    const service = await fetchPayParams(EQUINOX_DONATION, bridge.lnurlFetch).then((p) => p.nostrPubkey || '').catch(() => '');
    const events = await pool.querySync(readRelays(), { kinds: [9735], '#p': [equinox], limit: 500 }, { maxWait: 6000 });
    const totals = donorTotals(events, equinox, service);
    // Nunca diminui o que já se sabe: um relay que não devolve tudo não tira a medalha de ninguém.
    for (const [pubkey, sats] of totals) if (sats > (badgeTotals.get(pubkey) || 0)) badgeTotals.set(pubkey, sats);
    save('badgeTotals', Object.fromEntries(badgeTotals));
    refreshBadges();
    showMedalThanks();
  } catch { /* sem rede: ficam as medalhas já guardadas */ }
}
setTimeout(syncBadges, 1500);
// Pagamento numa carteira externa: ao voltar para o app, procura o recibo (que pode demorar alguns segundos).
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  for (const delay of [2000, 15000]) setTimeout(() => { badgeSync = 0; syncBadges(); }, delay);
});

// LUD-21: se o serviço oferece "verify", o app confirma o pagamento e dá a medalha a quem pagou, mesmo sem recibo de zap
// (nesse caso só neste aparelho, pois os outros não têm como ver a confirmação).
async function confirmIncentive(verifyUrl, sats, donor) {
  for (let i = 0; i < 100; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    try {
      const data = await (await bridge.lnurlFetch(verifyUrl, { headers: { accept: 'application/json' } })).json();
      if (data?.settled === true) {
        badgeTotals.set(donor, (badgeTotals.get(donor) || 0) + sats);
        save('badgeTotals', Object.fromEntries(badgeTotals));
        refreshBadges();
        showMedalThanks();
        return;
      }
    } catch { /* tenta de novo */ }
  }
}

/** true = pago pela carteira conectada; false/undefined = entregue à carteira ou ao serviço, sem como confirmar. */
async function payTarget({ target, pubkey, event = null, sats, say }) {
  let invoice;
  let medalNote = '';
  try {
    say(t('Creating the invoice…'));
    const params = await fetchPayParams(target, bridge.lnurlFetch);
    // Quem está logado envia também a zap request (NIP-57), que faz o pagamento aparecer como zap.
    const zap = signer && pubkey && params.nostrPubkey
      ? await buildZapRequest({ signer, recipient: pubkey, event, relays: settings.relays, msats: sats * 1000, lnurl: params.lnurl, now: now() }).catch(() => null)
      : null;
    let verify = '';
    invoice = await requestInvoice({ params, sats, zapRequest: zap, fetchFn: bridge.lnurlFetch, onReply: (data) => { verify = safeHttpsUrl(data?.verify)?.href || ''; } });
    if (verify && signer && pubkey === nip19.decode(EQUINOX_NPUB).data) confirmIncentive(verify, sats, signer.pubkey);
    // O Incentivar só rende medalha se o pagamento gerar um recibo de zap: avisa quando isso não vai acontecer.
    if (pubkey === nip19.decode(EQUINOX_NPUB).data && !zap && (!signer || !params.nostrPubkey)) medalNote = t(signer ? 'This payment service does not issue zap receipts, so this payment will not earn a medal.' : 'Sign in to earn a medal with Incentivar.');
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    // Sem conseguir falar com o serviço (rede ou CORS), a carteira instalada escolhe o valor.
    if (!bridge.openLightning(target)) await copy(target, t('No Lightning wallet found. Address copied.'));
    say(t('Could not create the invoice here, so the address was handed to your wallet.'));
    return;
  }
  const connection = nwcConnection();
  if (connection) {
    say(t('Paying with your connected wallet…'));
    await payWithNwc({ connection, invoice, pool });
    say(`⚡ ${t('Paid! {sats} sats sent.', { sats })} ${medalNote}`.trim());
    if (signer && pubkey === nip19.decode(EQUINOX_NPUB).data) {
      badgeTotals.set(signer.pubkey, (badgeTotals.get(signer.pubkey) || 0) + sats);
      save('badgeTotals', Object.fromEntries(badgeTotals));
      refreshBadges();
      showMedalThanks();
      setTimeout(() => { badgeSync = 0; syncBadges(); }, 8000);
    }
    return true;
  }
  if (bridge.openLightning(invoice)) { say(`${t('Invoice opened in your wallet. Confirm the payment there.')} ${medalNote}`.trim()); return; }
  await copy(invoice, t('No Lightning wallet found. Invoice copied.'));
  say(`${t('No wallet opened. The invoice was copied: paste it in your wallet.')} ${medalNote}`.trim());
}

/** O botão e o painel separados, para o botão ficar numa linha de ações e o painel abaixo dela. */
function donationParts(target, label, pubkey = '', { event = null, buttonClass = 'btn', heading = '', guard = null } = {}) {
  let sats = Number(load('zapAmount', 100)) || 100;
  const custom = h('input', { type: 'number', inputmode: 'numeric', min: '1', step: '1', 'aria-label': t('Other amount (sats)'), placeholder: t('Other amount (sats)') });
  const status = h('p', { class: 'muted zap-status', role: 'status' });
  const pay = h('button', { class: 'btn primary', type: 'button' });
  const chips = AMOUNTS.map((value) => h('button', { type: 'button', class: 'chip', 'aria-pressed': 'false', onclick: () => { custom.value = ''; choose(value); } }, String(value)));
  function choose(value) {
    sats = value;
    chips.forEach((chip, i) => chip.setAttribute('aria-pressed', String(AMOUNTS[i] === value)));
    pay.textContent = t('Pay {sats} sats', { sats: value });
  }
  custom.addEventListener('input', () => { const value = Math.floor(Number(custom.value)); if (value >= 1) choose(value); });
  choose(sats);
  pay.onclick = async () => {
    if (!Number.isInteger(sats) || sats < 1) { toast(t('Choose an amount first.')); return; }
    save('zapAmount', sats);
    pay.disabled = true;
    try { await payTarget({ target, pubkey, event, sats, say: (text) => { status.textContent = text; } }); }
    catch (error) { status.textContent = error.message; }
    finally { pay.disabled = false; }
  };
  const panel = h('div', { class: 'donate-panel', hidden: true },
    h('h3', { class: 'promote' }, heading || t('Promote with Bitcoin:')),
    h('p', { class: 'key' }, `${t('Wallet:')} `, target),
    h('div', { class: 'amounts' }, chips),
    custom,
    h('div', { class: 'actions' }, pay,
      h('button', { class: 'btn ghost', type: 'button', onclick: () => copy(target, t('Address copied.')) }, t('Copy address'))),
    status,
    h('p', { class: 'muted' }, nwcConnection()
      ? t('Paying with the wallet you connected in Settings. Check the recipient above; Equinox takes no fee.')
      : t('The invoice opens in your Lightning wallet, which asks you to confirm. Connect a wallet in Settings (NWC) to pay without leaving Equinox. Equinox takes no fee.')));
  const button = h('button', { class: buttonClass, type: 'button', 'aria-expanded': 'false', onclick: async () => {
    if (panel.hidden && guard) {
      const reason = await guard();
      if (reason) { toast(reason); return; }
    }
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded', String(!panel.hidden));
  } }, `⚡ ${label}`);
  return { button, panel };
}

/** Ajustes: conectar uma carteira Lightning por Nostr Wallet Connect (NIP-47), como no Amethyst. */
function nwcSettings() {
  const box = h('div', { class: 'nwc' });
  const draw = () => {
    const connection = nwcConnection();
    if (!signer) { box.replaceChildren(h('p', { class: 'muted' }, t('Sign in to connect a Lightning wallet (NWC).'))); return; }
    if (connection) {
      box.replaceChildren(
        h('p', null, `✓ ${t('Wallet connected')}: ${new URL(connection.relays[0]).host}`),
        h('p', { class: 'muted' }, t('Payments in Equinox now go through this wallet, with no confirmation screen. Only connect a wallet with a spending limit.')),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => { setNwc(''); draw(); toast(t('Wallet disconnected.')); } }, t('Disconnect wallet')));
      return;
    }
    const input = h('input', { type: 'password', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': t('Wallet connection link'), placeholder: 'nostr+walletconnect://…' });
    box.replaceChildren(
      h('form', { class: 'pair', onsubmit: (e) => {
        e.preventDefault();
        try { parseNwc(input.value); } catch (error) { toast(error.message); return; }
        setNwc(input.value.trim());
        input.value = '';
        draw();
        toast(t('Wallet connected.'));
      } }, input, h('button', { class: 'btn', type: 'submit' }, t('Connect'))),
      h('p', { class: 'muted' }, t('Paste the connection link from Alby Hub, Coinos, Rizful or another NWC wallet. If your wallet has no NWC (Wallet of Satoshi, for example), payments keep opening in it. The link is stored encrypted on this device.')));
  };
  draw();
  return fold('set-wallet', t('Lightning wallet (NWC)'), () => [box], true);
}

function setNwc(link) {
  const nwc = { ...(accounts.nwc || {}) };
  if (link) nwc[signer.pubkey] = link; else delete nwc[signer.pubkey];
  accounts = { ...accounts, nwc };
  persistAccounts();
}

// ---------- Navegação ----------

/** Atualiza a tela inicial: busca de novo nos relays e volta ao topo. */
function refreshHome() {
  startFeed();
  toast(t('Refreshing…'));
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

const view = () => stack[stack.length - 1];

function go(name, params = {}) { stack.push({ name, ...params }); render(); window.scrollTo(0, 0); }

/** Os campos que contam como "algo digitado": o que é vazio, falso ou só espaço é o mesmo que não ter nada. */
const shape = (form) => JSON.stringify(Object.entries(form)
  .map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v])
  .filter(([, v]) => !(v === '' || v == null || v === false || (v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length)))
  .sort(([a], [b]) => (a < b ? -1 : 1)));

/** A tela de publicar ou editar tem conteúdo mexido que ainda não foi enviado? (Sair dela o jogaria fora.) */
function hasUnsavedPost() {
  const current = view();
  if (current.name !== 'publish' || !current.form || current.pristine === undefined) return false;
  // Teclados Android podem confirmar o texto só ao sair do campo: lê de novo antes de comparar.
  for (const sync of current.fieldSync || []) sync();
  return shape(current.form) !== current.pristine;
}

let leaveDialog = null;
/** Pergunta se a pessoa quer sair mesmo assim; "Sim" executa `leave`, "Não" (ou fora da janela) fica onde está. */
function askLeave(leave) {
  if (leaveDialog) return;
  const previous = document.activeElement;
  const close = () => { leaveDialog = null; backdrop.remove(); previous?.focus?.(); };
  const no = h('button', { type: 'button', class: 'btn', onclick: close }, t('No'));
  const yes = h('button', { type: 'button', class: 'btn primary', onclick: () => { close(); leave(); } }, t('Yes'));
  const backdrop = h('div', { class: 'modal-backdrop', onclick: (e) => { if (e.target === backdrop) close(); }, onkeydown: (e) => { if (e.key === 'Escape') close(); } },
    h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'leave-title' },
      h('h2', { id: 'leave-title' }, t('Leave anyway?')),
      h('p', null, t('This post has added content that has not been sent yet.')),
      h('div', { class: 'actions even' }, yes, no)));
  leaveDialog = { close };
  document.body.append(backdrop);
  // O foco começa no "Não": um toque sem querer não joga o trabalho fora.
  no.focus();
}

/** Sai da tela agora, ou depois de a pessoa confirmar quando a de publicar/editar tem conteúdo adicionado. */
function leaving(leave) {
  if (hasUnsavedPost()) askLeave(leave); else leave();
}

function tab(name) {
  leaving(() => { stack = name === 'home' ? [{ name }] : [{ name: 'home' }, { name }]; render(); window.scrollTo(0, 0); });
}
function back() {
  if (receiverBack()) return true;
  // Com a pergunta aberta, "voltar" do Android é o mesmo que "Não".
  if (leaveDialog) { leaveDialog.close(); return true; }
  if (stack.length < 2) return false;
  leaving(() => { stack.pop(); render(); });
  return true;
}
window.__equinoxBack = back;

// Puxar a tela inicial para baixo, a partir do topo, também atualiza.
const PULL_TRIGGER = 60;
const pullIndicator = h('div', { id: 'ptr', hidden: true, 'aria-hidden': 'true' }, '↻');
document.body.append(pullIndicator);
let pull = null;
addEventListener('touchstart', (e) => {
  const fresh = e.touches.length === 1 && view().name === 'home' && window.scrollY <= 0 && !e.target.closest?.('#dock, .chips, input, textarea, select');
  pull = fresh ? { x: e.touches[0].clientX, y: e.touches[0].clientY, distance: 0 } : null;
}, { passive: true });
addEventListener('touchmove', (e) => {
  if (!pull) return;
  const dy = e.touches[0].clientY - pull.y;
  // Só conta o gesto vertical, para baixo, feito a partir do topo.
  if (dy <= 0 || window.scrollY > 0 || Math.abs(e.touches[0].clientX - pull.x) > dy) { pull.distance = 0; pullIndicator.hidden = true; return; }
  pull.distance = Math.min(dy / 2, 90);
  pullIndicator.hidden = false;
  pullIndicator.style.transform = `translate(-50%, ${pull.distance - 36}px) rotate(${pull.distance * 4}deg)`;
  pullIndicator.classList.toggle('ready', pull.distance >= PULL_TRIGGER);
}, { passive: true });
const endPull = (refresh) => {
  if (refresh && pull && pull.distance >= PULL_TRIGGER && view().name === 'home') refreshHome();
  pull = null;
  pullIndicator.hidden = true;
};
addEventListener('touchend', () => endPull(true), { passive: true });
addEventListener('touchcancel', () => endPull(false), { passive: true });
window.__equinoxPause = () => dock.pause();
document.addEventListener('visibilitychange', () => {
  // No Android quem decide é o MainActivity (janela flutuante ou pausa).
  if (document.hidden && !bridge.isAndroid) dock.pause();
  // Ao voltar de uma instalação ou do Amber, atualiza o passo a passo.
  else if (view().name === 'create') render();
});

dock.setOpener((item) => { if (view().name !== 'detail' || view().active !== item) go('detail', { item, active: item }); });

const NAV = [['home', '◐', 'Home'], ['search', '⌕', 'Search'], ['publish', '＋', 'Publish'], ['mylist', '★', 'Favorites'], ['settings', '☰', 'Settings']];

// Só as telas de listagem são redesenhadas quando chegam eventos, para
// não reiniciar o vídeo nem apagar o que está sendo digitado.
function scheduleRender() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => {
    if (view().name === 'home') render();
    else if (view().name === 'search' || view().name === 'user') view().refresh?.();
  }, 350);
}

function render() {
  if (view().name !== 'detail') dock.detach();
  social?.destroy();
  social = null;
  const current = view();
  bridge.setSecureScreen(current.name === 'login');
  nav.hidden = current.name === 'login' || current.name === 'create';
  nav.replaceChildren(...NAV.map(([name, icon, label]) => h('button', {
    'aria-current': current.name === name ? 'page' : null, onclick: () => tab(name),
  }, h('span', { 'aria-hidden': 'true' }, icon), t(label))));
  root.replaceChildren(screens[current.name](current));
  syncToTop();
}

// Botão flutuante do Início e das Notas: dentro de uma seção aberta (países, categorias, todas as publicações), o primeiro
// toque sobe ao topo dela e o segundo ao topo da página.
const toTop = h('button', { type: 'button', class: 'to-top', hidden: true, onclick: () => {
  const offset = document.querySelector('.sticky-top')?.offsetHeight || 0;
  for (const section of root.querySelectorAll('.fold')) {
    if (section.querySelector('.fold-body')?.hidden) continue;
    const box = section.getBoundingClientRect();
    if (box.top < offset - 8 && box.bottom > offset) { window.scrollBy({ top: box.top - offset, behavior: 'smooth' }); return; }
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
} }, icon('chevron'));
document.body.append(toTop);
const syncToTop = () => { toTop.title = t('Back to top'); toTop.setAttribute('aria-label', toTop.title); toTop.hidden = !(['home', 'notes'].includes(view().name) && window.scrollY > 400); };
window.addEventListener('scroll', syncToTop, { passive: true });

// ---------- Componentes ----------

function poster(item) {
  const box = h('span', { class: 'thumb' }, h('span', { class: 'thumb-title', 'aria-hidden': 'true' }, item.title));
  if (item.image) {
    box.append(h('img', { src: item.image, alt: '', loading: 'lazy', onerror: (e) => e.target.remove() }));
  }
  // Selos no canto da capa: autoral, domínio público ou licença livre (em cima) e conteúdo adulto (embaixo).
  if (item.free) box.append(h('span', { class: 'cover-seal', title: freeLabel(), 'aria-hidden': 'true' }, '✓'));
  if (item.nsfw) box.append(h('span', { class: 'cover-adult', title: t('Adult or sensitive content'), 'aria-hidden': 'true' }, '18+'));
  return box;
}

function card(item) {
  const meta = item.episodes ? t(item.episodes.length > 1 ? '{count} episodes' : '{count} episode', { count: item.episodes.length })
    : [item.year, item.sources[0] && SOURCE_LABELS[item.sources[0].type]].filter(Boolean).join(' · ');
  const open = () => go('detail', { item });
  // O título e a conta são botões separados: um não pode ficar dentro do outro.
  return h('div', { class: 'card' },
    h('button', { type: 'button', class: 'card-open', onclick: open }, poster(item), h('strong', null, item.title)),
    h('small', { class: item.pubkey ? 'by' : null },
      item.pubkey ? h('button', { type: 'button', class: 'card-author', onclick: () => openUser(item.pubkey) },
        authorAvatar(item.pubkey), authorName(item.pubkey)) : null,
      item.pubkey && meta ? h('span', { class: 'dot', 'aria-hidden': 'true' }, '·') : null,
      h('span', { class: 'card-meta', onclick: open }, meta)));
}

const authorAvatar = (pubkey, size = 'tiny') => avatar(profiles, pubkey, size);

function authorName(pubkey) {
  const label = h('span', { class: 'by-name' });
  const ready = profiles.peek(pubkey);
  if (ready) label.textContent = displayName(ready, pubkey);
  if (!ready || !Object.keys(ready).length) profiles.get(pubkey).then((meta) => { label.textContent = displayName(meta, pubkey); });
  return label;
}

const shortNpub = (pubkey) => {
  const npub = nip19.npubEncode(pubkey);
  return `${npub.slice(0, 12)}…${npub.slice(-6)}`;
};

/** Capa, foto e nome, como aparecem na página da pessoa e nos Ajustes. */
function profileCard(meta, pubkey) {
  const name = displayName(meta, pubkey);
  const photo = h('span', { class: 'avatar large', 'aria-hidden': 'true' }, h('span', null, [...name][0].toUpperCase()), picture(meta.picture));
  markMedal(photo, pubkey);
  return h('div', { class: 'profile-card' },
    h('div', { class: 'banner' }, picture(meta.banner)),
    photo,
    h('strong', { class: 'profile-name' }, name),
    h('small', { class: 'muted' }, shortNpub(pubkey)));
}

function followButton(pubkey) {
  const button = h('button', { type: 'button', class: 'btn', onclick: () => {
    setFollowing(pubkey, !isFollowing(pubkey));
    draw();
    toast(t(isFollowing(pubkey) ? 'Added to your followed profiles.' : 'Removed from your followed profiles.'));
  } });
  const draw = () => { button.setAttribute('aria-pressed', String(isFollowing(pubkey))); button.textContent = t(isFollowing(pubkey) ? 'Following' : 'Follow'); };
  draw();
  return button;
}

const userRow = (pubkey, meta, onclick, extra) => h('button', { type: 'button', class: 'user-row', onclick },
  authorAvatar(pubkey, ''), h('span', null, h('strong', null, displayName(meta, pubkey)),
    // Nomes podem ser imitados; a npub ajuda a distinguir.
    h('small', { class: 'muted' }, [typeof meta.nip05 === 'string' ? meta.nip05.slice(0, 80) : '', shortNpub(pubkey)].filter(Boolean).join(' · '))),
  extra);

const openUser = (pubkey) => {
  if (view().name === 'user' && view().pubkey === pubkey) return;
  go('user', { pubkey });
};

// Cada naddr é procurado uma vez só, mesmo que o texto seja redesenhado.
const titleLookups = new Map();
function findTitle(address) {
  if (!VIDEO_KINDS.includes(address.kind)) return Promise.resolve(null);
  const key = `${address.kind}:${address.pubkey}:${address.identifier}`;
  if (!titleLookups.has(key)) {
    titleLookups.set(key, findContent({ kinds: [address.kind], authors: [address.pubkey], '#d': [address.identifier] }, address.relays,
      (ev) => ev.kind === address.kind && ev.pubkey === address.pubkey && (ev.tags.find((tag) => tag[0] === 'd')?.[1] || '') === address.identifier)
      .then((found) => (found.status === 'ok' ? found.item : null), () => { titleLookups.delete(key); return null; }));
  }
  return titleLookups.get(key);
}

/** Links clicáveis, @pessoas e janelas de títulos dentro de um texto da rede. */
const richContext = {
  profiles, name: displayName, openUser, findTitle, poster,
  openTitle: (item) => go('detail', { item }),
  caption: (item) => [item.year, item.sources[0] && SOURCE_LABELS[item.sources[0].type]].filter(Boolean).join(' · '),
};
const rich = (text) => richText(text, richContext);
/** A descrição da publicação também mostra as imagens cujos links estiverem nela. */
/** Nas propostas, links de imagem e de vídeo mostram o link e o conteúdo logo abaixo. */
const richMedia = (text) => richText(text, { ...richContext, media: true });
const richWithImages = (text) => richText(text, { ...richContext, images: true });

// Perfis que a pessoa segue no Equinox (lista local, por conta); aparecem abaixo dos favoritos.
const followsKey = () => (signer ? `follows:${signer.pubkey}` : 'follows');
const followed = () => load(followsKey(), []);
const isFollowing = (pubkey) => followed().includes(pubkey);
function setFollowing(pubkey, on) {
  const list = followed().filter((pk) => pk !== pubkey);
  if (on) list.unshift(pubkey);
  save(followsKey(), list.slice(0, 500));
  followsChanged();
}
const listKey = () => (signer ? `mylist:${signer.pubkey}` : 'mylist');

// ---------- Busca por ID e páginas de usuário ----------

async function loadAuthor(pubkey, onProgress) {
  const own = { authors: [pubkey] };
  const queries = [
    [readRelays(), { kinds: VIDEO_KINDS, '#t': ['equinox'], limit: 500, ...own }],
    [readRelays(), { kinds: [1], '#t': [STREMSTR_TAG], limit: 500, ...own }],
    [readRelays(), { kinds: [1], limit: 500, ...own }],
  ];
  const target = catalog;
  await Promise.all(queries.map(async ([relays, filter]) => {
    const events = await pool.querySync(relays, filter, { maxWait: 6000 }).catch(() => []);
    events.filter((ev) => ev.pubkey === pubkey).forEach((ev) => target.addEvent(ev));
    onProgress();
  }));
  const deletions = await pool.querySync(readRelays(), { kinds: [5], limit: 500, ...own }, { maxWait: 6000 }).catch(() => []);
  deletions.forEach((ev) => target.addEvent(ev));
}

/** Procura um título específico (por id ou por endereço). */
async function findContent(filter, hints, matches) {
  const relays = [...new Set([...readRelays(), ...SEARCH_RELAYS, ...hints])];
  const found = latestEvent((await pool.querySync(relays, filter, { maxWait: 6000 })).filter(matches));
  if (!found) return { status: 'missing' };
  const parsed = parseVideoEvent(found);
  if (!parsed || !isSelected(parsed)) return { status: 'other' };
  catalog.addEvent(found);
  const deletions = await pool.querySync(relays, { kinds: [5], authors: [found.pubkey], limit: 500 }, { maxWait: 4000 });
  deletions.forEach((ev) => catalog.addEvent(ev));
  const current = catalog.get(keyOf(parsed));
  if (!current) return { status: 'deleted' };
  if (current.nsfw && !settings.showNsfw) return { status: 'adult' };
  return { status: 'ok', item: current };
}

async function lookup(query) {
  const note = (text) => h('p', { class: 'muted' }, text);
  const users = (list) => h('section', null, h('h2', null, t('Users')), list.map(([pubkey, meta]) => userRow(pubkey, meta, () => openUser(pubkey))));
  const oneUser = async (pubkey, hints = []) => {
    if (hints.length) {
      const events = await pool.querySync([...new Set([...readRelays(), ...hints])], { kinds: [0], authors: [pubkey] }, { maxWait: 4000 });
      events.filter((ev) => ev.pubkey === pubkey).forEach((ev) => profiles.add(ev));
    }
    return users([[pubkey, await profiles.get(pubkey)]]);
  };
  const content = (result) => {
    if (result.status === 'ok') return h('section', null, h('h2', null, t('Title found')), grid([result.item]));
    return note(t({
      missing: 'Nothing was found with this ID on the relays consulted.',
      other: 'This ID exists, but it is not a title in the Equinox selection.',
      deleted: 'The author asked for this post to be deleted.',
      adult: 'This title is marked as adult. Enable adult content in Settings to see it.',
    }[result.status]));
  };

  if (query.type === 'user') return oneUser(query.pubkey, query.relays);
  if (query.type === 'nip05') {
    const pubkey = await resolveNip05(query.name, query.domain);
    return pubkey ? oneUser(pubkey) : note(t('No user was found for this identifier.'));
  }
  if (query.type === 'handle') {
    const events = await pool.querySync(SEARCH_RELAYS, { kinds: [0], search: query.name, limit: 30 }, { maxWait: 6000 });
    events.forEach((ev) => profiles.add(ev));
    const matches = profiles.known().filter(([, meta]) => profileMatches(meta, query.name))
      .filter(([pubkey]) => !settings.muted.has(pubkey)).slice(0, 20);
    return matches.length ? users(matches) : note(t('No user was found with this name. Try the npub or the full identifier (name@domain).'));
  }
  if (query.type === 'event') return content(await findContent({ ids: [query.id] }, query.relays, (ev) => ev.id === query.id));
  if (query.type === 'address') {
    if (!VIDEO_KINDS.includes(query.kind)) return content({ status: 'other' });
    return content(await findContent({ kinds: [query.kind], authors: [query.pubkey], '#d': [query.identifier] }, query.relays,
      (ev) => ev.kind === query.kind && ev.pubkey === query.pubkey && (ev.tags.find((tag) => tag[0] === 'd')?.[1] || '') === query.identifier));
  }
  // 64 caracteres hexadecimais podem ser o id de uma nota ou uma chave pública.
  const result = await findContent({ ids: [query.value] }, [], (ev) => ev.id === query.value);
  if (result.status !== 'missing') return content(result);
  const meta = await profiles.get(query.value);
  return Object.keys(meta).length ? users([[query.value, meta]]) : content(result);
}


const freeLabel = () => t('Original, public domain or freely licensed content.');

// O selo é uma declaração de quem publicou; o app não tem como verificá-la.
const freeSeal = () => h('button', {
  type: 'button', class: 'seal', title: freeLabel(), 'aria-label': t('Seal: {label}', { label: freeLabel() }),
  onclick: () => toast(`${freeLabel()} ${t('Declared by the publisher.')}`),
}, h('span', { 'aria-hidden': 'true' }, '✓'));

/** Quem publicou, de quem tem mais títulos para quem tem menos (uma série conta como um título). */
function usersByTitles(loading) {
  const counts = new Map();
  for (const item of groupSeries(visible())) if (item.pubkey) counts.set(item.pubkey, (counts.get(item.pubkey) || 0) + 1);
  const list = [...counts].sort((a, b) => b[1] - a[1]);
  if (!list.length) return h('p', { class: 'muted' }, t(loading ? 'Looking for videos on the relays…' : 'No users with titles yet.'));
  return h('section', { class: 'followed' }, list.map(([pubkey, count]) => {
    const row = userRow(pubkey, profiles.peek(pubkey) || {}, () => openUser(pubkey),
      h('small', { class: 'muted' }, t(count > 1 ? '{count} titles' : '{count} title', { count })));
    row.classList.add('grow');
    profiles.get(pubkey).then((meta) => { row.querySelector('strong').textContent = displayName(meta, pubkey); });
    return h('div', { class: 'follow-row' }, row);
  }));
}

const grid = (items) => h('div', { class: 'grid' }, items.map(card));
// Seções que abrem e fecham ao tocar no título; a escolha fica guardada.
function fold(id, title, children, lazy = false) {
  const folds = load('homeFolds', {});
  const open0 = lazy ? folds[id] === true : folds[id] !== false;
  // Seção preguiçosa: começa fechada e só monta os cartões na primeira vez que abre.
  let built = !lazy;
  const body = h('div', { class: 'fold-body', hidden: !open0 }, lazy ? [] : children);
  const fill = () => { if (!built) { built = true; body.replaceChildren(...children()); } };
  if (open0) fill();
  const toggle = h('button', { type: 'button', class: 'fold-toggle', 'aria-expanded': String(open0) }, h('span', null, title), icon('chevron'));
  toggle.addEventListener('click', () => {
    const open = body.hidden;
    if (open) fill();
    body.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    save('homeFolds', { ...load('homeFolds', {}), [id]: open });
  });
  return h('section', { class: 'fold' }, h('h2', null, toggle), body);
}

// A a Z, com números e símbolos antes das letras, sem diferenciar maiúsculas nem acentos.
const TITLE_ORDER = new Intl.Collator(['pt', 'es', 'en'], { numeric: true, sensitivity: 'base' });
const alphabetical = (items) => [...items].sort((a, b) => TITLE_ORDER.compare(String(a.title || ''), String(b.title || '')));

// A ordem das hashtags muda a cada abertura do app, mas não ao atualizar o Início nem ao voltar do segundo plano.
const TAG_SEED = Math.floor(Math.random() * 2 ** 32);
const tagRank = (tag) => { let x = TAG_SEED; for (const ch of tag) x = Math.imul(x ^ ch.charCodeAt(0), 2654435761) >>> 0; return x; };
const HIDDEN_TAGS = new Set(['equinox', STREMSTR_TAG, ...Object.values(CATEGORY_TAGS).flat()]);

// Hashtags de década, sempre as primeiras (nesta ordem) no Início e as preferidas nas sugestões de Publicar.
// Em português e espanhol são "anos90", "anos2000"…; nos demais idiomas, "90s", "2000s"… Ordem: do mais novo (2020) ao mais antigo (10 = 1910).
function decadeYear(tag) {
  const pattern = ['pt', 'es'].includes(uiLanguage()) ? /^anos(\d{2}|\d{4})$/ : /^(\d{2}|\d{4})'?s$/;
  const m = pattern.exec(tag);
  if (!m || !m[1].endsWith('0')) return 0;
  return m[1].length === 4 ? Number(m[1]) : 1900 + Number(m[1]);
}
const isDecade = (tag) => decadeYear(tag) > 0;

/** Hashtags que já existem nos títulos carregados, sem as que já estão no campo: as "anos…" primeiro, depois as mais usadas. */
function suggestedTags(have, prefix = '') {
  const counts = new Map();
  for (const item of visible({})) for (const tag of new Set(item.tags || [])) {
    if (HIDDEN_TAGS.has(tag) || have.has(tag) || (prefix && !tag.startsWith(prefix))) continue;
    counts.set(tag, (counts.get(tag) || 0) + 1);
  }
  // As décadas mais antigas têm poucos títulos: ficam sempre à mão, mesmo sem nenhum ainda.
  const portuguese = ['pt', 'es'].includes(uiLanguage());
  for (const year of [1900, 1890, 1880]) {
    const tag = portuguese ? `anos${year}` : `${year}s`;
    if (!have.has(tag) && !counts.has(tag) && (!prefix || tag.startsWith(prefix))) counts.set(tag, 0);
  }
  const decade = [...counts.keys()].filter(isDecade).sort((a, b) => decadeYear(b) - decadeYear(a));
  const rest = [...counts].filter(([tag]) => !isDecade(tag)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag]) => tag);
  return [...decade, ...rest].slice(0, 20);
}

/** Uma fileira por hashtag que tenha ao menos dois títulos (as décadas anteriores a 1910, que têm poucos, aceitam um). */
function hashtagRows(items) {
  const groups = new Map();
  for (const item of items) for (const tag of new Set(item.tags || [])) {
    if (HIDDEN_TAGS.has(tag)) continue;
    if (!groups.has(tag)) groups.set(tag, []);
    groups.get(tag).push(item);
  }
  // Com um idioma aplicado, some a seção cujos títulos têm todos outro idioma declarado.
  const other = (i) => settings.language && i.language && !['universal', 'other', settings.language].includes(i.language) && !(i.spoken || []).includes(settings.language);
  const shown = [...groups].filter(([tag, list]) => list.length >= (isDecade(tag) && decadeYear(tag) < 1910 ? 1 : 2) && !list.every(other));
  const rows = (entries) => entries.map(([tag, list]) => row(`#${tag}`, list));
  // As décadas ficam à parte, em ordem fixa (de 2020 a 10); o resto segue embaralhado.
  const decades = rows(shown.filter(([tag]) => isDecade(tag)).sort((x, y) => decadeYear(y[0]) - decadeYear(x[0])));
  const others = rows(shown.filter(([tag]) => !isDecade(tag)).sort((x, y) => tagRank(x[0]) - tagRank(y[0])));
  return { decades, others };
}

// Destaque do Início: títulos em ordem embaralhada a cada abertura do app, trocando sozinho a cada 20 s.
const HERO_SEED = Math.floor(Math.random() * 2 ** 32);
const HERO_MS = 20000;
let heroTimer = null;
let heroTurn = 0;
const heroRank = (item) => { let x = HERO_SEED; for (const ch of String(item.address || item.id)) x = Math.imul(x ^ ch.charCodeAt(0), 2654435761) >>> 0; return x; };
const heroPool = (list) => [...(list.some((i) => i.image) ? list.filter((i) => i.image) : list)].sort((a, b) => heroRank(a) - heroRank(b));
const updatedAt = (item) => Math.max(item.createdAt || 0, ...(item.episodes || []).map((e) => e.createdAt || 0));

/** `pool()` devolve os títulos de agora (com os filtros de idioma e +18); o botão troca de título sem redesenhar a tela. */
function heroButton(pool) {
  clearInterval(heroTimer);
  const button = h('button', { class: 'hero' });
  const paint = () => {
    const list = pool();
    if (!list.length) return;
    const item = list[heroTurn % list.length];
    button.onclick = () => go('detail', { item });
    button.replaceChildren(poster(item), h('span', { class: 'hero-text' }, h('small', null, t(CATEGORIES[item.category])), h('strong', null, item.title)));
  };
  paint();
  heroTimer = setInterval(() => {
    if (!button.isConnected) { clearInterval(heroTimer); return; }
    if (document.hidden || pool().length < 2) return;
    heroTurn += 1;
    button.classList.add('swap');
    setTimeout(() => { paint(); button.classList.remove('swap'); }, 250);
  }, HERO_MS);
  return button;
}

const ROW_MAX = 50;
const ROW_FIRST = 20;
const whenIdle = (fn) => (window.requestIdleCallback ? window.requestIdleCallback(fn, { timeout: 1500 }) : setTimeout(fn, 60));
// Os primeiros títulos aparecem na hora; o restante entra quando o navegador está livre, sem atrasar a abertura da página.
function row(title, items) {
  if (!items.length) return null;
  const shown = items.slice(0, ROW_MAX);
  const strip = h('div', { class: 'row' }, shown.slice(0, ROW_FIRST).map(card));
  if (shown.length > ROW_FIRST) whenIdle(() => { if (strip.isConnected) strip.append(...shown.slice(ROW_FIRST).map(card)); });
  return h('section', null, h('h2', null, title), strip);
}
// ---------- Notas: comentários, respostas, reações, zaps e mensagens privadas que chegam às contas ----------
const noteEvents = new Map(); // conta -> eventos recebidos
let noteState = load('notes', {}); // conta -> { since, seen }
let notesFetching = false;
const unwrapped = new Map(); // embrulho -> mensagem aberta (ou null)
const notesOf = (pubkey) => notesFor(noteEvents.get(pubkey) || [], pubkey, { muted: settings.muted, unwrapped });
const unreadOf = (pubkey) => (noteState[pubkey] ? unreadCount(notesOf(pubkey), noteState[pubkey]) : 0);
const unreadTotal = () => (accounts?.accounts || []).reduce((sum, account) => sum + unreadOf(account.pubkey), 0);
const pillCount = (scope) => (scope === 'total' ? unreadTotal() : unreadOf(scope === 'active' ? signer?.pubkey : scope));
/** Pílula do contador (1 a 9+) no canto inferior esquerdo do botão. `scope`: 'active', 'total' ou a chave de uma conta. */
function notePill(scope) {
  const pill = h('span', { class: 'note-pill', 'data-scope': scope, 'aria-hidden': 'true' }, pillText(pillCount(scope)));
  pill.hidden = !pill.textContent;
  return pill;
}
function paintNotes() {
  for (const pill of document.querySelectorAll('.note-pill')) {
    pill.textContent = pillText(pillCount(pill.dataset.scope));
    pill.hidden = !pill.textContent;
  }
  for (const side of document.querySelectorAll('.note-count[data-account]')) {
    const count = unreadOf(side.dataset.account);
    side.textContent = count ? String(count) : '';
  }
}
const dmInbox = new Map(); // conta -> { relays, at }
/** Relays de mensagens (kind 10050) da conta; [] se ela não publicou. Guardado por uma hora. */
async function ownDmRelays(pubkey, fresh = false) {
  const known = dmInbox.get(pubkey);
  if (known && !fresh && Date.now() - known.at < 3600000) return known.relays;
  const listed = await pool.querySync(readRelays(), { kinds: [DM_RELAYS_KIND], authors: [pubkey] }, { maxWait: 4000 }).catch(() => null);
  if (!listed) return known?.relays || [];
  const relays = dmRelaysFrom(listed, pubkey, []);
  dmInbox.set(pubkey, { relays, at: Date.now() });
  return relays;
}

async function refreshNotes() {
  const keys = (accounts?.accounts || []).map((account) => account.pubkey);
  if (!keys.length || notesFetching) return;
  notesFetching = true;
  try {
    // As DMs chegam aos relays de mensagens da própria conta (kind 10050, NIP-17): lê-los também, senão respostas de outros apps se perdem.
    const inboxes = await Promise.all(keys.map((key) => ownDmRelays(key)));
    const events = await pool.querySync([...new Set([...readRelays(), ...inboxes.flat()])], noteFilter(keys), { maxWait: 6000 });
    for (const key of keys) {
      const mine = events.filter((ev) => ev.tags.some((tag) => tag[0] === 'p' && tag[1] === key));
      const known = noteEvents.get(key) || [];
      noteEvents.set(key, [...new Map([...known, ...mine].map((ev) => [ev.id, ev])).values()]);
      // Com chave local, abre as mensagens privadas para saber a data real (a do embrulho é embaralhada); o Amber ficaria pedindo aprovação.
      const account = accounts.accounts.find((a) => a.pubkey === key);
      if (account?.method === 'nsec') {
        const reader = signerFor(account);
        for (const wrap of mine.filter((ev) => ev.kind === 1059 && !unwrapped.has(ev.id)).sort((a, b) => b.created_at - a.created_at).slice(0, 200)) {
          unwrapped.set(wrap.id, await unwrapGift(wrap, reader));
        }
      }
      if (!noteState[key]) { noteState[key] = baselineState(notesOf(key)); save('notes', noteState); }
    }
  } catch { /* sem relay agora; tenta de novo no próximo ciclo */ }
  notesFetching = false;
  paintNotes();
}
/** Tocar numa nota a marca como checada: ela sai da contagem e do destaque. */
function markNoteRead(pubkey, id) {
  if (!noteState[pubkey]) return;
  noteState[pubkey] = readOne(noteState[pubkey], id);
  save('notes', noteState);
  paintNotes();
}
function markNotesRead(pubkey) {
  noteState[pubkey] = readState(notesOf(pubkey));
  save('notes', noteState);
  paintNotes();
}
setInterval(() => { if (!document.hidden) refreshNotes(); }, 180000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshNotes(); });

/** "Clique para excluir": o primeiro toque deixa o botão vermelho (e ele volta ao normal depois de 4 s), como em "Clique para parar". */
function armDelete(button) {
  button.dataset.armed = '1';
  button.dataset.label = button.textContent;
  button.classList.add('danger');
  button.textContent = t('Click to delete');
  button.armTimer = setTimeout(() => disarmDelete(button), 4000);
}
function disarmDelete(button) {
  clearTimeout(button.armTimer);
  if (button.dataset.armed !== '1') return;
  button.dataset.armed = '0';
  button.classList.remove('danger');
  button.textContent = button.dataset.label || button.textContent;
}

/** "kind:pubkey:identificador" -> naddr (vazio se o endereço for inválido). */
function naddrOf(address) {
  const [kind, pubkey, ...rest] = String(address).split(':');
  try { return nip19.naddrEncode({ kind: Number(kind), pubkey, identifier: rest.join(':') }); } catch { return ''; }
}

/** Foto da conta ativa, no canto do topo: leva à tela de contas. */
const accountButton = () => (signer
  ? h('button', { class: 'icon account', 'aria-label': t('Switch account'), onclick: () => go('accounts') }, authorAvatar(signer.pubkey, ''), notePill('total'))
  : null);
/** Sininho (nos Ajustes, onde fica o botão de contas): abre as notas da conta ativa. */
const bellButton = () => (signer
  ? h('button', { class: 'icon account bell', 'aria-label': t('Notes'), onclick: () => go('notes', { pubkey: signer.pubkey }) }, icon('bell'), notePill('active'))
  : null);
const header = (title) => h('header', { class: 'top' }, h('button', { class: 'icon', 'aria-label': t('Back'), onclick: back }, '‹'), h('h1', null, title));

// Fontes de link aceitas, na ordem dos botões da busca: Nostr, Internet Archive, Pomf e BitChute primeiro.
const SEARCH_SOURCES = ['nostr', 'archive', 'pomf', 'bitchute', ...Object.keys(SOURCE_LABELS).filter((key) => !['nostr', 'archive', 'pomf', 'bitchute'].includes(key))];
const visible = (opts = {}) => catalog.list({ showNsfw: settings.showNsfw, muted: settings.muted, language: settings.language, ...opts });
const languageNotice = () => (settings.language
  ? t('Language filter on: {language} (change it in Settings).', { language: t(FILTER_LANGUAGES[settings.language]) }) : null);

function archiveShelf(shelf, text = '') {
  const box = h('div', { class: 'shelf' }, h('p', { class: 'muted' }, t('Loading from the Internet Archive…')));
  const { language } = settings;
  let page = 1;
  const items = [];
  const fetchPage = async () => {
    try {
      const response = await fetch(archiveSearchUrl(shelf, text, page, settings.showNsfw, language));
      if (!response.ok) throw new Error();
      const docs = (await response.json()).response?.docs || [];
      items.push(...docs.map((d) => archiveDocToItem(d, shelf)).filter((i) => i && (settings.showNsfw || !i.nsfw) && matchesLanguage(i, language)));
      box.replaceChildren(items.length ? grid(items) : h('p', { class: 'muted' }, t(language ? 'Nothing found on the Internet Archive in this language.' : 'Nothing found on the Internet Archive.')),
        docs.length === 30 ? h('button', { class: 'btn ghost wide', onclick: () => { page++; fetchPage(); } }, t('Load more')) : '');
    } catch {
      box.replaceChildren(h('p', { class: 'muted' }, t('Could not reach the Internet Archive.')),
        h('button', { class: 'btn ghost', onclick: fetchPage }, t('Try again')));
    }
  };
  fetchPage();
  return box;
}

// As prateleiras ficam em cache para não serem baixadas de novo a cada redesenho.
const shelves = {};
const cachedShelf = (name) => (shelves[`${name}:${settings.showNsfw}:${settings.language}:${uiLanguage()}`] ||= archiveShelf(name));
// Abas só do Internet Archive. "Documentários" é uma categoria que junta Nostr e Internet Archive.
/** Códigos de país em ordem alfabética pelo nome no idioma do app. */
const countryCodes = () => Object.keys(COUNTRIES).sort((x, y) => t(COUNTRIES[x]).localeCompare(t(COUNTRIES[y]), uiLanguage()));
/** Hashtags de um título (sem as marcas internas do app), como botões "#nome" que abrem a busca. */
const SYSTEM_TAGS = new Set(['equinox', STREMSTR_TAG]);
function hashtagPills(item) {
  const shown = [...new Set((item.tags || []).filter((tag) => !SYSTEM_TAGS.has(tag) && tag !== item.format && tag !== item.style))];
  if (!shown.length) return null;
  return h('div', { class: 'hashtags' }, shown.map((tag) => h('button', {
    type: 'button', class: 'hashtag', onclick: () => { stack = [{ name: 'home' }, { name: 'search', query: `#${tag}` }]; render(); window.scrollTo(0, 0); },
  }, `#${tag}`)));
}
/**
 * Exclui publicações próprias: primeiro troca cada título por um registro vazio (mesmo endereço, sem título nem fonte),
 * para que relays que ignoram o pedido de exclusão deixem de listá-lo no Equinox; depois envia o pedido NIP-09.
 */
async function retireEvents(events) {
  for (const ev of events) {
    if (ev.kind < 30000 || ev.kind >= 40000) continue; // só endereçáveis podem ser substituídos
    const d = ev.tags.find((tag) => tag[0] === 'd')?.[1];
    if (d === undefined) continue;
    await publish({ kind: ev.kind, created_at: Math.max(now(), ev.created_at + 1), tags: [['d', d], ['t', 'equinox'], ['alt', 'Deleted video post']], content: '' });
  }
  blockPosts(events.flatMap((ev) => [ev.id, addressOf(ev)]));
  save('deletedPosts', blockedPosts().slice(-2000));
  for (const ev of events) { const a = addressOf(ev); catalog.items.delete(a || ev.id); }
  const tags = [...events.map((ev) => ['e', ev.id]),
    ...events.filter((ev) => ev.kind >= 30000 && ev.kind < 40000).map((ev) => ['a', `${ev.kind}:${ev.pubkey}:${ev.tags.find((tag) => tag[0] === 'd')?.[1] || ''}`]),
    ['k', String(events[0].kind)]];
  const { event } = await publish({ kind: 5, created_at: now(), tags, content: '' });
  catalog.addEvent(event);
}

/** Campos do conjunto que só valem para um episódio existente se a pessoa os mudou. */
const SET_FIELDS = ['series', 'style', 'country', 'language', 'languageName', 'hashtags', 'summary', 'nsfw', 'free', 'image', 'originUrl', 'officialUrl'];

const newBlock = (season = '1') => ({ season, first: '1', text: '' });
const snapshot = (form) => JSON.parse(JSON.stringify(form));

/** Dados iniciais do formulário que edita a série inteira: temporadas, fontes em comum e demais campos. */
function setForm(events) {
  const items = events.map(parseVideoEvent).sort(compareEpisodes);
  const head = events.find((ev) => ev.id === items[0].id);
  const form = formFromEvent(head);
  return Object.assign(form, {
    category: 'serie', title: baseTitle(items[0]), series: items[0].series,
    blocks: blocksFromItems(items), links: commonExtras(items).join('\n'),
  });
}

/** Eventos do mesmo autor e da mesma série (o nome decide), em ordem. */
function seriesEvents(pubkey, name) {
  const key = seriesKey({ pubkey, series: name });
  if (!key) return [];
  return [...catalog.items.values()].filter((i) => i.event && seriesKey(i) === key).sort(compareEpisodes).map((i) => i.event);
}

/**
 * Publica (ou atualiza) os episódios de uma série. Cada linha é um episódio: o endereço dela é a fonte principal e
 * as "outras fontes" do formulário entram depois, em todos. `existing` são os eventos já publicados da série:
 * com `byNumber` a linha atualiza o episódio de mesma temporada e número (acrescentar sem mexer nos outros);
 * sem ele, a linha N atualiza o N-ésimo (edição do conjunto) e os que sobram são apagados (`removeRest`).
 */
async function publishEpisodes(form, base, existing, state, { byNumber = false, removeRest = false, retitle = false } = {}) {
  const entries = planEpisodes(form.blocks);
  if (!entries.length) throw new Error(t('Add at least one episode link.'));
  if (entries.length > MAX_EPISODES) throw new Error(t('At most 100 episodes at a time.'));
  const series = (form.series || form.title || '').trim();
  const shared = linesOf(form.links);
  const baseShared = new Set(linesOf(base.links));
  const entryLinks = new Set(entries.map((entry) => entry.link));
  const titleChanged = retitle || form.title !== base.title;
  const stamp = now();
  const byKey = new Map(existing.map((ev) => { const item = parseVideoEvent(ev); return [`${item.season ?? 1}:${item.episode}`, ev]; }));
  const used = new Set();
  const plan = entries.map((entry, index) => {
    const previous = (byNumber ? byKey.get(`${entry.season}:${entry.episode}`) : existing[index]) || null;
    if (previous) used.add(previous.id);
    let fields = { ...form };
    let title = `${form.title || series} · ${t('Episode')} ${entry.episode}`;
    let kept = [];
    if (previous) {
      // Um episódio que já existe mantém o que a pessoa não mexeu no conjunto.
      const own = formFromEvent(previous);
      fields = { ...own };
      // Campo mexido na tela vale para todos os episódios, mesmo que o valor seja igual ao do primeiro (os demais podem diferir).
      for (const key of SET_FIELDS) if (form[key] !== base[key] || state.touched?.has(key)) fields[key] = form[key];
      if (!titleChanged) title = own.title;
      const ownLinks = linesOf(own.links);
      // Fontes próprias ficam, menos as que são o episódio de outro (sobra de versões antigas com links embaralhados).
      if (ownLinks[0] === entry.link) kept = ownLinks.slice(1).filter((url) => !baseShared.has(url) && !entryLinks.has(url));
    }
    const links = [...new Set([entry.link, ...entry.alternates, ...kept, ...shared])].join('\n');
    try {
      const template = buildVideoEvent({ ...fields, category: 'serie', series, title, season: String(entry.season), episode: String(entry.episode), links, uploads: form.uploads }, stamp, undefined, previous);
      return { template, previous };
    } catch (error) { throw new Error(`${t('Episode')} ${entry.episode} (${t('Season')} ${entry.season}): ${error.message}`); }
  });
  // Quem não mudou não é reenviado.
  const changed = plan.filter(({ template, previous }) => !previous
    || JSON.stringify(template.tags) !== JSON.stringify(previous.tags) || template.content !== previous.content);
  const leftover = removeRest ? existing.filter((ev) => !used.has(ev.id)) : [];
  if (!changed.length && !leftover.length) {
    const list = (names) => [...new Set(names)].map((x) => `#${x}`).join(' ');
    const ignored = ignoredHashtags(form);
    const redundant = redundantHashtags(form);
    const notes = [];
    if (ignored.length) notes.push(t('Hashtags not added because they would change the category: {tags}.', { tags: list(ignored) }));
    if (redundant.length) notes.push(t('Hashtags already applied by the app (category and type): {tags}.', { tags: list(redundant) }));
    toast(notes.length ? notes.join(' ') : t('Nothing changed.'));
    return;
  }
  for (const { previous } of changed) if (previous) await assertLatest(previous);
  let done = 0;
  let head = null;
  try {
    for (const { template } of changed) {
      const { event } = await publish(template);
      catalog.addEvent(event);
      head ||= event;
      done += 1;
    }
    if (leftover.length) {
      await retireEvents(leftover);
    }
  } catch (error) {
    throw new Error(done ? t('{done} of {total} episodes were published before an error: {message}', { done, total: changed.length, message: error.message }) : error.message);
  }
  toast(t(existing.length ? '{count} episodes saved.' : '{count} episodes published.', { count: done + leftover.length }));
  state.form = null; state.touched = null;
  if (view() !== state) return;
  const saved = head ? parseVideoEvent(head) : parseVideoEvent(plan[0].previous);
  stack = [{ name: 'home' }];
  go('detail', { item: saved, active: saved });
}
/** Série com episódios virando publicação única: o primeiro episódio vira o filme e os outros são excluídos. */
async function convertSeriesToSingle(form, base, existing, state) {
  const head = existing[0];
  await assertLatest(head);
  const own = formFromEvent(head);
  const fields = { ...own };
  for (const key of SET_FIELDS) if (form[key] !== base[key] || state.touched?.has(key)) fields[key] = form[key];
  const oldShared = new Set(linesOf(base.links));
  fields.links = [...new Set([...linesOf(own.links).filter((url) => !oldShared.has(url)), ...linesOf(form.links)])].join('\n');
  Object.assign(fields, { category: form.category, title: form.title, series: '', season: '', episode: '', uploads: form.uploads });
  const { event, ok } = await publish(buildVideoEvent(fields, now(), undefined, head));
  catalog.addEvent(event);
  if (existing.length > 1) await retireEvents(existing.slice(1));
  const saved = parseVideoEvent(event);
  updateSavedEntry(saved);
  toast(t('Changes saved on {count} relay(s).', { count: ok }));
  state.form = null; state.touched = null;
  if (view() !== state) return;
  stack = [{ name: 'home' }];
  go('detail', { item: saved, active: saved });
}
/** Texto limitado a 5 linhas; se passar disso, "Ler mais" mostra tudo e "Ler menos" volta a recolher. */
function clampedText(paragraph, extra = null) {
  let expanded = false;
  const toggle = h('button', { type: 'button', class: 'btn ghost small read-more', hidden: true, 'aria-expanded': 'false' }, t('Read more'));
  const apply = () => {
    paragraph.classList.toggle('collapsed', !expanded);
    toggle.textContent = t(expanded ? 'Read less' : 'Read more');
    toggle.setAttribute('aria-expanded', String(expanded));
  };
  const measure = () => { if (!expanded) toggle.hidden = !(paragraph.scrollHeight > paragraph.clientHeight + 1); };
  toggle.onclick = () => { expanded = !expanded; apply(); measure(); toggle.hidden = false; if (!expanded) paragraph.scrollIntoView?.({ block: 'nearest' }); };
  apply();
  requestAnimationFrame(measure);
  if (typeof ResizeObserver === 'function') new ResizeObserver(measure).observe(paragraph);
  return h('div', { class: 'desc-wrap' }, paragraph, toggle, extra);
}

const ARCHIVE_TABS = { internet: 'Internet', classicos: 'Classics' };

// ---------- Telas ----------

const screens = {
  login(state) {
    const input = h('input', { type: 'password', placeholder: 'nsec1…', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': t('nsec private key') });
    const withNsec = (e) => {
      e.preventDefault();
      try {
        const next = new LocalSigner(input.value);
        const account = { method: 'nsec', nsec: input.value.trim() };
        input.value = '';
        signIn(next, account);
      } catch (error) { toast(error.message); }
    };
    const amberButton = h('button', { class: 'btn primary wide', onclick: () => loginWithAmber(amberButton) }, t('Sign in with Amber'));
    return h('div', { class: 'login' },
      state.adding ? header(t('Add account')) : null,
      h('img', { src: 'logo.png', alt: '', class: 'logo' }),
      h('h1', null, 'Equinox'),
      h('p', null, t('Movies, series and anime on Nostr.')),
      amberButton,
      h('p', { class: 'hint' }, t('Recommended: the private key never goes to Equinox.')),
      h('button', { class: 'btn wide', onclick: () => go('create') }, t('Create account with Amber')),
      h('form', { onsubmit: withNsec }, input, h('button', { class: 'btn wide', type: 'submit' }, t('Sign in with nsec'))),
      h('p', { class: 'hint' }, t('Nsec encrypted with Android Keystore, it stays only on this device.')),
      state.adding ? null : h('button', { class: 'btn ghost wide', onclick: () => activate(null) }, t('Browse without signing in')),
      state.adding ? null : h('button', { class: 'btn ghost wide', onclick: () => setReceiverMode(true) }, t('Use this device as a TV receiver')));
  },

  // O NIP-55 não permite pedir a criação de uma conta: ela é criada dentro do Amber.
  create() {
    const installed = bridge.signerAvailable();
    const signIn = h('button', { class: 'btn primary wide', onclick: () => loginWithAmber(signIn, true) }, t('Sign in with the new account'));
    return h('div', { class: 'guide' }, header(t('Create account with Amber')),
      h('p', null, t('Your account is a key pair. Amber creates and keeps the private key, which never enters Equinox.')),
      h('h2', null, t('1. Install Amber')),
      installed ? h('p', { class: 'muted' }, t('✓ A Nostr signer is installed.')) : h('div', null,
        h('p', { class: 'muted' }, t('Amber was not found on this device. Install it and come back here.')),
        h('div', { class: 'actions' },
          h('button', { class: 'btn', onclick: () => bridge.openExternal(AMBER_RELEASES_URL) }, t('Get it on GitHub')),
          h('button', { class: 'btn ghost', onclick: () => bridge.openExternal(AMBER_FDROID_URL) }, t('Get it on F-Droid')))),
      h('h2', null, t('2. Create the account in Amber')),
      h('p', { class: 'muted' }, t('Tap “Create a new Nostr account” (if Amber already has an account, use “Add New Account”). Back up your key in Amber and keep it somewhere safe: nobody can recover it for you.')),
      h('button', { class: 'btn wide', onclick: () => {
        if (!bridge.openSigner()) toast(bridge.isAndroid ? t('Could not open Amber. Install it first.') : t('Amber only works in the Android app.'));
      } }, t('Open Amber')),
      h('h2', null, t('3. Come back and sign in')),
      h('p', { class: 'muted' }, t('When Amber asks, choose the account you just created. Then you can set up your profile.')),
      signIn);
  },

  profile(state) {
    if (!signer) return h('div', null, header(t('Account details')), h('p', null, t('Sign in to edit your profile.')));
    const page = h('div', null, header(t('Account details')));
    const body = h('div');
    page.append(h('p', { class: 'key' }, nip19.npubEncode(signer.pubkey)), body);
    // A versão carregada fica na tela, para um redesenho não apagar o que foi digitado.
    const owner = signer;
    const showForm = () => {
      const preview = h('div');
      const drawPreview = () => preview.replaceChildren(profileCard(state.form, owner.pubkey));
      const field = (label, name, el) => {
        el.value = state.form[name];
        el.addEventListener('input', () => { state.form[name] = el.value; });
        if (['name', 'display_name'].includes(name)) el.addEventListener('input', drawPreview);
        // As imagens só são carregadas quando o link está completo.
        if (['picture', 'banner'].includes(name)) el.addEventListener('change', drawPreview);
        return h('label', null, label, el);
      };
      drawPreview();
      if (state.uploaderFor !== owner) {
        state.uploaderFor = owner;
        const image = (id, key, label) => ({ id, kind: 'image', label, done: (result) => {
          if (!stack.includes(state)) return false;
          state.form[key] = result.url;
          toast(t('Image uploaded. Tap "Save profile" to apply it.'));
          if (view() === state) render();
          return true;
        } });
        state.uploader = createUploadPanel({ signer: owner, copy, ownServers: () => mediaServerList(owner.pubkey), targets: [
          image('picture', 'picture', t('Upload picture')), image('banner', 'banner', t('Upload banner')),
        ] });
      }
      const text = (extra = {}) => h('input', { autocapitalize: 'off', ...extra });
      let confirmedNew = false;
      const submit = h('button', { class: 'btn primary wide', type: 'submit' }, t('Save profile'));
      body.replaceChildren(preview, state.uploader,
        state.previous ? '' : h('p', { class: 'notice' }, t('No profile was found on the relays. That is expected for a new account.')),
        h('form', { onsubmit: async (e) => {
          e.preventDefault();
          submit.disabled = true;
          try {
            // Evita apagar uma versão mais nova (ou um perfil que não tinha carregado).
            const latest = await fetchProfileEvent(owner.pubkey, 5000);
            if (latest && (!state.previous || latest.created_at > state.previous.created_at)) {
              state.loaded = false;
              throw new Error(t('A newer version of your profile was found. Go back and open this screen again.'));
            }
            if (!state.previous && !confirmedNew) {
              confirmedNew = true;
              submit.textContent = t('Tap again to create the profile');
              toast(t('If this account already has a profile on other relays, saving will replace it.'));
              submit.disabled = false;
              return;
            }
            if (signer !== owner) return;
            const { event, ok } = await publish(buildProfileEvent(state.form, now(), state.previous));
            state.previous = event;
            state.form = profileForm(event);
            profiles.add(event);
            toast(t('Profile saved on {count} relay(s).', { count: ok }));
            if (view() === state) back();
          } catch (error) { toast(error.message); submit.disabled = false; }
        } },
        field(t('Username'), 'name', text({ maxlength: '100' })),
        field(t('Display name'), 'display_name', h('input', { maxlength: '100' })),
        field(t('About'), 'about', h('textarea', { rows: '4' })),
        field(t('Picture (https link)'), 'picture', text({ type: 'url', placeholder: 'https://…' })),
        field(t('Banner (https link)'), 'banner', text({ type: 'url', placeholder: 'https://…' })),
        field(t('Website'), 'website', text({ type: 'url', placeholder: 'https://…' })),
        field(t('NIP-05 identifier'), 'nip05', text({ placeholder: 'name@domain.com' })),
        field(t('Lightning address (to receive donations)'), 'lud16', text({ placeholder: 'name@domain.com' })),
        h('p', { class: 'muted' }, t('Your profile is public and is used by every Nostr app. Fields that Equinox does not show are kept.')),
        submit));
    };
    if (state.loaded) showForm();
    else {
      body.replaceChildren(h('p', { class: 'muted' }, t('Loading your profile…')));
      fetchProfileEvent(owner.pubkey, 6000).then((event) => {
        Object.assign(state, { loaded: true, previous: event, form: profileForm(event) });
        showForm();
      }).catch(() => body.replaceChildren(h('p', { class: 'muted' }, t('Could not load your profile. Check your connection and try again.'))));
    }
    return page;
  },

  home(state) {
    const selected = state.category || '';
    // "Todos (A-Z)" vem antes de Usuários, e uma barra separa Usuários das abas do Internet Archive.
    const chips = h('div', { class: 'chips' }, [['', 'All'], ...Object.entries(CATEGORIES), ['az', 'All (A-Z)'], ['users', 'Users'], ['|', ''], ...Object.entries(ARCHIVE_TABS)].map(([key, label]) =>
      key === '|' ? h('span', { class: 'chip-sep', 'aria-hidden': 'true' }, '|')
        : h('button', { class: 'chip', 'aria-pressed': String(selected === key), onclick: () => { state.category = key; render(); } }, t(label))));
    const page = h('div', null, h('div', { class: 'sticky-top' }, h('header', { class: 'top brand' },
      // A logo e o nome são um botão só: tocar atualiza a página.
      h('h1', { class: 'brand-name' }, h('button', { type: 'button', class: 'brand-btn', title: t('Refresh'), onclick: refreshHome },
        h('img', { src: 'logo.png', alt: '' }), h('span', null, 'Equinox'))),
      tvButton(),
      accountButton()), chips));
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
      page.append(h('p', { class: 'muted' }, t('Straight from the Internet Archive. Rights vary for each work: check the item page.')));
      if (classics) {
        page.append(h('div', { class: 'chips' }, Object.entries(ARCHIVE_SHELVES).filter(([, s]) => s.classic).map(([key, s]) =>
          h('button', { class: 'chip', 'aria-pressed': String(shelf === key), onclick: () => { state.shelf = key; render(); } }, t(s.label)))));
      }
      page.append(cachedShelf(shelf));
      return page;
    }

    if (selected === 'users') {
      page.append(usersByTitles(loading));
      return page;
    }
    // Todos os títulos, na ordem de "Todas as publicações" (A–Z).
    if (selected === 'az') {
      const everything = groupSeries(visible({}));
      page.append(everything.length ? grid(alphabetical(everything))
        : h('p', { class: 'muted' }, t(loading ? 'Looking for videos on the relays…' : 'There are no titles in this category on your relays yet.')));
      return page;
    }
    const items = visible(selected ? { category: selected } : {});
    const categorized = groupSeries(items);
    if (selected === 'documentario') {
      page.append(h('h2', null, t('On Nostr')), categorized.length ? grid(categorized)
        : h('p', { class: 'muted' }, t(loading ? 'Looking for videos on the relays…' : 'There are no titles in this category on your relays yet.')),
        h('h2', null, 'Internet Archive'),
        h('p', { class: 'muted' }, t('Straight from the Internet Archive. Rights vary for each work: check the item page.')),
        cachedShelf('documentario'));
      return page;
    }
    if (!categorized.length) {
      page.append(h('div', { class: 'empty' },
        h('p', null, t(loading ? 'Looking for videos on the relays…' : 'There are no titles in this category on your relays yet.')),
        loading ? null : h('button', { class: 'btn primary', onclick: () => { state.category = 'classicos'; render(); } }, t('See the Classics')),
        loading ? null : h('button', { class: 'btn ghost', onclick: () => tab('publish') }, t('Publish the first one'))));
    } else {
      page.append(heroButton(() => heroPool(groupSeries(visible(selected ? { category: selected } : {})))));
      if (selected) page.append(grid(categorized));
      // Em "Tudo": cada título uma vez, no tipo (se tiver) ou no formato; no fim, as seções por país de origem.
      else {
        page.append(row(t('Recent posts'), [...categorized].sort((a, b) => updatedAt(b) - updatedAt(a))));
        page.append(row(t('Most Engaged'), rankByDonations(categorized, engagement)));
        setTimeout(syncEngagement, 2500);
        const byCategory = Object.entries(CATEGORIES).map(([key, label]) => row(t(label), categorized.filter((i) => i.category === key))).filter(Boolean);
        byCategory[0]?.classList.add('spaced');
        page.append(...byCategory);
        const { decades, others } = hashtagRows(categorized);
        if (decades.length) {
          const byDecade = fold('decades', t('Productions by decade'), decades);
          byDecade.classList.add('spaced');
          page.append(byDecade);
        }
        // Uma linha por país de origem, com o nome do país; só aparece se houver títulos com ele.
        const byCountry = countryCodes().map((code) => row(t(COUNTRIES[code]), categorized.filter((i) => i.country === code))).filter(Boolean);
        if (byCountry.length) {
          const countries = fold('country', t('Productions by country'), byCountry);
          if (!decades.length) countries.classList.add('spaced');
          page.append(countries);
        }
        if (others.length) page.append(fold('hashtags', t('Categories'), others));
        page.append(fold('allposts', t('All posts'), () => [grid(alphabetical(categorized))], true));
      }
    }
    return page;
  },

  search(state) {
    const results = h('div');
    const archive = h('div');
    let timer = null;
    let generation = 0;
    const showText = () => {
      const q = (state.query || '').trim();
      // A fonte escolhida lista tudo o que tem link dela, sem precisar digitar; o texto, se houver, filtra ainda mais.
      const source = state.source || '';
      const found = q || source ? groupSeries(visible({ query: q }).filter((item) => !source || item.sources.some((s) => s.type === source))) : [];
      results.replaceChildren(!q && !source ? h('p', { class: 'muted' }, t('Search by title, series, synopsis, language, country or #tag. Find people by npub, @name or name@domain, and titles by note ID, nevent or naddr.'))
        : found.length ? grid(found) : h('p', { class: 'muted' }, t('No results in the videos loaded from the relays.')));
      if (settings.language) results.append(h('p', { class: 'muted' }, languageNotice()));
    };
    const run = () => {
      clearTimeout(timer);
      const mine = ++generation;
      const query = classifyQuery(state.query);
      archive.hidden = query.type !== 'text' || (state.query || '').trim().startsWith('#');
      state.textMode = query.type === 'text';
      if (query.type === 'secret') {
        state.query = '';
        input.value = '';
        results.replaceChildren(h('p', { class: 'notice', role: 'alert' }, t('That looks like a private key. It was not searched anywhere. Never paste it here.')));
        return;
      }
      if (query.type === 'text') { showText(); return; }
      if (query.type === 'invalid') { results.replaceChildren(h('p', { class: 'muted' }, t('This code is incomplete or invalid.'))); return; }
      results.replaceChildren(h('p', { class: 'muted', role: 'status' }, t('Searching…')));
      // Espera a pessoa parar de digitar antes de consultar os relays.
      timer = setTimeout(async () => {
        const stale = () => mine !== generation || view() !== state;
        if (stale()) return;
        try {
          const found = await lookup(query);
          if (!stale()) results.replaceChildren(found);
        } catch {
          if (!stale()) results.replaceChildren(h('p', { class: 'muted' }, t('The search failed. Check your connection and try again.')));
        }
      }, 500);
    };
    state.refresh = () => { if (state.textMode && ((state.query || '').trim() || state.source)) showText(); };
    const input = h('input', { type: 'search', placeholder: t('Title, #tag, npub, @name or note ID'), 'aria-label': t('Search'), autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false', value: state.query || '', oninput: (e) => { state.query = e.target.value; archive.replaceChildren(archiveButton); run(); } });
    const archiveButton = h('button', { class: 'btn ghost wide', onclick: () => {
      const text = input.value.trim();
      if (!text || classifyQuery(text).type !== 'text') { toast(t('Type what to search for.')); return; }
      archive.replaceChildren(...Object.entries(ARCHIVE_SHELVES).flatMap(([key, s]) => [h('h2', null, `Internet Archive: ${t(s.label)}`), archiveShelf(key, text)]));
    } }, t('Search more from the Internet Archive'));
    archive.append(archiveButton);
    // Uma fonte por vez: tocar em outra troca; tocar na mesma tira o filtro.
    const sources = h('div', { class: 'chips source-chips', role: 'group', 'aria-label': t('Source') });
    const markSources = () => { for (const chip of sources.children) chip.setAttribute('aria-pressed', String((state.source || '') === chip.dataset.source)); };
    for (const key of SEARCH_SOURCES) {
      sources.append(h('button', { type: 'button', class: 'chip', 'data-source': key, 'aria-pressed': String((state.source || '') === key), onclick: () => {
        state.source = state.source === key ? '' : key;
        markSources();
        run();
      } }, SOURCE_LABELS[key]));
    }
    run();
    return h('div', null, h('header', { class: 'top' }, h('h1', null, t('Search')), accountButton()), input, sources, results, archive);
  },

  user(state) {
    const { pubkey } = state;
    const own = signer?.pubkey === pubkey;
    const head = h('div');
    const contents = h('div');
    const draw = (meta) => {
      const identifier = typeof meta.nip05 === 'string' ? meta.nip05.trim().slice(0, 120) : '';
      const nip05 = h('p', { class: 'muted' });
      const claimed = classifyQuery(identifier);
      if (claimed.type === 'nip05') {
        const shown = identifier.startsWith('_@') ? identifier.slice(2) : identifier;
        nip05.textContent = shown;
        state.nip05 ||= resolveNip05(claimed.name, claimed.domain);
        state.nip05.then((found) => { nip05.textContent = found === pubkey ? `✓ ${shown}` : t('{identifier} (not verified)', { identifier: shown }); });
      }
      const website = safeHttpsUrl(meta.website);
      const target = lightningTarget(meta);
      head.replaceChildren(profileCard(meta, pubkey), nip05,
        typeof meta.about === 'string' && meta.about ? h('p', { class: 'summary' }, rich(meta.about.slice(0, 1000))) : '',
        h('div', { class: 'actions' },
          website ? h('button', { class: 'btn ghost', title: website.href, onclick: () => bridge.openExternal(website.href) }, website.hostname) : null,
          own ? null : followButton(pubkey),
          h('button', { class: 'btn ghost', 'aria-label': t('Copy npub'), onclick: () => copy(nip19.npubEncode(pubkey), t('npub copied.')) }, icon('copy'), 'npub'),
          own ? h('button', { class: 'btn', onclick: () => go('profile') }, t('Edit account')) : h('button', { class: 'btn ghost', onclick: () => {
            if (settings.muted.has(pubkey)) settings.muted.delete(pubkey); else settings.muted.add(pubkey);
            save('muted', [...settings.muted]);
            render();
          } }, t(settings.muted.has(pubkey) ? 'Unmute author' : 'Mute author'))),
        target && !own ? donation(target, t('Donate bitcoin'), pubkey) : '',
        own ? '' : (() => {
          const parts = proposeParts({ to: pubkey, targetOf: async () => target });
          return h('div', { class: 'donate propose' }, parts.button, parts.panel);
        })());
    };
    // Todos os títulos da pessoa, sem o filtro de idioma; o filtro adulto continua valendo.
    const list = () => {
      if (settings.muted.has(pubkey)) { contents.replaceChildren(h('p', { class: 'muted' }, t('You muted this author, so their titles are hidden.'))); return; }
      const items = catalog.list({ showNsfw: settings.showNsfw }).filter((i) => i.pubkey === pubkey);
      contents.replaceChildren(h('h2', null, `${t('Titles on Equinox')} (${items.length})`),
        items.length ? grid(groupSeries(items)) : '',
        h('p', { class: 'muted', role: 'status' }, state.done ? (items.length ? '' : t('No titles from this person were found on the relays consulted.')) : t('Looking for titles…')));
    };
    state.refresh = list;
    draw(profiles.peek(pubkey) || {});
    profiles.get(pubkey).then(draw);
    list();
    if (!state.loading) {
      state.loading = loadAuthor(pubkey, () => { if (view() === state) state.refresh(); })
        .catch(() => {})
        .then(() => { state.done = true; if (view() === state) state.refresh(); });
    }
    return h('div', null, header(t('Profile')), head, contents);
  },

  notes(state) {
    const { pubkey } = state;
    const before = noteState[pubkey] || { since: Infinity, seen: [], read: [] };
    const name = (key) => (key ? displayName(profiles.peek(key) || {}, key) : '');
    const titleOf = (ref) => {
      const item = (ref.address && catalog.items.get(ref.address)) || (ref.id && [...catalog.items.values()].find((i) => i.id === ref.id));
      return item || null;
    };
    // Primeiro as interações dentro do Equinox (num título publicado nele); depois o resto. Dentro de cada grupo, as mais novas primeiro.
    const inEquinox = (note) => Boolean(note.proposal || titleOf(note.ref) || VIDEO_KINDS.includes(Number((note.ref.address || '').split(':')[0])));
    const list = [...notesOf(pubkey)].sort((a, b) => Number(inEquinox(b)) - Number(inEquinox(a)) || b.at - a.at);
    const when = (at) => new Date(at * 1000).toLocaleString(uiLanguage() === 'pt' ? 'pt-BR' : uiLanguage(), { dateStyle: 'short', timeStyle: 'short' });
    const row = (note) => {
      const item = titleOf(note.ref);
      const title = item ? `“${item.title}”` : t('one of your posts');
      const who = h('strong', { class: 'note-from' }, name(note.from));
      const line = {
        reaction: () => [who, ` ${t('reacted')} ${note.emoji} ${t('to')} ${title}`],
        comment: () => [who, ` ${t('commented on')} ${title}`],
        reply: () => [who, ` ${t('replied to or mentioned you')}`],
        repost: () => [who, ` ${t('boosted')} ${title}`],
        zap: () => [who, ` ⚡ ${t('sent')} ${note.sats.toLocaleString(uiLanguage())} sats — ${title}`],
        message: () => (note.proposal
          ? [who, ` 🤝 ${t({ proposal: 'sent you a proposal', reply: 'answered a proposal', invoice: 'sent you a payment request', decline: 'declined a payment request' }[note.proposal.type])}${note.proposal.sats ? ` · ${note.proposal.sats.toLocaleString(uiLanguage())} sats` : ''}`]
          : note.from ? [who, ` ${t('sent you a private message')}`] : [t('New private message')]),
      }[note.type]();
      const body = h('span', { class: 'note-body' }, h('span', null, ...line),
        note.text ? h('small', { class: 'muted note-text' }, note.spoiler ? `⚠ ${t('Spoiler hidden')}` : note.text) : null, h('small', { class: 'muted' }, when(note.at)));
      const unread = isUnread(note, before);
      // No Equinox: comentários e respostas abrem o título já na mensagem; reações, zaps e impulsos, a área de reações dele.
      // Fora: mensagens privadas abrem no Makoré; reações e zaps, o post que recebeu a interação; respostas, citações e
      // impulsos, o post de quem interagiu. O perfil só abre pela foto.
      const post = (id, author) => `${SHARE_LINK_BASE}${nip19.neventEncode({ id, ...(author ? { author } : {}) })}`;
      const target = note.type === 'message' ? MAKORE_URL
        : ['reaction', 'zap'].includes(note.type) ? (note.ref.id ? post(note.ref.id, pubkey) : note.ref.address ? `${SHARE_LINK_BASE}${naddrOf(note.ref.address)}` : '')
          : post(note.id, note.from);
      const open = note.proposal ? () => go('proposal', { root: note.proposal.root, peer: note.from })
        : item ? () => go('detail', { item, focus: ['comment', 'reply'].includes(note.type) ? note.id : 'section' })
        : target ? () => bridge.openExternal(target) : null;
      const photo = note.from ? h('span', { class: 'note-photo', role: 'link', tabindex: '0', 'aria-label': name(note.from),
        onclick: (event) => { event.stopPropagation(); if (inEquinox(note)) openUser(note.from); else bridge.openExternal(`${LIBERMEDIA_URL}/perfil/${nip19.npubEncode(note.from)}`); } }, authorAvatar(note.from, ''))
        : h('span', { class: 'note-lock', 'aria-hidden': 'true' }, '✉');
      const el = h('div', { class: `note-row${unread ? ' unread' : ''}${open ? ' clickable' : ''}`, role: open ? 'button' : undefined, tabindex: open ? '0' : undefined,
        onclick: open ? () => { markNoteRead(pubkey, note.id); el.classList.remove('unread'); open(); } : undefined,
        onkeydown: open ? (event) => { if (event.key === 'Enter') el.click(); } : undefined }, photo, body);
      if (note.from) profiles.get(note.from).then((meta) => { const strong = el.querySelector('.note-from'); if (strong) strong.textContent = displayName(meta, note.from); });
      return el;
    };
    if (!state.fetched) { state.fetched = true; refreshNotes().then(() => { if (view() === state) render(); }); }
    // "Checar todos" zera o contador: só notas que chegarem depois voltam a contar.
    // Depois de apertado (ou sem nada novo), o botão fica verde, com ✓ e desativado.
    const allSeen = !unreadOf(pubkey);
    const seen = h('button', { type: 'button', class: `btn small all-seen${allSeen ? ' done' : ''}`, disabled: allSeen, onclick: () => { markNotesRead(pubkey); toast(t('All notes marked as seen.')); render(); } },
      allSeen ? t('All checked') : t('Check all'));
    const top = header(t('Notes'));
    top.append(seen);
    const proposalsButton = h('button', { type: 'button', class: 'btn ghost wide proposals-link', onclick: () => go('proposals') }, `🤝 ${t('Proposals')}`);
    // Duas seções bem separadas: o que aconteceu no Equinox e o que veio de fora.
    const inside = list.filter(inEquinox);
    const outside = list.filter((note) => !inEquinox(note));
    const news = (group) => group.filter((note) => isUnread(note, before)).length;
    // Cada seção é uma chave que abre e fecha, como as do Início.
    const section = (kind, title, group) => (group.length ? h('div', { class: `notes-section ${kind}` },
      fold(`notes-${kind}`, [title, news(group) ? h('span', { class: 'notes-news' }, t('{count} new', { count: news(group) })) : null],
        [h('div', { class: 'notes' }, group.slice(0, 100).map(row))])) : null);
    return h('div', null, top, proposalsButton,
      accounts.accounts.length > 1 ? h('p', { class: 'muted' }, name(pubkey)) : null,
      list.length ? [section('inside', t('Interactions on Equinox'), inside), section('outside', t('Outside Equinox'), outside)]
        : h('p', { class: 'muted' }, t('No notes yet.')));
  },

  accounts() {
    const rows = accounts.accounts.map((account) => {
      const active = signer?.pubkey === account.pubkey;
      const row = userRow(account.pubkey, profiles.peek(account.pubkey) || {}, () => { if (active) openUser(account.pubkey); else switchTo(account.pubkey); },
        h('span', { class: 'account-state' }, active ? `✓ ${t('Active')}` : account.method === 'amber' ? 'Amber' : 'nsec'));
      row.setAttribute('aria-pressed', String(active));
      profiles.get(account.pubkey).then((meta) => { row.querySelector('strong').textContent = displayName(meta, account.pubkey); });
      // O botão de notas é separado do perfil: mesmo tipo de botão, só mais estreito.
      const notes = h('button', { type: 'button', class: 'user-row note-btn', onclick: () => go('notes', { pubkey: account.pubkey }) },
        t('Notes'), h('b', { class: 'note-count', 'data-account': account.pubkey }, unreadOf(account.pubkey) || ''));
      return h('div', { class: 'account-line' }, row, notes);
    });
    return h('div', null, header(t('Accounts')),
      rows.length ? h('div', null, h('p', { class: 'muted' }, t('Tap an account to switch to it, or the active one to open its profile.')), rows) : h('p', { class: 'muted' }, t('No account on this device.')),
      h('button', { class: 'btn wide', onclick: () => go('login', { adding: true }) }, t('Add account')),
      signer ? signOutButton() : null);
  },

  detail(state) {
    const { item } = state;
    // Recalcula os episódios para incluir os que chegaram depois.
    const key = seriesKey(item);
    const episodes = key ? [...catalog.items.values()].filter((i) => seriesKey(i) === key && (settings.showNsfw || !i.nsfw) && (i.id === item.id || matchesLanguage(i, settings.language))).sort(compareEpisodes) : [];
    if (key && !episodes.length) episodes.push(...(item.episodes || [item]));
    const chosen = state.active || episodes[0] || item;
    const active = catalog.get(keyOf(chosen)) || chosen;
    const player = dock.open(active, keyOf(active));

    const saved = load(listKey(), []);
    const savedKey = keyOf(active);
    let inList = saved.some((e) => e.key === savedKey);
    const listButton = h('button', { class: 'btn', onclick: () => {
      const list = load(listKey(), []).filter((e) => e.key !== savedKey);
      inList = !inList;
      if (inList) list.unshift({ key: savedKey, item: { ...active, episodes: null } });
      save(listKey(), list);
      listChanged();
      listButton.textContent = t(inList ? '★ Favorited' : '☆ Favorite');
    } }, t(inList ? '★ Favorited' : '☆ Favorite'));

    const shareButton = active.event ? h('button', { class: 'btn', onclick: async (e) => {
      const button = e.currentTarget;
      if (!signer) { toast(t('Sign in with nsec or Amber to publish.')); return; }
      if (button.disabled) return;
      button.disabled = true;
      try {
        await publish(buildRepost(active.event, relayHints(active)[0] || ''));
        button.replaceChildren(icon('share'), t('Shared'));
        toast(t('Shared with your followers.'));
      } catch (error) { toast(error.message); button.disabled = false; }
    } }, icon('share'), t('Share')) : null;
    const mainRow = h('div', { class: 'actions equal' }, listButton, shareButton);
    let author = h('p', { class: 'muted' });
    if (active.pubkey) {
      const label = h('strong', null, '…');
      const who = h('button', { type: 'button', class: 'author publisher', 'aria-label': t('Published by {name}', { name: '…' }), onclick: () => openUser(active.pubkey) },
        authorAvatar(active.pubkey, ''), h('span', { class: 'publisher-text' }, h('small', null, t('Published by:')), label));
      profiles.get(active.pubkey).then((profile) => {
        label.textContent = displayName(profile, active.pubkey);
        who.setAttribute('aria-label', t('Published by {name}', { name: label.textContent }));
      });
      // O botão Seguir fica na altura da foto, no canto direito.
      author = h('div', { class: 'publisher-row' }, who, signer?.pubkey === active.pubkey ? null : followButton(active.pubkey));
    } else author.textContent = t('Source: Internet Archive');

    const actions = [];
    // ID da nota, naddr e link ficam juntos numa linha só, com o ícone de copiar.
    const copies = [];
    const copyButton = (label, spoken, text, done) => h('button', { class: 'btn ghost', 'aria-label': spoken, onclick: () => copy(text(), done) }, icon('copy'), label);
    if (active.event) {
      copies.push(copyButton(t('Note ID'), t('Copy note ID'), () => nip19.noteEncode(active.id), t('Note ID copied.')));
    }
    // Reações e comentários só existem para o que está no Nostr.
    if (active.event) {
      social = createSocial(active, {
        query: (filter) => pool.querySync(commentRelays(active), filter, { maxWait: 4500 }),
        publish: async (template) => (await publish(template, { grace: 0 })).event,
        me: () => signer?.pubkey || null,
        profiles, name: displayName, openUser, rich, translate: (paragraph, source) => translationControl(paragraph, source, rich),
        muted: settings.muted,
        mute: (pubkey) => { settings.muted.add(pubkey); save('muted', [...settings.muted]); },
        showNsfw: () => settings.showNsfw,
        hint: (event) => [...(pool.seenOn.get(event.id) || [])][0]?.url || '',
        // Doar bitcoin e zaps ficam logo abaixo de Reagir; só há doação se o perfil do autor tem endereço Lightning.
        donation: async () => {
          // Quem publicou pagando a si mesmo vira "se promover": o pagamento vai para o Equinox (o mesmo endereço do Incentivar).
          // Só quem tem conta com nome e foto de perfil engaja uma publicação; na página do perfil qualquer pessoa pode.
          const guard = async () => {
            if (!signer) return t('Sign in to react, engage or comment.');
            const me = await profiles.get(signer.pubkey).catch(() => ({}));
            const named = String(me.display_name || me.displayName || me.name || '').trim();
            return named && String(me.picture || '').trim() ? '' : t('A profile name and picture are required to promote a publication.');
          };
          if (signer && signer.pubkey === active.pubkey) {
            return donationParts(EQUINOX_DONATION, t('Donate Bitcoin'), nip19.decode(EQUINOX_NPUB).data,
              { buttonClass: 'chip react', heading: t('Promote yourself by paying Equinox:'), guard });
          }
          const target = lightningTarget(await profiles.get(active.pubkey));
          return target ? donationParts(target, t('Donate Bitcoin'), active.pubkey, { event: active.event, buttonClass: 'chip react', guard }) : null;
        },
        // "🤝 Propor", logo abaixo de Engajar: proposta por DM com este título como conteúdo base.
        proposal: () => (signer?.pubkey === active.pubkey ? null : proposeParts({
          to: active.pubkey, base: { address: active.address || '', id: active.id, title: active.title, event: active.event },
          targetOf: async () => lightningTarget(await profiles.get(active.pubkey)),
        })),
        serviceKey: async () => {
          const target = lightningTarget(await profiles.get(active.pubkey));
          return target ? (await fetchPayParams(target, bridge.lnurlFetch)).nostrPubkey : '';
        },
        requireLogin: () => { if (signer) return; toast(t('Sign in to react, engage or comment.')); },
        drafts: ((state.drafts ||= {})[active.id] ||= {}),
      });
    }
    if (active.event && active.address) {
      copies.push(
        copyButton('Naddr', t('Copy naddr'), () => naddrFor(active, relayHints(active)), t('naddr copied.')),
        copyButton(t('Link'), t('Copy link'), () => shareLink(naddrFor(active, relayHints(active))), t('Link copied.')));
    }
    if (active.pubkey && signer?.pubkey === active.pubkey) {
      // Numa série, "Editar" abre o conjunto todo; cada episódio tem o seu próprio botão ✎.
      const whole = key ? [...catalog.items.values()].filter((i) => seriesKey(i) === key && i.event) : [];
      if (whole.length && whole.every(isEditable)) {
        actions.push(h('button', { class: 'btn ghost', onclick: () => go('publish', { editingSet: whole.map((i) => i.event) }) }, t('Edit')));
      } else if (isEditable(active)) {
        actions.push(h('button', { class: 'btn ghost', onclick: () => go('publish', { editing: active.event }) }, t('Edit')));
      }
      actions.push(h('button', { class: 'btn ghost', onclick: async (e) => {
        const button = e.currentTarget;
        if (button.dataset.armed !== '1') { armDelete(button); return; }
        if (button.disabled) return;
        button.disabled = true;
        disarmDelete(button);
        button.classList.add('deleting');
        button.textContent = t('Deleting...');
        try {
          await retireEvents([active.event]);
          toast(t('Deletion request sent. Not every relay is required to delete.'));
          back();
        } catch (error) {
          toast(error.message);
          button.disabled = false;
          button.classList.remove('deleting');
          button.textContent = t('Delete post');
        }
      } }, t('Delete post')));
    } else if (active.pubkey) {
      actions.push(h('button', { class: 'btn ghost', onclick: () => {
        settings.muted.add(active.pubkey);
        save('muted', [...settings.muted]);
        toast(t('Author muted on this device.'));
        back();
      } }, t('Mute author')));
      if (signer) {
        const reason = h('select', { 'aria-label': t('Report reason') }, [['', 'Report…'], ['illegal', 'Illegal content'], ['nudity', 'Nudity without warning'], ['spam', 'Spam'], ['malware', 'Malicious link'], ['other', 'Other reason']]
          .map(([value, label]) => h('option', { value }, t(label))));
        reason.addEventListener('change', async () => {
          if (!reason.value) return;
          try {
            await publish({ kind: 1984, created_at: now(), tags: [['e', active.id, reason.value], ['p', active.pubkey]], content: '' });
            toast(t('Report sent.'));
          } catch (error) { toast(error.message); }
          reason.value = '';
        });
        actions.push(reason);
      }
    }

    // A lista de episódios fica logo abaixo do vídeo, como a lista de arquivos do Internet Archive.
    const episodeList = episodes.length > 1 ? h('section', { class: 'files episodes' }, h('h3', null, t('Episodes ({count})', { count: episodes.length })), episodes.map((ep) => {
      const open = h('button', {
        class: 'file', 'aria-pressed': String(ep.id === active.id), onclick: () => { state.active = ep; render(); window.scrollTo(0, 0); },
      }, `T${ep.season ?? 1}${ep.episode === null ? '' : `E${ep.episode}`} · ${ep.title.replace(/ · [^·]+ \d+$/, '')}`);
      const mine = ep.event && signer?.pubkey === ep.pubkey && isEditable(ep);
      if (!mine) return open;
      const pencil = h('button', { type: 'button', class: 'btn ghost episode-edit', 'aria-label': t('Edit episode {title}', { title: ep.title }), title: t('Edit this episode'), onclick: () => go('publish', { editing: ep.event }) }, icon('edit'));
      return h('div', { class: 'episode-row' }, open, pencil);
    })) : null;
    // Os episódios pertencem ao primeiro botão de fonte; nos outros, some a lista (e aparecem os arquivos do Archive, se houver).
    const syncList = () => { if (episodeList) episodeList.hidden = player.sourceIndex() !== 0; };
    player.onSource(syncList);
    syncList();
    const page = h('div', null, header(item.series || item.title), dock.attach(), player.panel, ...dock.castControls(), episodeList, player.files,
      h('h2', { class: 'title' }, active.title), author,
      active.language ? h('p', { class: 'muted' }, t('Language: {language}', { language: languageText(active) })) : null,
      mainRow,
      copies.length ? h('div', { class: 'actions equal copies' }, copies) : null,
      actions.length ? h('div', { class: 'actions equal' }, actions) : null,
      hashtagPills(active),
      active.summary || active.free ? h('div', { class: 'description' },
        active.free ? freeSeal() : null,
        active.summary ? (() => { const p = h('p', { class: 'summary' }, richWithImages(active.summary)); return clampedText(p, translationControl(p, active.summary, richWithImages)); })() : null) : null,
      social ? social.element : null);
    if (social && state.focus) { social.focus(state.focus === 'section' ? '' : state.focus); state.focus = null; }
    return page;
  },

  /** Todas as conversas de propostas da conta ativa. */
  proposals(state) {
    if (!signer) return h('div', null, header(t('Proposals')), h('p', { class: 'muted' }, t('Sign in to send a proposal.')));
    if (!state.fetched) { state.fetched = true; refreshNotes().then(() => { if (view() === state) render(); }); }
    const me = signer.pubkey;
    const reading = accounts.accounts.find((account) => account.pubkey === me)?.method === 'nsec';
    if (state.inbox === undefined) { state.inbox = null; ownDmRelays(me, true).then((relays) => { state.inbox = relays; if (view() === state) render(); }); }
    const inboxCard = state.inbox && state.inbox.length === 0 ? h('div', { class: 'inbox-card' },
      h('p', null, t('You have not published where to receive private messages, so other apps may not know where to deliver answers.')),
      h('button', { class: 'btn', type: 'button', onclick: async () => {
        try { await publishDmInbox(); state.inbox = await ownDmRelays(signer.pubkey, true); toast(t('Message relays published.')); render(); } catch (error) { toast(error.message); }
      } }, t('Enable receiving messages'))) : null;
    const amberCard = reading ? null : h('div', { class: 'inbox-card' },
      h('p', null, t('With Amber, each message asks for approval, so they are only opened when you ask.')),
      h('button', { class: 'btn', type: 'button', onclick: async () => {
        try { toast(t('{count} messages opened.', { count: await readWithAmber(me) })); render(); } catch (error) { toast(error.message); }
      } }, t('Read messages with Amber')));
    const rows = threadsOf(proposalMessages(me), me).map((thread) => {
      const name = h('strong', null, displayName(profiles.peek(thread.peer) || {}, thread.peer));
      profiles.get(thread.peer).then((meta) => { name.textContent = displayName(meta, thread.peer); });
      const last = thread.last;
      const said = last.type === 'invoice' ? `${t('Request')}: ${last.sats.toLocaleString(uiLanguage())} sats` : last.type === 'decline' ? `✕ ${t('Canceled')}` : last.text;
      return h('button', { type: 'button', class: 'proposal-row', onclick: () => go('proposal', { root: thread.root, peer: thread.peer }) },
        authorAvatar(thread.peer, 'small'),
        h('span', { class: 'proposal-info' }, name,
          h('small', { class: 'muted' }, `🤝 ${thread.base?.title || t('Proposal')}`),
          h('small', { class: 'muted proposal-last' }, `${last.from === me ? `${t('You')}: ` : ''}${said}`.slice(0, 120))));
    });
    return h('div', null, header(t('Proposals')),
      h('p', { class: 'muted' }, t('Private proposals, answers and payment requests.')),
      inboxCard, amberCard,
      rows.length ? h('div', { class: 'proposal-list' }, rows) : h('p', { class: 'muted' }, t('No proposals yet.')));
  },

  /** Uma conversa: conteúdo base, mensagens, resposta e, para quem recebeu a proposta, cobrança em zap. */
  proposal(state) {
    if (!signer) return h('div', null, header(t('Proposal')), h('p', { class: 'muted' }, t('Sign in to send a proposal.')));
    if (!state.fetched) { state.fetched = true; refreshNotes().then(() => { if (view() === state) render(); }); }
    const me = signer.pubkey;
    // Mensagens novas chegam sozinhas: confere os relays a cada 20 s, sem apagar o que a pessoa está digitando.
    state.poll ||= setInterval(async () => {
      if (view() !== state) { clearInterval(state.poll); return; }
      const typing = [...document.querySelectorAll('.reply-form textarea, .reply-form input[type=number]')].some((field) => field.value);
      await refreshNotes();
      if (view() === state && !typing) render();
    }, 20000);
    const thread = threadsOf(proposalMessages(me), me).find((x) => x.root === state.root);
    const peer = thread?.peer || state.peer;
    const base = thread?.base || null;
    const status = h('p', { class: 'muted', role: 'status' });
    const when = (at) => new Date(at * 1000).toLocaleString(uiLanguage() === 'pt' ? 'pt-BR' : uiLanguage(), { dateStyle: 'short', timeStyle: 'short' });
    // Fatura cancelada: quem recebeu o pedido a recusou (a recusa de quem cobrou não vale).
    const issuers = new Map((thread?.messages || []).filter((m) => m.type === 'invoice').map((m) => [m.id, m.from]));
    const canceled = new Set((thread?.messages || []).filter((m) => m.type === 'decline' && issuers.has(m.target) && issuers.get(m.target) !== m.from).map((m) => m.target));
    const visible = (thread?.messages || []).filter((m) => m.type !== 'decline');
    const bubble = (message, index) => {
      const mine = message.from === me;
      // Uma pontinha no último balão de uma sequência de quem escreve e no primeiro da sequência do outro.
      const tail = mine ? (visible[index + 1]?.from !== me ? ' tail-end' : '') : (visible[index - 1]?.from === message.from ? '' : ' tail-start');
      const parts = [];
      const stamp = h('small', { class: 'muted stamp' }, when(message.at));
      const invoice = message.type === 'invoice';
      // Fatura: o pedido, a data e hora logo abaixo dele, a observação e, por último, a situação.
      if (invoice) parts.push(h('strong', null, `${t('Request')}: ${message.sats.toLocaleString(uiLanguage())} sats`), stamp);
      else if (message.zap) parts.push(h('small', { class: 'muted' }, `⚡ ${t('Zap sent along')}: ${message.zap.toLocaleString(uiLanguage())} sats`));
      if (message.text) { const p = h('p', null, richMedia(message.text)); parts.push(p, translationControl(p, message.text, richMedia)); }
      if (!invoice) parts.push(stamp);
      if (invoice) {
        if (paidRequests.has(message.id)) parts.push(h('span', { class: 'paid' }, `✓ ${t('Paid')}`));
        else if (canceled.has(message.id)) parts.push(h('span', { class: 'canceled' }, `✕ ${t('Canceled')}`));
        else if (mine) {
          parts.push(h('small', { class: 'muted' }, t('Waiting for payment')));
          if (invoiceVerify[message.id]) checkSettled(message.id).then((settled) => { if (settled && view() === state) render(); });
        }
        else {
          const pay = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
            pay.disabled = true;
            try {
              let paid;
              if (message.bolt11) paid = await payBolt11(message.bolt11, message.sats, (line) => { status.textContent = line; });
              else {
                // Cobrança antiga (sem fatura): paga como zap para o endereço de quem cobrou.
                const target = lightningTarget(await profiles.get(message.from));
                if (!target) throw new Error(t('This profile has no Lightning address, so no zap can be sent.'));
                paid = await payTarget({ target, pubkey: message.from, event: baseItem(base)?.event || null, sats: message.sats, say: (line) => { status.textContent = line; } });
              }
              if (paid) { markPaid(message.id); render(); }
            } catch (error) { status.textContent = error.message; } finally { pay.disabled = false; }
          } }, `⚡ ${t('Pay {sats} sats', { sats: message.sats })}`);
          parts.push(h('div', { class: 'actions' }, pay,
            message.bolt11 ? h('button', { class: 'btn ghost', type: 'button', onclick: () => copy(message.bolt11, t('Invoice copied.')) }, t('Copy invoice')) : null));
          parts.push(h('div', { class: 'decline-row' }, h('button', { class: 'btn ghost', type: 'button', onclick: async (e) => {
            e.currentTarget.disabled = true;
            try { await sendConversation({ to: peer, type: 'decline', root: state.root, base, target: message.id }); render(); } catch (error) { status.textContent = error.message; e.currentTarget.disabled = false; }
          } }, t('Decline'))));
        }
      }
      return h('div', { class: `bubble ${mine ? 'mine' : 'theirs'}${tail}` }, parts);
    };
    const replyText = h('textarea', { rows: '3', maxlength: String(PROPOSAL_MAX), 'aria-label': t('Your reply'), placeholder: t('Write your reply') });
    const replySend = h('button', { class: 'btn primary', type: 'submit' }, t('Send reply'));
    // Quem recebeu a proposta pode, marcando a caixa, mandar o texto como uma fatura (paga como zap).
    const canBill = Boolean(thread?.initiator && thread.initiator !== me);
    const amount = h('input', { type: 'number', inputmode: 'numeric', min: '1', step: '1', 'aria-label': t('Amount (sats)'), placeholder: t('Amount (sats)') });
    const amountRow = h('div', { hidden: true }, amount, h('p', { class: 'muted' }, t('An invoice is created at your Lightning address and sent in the chat; the other person pays it with a wallet.')));
    const billBox = h('input', { type: 'checkbox', onchange: () => {
      amountRow.hidden = !billBox.checked;
      replySend.textContent = billBox.checked ? t('Send invoice') : t('Send reply');
    } });
    const reply = h('form', { class: 'reply-form', onsubmit: async (e) => {
      e.preventDefault();
      const invoice = canBill && billBox.checked;
      const value = Math.floor(Number(amount.value));
      if (invoice && !(value >= 1 && value <= MAX_REQUEST_SATS)) { toast(t('Choose an amount first.')); return; }
      if (!invoice && !replyText.value.trim()) { toast(t('Write a message first.')); return; }
      replySend.disabled = true;
      try {
        if (!invoice) await sendConversation({ to: peer, type: 'reply', root: state.root, base, text: replyText.value });
        else {
          const target = await ownLightningTarget();
          if (!target) throw new Error(t('Add a Lightning address to your profile to request payments.'));
          const note = replyText.value.trim().slice(0, 300);
          const { bolt11, verify } = await createBillingInvoice(target, value, note);
          const sent = await sendConversation({ to: peer, type: 'invoice', root: state.root, base, sats: value, text: note, bolt11 });
          if (verify) rememberVerify(sent.id, verify);
          toast(t('Payment request sent.'));
        }
        render();
      } catch (error) { toast(error.message); replySend.disabled = false; }
    } }, replyText, canBill ? h('label', { class: 'check' }, billBox, h('span', null, t('Send an invoice'))) : null, canBill ? amountRow : null, replySend);
    const who = h('button', { type: 'button', class: 'proposal-peer', onclick: () => openUser(peer) }, authorAvatar(peer, 'small'),
      h('strong', null, displayName(profiles.peek(peer) || {}, peer)));
    profiles.get(peer).then((meta) => { const strong = who.querySelector('strong'); if (strong) strong.textContent = displayName(meta, peer); });
    const top = header(t('Proposal'));
    top.append(h('button', { type: 'button', class: 'btn small', onclick: async () => {
      await refreshNotes();
      // Com o Amber, atualizar também abre as mensagens novas (o que pede aprovação).
      if (accounts.accounts.find((a) => a.pubkey === me)?.method !== 'nsec') await readWithAmber(me).catch(() => 0);
      if (view() === state) render();
    } }, t('Refresh')));
    top.append(h('button', { type: 'button', class: 'btn small ghost translate-all', onclick: () => translateAll([...document.querySelectorAll('.bubbles .translate-btn')]) }, `🌐 ${t('Translate conversation')}`));
    return h('div', null, top, who, baseCard(base),
      thread ? h('div', { class: 'bubbles' }, visible.map(bubble)) : h('p', { class: 'muted' }, t('Nothing here yet. If you just sent it, it may take a moment to appear.')),
      status, reply);
  },

  publish(state) {
    if (!signer) {
      return h('div', { class: 'empty' }, h('h1', null, t('Publish')), h('p', null, t('Sign in with Amber or nsec to publish.')),
        h('button', { class: 'btn primary', onclick: showLogin }, t('Sign in')));
    }
    // `editingSet`: todos os episódios da série; `editing`: um só (o botão ✎ de cada episódio).
    const editing = state.editing || null;
    const existing = (state.editingSet || []).map((ev) => ({ ev, item: parseVideoEvent(ev) })).sort((x, y) => compareEpisodes(x.item, y.item)).map((x) => x.ev);
    const wholeSeries = existing.length > 0;
    // Um episódio só (✎ da lista): formulário enxuto, sem categoria, fontes, capa, sinopse e hashtags.
    const episodeEdit = Boolean(editing && parseVideoEvent(editing)?.series);
    const form = (state.form ||= wholeSeries ? setForm(existing) : editing ? formFromEvent(editing) : { category: 'filme', language: '', blocks: [newBlock()] });
    state.base ||= snapshot(form);
    state.fieldSync = [];
    const field = (label, name, el) => {
      el.value = form[name] || el.value || '';
      const sync = () => { if (el.value !== (form[name] || '')) { form[name] = el.value; (state.touched ||= new Set()).add(name); } };
      el.addEventListener('input', () => { form[name] = el.value; (state.touched ||= new Set()).add(name); });
      // Teclados Android podem confirmar o texto só ao sair do campo: lê de novo ao sair e ao salvar.
      el.addEventListener('change', sync); el.addEventListener('blur', sync);
      if (el.tagName !== 'SELECT') state.fieldSync.push(sync);
      return h('label', null, label, el);
    };
    const detected = h('ul', { class: 'detected' });
    // Hashtags: cada termo vira uma pílula no formato padrão (sem acento, pontuação nem hífen) ao dar espaço.
    // Abaixo, botões com as que já existem (as "anos…" primeiro); tocar numa completa o termo que está sendo escrito.
    let tags = [];
    for (const word of String(form.hashtags || '').split(/[\s,#]+/)) tags = addTag(tags, word);
    const tagInput = h('input', { id: 'tag-input', class: 'tag-input', placeholder: t('action scifi'), autocapitalize: 'none', autocomplete: 'off', enterkeyhint: 'done' });
    const pills = h('span', { class: 'tag-pills' });
    const tagBar = h('div', { class: 'tag-bar' }, pills, tagInput);
    const hashtagField = h('label', { for: 'tag-input' }, t('Hashtags (prefer the buttons below)'), tagBar);
    const hashtagSuggest = h('div', { class: 'hashtags suggest' });
    const saveTags = () => {
      const typing = tagInput.value.trim();
      const value = [...tags, ...(typing ? [typing] : [])].join(' ');
      if (value !== (form.hashtags || '')) { form.hashtags = value; (state.touched ||= new Set()).add('hashtags'); }
    };
    const paintSuggest = () => {
      pills.replaceChildren(...tags.map((tag) => h('span', { class: 'tag-pill' }, `#${tag}`,
        h('button', { type: 'button', 'aria-label': `${t('Remove')} #${tag}`, onclick: (event) => { event.preventDefault(); tags = tags.filter((x) => x !== tag); saveTags(); paintSuggest(); tagInput.focus(); } }, '×'))));
      hashtagSuggest.replaceChildren(...suggestedTags(new Set(tags), standardTag(tagInput.value)).map((tag) => h('button', { type: 'button', class: 'hashtag',
        onclick: () => { tags = addTag(tags, tag); tagInput.value = ''; saveTags(); paintSuggest(); tagInput.focus(); } }, `#${tag}`)));
      hashtagSuggest.hidden = !hashtagSuggest.children.length;
    };
    const commit = (all) => {
      const parts = tagInput.value.split(/[\s,#]+/);
      const rest = all ? '' : (/[\s,#]$/.test(tagInput.value) ? '' : parts.pop());
      for (const word of parts) tags = addTag(tags, word);
      tagInput.value = rest || '';
      saveTags(); paintSuggest();
    };
    tagInput.addEventListener('input', () => {
      const typed = tagInput.value.replace(/^[\s,#]+/, '');
      if (typed !== tagInput.value) tagInput.value = typed;
      if (/[\s,#]/.test(typed)) commit(false); else { saveTags(); paintSuggest(); }
    });
    tagInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ',') { event.preventDefault(); commit(true); }
      else if (event.key === 'Backspace' && !tagInput.value && tags.length) { tags = tags.slice(0, -1); saveTags(); paintSuggest(); }
    });
    state.fieldSync.push(saveTags);
    paintSuggest();
    // Editando uma publicação que não é série, escolher "Série" mostra as caixas de episódios e a converte ao salvar.
    const toSeries = Boolean(editing && !episodeEdit);
    const seriesMode = () => form.category === 'serie' && (!editing || toSeries);
    const links = field(t('Video links (one per line; the first is preferred)'), 'links', h('textarea', { rows: '3', placeholder: 'https://…' }));
    const linksLabel = links.firstChild;
    const paintLinksLabel = () => { linksLabel.textContent = t(seriesMode() ? 'Other links for the episodes (optional)' : 'Video links (one per line; the first is preferred)'); };
    const linkInput = links.querySelector('textarea');
    // Na edição, links que já estavam no evento continuam válidos mesmo sem extensão.
    const knownSources = editing ? parseVideoEvent(editing).sources : wholeSeries ? existing.flatMap((ev) => parseVideoEvent(ev).sources) : [];
    const preview = () => {
      const lines = linesOf(form.links);
      detected.replaceChildren(...lines.map((link, index) => {
        const source = knownSources.find((s) => s.url === link) || parseSource(link, { mime: form.uploads?.[link]?.mime });
        const name = source ? SOURCE_LABELS[source.type] : t('Unsupported link');
        return h('li', { class: source ? 'ok' : 'bad' },
          h('span', null, `${source ? '✓' : '✗'} ${index + 1}. ${name}${source && index === 0 ? ` (${t('preferred')})` : ''}`),
          source && index > 0 ? h('button', { type: 'button', class: 'chip', 'aria-label': t('Make link {number} preferred', { number: index + 1 }), onclick: () => {
            form.links = [link, ...lines.filter((_, n) => n !== index)].join('\n');
            linkInput.value = form.links;
            preview();
          } }, t('Make preferred')) : null);
      }));
    };
    links.addEventListener('input', preview);
    const originField = field(t('Source link (optional)'), 'originUrl', h('input', { type: 'url', placeholder: 'https://…' }));
    const officialField = field(t('Official link (optional)'), 'officialUrl', h('input', { type: 'url', placeholder: 'https://…' }));
    const languageNameField = field(t('Which language? (optional)'), 'languageName', h('input', { maxlength: '60' }));
    const language = field(t('Target language (original audio, dubbing or subtitles)'), 'language', h('select', { 'aria-label': t('Target language (original audio, dubbing or subtitles)') }, h('option', { value: '' }, t('Not specified')),
      Object.entries(LANGUAGES).map(([value, label]) => h('option', { value }, t(label)))));
    language.addEventListener('input', () => { languageNameField.hidden = form.language !== 'other'; });
    languageNameField.hidden = form.language !== 'other';
    // Séries: uma caixa por temporada (essa temporada, o primeiro episódio e os links, um por linha).
    form.blocks ||= [newBlock()];
    const blocksBox = h('div', { class: 'seasons' });
    const paintBlocks = () => {
      blocksBox.replaceChildren(...form.blocks.map((block, index) => {
        const bind = (label, key, el) => { el.value = block[key] || ''; el.addEventListener('input', () => { block[key] = el.value; countLeftover(); }); return h('label', null, label, el); };
        return h('fieldset', { class: 'season-block' },
          h('div', { class: 'pair' }, bind(t('This season'), 'season', h('input', { inputmode: 'numeric' })), bind(t('First episode'), 'first', h('input', { inputmode: 'numeric' }))),
          bind(t('Episode links (one per line)'), 'text', h('textarea', { rows: '6', placeholder: 'https://…' })),
          form.blocks.length > 1 ? h('button', { type: 'button', class: 'btn ghost', onclick: () => { form.blocks.splice(index, 1); paintBlocks(); countLeftover(); } }, t('Remove this season')) : null);
      }));
    };
    paintBlocks();
    const nextSeason = () => String(Math.max(0, ...form.blocks.map((b) => Number.parseInt(b.season, 10) || 0)) + 1);
    const leftoverNote = h('p', { class: 'muted leftover', role: 'status' });
    const countLeftover = () => {
      const gone = wholeSeries ? Math.max(0, existing.length - planEpisodes(form.blocks).length) : 0;
      leftoverNote.textContent = gone ? t('{count} episodes were left out of the list and will be deleted when you save.', { count: gone }) : '';
      state.confirmed = 0;
    };
    countLeftover();
    const seriesNameField = field(t('Series name (use the same on every episode)'), 'series', h('input', {}));
    const numbersPair = h('div', { class: 'pair' }, field(t('Season'), 'season', h('input', { inputmode: 'numeric' })), field(t('Episode'), 'episode', h('input', { inputmode: 'numeric' })));
    const episodeBox = h('div', null,
      seriesNameField,
      editing && !toSeries
        ? numbersPair
        : h('div', null, blocksBox,
          h('button', { type: 'button', class: 'btn ghost wide', onclick: () => { form.blocks.push(newBlock(nextSeason())); paintBlocks(); } }, t('Add another season')),
          h('p', { class: 'muted' }, t('One link per line is one episode, numbered from “First episode”. The episode links always come as the first server, and the other video sources go to its right.')),
          leftoverNote));
    const options = (list) => Object.entries(list).map(([k, v]) => h('option', { value: k }, t(v)));
    form.style ||= '';
    const category = field(t('Category'), 'category', h('select', {}, options(FORMAT_SINGULAR)));
    const style = field(t('Type (optional)'), 'style', h('select', {}, h('option', { value: '' }, t('None')), options(STYLE_SINGULAR)));
    // País de origem; um código que o app não lista (de outro cliente) continua escolhível ao editar.
    const known = form.country && !Object.hasOwn(COUNTRIES, form.country) ? { [form.country]: form.country } : {};
    form.country ||= '';
    const country = field(t('Country of origin (optional)'), 'country', h('select', {}, h('option', { value: '' }, t('None')), ...options({ ...Object.fromEntries(countryCodes().map((code) => [code, COUNTRIES[code]])), ...known })));
    // Nome da série e episódio só fazem sentido no formato série.
    // Ao converter uma publicação em série, o primeiro episódio começa com o link que ela já tinha.
    const prefillEpisode = () => {
      if (!toSeries || form.blocks.some((b) => (b.text || '').trim())) return;
      form.blocks[0].text = linesOf(form.links)[0] || '';
      paintBlocks();
    };
    category.addEventListener('input', () => { episodeBox.hidden = form.category !== 'serie'; if (form.category === 'serie') prefillEpisode(); paintLinksLabel(); });
    episodeBox.hidden = form.category !== 'serie';
    if (form.category === 'serie') prefillEpisode();
    paintLinksLabel();
    const nsfw = h('input', { type: 'checkbox', checked: Boolean(form.nsfw), onchange: (e) => { form.nsfw = e.target.checked; (state.touched ||= new Set()).add('nsfw'); } });
    const free = h('input', { type: 'checkbox', checked: Boolean(form.free), onchange: (e) => { form.free = e.target.checked; (state.touched ||= new Set()).add('free'); } });
    const submit = h('button', { class: 'btn primary wide', type: 'submit' }, t(editing || wholeSeries ? 'Save changes' : 'Publish'));
    const sourcesIntro = h('p', { class: 'muted sources-intro' }, t('Paste links to files (Nostr, YouTube, Vimeo, Dailymotion, OK.ru, BitChute, Rumble, PeerTube, Odysee, Internet Archive and Pomf), or upload your own file to a media server.'));
    preview();
    // O painel vive junto do rascunho: um redesenho não interrompe o envio em andamento.
    if (state.uploaderFor !== signer) {
      state.uploaderFor = signer;
      const finished = (apply) => (result) => {
        if (!stack.includes(state) || !state.form) return false;
        apply(state.form, result);
        if (view() === state) render();
        return true;
      };
      state.uploader = createUploadPanel({ signer, copy, ownServers: () => mediaServerList(signer.pubkey), targets: [
        { id: 'video', kind: 'video', label: t('Upload video'), done: finished((draft, result) => {
          draft.uploads = { ...draft.uploads, [result.url]: { mime: result.mime, sha256: result.sha256, size: result.size } };
          const lines = linesOf(draft.links);
          draft.links = [...new Set([...lines, result.url])].join('\n');
        }) },
        episodeEdit ? null : { id: 'cover', kind: 'image', label: t('Upload cover image'), done: finished((draft, result) => { draft.image = result.url; }) },
      ].filter(Boolean) });
    }
    // O que a tela tem ao abrir: sair só pede confirmação se algo mudou em relação a isso.
    state.pristine ??= shape(form);
    return h('div', null, editing || wholeSeries ? header(t(wholeSeries ? 'Edit series' : 'Edit post')) : h('header', { class: 'top' }, h('h1', null, t('Publish')), accountButton()),
      h('form', { onsubmit: async (e) => {
        e.preventDefault();
        for (const sync of state.fieldSync || []) sync();
        submit.disabled = true;
        const idle = submit.textContent;
        submit.textContent = t(editing || wholeSeries ? 'Saving...' : 'Publishing...');
        try {
          if (editing) await assertLatest(editing);
          if (seriesMode() && form.blocks[0]) { form.season = form.blocks[0].season; form.episode = form.blocks[0].first; }
          const listed = seriesMode() && planEpisodes(form.blocks).length > 0;
          if (wholeSeries && form.category !== 'serie') {
            // Série virando filme (ou outro formato): o primeiro episódio fica como publicação única e os demais são apagados.
            const gone = existing.length - 1;
            if (gone && state.confirmed !== gone) { state.confirmed = gone; toast(t('Tap Save again to delete {count} episodes and keep the first as a single post.', { count: gone })); return; }
            await convertSeriesToSingle(form, state.base, existing, state);
            return;
          }
          if (wholeSeries) {
            // Episódios que ficaram de fora da lista só são apagados depois de uma segunda confirmação.
            const gone = Math.max(0, existing.length - planEpisodes(form.blocks).length);
            if (gone && state.confirmed !== gone) { state.confirmed = gone; toast(t('Tap Save again to delete {count} episodes left out of the list.', { count: gone })); return; }
            await publishEpisodes(form, state.base, existing, state, { removeRest: true });
            return;
          }
          if (listed && toSeries) {
            // A publicação vira o primeiro episódio (mesmo endereço) e os outros episódios são novos.
            await publishEpisodes(form, state.base, [editing], state, { retitle: true });
            return;
          }
          if (listed) {
            // O nome da série decide: repetir o nome atualiza a série que já existe em vez de duplicá-la.
            const same = seriesEvents(signer.pubkey, (form.series || form.title || '').trim());
            await publishEpisodes(form, state.base, same, state, { byNumber: true });
            return;
          }
          const { event, ok } = await publish(buildVideoEvent(form, now(), undefined, editing));
          catalog.addEvent(event);
          const saved = parseVideoEvent(event);
          if (editing) updateSavedEntry(saved);
          toast(t(editing ? 'Changes saved on {count} relay(s).' : 'Published on {count} relay(s).', { count: ok }));
          state.form = null;
          // Se a pessoa saiu da tela enquanto o signer respondia, não a puxa de volta.
          if (view() !== state) return;
          stack = [{ name: 'home' }];
          go('detail', { item: saved, active: saved });
        } catch (error) { toast(error.message); } finally { submit.disabled = false; submit.textContent = idle; }
      } },
      field(t('Title'), 'title', h('input', { maxlength: '200' })),
      // "Cole links…" e o envio de arquivos ficam logo acima da capa; sem capa (um episódio), logo acima dos links.
      ...(episodeEdit ? [numbersPair, sourcesIntro, state.uploader, links, detected, language, languageNameField, seriesNameField, style, country] : [
        category, style, country, language, languageNameField, episodeBox,
        sourcesIntro, state.uploader,
        field(t('Cover (https link, optional)'), 'image', h('input', { type: 'url' })),
        links, detected, originField, officialField,
        field(t('Description (original title, year, synopsis and details)'), 'summary', h('textarea', { rows: '12', maxlength: '12000' })),
        hashtagField, hashtagSuggest]),
      h('label', { class: 'check' }, nsfw, t('Adult or sensitive content')),
      h('label', { class: 'check' }, free, freeLabel()),
      submit));
  },

  mylist(state) {
    const followedSection = () => {
      const list = followed();
      return h('section', { class: 'followed' }, h('h2', null, t('Followed profiles')),
        list.length ? list.map((pubkey) => {
          const row = userRow(pubkey, profiles.peek(pubkey) || {}, () => openUser(pubkey));
          row.classList.add('grow');
          profiles.get(pubkey).then((meta) => { row.querySelector('strong').textContent = displayName(meta, pubkey); });
          return h('div', { class: 'follow-row' }, row, h('button', { type: 'button', class: 'btn ghost', 'aria-label': t('Unfollow'), title: t('Unfollow'),
            onclick: () => { setFollowing(pubkey, false); render(); } }, icon('close')));
        }) : h('p', { class: 'muted' }, t('Tap “Follow” on a profile to list it here.')));
    };
    const key = listKey();
    const entries = load(key, []);
    const note = h('p', { class: 'muted', role: 'status' });
    const remove = (entry) => {
      save(key, load(key, []).filter((e) => e.key !== entry.key));
      listChanged();
      render();
    };
    const saved = (entry) => {
      const node = card(entry.item);
      node.classList.add('saved');
      node.append(h('button', { type: 'button', class: 'card-remove', 'aria-label': t('Remove from Favorites'), title: t('Remove from Favorites'), onclick: () => remove(entry) }, icon('close')));
      return node;
    };
    const publishButton = signer ? h('div', { class: 'actions' },
      h('button', { class: 'btn ghost', onclick: publishListPublicly }, t('Publish on Nostr'))) : null;
    if (signer) {
      note.textContent = t('Your list is saved privately on Nostr and restored here automatically.');
      // Uma vez por abertura da tela: envia o que estiver pendente e traz as mudanças feitas em outro aparelho.
      if (!state.synced) {
        state.synced = true;
        note.textContent = t('Restoring your list from Nostr…');
        syncFollows().catch(() => false).then((followsChanged) => syncListFromNostr().then((changed) => changed || followsChanged)).then((changed) => {
          if (changed && view() === state) render();
          else if (view() === state) note.textContent = t('Your list is saved privately on Nostr and restored here automatically.');
        }).catch((error) => { if (view() === state) note.textContent = error.message; });
      }
    } else note.textContent = t('Sign in to also keep your list on Nostr, private and restored on any device.');
    return h('div', null, h('header', { class: 'top' }, h('h1', null, t('Favorites')), accountButton()),
      entries.length ? h('div', { class: 'grid' }, entries.map(saved)) : h('p', { class: 'muted' }, t('Tap “☆ Favorite” on a title to keep it here.')),
      followedSection(),
      note, publishButton,
      signer ? h('p', { class: 'muted' }, t('“Publish on Nostr” also creates a public copy of this list that anyone can see. It does not follow later changes: publish again to update it.')) : null);
  },

  settings() {
    const toggle = (key, label) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: settings[key], onchange: (e) => { settings[key] = e.target.checked; save(key, settings[key]); } }), label);
    const languageSelect = () => {
      const select = h('select', { 'aria-label': t('Content language'), onchange: () => { settings.language = select.value; save('contentLanguage', select.value); } },
        h('option', { value: '' }, t('All languages')), Object.entries(FILTER_LANGUAGES).map(([value, label]) => h('option', { value }, t(label))));
      select.value = settings.language;
      return h('label', null, t('Content language'), select);
    };
    const accountSection = () => {
      if (!signer) return h('div', null, h('p', { class: 'muted' }, t('Browsing without signing in.')), h('button', { class: 'btn', onclick: showLogin }, t('Sign in')));
      const owner = signer.pubkey;
      const card = h('div', null, profileCard(profiles.peek(owner) || {}, owner));
      profiles.get(owner).then((meta) => card.replaceChildren(profileCard(meta, owner)));
      return h('div', null, card,
        h('p', { class: 'key' }, nip19.npubEncode(owner)),
        h('p', { class: 'muted' }, t('Signed in with: {method}', { method: signer.method === 'amber' ? 'Amber (NIP-55)' : 'nsec' })),
        h('div', { class: 'actions even' },
          h('button', { class: 'btn', onclick: () => openUser(owner) }, t('My page')),
          h('button', { class: 'btn', onclick: () => go('profile') }, t('Edit account'))),
        h('button', { class: 'btn wide', onclick: () => go('accounts') }, t('Switch or add account')),
        signOutButton());
    };
    const uiLanguageSelect = () => {
      const select = h('select', { 'aria-label': t('App language'), onchange: () => {
        applyUiLanguage(select.value);
        save('uiLanguage', uiLanguage());
        render();
      } }, Object.entries(UI_LANGUAGES).map(([value, label]) => h('option', { value }, label)));
      select.value = uiLanguage();
      return h('label', null, t('App language'), select);
    };
    const input = h('input', { placeholder: 'wss://relay.example.com', 'aria-label': t('New relay'), autocapitalize: 'off' });
    const setRelays = (relays) => {
      pool.close(settings.relays);
      settings.relays = relays;
      save('relays', relays);
      catalog = new Catalog();
      clearCachedEvents(); // outros relays, outros títulos
      startFeed();
      render();
    };
    return h('div', null, h('header', { class: 'top' }, h('h1', null, t('Settings')), bellButton()),
      h('h2', null, t('Account')),
      accountSection(),
      fold('set-content', t('Content'), () => [
      uiLanguageSelect(),
      languageSelect(),
      h('p', { class: 'muted' }, t('“All languages” shows everything. With a language selected, you see titles marked with it or as Universal, and titles that mention it in their text. The others are hidden, except in Favorites.')),
      toggle('showNsfw', t('Show content marked as adult (18+)')),
      settings.muted.size ? h('button', { class: 'btn ghost', onclick: () => { settings.muted.clear(); save('muted', []); render(); } }, t('Unmute {count} author(s)', { count: settings.muted.size })) : null
      ], true),
      fold('set-relays', 'Relays', () => [
      h('p', { class: 'muted' }, t('Besides these, reading uses the Stremstr relays ({stremstr}) and search relays ({search}).', { stremstr: STREMSTR_RELAYS.join(', '), search: SEARCH_RELAYS.join(', ') })),
      h('ul', { class: 'relays' }, settings.relays.map((url) => h('li', null, h('span', null, url),
        h('button', { class: 'icon', 'aria-label': t('Remove {url}', { url }), onclick: () => {
          if (settings.relays.length < 2) { toast(t('Keep at least one relay.')); return; }
          setRelays(settings.relays.filter((r) => r !== url));
        } }, '×')))),
      h('form', { class: 'pair', onsubmit: (e) => {
        e.preventDefault();
        const url = normalizeRelay(input.value);
        if (!url) { toast(t('Use a valid wss:// address.')); return; }
        if (!settings.relays.includes(url)) setRelays([...settings.relays, url]);
      } }, input, h('button', { class: 'btn', type: 'submit' }, t('Add'))),
      h('button', { class: 'btn ghost', onclick: () => setRelays([...DEFAULT_RELAYS]) }, t('Restore default relays'))
      ], true),
      fold('set-translation', t('Translation'), () => [translationSettingsBox()], true),
      nwcSettings(),
      bridge.isAndroid ? fold('set-receiver', t('TV receiver'), () => [
        h('p', { class: 'muted' }, t('Use this device (a TV or Android box) to play what your phone casts. It shows a code to pair; the phone only sends links.')),
        h('button', { class: 'btn ghost wide', onclick: () => setReceiverMode(true) }, t('Use this device as a TV receiver'))], true) : null,
      h('h2', null, t('About')),
      h('p', { class: 'muted' }, t('Equinox {version}, free software under GPL-3.0-or-later. The app does not host videos and has no server of its own: content comes from the relays and sources you access.', { version: __APP_VERSION__ })),
      equinoxSupport(),
      suggestionBox(),
      h('button', { class: 'btn ghost wide repo', onclick: () => bridge.openExternal(REPO_URL) }, t('Source code on GitHub')),
      h('p', { class: 'muted repo-url' }, REPO_URL));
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
    throw new Error(t('There is a newer version of this post. Go back, open it again and edit.'));
  }
}

function updateSavedEntry(item) {
  const key = keyOf(item);
  save(listKey(), load(listKey(), []).map((e) => (e.key === key ? { key, item } : e)));
}

// ---------- Propostas ----------
// Conversa privada (DM) sobre um título ou perfil: proposta (com zap junto, ou não), resposta e cobrança em zap.
const proposalLocal = new Map(); // conta -> mensagens enviadas nesta sessão, que aparecem na hora (antes de voltarem dos relays)
let paidRequests = new Set(load('paidRequests', []));
const markPaid = (id) => { paidRequests.add(id); save('paidRequests', [...paidRequests].slice(-300)); };

function proposalMessages(pubkey) {
  const out = new Map();
  for (const ev of noteEvents.get(pubkey) || []) {
    if (ev.kind !== 1059) continue;
    const opened = unwrapped.get(ev.id);
    const message = opened && parseProposal(opened);
    if (message) out.set(message.id, message);
  }
  for (const message of proposalLocal.get(pubkey) || []) out.set(message.id, message);
  return [...out.values()].filter((message) => !settings.muted.has(message.from));
}

async function dmRelaysOf(pubkey) {
  const listed = await pool.querySync([...new Set([...settings.relays, ...DEFAULT_RELAYS])], { kinds: [DM_RELAYS_KIND], authors: [pubkey] }, { maxWait: 4000 }).catch(() => []);
  return dmRelaysFrom(listed, pubkey, [...new Set([...DEFAULT_RELAYS.slice(0, 3), ...settings.relays])]);
}

/** Link que outros apps mostram na DM: o título num cliente web do Nostr. */
function baseLink(base) {
  if (base?.address && naddrOf(base.address)) return `${SHARE_LINK_BASE}${naddrOf(base.address)}`;
  return base?.id ? `${SHARE_LINK_BASE}${nip19.neventEncode({ id: base.id })}` : '';
}

const baseItem = (base) => (base ? (base.address && catalog.items.get(base.address)) || (base.id && [...catalog.items.values()].find((i) => i.id === base.id)) || null : null);

/** Envia uma mensagem da conversa (proposta, resposta ou cobrança) por DM e guarda uma cópia para quem enviou. */
async function sendConversation({ to, text, type, root = '', base = null, sats = 0, zap = 0, bolt11 = '', target = '' }) {
  if (!signer) throw new Error(t('Sign in with nsec or Amber to send a message.'));
  const body = String(text || '').trim();
  if (type !== 'invoice' && type !== 'decline' && !body) throw new Error(t('Write a message first.'));
  if (type === 'invoice' && !(Number.isInteger(sats) && sats >= 1 && sats <= MAX_REQUEST_SATS)) throw new Error(t('Choose an amount first.'));
  // A fatura vai em linha própria, como nos outros apps (Amethyst etc.), que a reconhecem e mostram "pagar".
  const extra = type === 'invoice' ? `${t('Request')}: ${sats} sats${bolt11 ? `\n${bolt11}` : ''}` : type === 'decline' ? `✕ ${t('Request declined')}` : zap ? `⚡ ${zap} sats` : '';
  const content = proposalContent({ text: body, title: base?.title || t('Proposal'), link: baseLink(base), extra });
  const sent = await buildDirectMessages({ signer, to, text: content, tags: proposalTags({ type, root, base, sats, zap, bolt11, target }), now: now() });
  const results = await Promise.allSettled(pool.publish(await dmRelaysOf(to), sent.wrap, { maxWait: 8000 }));
  if (!results.some((r) => r.status === 'fulfilled' && !/^(connection failure|connection skipped|duplicate url)/.test(r.value))) throw new Error(t('No relay accepted the message. Try again.'));
  if (sent.copy) pool.publish([...new Set([...settings.relays, ...DEFAULT_RELAYS.slice(0, 3), ...(await ownDmRelays(signer.pubkey))])], sent.copy, { maxWait: 8000 }).forEach((attempt) => attempt.catch(() => {}));
  const message = parseProposal({ from: signer.pubkey, at: sent.rumor.created_at, rid: sent.id, tags: sent.rumor.tags, body: content, to });
  proposalLocal.set(signer.pubkey, [...(proposalLocal.get(signer.pubkey) || []), message]);
  return message;
}

/** Endereço Lightning da própria conta; se o perfil guardado não tem, confere de novo nos relays (a pessoa pode tê-lo acabado de pôr). */
async function ownLightningTarget() {
  const known = lightningTarget(await profiles.get(signer.pubkey));
  if (known) return known;
  const events = await pool.querySync(readRelays(), { kinds: [0], authors: [signer.pubkey] }, { maxWait: 4000 }).catch(() => []);
  const latest = latestEvent(events);
  if (latest) profiles.add(latest);
  return lightningTarget(await profiles.get(signer.pubkey));
}

/** Com o Amber cada mensagem pede aprovação, então só se abre quando a pessoa pede: as mais recentes ainda fechadas. */
async function readWithAmber(pubkey, limit = 30) {
  const account = accounts.accounts.find((a) => a.pubkey === pubkey);
  if (!account || account.method === 'nsec') return 0;
  const reader = signerFor(account);
  let opened = 0;
  const pending = (noteEvents.get(pubkey) || []).filter((ev) => ev.kind === 1059 && !unwrapped.has(ev.id)).sort((a, b) => b.created_at - a.created_at).slice(0, limit);
  for (const wrap of pending) {
    const result = await unwrapGift(wrap, reader);
    if (!result) break; // recusou ou o Amber não respondeu: para, sem guardar como ilegível
    unwrapped.set(wrap.id, result);
    opened += 1;
  }
  return opened;
}

/** Publica os relays de mensagens da conta (kind 10050), para outros apps saberem onde entregar as respostas. */
async function publishDmInbox() {
  const relays = [...new Set([...settings.relays.slice(0, 3), ...DEFAULT_RELAYS.slice(0, 2)])].slice(0, 4);
  await publish({ kind: DM_RELAYS_KIND, created_at: now(), tags: relays.map((url) => ['relay', url]), content: '' });
  dmInbox.delete(signer.pubkey);
  return relays;
}

/** Fatura BOLT-11 de `sats`, gerada no endereço Lightning de quem cobra (sem zap), como no Amethyst. */
async function createBillingInvoice(target, sats, comment) {
  let verify = '';
  try {
    const params = await fetchPayParams(target, bridge.lnurlFetch);
    const bolt11 = await requestInvoice({ params, sats, comment, fetchFn: bridge.lnurlFetch, onReply: (data) => { verify = safeHttpsUrl(data?.verify)?.href || ''; } });
    return { bolt11, verify };
  } catch (error) {
    throw error instanceof TypeError ? new Error(t('Could not create the invoice. Check your Lightning address and try again.')) : error;
  }
}

/** Paga uma fatura: pela carteira conectada (true), ou abre na carteira do aparelho / copia (false). */
async function payBolt11(invoice, sats, say) {
  const connection = nwcConnection();
  if (connection) {
    say(t('Paying with your connected wallet…'));
    await payWithNwc({ connection, invoice, pool });
    say(`⚡ ${t('Paid! {sats} sats sent.', { sats })}`);
    return true;
  }
  if (bridge.openLightning(invoice)) { say(t('Invoice opened in your wallet. Confirm the payment there.')); return false; }
  await copy(invoice, t('No Lightning wallet found. Invoice copied.'));
  say(t('No wallet opened. The invoice was copied: paste it in your wallet.'));
  return false;
}

// Para quem cobrou: o serviço da carteira diz (LUD-21) se a fatura já foi paga.
const invoiceVerify = load('invoiceVerify', {});
const rememberVerify = (id, url) => { invoiceVerify[id] = url; const keep = Object.entries(invoiceVerify).slice(-100); for (const key of Object.keys(invoiceVerify)) delete invoiceVerify[key]; Object.assign(invoiceVerify, Object.fromEntries(keep)); save('invoiceVerify', invoiceVerify); };
async function checkSettled(id) {
  const url = invoiceVerify[id];
  if (!url || paidRequests.has(id)) return false;
  try {
    const data = await (await bridge.lnurlFetch(url, { headers: { accept: 'application/json' } })).json();
    if (data?.settled === true) { markPaid(id); return true; }
  } catch { /* sem resposta agora */ }
  return false;
}

/** O título que motivou a proposta, como cartão marcado acima do texto. */
function baseCard(base) {
  if (!base) return null;
  const item = baseItem(base);
  const open = item ? () => go('detail', { item }) : baseLink(base) ? () => bridge.openExternal(baseLink(base)) : null;
  return h(open ? 'button' : 'div', { type: open ? 'button' : undefined, class: 'base-card', onclick: open || undefined },
    h('small', { class: 'muted' }, `🤝 ${t('Base content')}`),
    h('span', { class: 'base-row' },
      item?.image ? h('img', { src: item.image, alt: '', loading: 'lazy', onerror: (e) => e.target.remove() }) : null,
      h('strong', null, item?.title || base.title || t('Publication'))));
}

/**
 * Botão "🤝 Propor" e o painel de escrita. `base` (opcional) é o título sobre o qual é a proposta; `targetOf` devolve o
 * endereço Lightning de quem recebe, para o zap que pode seguir junto.
 */
function proposeParts({ to, base = null, targetOf = async () => '', buttonClass = 'btn ghost wide' }) {
  const text = h('textarea', { rows: '5', maxlength: String(PROPOSAL_MAX), 'aria-label': t('Your proposal'), placeholder: t('Write your proposal') });
  const amount = h('input', { type: 'number', inputmode: 'numeric', min: '1', step: '1', value: String(Number(load('zapAmount', 100)) || 100), 'aria-label': t('Zap amount (sats)') });
  const zapRow = h('div', { class: 'zap-with', hidden: true },
    h('div', { class: 'amounts' }, AMOUNTS.map((value) => h('button', { type: 'button', class: 'chip', onclick: () => { amount.value = String(value); } }, String(value)))), amount);
  const withZap = h('input', { type: 'checkbox' });
  withZap.addEventListener('change', async () => {
    if (withZap.checked && !(await targetOf().catch(() => ''))) { withZap.checked = false; toast(t('This profile has no Lightning address, so no zap can be sent.')); }
    zapRow.hidden = !withZap.checked;
  });
  const send = h('button', { class: 'btn primary', type: 'submit' }, t('Send proposal'));
  const panel = h('form', { class: 'propose-panel', hidden: true, onsubmit: async (e) => {
    e.preventDefault();
    if (!signer) { toast(t('Sign in to send a proposal.')); return; }
    if (!text.value.trim()) { toast(t('Write a message first.')); return; }
    const zap = withZap.checked ? Math.floor(Number(amount.value)) : 0;
    if (withZap.checked && !(zap >= 1)) { toast(t('Choose an amount first.')); return; }
    send.disabled = true;
    send.textContent = t('Sending...');
    try {
      const message = await sendConversation({ to, text: text.value, type: 'proposal', base, zap });
      text.value = '';
      panel.hidden = true;
      button.setAttribute('aria-expanded', 'false');
      if (zap) {
        save('zapAmount', zap);
        try { await payTarget({ target: await targetOf(), pubkey: to, event: base?.event || null, sats: zap, say: (line) => toast(line) }); } catch (error) { toast(error.message); }
      } else toast(t('Proposal sent.'));
      go('proposal', { root: message.root, peer: to });
    } catch (error) { toast(error.message); } finally { send.disabled = false; send.textContent = t('Send proposal'); }
  } }, baseCard(base), text,
  h('label', { class: 'check' }, withZap, t('Send a zap along')), zapRow, send,
  h('p', { class: 'muted' }, t('Sent as a private direct message. Not anonymous: it carries your account.')));
  const button = h('button', { class: buttonClass, type: 'button', 'aria-expanded': 'false', onclick: () => {
    if (!signer) { toast(t('Sign in to send a proposal.')); return; }
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) text.focus();
  } }, `🤝 ${t('Propose')}`);
  return { button, panel };
}

// ---------- Seguidos no Nostr ----------
// Os perfis seguidos também vão (cifrados) para o Nostr, para voltarem ao reinstalar o app e entrar na mesma conta.
const followsMetaKey = () => `followsmeta:${signer?.pubkey}`;
const followsMeta = () => load(followsMetaKey(), { stamp: 0, dirty: false });
let followsTimer = 0;
let followsRun = Promise.resolve();

function followsChanged() {
  if (!signer) return;
  save(followsMetaKey(), { ...followsMeta(), dirty: true });
  clearTimeout(followsTimer);
  followsTimer = setTimeout(() => { syncFollows().catch(() => {}); }, 2000);
}

/**
 * Junta os seguidos deste aparelho com os do Nostr e envia o resultado se algo ficou só aqui.
 * Nunca apaga o que só existe no Nostr: aparelho que ainda não sincronizou (ou com mudança pendente) faz a união.
 * true = a lista local mudou.
 */
function syncFollows() {
  const run = followsRun.then(async () => {
    if (!signer) return false;
    const account = signer.pubkey;
    const key = followsKey();
    const found = await pool.querySync(readRelays(), { kinds: [FOLLOWS_KIND], authors: [account], '#d': [FOLLOWS_ID] }, { maxWait: 6000 });
    if (signer?.pubkey !== account) return false;
    const latest = found.sort((a, b) => b.created_at - a.created_at)[0];
    let meta = followsMeta();
    const local = cleanFollows(load(key, []));
    let remote = [];
    const remoteNewer = Boolean(latest) && latest.created_at > meta.stamp;
    if (remoteNewer) remote = await readPrivateFollows(signer, latest);
    if (signer?.pubkey !== account) return false;
    // Se a pessoa seguiu alguém enquanto isso, a lista local atual é a que vale.
    meta = followsMeta();
    const current = cleanFollows(load(key, []));
    const merge = remoteNewer && (meta.dirty || !meta.stamp);
    const next = !remoteNewer ? current : merge ? cleanFollows([...current, ...remote]) : remote;
    const changed = JSON.stringify(next) !== JSON.stringify(local);
    if (changed) save(key, next);
    const sameAsRemote = remoteNewer && next.length === remote.length && next.every((pk) => remote.includes(pk));
    const needPush = meta.dirty || (remoteNewer ? !sameAsRemote : Boolean(next.length) && !latest);
    if (needPush) {
      const template = await privateFollowsTemplate(signer, next, Math.max(now(), meta.stamp + 1, (latest?.created_at || 0) + 1));
      await publish(template);
      if (signer?.pubkey === account) save(followsMetaKey(), { stamp: template.created_at, dirty: false });
    } else if (remoteNewer && signer?.pubkey === account) save(followsMetaKey(), { stamp: latest.created_at, dirty: false });
    return changed;
  });
  followsRun = run.catch(() => {});
  return run;
}

// ---------- Minha lista no Nostr ----------
// A lista local é sempre a que a tela mostra. Cada mudança vira, depois de uma pausa, um evento privado
// (kind 30003 cifrado com NIP-44, como o Amethyst); ao abrir "Minha lista" o app traz de volta o que
// estiver mais novo no Nostr.
const metaKey = () => `mylistmeta:${signer?.pubkey}`;
const listMeta = () => load(metaKey(), { stamp: 0, dirty: false, missing: [] });
let flushTimer = 0;
let flushing = null;

function listChanged() {
  if (!signer) return;
  save(metaKey(), { ...listMeta(), dirty: true });
  clearTimeout(flushTimer);
  flushTimer = setTimeout(() => { flushList().catch(() => {}); }, 2000);
}

/** Envia a lista privada se houver mudança pendente. Nunca lança: a falha fica para a próxima tentativa. */
async function flushList() {
  clearTimeout(flushTimer);
  if (!signer) return false;
  await flushing;
  const meta = listMeta();
  if (!meta.dirty) return false;
  const account = signer.pubkey;
  const run = (async () => {
    const template = await privateListTemplate(signer, load(listKey(), []), Math.max(now(), meta.stamp + 1), meta.missing);
    await publish(template);
    if (signer?.pubkey === account) save(metaKey(), { ...listMeta(), stamp: template.created_at, dirty: false });
  })();
  flushing = run.catch(() => {});
  try { await run; return true; } catch (error) { toast(error.message); return false; }
}

/** Abre uma referência da lista (a/e/r) e devolve o item, ou null se os relays não o têm agora. */
async function resolveRef(ref) {
  if (ref.type === 'r') {
    const source = parseSource(ref.value);
    if (source?.type !== 'archive') return null;
    const item = archiveDocToItem({ identifier: source.id }, 'filme');
    return { key: item.id, item };
  }
  let filter = { ids: [ref.value] };
  if (ref.type === 'a') {
    const [kind, author, ...d] = ref.value.split(':');
    filter = { kinds: [Number(kind)], authors: [author], '#d': [d.join(':')] };
  }
  const events = await pool.querySync(readRelays(), filter, { maxWait: 4000 }).catch(() => []);
  const item = events.sort((a, b) => b.created_at - a.created_at).map(parseVideoEvent).find(Boolean);
  return item ? { key: keyOf(item), item } : null;
}

/** Tenta abrir de novo as referências que os relays não devolveram; as que voltam reaparecem nos favoritos. */
async function recoverMissing(account, key) {
  const pending = listMeta().missing || [];
  if (!pending.length) return false;
  const back = [];
  const still = [];
  for (const ref of pending) {
    const resolved = await resolveRef(ref);
    if (resolved) back.push(resolved); else still.push(ref);
  }
  if (signer?.pubkey !== account || !back.length) return false;
  const local = load(key, []);
  const add = back.filter((e) => !local.some((x) => x.key === e.key));
  save(key, [...local, ...add]);
  save(metaKey(), { ...listMeta(), missing: still });
  return add.length > 0;
}

/** Traz a lista privada do Nostr. true = a lista local mudou. */
async function syncListFromNostr() {
  if (!signer) return false;
  const account = signer.pubkey;
  const key = listKey();
  if (listMeta().dirty) await flushList();
  const found = await pool.querySync(readRelays(), { kinds: [LIST_KIND], authors: [account], '#d': [PRIVATE_LIST_ID] }, { maxWait: 6000 });
  if (signer?.pubkey !== account) return false;
  const latest = found.sort((a, b) => b.created_at - a.created_at)[0];
  const meta = listMeta();
  const local = load(key, []);
  if (!latest) {
    // Primeira vez com esta conta: o que já existe só neste aparelho sobe agora.
    if (local.length && !meta.stamp) listChanged();
    return false;
  }
  // Sem versão mais nova: ainda assim tenta de novo o que os relays não devolveram da última vez.
  if (latest.created_at <= meta.stamp) return recoverMissing(account, key);
  const refs = await readPrivateList(signer, latest);
  const entries = [];
  const missing = [];
  for (const ref of refs) {
    const have = matchLocal(ref, local);
    const resolved = have || await resolveRef(ref);
    if (resolved) entries.push(resolved); else missing.push(ref);
  }
  if (signer?.pubkey !== account) return false;
  // Mudança feita enquanto isto rodava: não a sobrescreve; a próxima sincronização refaz.
  if (listMeta().dirty) return false;
  // Aparelho que nunca sincronizou: não perde o que já tinha, e isso sobe depois.
  const extras = meta.stamp ? [] : local.filter((e) => !entries.some((x) => x.key === e.key));
  const next = [...entries, ...extras];
  const changed = JSON.stringify(next.map((e) => e.key)) !== JSON.stringify(local.map((e) => e.key));
  if (changed) save(key, next);
  save(metaKey(), { stamp: latest.created_at, dirty: false, missing });
  if (extras.length) listChanged();
  return changed;
}

/** "Publicar no Nostr": cria também a cópia pública da lista (um retrato, que não acompanha mudanças). */
async function publishListPublicly() {
  const entries = load(listKey(), []);
  if (!entries.length) { toast(t('The list is empty. Nothing was sent.')); return; }
  try {
    await publish(publicListTemplate(entries, now()));
    toast(t('List published on Nostr.'));
  } catch (error) { toast(error.message); }
}

async function loginWithAmber(button, isNewAccount = false) {
  if (!bridge.signerAvailable()) {
    toast(t(bridge.isAndroid ? 'No NIP-55 signer found. Install Amber.' : 'Amber only works in the Android app.'));
    return;
  }
  button.disabled = true;
  try {
    const response = await bridge.getPublicKey();
    const next = new AmberSigner(bridge, normalizePubkey(response.result), response.package);
    signIn(next, { method: 'amber', packageName: next.packageName });
    // Conta nova ainda sem perfil: leva direto para preenchê-lo.
    if (isNewAccount) {
      const home = view();
      const existing = await fetchProfileEvent(next.pubkey, 4000);
      if (!existing && signer === next && view() === home) go('profile');
    }
  } catch (error) { toast(error.message); } finally { button.disabled = false; }
}

// ---------- Contas ----------

const signerFor = (account) => (account.method === 'nsec' ? new LocalSigner(account.nsec) : new AmberSigner(bridge, account.pubkey, account.packageName));

function persistAccounts() {
  if (!accounts.accounts.length) { bridge.clearSession(); return; }
  if (!bridge.saveSession(accounts)) toast(t('Could not save the key. It will only last until you close the app.'));
}

// "Minha lista" é separada por conta, para a cópia pública de uma não expor a lista da outra.
function migrateList() {
  if (!signer || load('mylistMigrated', false)) return;
  const old = load('mylist', []);
  if (old.length && !load(listKey(), []).length) {
    save(listKey(), old);
    save('mylist', []);
  }
  save('mylistMigrated', true);
}

function activate(next) {
  signer = next;
  migrateList();
  catalog = new Catalog();
  stack = [{ name: 'home' }];
  restoreCache(catalog);
  startFeed();
  render();
  window.scrollTo(0, 0);
}

function signIn(next, account) {
  accounts = upsertAccount(accounts, { ...account, pubkey: next.pubkey });
  persistAccounts();
  activate(next);
}

function switchTo(pubkey) {
  const account = findAccount(accounts, pubkey);
  if (!account) return;
  let next;
  try { next = signerFor(account); } catch (error) { toast(error.message); return; }
  accounts = { ...accounts, active: pubkey };
  persistAccounts();
  activate(next);
  toast(t('Account switched.'));
}

/** Remove só a conta ativa; havendo outra, ela assume. */
function signOut() {
  accounts = removeAccount(accounts, signer.pubkey);
  persistAccounts();
  const next = findAccount(accounts, accounts.active);
  if (next) activate(signerFor(next));
  else showLogin();
}

// Dois toques: sair apaga a chave nsec deste aparelho.
function signOutButton() {
  const button = h('button', { class: 'btn ghost wide', onclick: () => {
    if (button.dataset.armed !== '1') { button.dataset.armed = '1'; button.textContent = t('Tap again to sign out'); return; }
    signOut();
  } }, t('Sign out and remove this login from the app'));
  return button;
}

function showLogin() {
  dock.close();
  signer = null;
  subscriptions.forEach((s) => s.close());
  catalog = new Catalog();
  stack = [{ name: 'login' }];
  render();
}

function boot() {
  // TV (ou aparelho escolhido como receptor): sem login nem catálogo, só o código e o player.
  if (receiverMode()) { showReceiver(root, nav); return; }
  try {
    accounts = normalizeStore(bridge.loadSession(), (nsec) => new LocalSigner(nsec).pubkey);
    const active = findAccount(accounts, accounts.active);
    if (active) { activate(signerFor(active)); return; }
  } catch {
    toast(t('Could not restore your login. Sign in again.'));
  }
  render();
}

boot();
