// Reações e comentários de um título publicado no Nostr.
import { h, toast } from './dom.js';
import { avatar } from './profiles.js';
import { t, uiLanguage } from '../core/i18n.js';
import {
  REACTION_KIND, QUICK_REACTIONS, MAX_COMMENT, buildReaction, buildComment, buildThread, isSpoiler,
  summarizeReactions, threadFilters, isDeleted, summarizeZaps, ZAP_RECEIPT_KIND,
} from '../core/social.js';

const POLL_MS = 20000;
const MAX_IDS = 300;
const MAX_DEPTH = 3; // recuo visual das respostas

const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/**
 * ctx: { query(filter), publish(template), me(), profiles, name(profile, pubkey), openUser(pubkey), rich(texto) -> nós (links, @pessoas, naddr),
 *        muted: Set, mute(pubkey), showNsfw(), hint(event), requireLogin(), drafts: {} }
 * Os nós já desenhados não são recriados, para não apagar o que está sendo digitado.
 */
export function createSocial(item, ctx) {
  const target = { id: item.id, pubkey: item.pubkey, kind: item.kind, address: item.address };
  const events = new Map(); // comentários, reações e pedidos de exclusão
  const nodes = new Map(); // id do comentário -> nó
  let alive = true;
  let loaded = false;
  let timer = null;

  const status = h('p', { class: 'muted', role: 'status' }, t('Loading comments…'));
  const list = h('div', { class: 'comments' });
  const heading = h('h2', null, t('Comments'));
  const postReactions = reactionBar(target, () => item.event);
  const zapBar = zapSection();
  const composer = commentForm(null);
  const element = h('section', { class: 'social' }, zapBar.propose, zapBar.element, postReactions.element, heading, composer, status, list);

  const deletions = () => [...events.values()].filter((ev) => ev.kind === 5);
  const liveEvents = () => {
    const removed = deletions();
    return [...events.values()].filter((ev) => ev.kind !== 5 && !isDeleted(ev, removed));
  };

  function add(ev) {
    if (!ev?.id || events.has(ev.id)) return false;
    events.set(ev.id, ev);
    return true;
  }

  // ---------- Reações ----------

  function reactionBar(subject, subjectEvent) {
    const chips = h('div', { class: 'reaction-chips' });
    const picker = h('div', { class: 'picker', hidden: true });
    const toggle = h('button', { class: 'chip react', type: 'button', 'aria-expanded': 'false', onclick: () => {
      if (!ctx.me()) { ctx.requireLogin(); return; }
      picker.hidden = !picker.hidden;
      toggle.setAttribute('aria-expanded', String(!picker.hidden));
    } }, `☺ ${t('React')}`);
    let busy = false;

    async function send(emoji, source) {
      if (!ctx.me()) { ctx.requireLogin(); return; }
      if (busy) return;
      busy = true;
      source?.classList.add('busy'); // o toque aparece na hora, antes de a resposta dos relays chegar
      try {
        const current = summarizeReactions(liveEvents(), subject, { me: ctx.me() }).find((g) => g.key === emoji);
        if (current?.mine.length) {
          // Tocar de novo retira a reação (pedido de exclusão, NIP-09).
          const tags = [...current.mine.map((id) => ['e', id]), ['k', String(REACTION_KIND)]];
          add(await ctx.publish({ kind: 5, created_at: now(), tags, content: '' }));
        } else {
          const full = { ...subject, id: subjectEvent().id };
          add(await ctx.publish(buildReaction(full, emoji, now(), ctx.hint(subjectEvent()))));
        }
        picker.hidden = true;
        toggle.setAttribute('aria-expanded', 'false');
        render();
      } catch (error) { toast(error.message); } finally { busy = false; source?.classList.remove('busy'); }
    }

    const other = h('input', { maxlength: '16', 'aria-label': t('Other emoji'), placeholder: t('Other emoji') });
    picker.append(...QUICK_REACTIONS.map((emoji) => h('button', { type: 'button', class: 'emoji', onclick: (e) => send(emoji, e.currentTarget) }, emoji)),
      h('form', { class: 'pair', onsubmit: (e) => { e.preventDefault(); const value = other.value.trim(); if (value) { send(value); other.value = ''; } } },
        other, h('button', { class: 'btn', type: 'submit' }, t('Send'))));

    let drawn = '';
    return {
      element: h('div', { class: 'reactions' }, h('div', { class: 'reaction-row' }, chips, toggle), picker),
      update(all) {
        const groups = summarizeReactions(all, subject, { me: ctx.me(), muted: ctx.muted });
        const signature = JSON.stringify(groups.map((g) => [g.key, g.count, g.mine.length]));
        if (signature === drawn) return;
        drawn = signature;
        const mineKeys = new Set(groups.filter((g) => g.mine.length).map((g) => g.key));
        picker.querySelectorAll('.emoji').forEach((button) => button.setAttribute('aria-pressed', String(mineKeys.has(button.textContent))));
        chips.replaceChildren(...groups.map((group) => {
          // Emojis personalizados de outros apps são só exibidos; os próprios podem ser retirados.
          const fixed = Boolean(group.image && !group.mine.length);
          return h('button', {
            type: 'button', class: 'chip reaction', 'aria-pressed': String(group.mine.length > 0), disabled: fixed,
            'aria-label': t('{emoji}: {count}', { emoji: group.key, count: group.count }),
            onclick: (e) => send(group.key, e.currentTarget),
          }, group.image ? h('img', { src: group.image, alt: group.key, referrerpolicy: 'no-referrer' }) : group.key, ` ${group.count}`);
        }));
      },
    };
  }

  // ---------- Zaps ----------

  // Abaixo de "Reagir": [miniaturas + total] [Doar bitcoin]; o painel de valor e a lista de doadores abrem embaixo.
  function zapSection() {
    const compact = new Intl.NumberFormat(uiLanguage(), { notation: 'compact', maximumFractionDigits: 1 });
    const faces = h('span', { class: 'faces' });
    const total = h('span', null);
    const summary = h('button', { class: 'chip react zaps', type: 'button', hidden: true, 'aria-expanded': 'false' }, faces, total);
    const donors = h('div', { class: 'zap-list', hidden: true });
    const slot = h('span', { class: 'zap-donate' });
    const panelSlot = h('div');
    let serviceKey = '';
    let drawn = '';
    summary.onclick = () => {
      donors.hidden = !donors.hidden;
      summary.setAttribute('aria-expanded', String(!donors.hidden));
    };
    // O painel de valor só existe se o autor tem endereço Lightning; a chave do serviço filtra recibos falsos.
    Promise.resolve(ctx.donation?.()).then((parts) => {
      if (!alive) return;
      if (!parts) { panelSlot.append(h('p', { class: 'muted' }, t('No Lightning address was found in the publisher’s profile, so bitcoin donations are unavailable.'))); return; }
      slot.append(parts.button);
      panelSlot.append(parts.panel);
    }).catch(() => {});
    Promise.resolve(ctx.serviceKey?.()).then((key) => { serviceKey = key || ''; drawn = ''; render(); }).catch(() => {});
    // "🤝 Propor" fica acima de Engajar e de Reagir.
    const proposeSlot = h('div', { class: 'propose-slot' });
    Promise.resolve(ctx.proposal?.()).then((parts) => {
      if (alive && parts) proposeSlot.append(h('div', { class: 'propose' }, parts.button), parts.panel);
    }).catch(() => {});
    return {
      propose: proposeSlot,
      element: h('div', { class: 'zaps-bar' }, h('div', { class: 'reaction-row zap-row' }, summary, slot), panelSlot, donors),
      update(all) {
        const zaps = summarizeZaps(all.filter((ev) => ev.kind === ZAP_RECEIPT_KIND), target, { muted: ctx.muted, serviceKey });
        const signature = JSON.stringify([zaps.total, zaps.donors.map((d) => [d.pubkey, d.sats])]);
        if (signature === drawn) return;
        drawn = signature;
        summary.hidden = zaps.count === 0;
        if (!zaps.count) { donors.hidden = true; return; }
        faces.replaceChildren(...zaps.donors.slice(0, 3).map((d) => avatar(ctx.profiles, d.pubkey, 'tiny')));
        total.textContent = `⚡ ${compact.format(zaps.total)}`;
        summary.setAttribute('aria-label', t('{count} zaps, {sats} sats in total', { count: zaps.count, sats: zaps.total }));
        donors.replaceChildren(h('h3', null, t('Zaps ({sats} sats)', { sats: zaps.total })), ...zaps.donors.map((d) => {
          const name = h('span', { class: 'name' }, `${d.pubkey.slice(0, 8)}…`);
          ctx.profiles.get(d.pubkey).then((profile) => { name.textContent = ctx.name(profile, d.pubkey); });
          return h('button', { type: 'button', class: 'zap-donor', onclick: () => ctx.openUser(d.pubkey) },
            avatar(ctx.profiles, d.pubkey, 'small'), name, h('span', { class: 'sats' }, `⚡ ${new Intl.NumberFormat(uiLanguage()).format(d.sats)}`));
        }));
      },
    };
  }

  // ---------- Comentários ----------

  function commentForm(parent, onDone) {
    const key = parent ? parent.id : 'root';
    if (!ctx.me()) {
      return parent ? h('p', { class: 'muted' }, t('Sign in to comment.'))
        : h('div', null, h('p', { class: 'muted' }, t('Sign in to comment.')), h('button', { class: 'btn ghost', onclick: ctx.requireLogin }, t('Sign in')));
    }
    const label = parent ? t('Write a reply') : t('Write a comment');
    const input = h('textarea', { rows: '2', maxlength: String(MAX_COMMENT), 'aria-label': label, placeholder: label });
    input.value = ctx.drafts[key] || '';
    input.addEventListener('input', () => { ctx.drafts[key] = input.value; });
    const submit = h('button', { class: 'btn', type: 'submit' }, parent ? t('Reply') : t('Comment'));
    const spoiler = h('input', { type: 'checkbox' });
    const spoilerLabel = h('label', { class: 'spoiler-check' }, spoiler, t('Spoiler'));
    return h('form', { class: 'comment-form', onsubmit: async (e) => {
      e.preventDefault();
      submit.disabled = true;
      try {
        const author = ctx.me();
        const template = buildComment(item, input.value, now(), parent, ctx.hint(parent || item.event), { spoiler: spoiler.checked });
        const event = await ctx.publish(template);
        if (event.pubkey !== author) return;
        add(event);
        input.value = '';
        delete ctx.drafts[key];
        onDone?.();
        render();
      } catch (error) { toast(error.message); } finally { submit.disabled = false; }
    } }, input, h('div', { class: 'comment-form-row' }, spoilerLabel, submit));
  }

  function commentNode(ev) {
    const author = h('button', { type: 'button', class: 'author', onclick: () => ctx.openUser(ev.pubkey) });
    const label = h('span', null, '…');
    author.append(avatar(ctx.profiles, ev.pubkey, 'small'), label);
    ctx.profiles.get(ev.pubkey).then((profile) => { label.textContent = ctx.name(profile, ev.pubkey); });
    const when = new Date(ev.created_at * 1000).toLocaleString(uiLanguage() === 'pt' ? 'pt-BR' : uiLanguage(), { dateStyle: 'short', timeStyle: 'short' });
    const reactions = reactionBar({ id: ev.id, pubkey: ev.pubkey, kind: ev.kind, address: null }, () => ev);
    const replyBox = h('div');
    const reply = h('button', { type: 'button', class: 'link', onclick: () => {
      if (replyBox.firstChild) replyBox.replaceChildren();
      else replyBox.append(commentForm(ev, () => replyBox.replaceChildren()));
    } }, t('Reply'));
    const actions = h('div', { class: 'comment-actions' }, reply);
    if (ctx.me() === ev.pubkey) {
      actions.append(h('button', { type: 'button', class: 'link', onclick: async (e) => {
        const button = e.currentTarget;
        if (button.dataset.armed !== '1') {
          button.dataset.armed = '1'; button.dataset.label = button.textContent; button.classList.add('danger'); button.textContent = t('Click to delete');
          setTimeout(() => { if (button.dataset.armed === '1') { button.dataset.armed = '0'; button.classList.remove('danger'); button.textContent = button.dataset.label; } }, 4000);
          return;
        }
        try {
          add(await ctx.publish({ kind: 5, created_at: now(), tags: [['e', ev.id], ['k', String(ev.kind)]], content: '' }));
          toast(t('Deletion request sent. Not every relay is required to delete.'));
          render();
        } catch (error) { toast(error.message); }
      } }, t('Delete')));
    } else {
      actions.append(h('button', { type: 'button', class: 'link', onclick: () => { ctx.mute(ev.pubkey); render(); toast(t('Author muted on this device.')); } }, t('Mute author')));
    }
    const shownText = ev.content.slice(0, MAX_COMMENT);
    const renderText = (value) => (ctx.rich ? ctx.rich(value) : value);
    const text = h('p', { class: 'comment-text' }, renderText(shownText));
    const translate = ctx.translate ? ctx.translate(text, shownText, renderText) : null;
    // Spoiler: o texto só aparece depois que a pessoa confirma que quer ver.
    const body = isSpoiler(ev) ? h('div', { class: 'spoiler' }, h('button', { type: 'button', class: 'btn ghost spoiler-open',
      onclick: (event) => event.currentTarget.parentNode.replaceWith(...[text, translate].filter(Boolean)) }, `⚠ ${t('Spoiler — tap to read')}`)) : text;
    const children = h('div', { class: 'replies' });
    const box = h('article', { class: 'comment', 'data-id': ev.id }, author, h('small', { class: 'muted' }, when), body, isSpoiler(ev) ? null : translate, reactions.element, actions, replyBox, children);
    // Uma resposta já digitada volta a aparecer se a tela for redesenhada.
    if (ctx.drafts[ev.id] && ctx.me()) replyBox.append(commentForm(ev, () => replyBox.replaceChildren()));
    return { event: ev, element: box, children, reactions, depth: 0 };
  }

  const isHidden = (ev) => ctx.muted.has(ev.pubkey) || (!ctx.showNsfw() && !isSpoiler(ev) && ev.tags.some((tag) => tag[0] === 'content-warning'));

  function render() {
    if (!alive) return;
    const all = liveEvents();
    postReactions.update(all);
    zapBar.update(all);
    const thread = buildThread(all, item);
    const visible = new Set(thread.map((n) => n.event.id));
    for (const [id, node] of nodes) {
      if (!visible.has(id)) { node.element.remove(); nodes.delete(id); }
    }
    let count = 0;
    const hidden = new Set();
    for (const { event } of thread) if (isHidden(event)) hidden.add(event.id);
    for (const { event } of thread) if (!nodes.has(event.id)) nodes.set(event.id, commentNode(event));
    const parents = new Map(thread.map((n) => [n.event.id, n.parent]));
    // Ocultar um comentário oculta também as respostas a ele.
    const concealed = (id) => {
      for (let at = id, steps = 0; at && steps <= thread.length; at = parents.get(at), steps++) if (hidden.has(at)) return true;
      return false;
    };
    const depthOf = (id) => {
      let depth = 0;
      for (let at = parents.get(id); at && depth < thread.length; at = parents.get(at)) depth++;
      return depth;
    };
    for (const { event, parent } of thread) {
      const node = nodes.get(event.id);
      node.element.hidden = concealed(event.id);
      if (!node.element.hidden) count++;
      node.reactions.update(all);
      const holder = parent ? nodes.get(parent).children : list;
      node.children.classList.toggle('flat', depthOf(event.id) >= MAX_DEPTH);
      if (node.element.parentNode !== holder) {
        const next = [...holder.children].find((el) => nodes.get(el.dataset.id)?.event.created_at > event.created_at);
        holder.insertBefore(node.element, next || null);
      }
    }
    heading.textContent = count ? `${t('Comments')} (${count})` : t('Comments');
    status.textContent = !loaded ? t('Loading comments…') : count ? '' : t('No comments yet.');
  }

  // ---------- Rede ----------

  async function fetchAll(filters) {
    const results = await Promise.all(filters.map((filter) => ctx.query(filter).catch(() => [])));
    return results.flat().filter(add).length;
  }

  async function refresh() {
    await fetchAll(threadFilters(item));
    if (!alive) return;
    render();
    // Respostas às respostas, reações e exclusões, em poucas rodadas.
    const asked = new Set();
    for (let round = 0; round < 3 && alive; round++) {
      const ids = buildThread(liveEvents(), item).map((n) => n.event.id).filter((id) => !asked.has(id)).slice(0, MAX_IDS);
      if (!ids.length) break;
      ids.forEach((id) => asked.add(id));
      const filters = chunks(ids, 100).map((part) => ({ kinds: item.kind === 1 ? [1] : [1, 1111], '#e': part, limit: 300 }));
      if (!await fetchAll(filters)) break;
    }
    if (!alive) return;
    const ids = [item.id, ...asked].slice(0, MAX_IDS);
    const reactionFilters = chunks(ids, 100).map((part) => ({ kinds: [REACTION_KIND], '#e': part, limit: 500 }));
    if (item.address) reactionFilters.push({ kinds: [REACTION_KIND], '#a': [item.address], limit: 500 });
    reactionFilters.push({ kinds: [ZAP_RECEIPT_KIND], '#e': [item.id], limit: 500 });
    if (item.address) reactionFilters.push({ kinds: [ZAP_RECEIPT_KIND], '#a': [item.address], limit: 500 });
    await fetchAll(reactionFilters);
    const deletable = liveEvents().map((ev) => ev.id).slice(0, 500);
    if (deletable.length) await fetchAll(chunks(deletable, 100).map((part) => ({ kinds: [5], '#e': part, limit: 300 })));
  }

  async function poll() {
    if (!alive) return;
    if (!document.hidden) {
      try { await refresh(); } catch { /* tenta de novo na próxima volta */ }
      loaded = true;
      render();
    }
    if (alive) timer = setTimeout(poll, POLL_MS);
  }

  render();
  poll();
  // Leva a tela até uma mensagem (ou, sem id, até a área de reações) e a destaca; espera as mensagens chegarem, por até ~6 s.
  let focusTimer = 0;
  function focus(id, tries = 0) {
    clearTimeout(focusTimer);
    if (!alive) return;
    const target = id ? [...element.querySelectorAll('[data-id]')].find((el) => el.dataset.id === id) : element;
    if (target?.isConnected) {
      target.scrollIntoView({ block: id ? 'center' : 'start', behavior: 'smooth' });
      if (id) { target.classList.add('focus-flash'); setTimeout(() => target.classList.remove('focus-flash'), 2500); }
      return;
    }
    if (tries < 20) focusTimer = setTimeout(() => focus(id, tries + 1), 300);
  }
  return { element, focus, destroy: () => { alive = false; clearTimeout(timer); clearTimeout(focusTimer); } };
}

const now = () => Math.floor(Date.now() / 1000);
