import { $, h, api, thumb, toast, clamp, typing, plural, num, still } from './util.js';
import { light, begin, reveal, three, caret, isText } from './light.js';
import { nav, START, sameWall } from './nav.js';
import { Wall } from './wall.js';
import { Viewer, Compare } from './viewer.js';
import { Bar } from './bar.js';
import { inspector, ask } from './inspector.js';
import * as pages from './pages.js';
import { events as listen, own } from './source.js';

const LO = 84, HI = 760;
const client = Math.random().toString(36).slice(2);
const prefs = { layout: 'wall', density: 250, ambient: true, strip: true, inspector: false, motion: true, low: false, recent: [] };
let S = null, result = null, seq = 0, inflight = null, context = null;   // context: the list the viewer walks when it is not the wall's

const norm = (px) => Math.log(px / LO) / Math.log(HI / LO), size = (n) => LO * Math.exp(n * Math.log(HI / LO));
const main = $('#wall'), page = $('#page'), trail = $('#trail'), empty = $('#empty');

let saving;
function pref(p) { Object.assign(prefs, p); apply(); clearTimeout(saving); saving = setTimeout(() => api('settings', { ui: prefs }).catch(() => {}), 400); }
function apply() {
  const d = document.documentElement.dataset;
  d.motion = prefs.motion ? 'on' : 'off'; d.inspector = prefs.inspector ? 'on' : 'off'; d.layout = prefs.layout; light.wake();
  wall.mode = prefs.layout; bar.prefs(prefs, norm(prefs.density)); viewer.restrip();
}

// ---- the pieces, wired together ----------------------------------------------------------------------------------------------

const wall = new Wall(main, {
  open: (id) => openPicture(id), favorite: (id) => favorite([id]), explore: (id) => explore([id]), pick: (id) => pick(id),
  low: () => prefs.low, learning: () => S && S.models.available && S.understand.images > 0,
  density: (v, p) => density(v, p),
  scroll: (y) => scrolled(y),
});
const viewer = new Viewer({
  meta, needsModel: (what) => needsModel(what), close: () => closeViewer(), closed: () => wallAgain(), favorite: (id) => favorite([id]), explore: (id) => explore([id]), isFav: (id) => wall.fav.has(id), strip: () => prefs.strip, low: () => prefs.low,
  inspecting: () => prefs.inspector, inspector: () => { pref({ inspector: !prefs.inspector }); viewer.fit(); }, fullscreen, step: (id) => nav.go({ open: id }, { replace: true, how: 'step' }),
  compare: (id) => compareFrom(id), veil: (o) => veil(o), know: (l) => { for (const m of l) known.set(m.id, m); }, travel: (id) => { context = null; nav.go({ open: id }, { how: 'step' }); },
  inspect: (d, el) => { const y = el.scrollTop, same = el.id_ === d.id; el.id_ = d.id; el.replaceChildren(...inspector(d, inspect)); el.scrollTop = same ? y : 0; },
  lost: () => { toast('That picture is no longer in the index.'); closeViewer(); },
});
const compare = new Compare({ meta, done: () => { light.aim(null); viewer.wake(); } });
const bar = new Bar({
  type: (q) => typed(q), commit: (q) => { remember(q); query(q, true); }, query: (q) => { remember(q); query(q); }, reset: () => home(), toWall: () => { const f = wall.inView()[0]; if (f) wall.bring(f, { focus: true }); },
  mode: (mode) => nav.go({ mode, sources: null }, { replace: true }), source: (k) => source(k),
  layout: (l) => setLayout(l), density: (n) => density(size(n)), shuffle, contents: () => pages.contents(S, menuGo), recent: () => prefs.recent.slice(0, 5), save: saveCollection, syntax: () => pages.syntax((q) => query(q)), models: () => menuGo.page('library'),
});
const menuGo = {
  all: () => { const here = sameWall(nav.state, START); nav.go({ ...START }); if (here) scrollTo({ top: 0, behavior: still() ? 'instant' : 'smooth' }); },
  recent: () => nav.go({ ...START, sort: 'added' }), favorites: () => nav.go({ ...START, q: 'is:favorite' }), shuffle: () => shuffle(), fullscreen: () => fullscreen(),
  page: (p) => nav.go({ ...START, page: p, seed: p === 'rediscover' ? S?.index.total || 1 : 0 }),
  stray: (id, m) => { known.set(id, m); openPicture(id); },
};
const pageOn = {
  added: async (l) => { toast(`Added ${l.map(x => `“${x.name}”`).join(', ')}. Pictures appear as they are read.`); await refreshState(); nav.go({ ...START }); },
  refresh: () => refreshState().then(drawPage), query: (q) => nav.go({ ...START, q }), explore: (refs, el) => explore(refs, { fresh: true, from: el?.querySelector('img')?.getBoundingClientRect() }),
  reseed: () => nav.go({ seed: Math.floor(Math.random() * 1e6) }), hasModel: () => S.models.available, models: () => menuGo.page('library'),
  openIn: (id, items, el) => { for (const x of items) known.set(x.id, x); context = items.map(x => x.id); openPicture(id, el); },
  openState: (s) => nav.go({ ...START, ...s }), search: () => { nav.go({ ...START }); bar.focus(); }, pref: (p) => pref(p), page: (p) => menuGo.page(p), quit: () => quit(), bye: () => quit('IRIS is adding what it needs', 'It opens again by itself. You can close this window.'),
};
const inspect = {
  filter: (q) => nav.go({ ...START, q }), says: (id) => explore([id], { blend: 0 }), why: (id) => result?.why[id], anchored: () => nav.state.refs.length > 0,
  openIn: (id, list) => { context = list; viewer.list = list; nav.go({ open: id }, { replace: true, how: 'step' }); },
  expand: (id) => nav.go({ ...START, tag: `stack:${id}` }),
  tag: async (id, tag, state) => { try { await api('tag', { ids: [id], tag, state }); await viewer.refresh(); bar.tags = null; } catch (e) { toast(e.message); } },
  rule: async (tag, r) => { try { await api('tag-rule', { tag, ...r }); await viewer.refresh(); bar.tags = null; if (r.hidden) toast(`“${tag}” is hidden everywhere.`, { label: 'Undo', action: () => inspect.rule(tag, { hidden: false }) }); } catch (e) { toast(e.message); } },
  stack: async (id, what) => { try { await api('stack', { id, do: what }); await viewer.refresh(); toast({ cover: 'This picture now stands for its variations.', ungroup: 'Taken out of the stack.', regroup: 'It can join its variations again.' }[what]); } catch (e) { toast(e.message); } },
};
const known = new Map();                                         // sizes of pictures that are not on the current wall
function meta(id) {
  const i = wall.index(id);
  return i >= 0 ? { w: result.w[i], h: result.h[i], c: result.c[i], v: result.v[id] } : known.get(id) || null;
}

// ---- where to go ----------------------------------------------------------------------------------------------------------------

nav.onchange(async (prev, s, { how, from }) => {
  document.querySelector('dialog.over')?.close();
  document.body.classList.toggle('welcoming', s.page === 'welcome');
  if (compare.isOpen) compare.close();
  if (s.page !== 'wall') {
    showPage(s, how === 'back');
    if (s.open != null) showPicture(s, how, from); else if (viewer.isOpen) viewer.close();
    return;
  }
  const same = prev?.page === 'wall' && sameWall(prev, s);
  main.hidden = false; page.hidden = true; page.replaceChildren(); nav.drawn = null; document.documentElement.dataset.page = 'wall';
  if (!same) {
    bar.show();
    if (viewer.isOpen && s.open == null && !handOver) viewer.close();
    await load(s, how, from);
    if (nav.state !== s) return;
    handOver = false;
  }
  if (s.open != null) showPicture(s, how, from);
  else if (viewer.isOpen) viewer.close(() => { const id = prev.open; wall.held = id; wall.bring(id, { near: true }); hide(id, true); return wall.rect(id); });
});
/** Before leaving a place: remember exactly what was on it and where. */
function leave() {
  if (nav.state.page === 'wall') { if (result) nav.keep({ result, anchor: wall.anchor(), focus: wall.focus }); } else nav.keep({ y: scrollY });
}
const go = nav.go.bind(nav);
nav.go = (p, o = {}) => { if (!o.replace) leave(); go(p, o); };
addEventListener('scrollend', () => { if (!viewer.isOpen && !viewer.closing) leave(); });

async function load(s, how, from) {
  let slow; const mine = ++seq, saved = how === 'back' ? nav.kept() : null;
  inflight?.abort(); inflight = new AbortController();
  drawTrail(s);
  if (saved?.result) {                                            // exactly the wall that was left, before asking whether anything is new
    present(saved.result, { how: 'restore', anchor: saved.anchor });
    if (saved.focus != null && s.open == null) { wall.focus = saved.focus; wall.tiles.get(saved.focus)?.focus({ preventScroll: true }); }
    if (saved.stale) refreshSoon();
    return;
  }
  bar.set(s, how === 'refine' ? result : null);
  const body = question(s), signal = inflight.signal, ask = (wait) => api('search', { ...body, client, seq: mine, wait }, { signal });
  const style = how === 'start' ? 'start' : document.activeElement === bar.input ? 'swap' : s.refs.length ? (how === 'refine' ? 'reorder' : 'explore') : 'fresh';
  try {
    slow = setTimeout(() => { if (mine === seq) think(true); }, 180);
    let r = await ask(0);
    if (mine !== seq || r.stale) return;
    if (r.semantic !== 'waking' || r.ids.length) present(r, { how: style, from }); else bar.result(r);
    if (r.semantic === 'waking') {
      r = await ask(90);
      if (mine === seq && !r.stale) present(r, { how: s.refs.length ? 'explore' : 'swap', from });
    }
  } catch (e) { if (e.name !== 'AbortError') offline(e); } finally { clearTimeout(slow); if (mine === seq) think(false); }
}
/** Not known yet: the solid breaks into dots and light moves between the pictures. Touch anything and the wall is still again. */
let thinking = false;
let calm; function think(on) { thinking = on; clearTimeout(calm); if (on) calm = setTimeout(() => { light.think(false); document.documentElement.classList.remove('thinking'); }, 7000); light.think(on); document.documentElement.classList.toggle('thinking', on); light.aim(light.target?.key === 'home' ? null : light.target); }
for (const n of ['wheel', 'pointerdown', 'pointermove']) addEventListener(n, () => { if (light.Work) { light.think(false); document.documentElement.classList.remove('thinking'); } }, { passive: true });
/** 0: the wall. 1: one picture and nothing else. Both rest on the same black, so the same light lies under them. */
const room = () => [main, page, trail, empty, bar.root, $('#picks')];
function veil(o) { for (const e of room()) { e.style.opacity = o ? 1 - o : ''; e.style.visibility = o >= 1 ? 'hidden' : ''; } light.wake(); }
/** Where the body is when nothing is pointed at: the caret, the picture you look at, the line between two, or home. */
const home_ = { el: bar.home, s: 'ring', key: 'home' };
light.rest = () => {
  const a = document.activeElement;
  if (isText(a)) return caret(a);
  if (compare.isOpen) return compare.body;
  if (viewer.isOpen || viewer.closing) return viewer.body;
  if (nav.state.page === 'welcome') { const e = $('.eye'); if (e) return { el: e, s: 'ring', key: 'eye', o: .9 }; }
  home_.spin = thinking ? 5.4 : 0;
  return { ...home_ };
};
light.low = () => prefs.low; light.tiles = (f, now) => viewer.isOpen ? [] : wall.lights(f, now);
const question = (s) => ({ q: s.q, mode: s.mode, refs: s.refs, blend: s.blend, sources: s.sources, sort: s.sort, seed: s.seed, expand: s.tag?.startsWith('stack:') ? +s.tag.slice(6) : null });

function present(r, { how = 'fresh', anchor = null, from = null } = {}) {
  result = r;
  const s = nav.state;
  if (handOver) { handOver = false; viewer.vanish(); hide(null, false); }
  trail.hidden = !s.refs.length;
  empty.hidden = true;
  wall.show(r, { how, anchor, from, lead: s.refs.length ? Math.min(s.refs.length, 3) : 0, top: s.refs.length ? trail.offsetHeight + 8 : 0 });
  bar.set(s, r);
  drawEmpty(s, r);
  nav.keep({ result: r, stale: false });
}

const without = (q, raw) => q.replace(raw, ' ').replace(/\s+/g, ' ').trim();
function drawEmpty(s, r) {
  empty.hidden = r.ids.length > 0;
  if (r.ids.length) return;
  const asked = !!(s.q || s.refs.length), reading = !!(S && (S.index.meta_left || S.index.pixels_left || Object.keys(S.index.scanning).length));
  if (s.q.trim() === 'is:favorite') return empty.replaceChildren(h('h2', 'No favorites yet'), h('p', 'Press F on any picture, or choose Favorite below it. They gather here.'), h('button.quiet', { onclick: home }, 'Back to the wall'));
  if (r.semantic === 'off' && (s.refs.length || s.mode === 'looks' || s.mode === 'says')) return empty.replaceChildren(h('h2', 'This needs search by meaning'), h('p', 'Only a local model can tell what a picture shows or what a prompt means. It runs on this PC and is added once.'),
    h('div.acts', h('button.quiet', { onclick: () => menuGo.page('library') }, 'Set it up'), !s.refs.length && h('button.quiet', { onclick: () => nav.go({ mode: 'all' }, { replace: true }) }, 'Search the words instead')));
  empty.replaceChildren(h('h2', asked ? 'Nothing fits all of that' : reading ? 'Opening your library' : 'No pictures here yet'),
    h('p', asked ? r.chips.length ? 'Every filter has to match. Try without one of them.' : s.mode === 'exact' ? 'Exact needs every word to appear. “All” also finds what is close in meaning.' : 'Try fewer or different words.' : reading ? 'The first pictures appear in a moment.' : 'IRIS found no PNG, JPEG, WebP, AVIF, GIF or BMP files in your folders.'),
    h('div.acts', asked && r.chips.map(c => h('button.quiet', { onclick: () => query(without(s.q, c.raw)) }, `Without “${c.label}”`)), asked && s.mode === 'exact' && h('button.quiet', { onclick: () => nav.go({ mode: 'all' }, { replace: true }) }, 'Search All'),
      asked && h('button.quiet', { onclick: home }, 'Start over'), !asked && !reading && h('button.quiet', { onclick: () => menuGo.page('library') }, 'Add a folder')));
}

// ---- searching --------------------------------------------------------------------------------------------------------------------

let typeWait, session = null;
function typed(q) { clearTimeout(typeWait); typeWait = setTimeout(() => query(q), /[:"]$/.test(q) ? 500 : 130); }
/** The first keystroke leaves the wall, so Back returns to it; the rest of the typing refines the same place. */
function query(q, final) {
  clearTimeout(typeWait);
  const s = nav.state;
  if (s.page !== 'wall') { nav.go({ ...START, q }); session = final ? null : nav.key; return; }
  if (q !== s.q || s.tag) nav.go({ q, open: null, tag: null, sort: q && s.sort === 'shuffle' ? 'new' : s.sort }, { replace: session === nav.key });
  session = final ? null : nav.key;
}
function remember(q) { q = q.trim(); if (q.length > 1) pref({ recent: [q, ...prefs.recent.filter(x => x !== q)].slice(0, 12) }); }
function home() { bar.input.value = ''; session = null; bar.shut(); nav.go({ ...START, mode: nav.state.mode === 'exact' ? 'all' : nav.state.mode }); }
function source(k) {
  const all = ['words', 'prompt', 'image'], cur = nav.state.sources || all, n = cur.includes(k) ? cur.filter(x => x !== k) : [...cur, k];
  if (n.length) nav.go({ sources: n.length === 3 ? null : n }, { replace: true }); else toast('At least one has to stay.');
}
function shuffle() {
  const s = nav.state, here = s.page === 'wall' && !s.refs.length && !s.tag;
  nav.go({ ...(here ? s : START), sort: 'shuffle', open: null, seed: 1 + Math.floor(Math.random() * 1e6) }, { replace: here && s.sort === 'shuffle' });
}
function saveCollection() {
  const s = nav.state, name = s.q ? s.q.replace(/\w+:|"/g, '').trim().slice(0, 50) : 'Near this picture';
  ask('Name this collection', name, async (v) => { await api('collections', { name: v, state: question(s) }); toast(`Saved “${v}”.`, { label: 'See collections', action: () => menuGo.page('collections') }); }, 'It keeps the question, not a list, so new pictures join by themselves.');
}

let handOver = false;
// ---- exploring ----------------------------------------------------------------------------------------------------------------------

const needsModel = (what) => toast(`${what} needs search by meaning${S?.models.runtime && !S.models.list.some(m => !m.installed && !m.optional) ? ', which is switched off' : ''}.`, { label: 'Set it up', action: () => { closeViewer(); menuGo.page('library'); } });
function explore(refs, { blend, fresh, from } = {}) {
  if (S && !S.models.available && !S.understand.seen) return needsModel('Exploring');
  const s = nav.state, before = !fresh && s.refs.length ? [...s.trail, { refs: s.refs, q: s.q }].slice(-8) : [];
  refs = refs.filter(Boolean).slice(0, 8);
  if (!refs.length) return;
  for (const r of refs) { const d = viewer.d, m = meta(r) || (d?.id === r ? { w: d.w, h: d.h, c: d.color, v: d.v } : null); if (m) known.set(r, m); }
  const rect = from || (viewer.isOpen && viewer.frame ? viewer.frame.getBoundingClientRect() : wall.rect(refs[0]));
  leave();
  wall.picks.clear(); drawPicks();
  handOver = viewer.isOpen;                                         // its frame stays until the new wall is there, and continues as the anchor's flight
  wall.held = null; context = null;
  go({ ...START, refs, blend: blend ?? (s.refs.length ? s.blend : .5), trail: before }, { how: 'explore', from: rect });
}
function drawTrail(s) {
  if (!s.refs.length) { trail.hidden = true; return; }
  const crumb = (ids, title, f, on) => h(`button.crumb${on ? '.on' : ''}`, { title, 'aria-label': title, onclick: f }, ids.slice(0, 3).map(i => h('img', { src: thumb(i, 's', known.get(i)?.v), alt: '' })));
  const slider = h('input', { type: 'range', min: 0, max: 1, step: .05, value: 1 - s.blend, 'aria-label': 'Follow the look or the prompt', onchange: (e) => nav.go({ blend: +(1 - e.target.value).toFixed(2) }, { replace: true }) });
  trail.replaceChildren(
    h('div.way', h('button', { title: 'Back (Esc)', 'aria-label': 'Back', onclick: () => nav.back() }, 'Back'),
      s.trail.map((t, i) => crumb(t.refs, `Back to step ${i + 1}${t.q ? `: ${t.q}` : ''}`, () => nav.go({ ...START, refs: t.refs, q: t.q, trail: s.trail.slice(0, i), blend: s.blend }, { how: 'explore' }))), s.trail.length > 0 && h('i.dash', 'then'),
      s.refs.map(r => h('span.anchor', crumb([r], 'Open this reference', () => openPicture(r), true), s.refs.length > 1 && h('button', { title: 'Leave this one out', onclick: () => nav.go({ refs: s.refs.filter(x => x !== r) }, { replace: true }) }, 'without')))),
    h('label.blend', h('span', 'Looks like it'), slider, h('span', 'Reads like it')));
  trail.hidden = false; trail.classList.remove('away');
}
function pick(id) {
  if (!wall.picks.delete(id)) wall.picks.add(id);
  const m = meta(id); if (m) known.set(id, m);
  wall.remark(id); drawPicks();
}
function letGo() { wall.picks.clear(); drawPicks(); }
function drawPicks() {
  const ids = [...wall.picks], el = $('#picks'), refs = nav.state.refs;
  el.hidden = !ids.length;
  if (!ids.length) { el.replaceChildren(); for (const t of wall.tiles.values()) wall.mark(t); return; }
  el.replaceChildren(h('div.thumbs', ids.slice(-6).map(i => h('button', { title: 'Take out', 'aria-label': 'Take out', onclick: () => pick(i) }, h('img', { src: thumb(i, 's', known.get(i)?.v), alt: '' })))),
    h('button.go', { onclick: () => explore([...new Set([...refs, ...ids])]) }, refs.length ? 'Add to this exploration' : ids.length > 1 ? 'Explore together' : 'Explore'),
    ids.length > 1 && h('button.quiet', { onclick: () => compare.open(ids[0], ids) }, 'Compare'),
    h('button.quiet', { onclick: () => favorite(ids, true) }, 'Favorite'),
    h('button.quiet', { onclick: () => ask('Tag these pictures', '', async (v) => { try { await api('tag', { ids, tag: v, state: 'manual' }); bar.tags = null; toast(`Tagged ${plural(ids.length, 'picture')} “${v}”.`); } catch (e) { toast(e.message); } }) }, 'Tag'),
    h('button', { title: 'Let go (Esc)', onclick: letGo }, 'Let go'));
}

// ---- one picture --------------------------------------------------------------------------------------------------------------------

function openPicture(id, el) {
  if (!el) context = null;
  nav.go({ open: id }, { how: 'open', from: el ? { el } : null });
}
function showPicture(s, how, from) {
  const id = s.open, list = context?.includes(id) ? context : result?.ids.length ? result.ids : [id];
  if (viewer.isOpen && how === 'step') { const d = Math.sign(viewer.list.indexOf(id) - viewer.list.indexOf(viewer.id)); viewer.open(id, { list, dir: d || 1 }); wall.focus = id; return; }
  const el = from?.el || (wall.shown ? wall.tiles.get(id) : null), img = el?.querySelector('img');
  bar.shut(); wall.held = id; wall.focus = id;
  viewer.open(id, { from: el?.isConnected ? (img || el).getBoundingClientRect() : null, src: img?.currentSrc, list });
  hide(id, true);
}
function hide(id, on) { for (const t of wall.tiles.values()) t.classList.toggle('lifted', on && t.id_ === id); }
function closeViewer() { if (nav.depth > 0) history.back(); else nav.go({ open: null }, { replace: true }); }
function wallAgain() {
  const id = wall.held; wall.held = null; hide(id, false); context = null;
  if (nav.state.page === 'wall' && !bar.isOpen) wall.tiles.get(id)?.focus({ preventScroll: true });
  light.aim(null); leave();
  if (late) { late = false; refreshSoon(); }
}
function compareFrom(id) {
  const d = viewer.d, mates = d?.id === id && d.stack.length > 1 ? d.stack : null, l = viewer.list, i = l.indexOf(id);
  const list = (mates || [l[i + 1], l[i - 1], l[i + 2], l[i - 2], l[i + 3]]).filter(x => x != null && x !== id);
  if (list.length) { viewer.stop(); compare.open(id, list); } else toast('There is nothing beside this picture to compare it with.');
}
async function favorite(ids, force) {
  const fav = (i) => viewer.d?.id === i ? viewer.d.fav : wall.fav.has(i), on = force ?? !ids.every(fav);
  const paint = (on) => { for (const i of ids) { if (on) wall.fav.add(i); else wall.fav.delete(i); wall.remark(i); if (viewer.d?.id === i) viewer.d.fav = on; } if (viewer.isOpen && viewer.love(wall.fav.has(viewer.id))) three(viewer.fav, { dx: 0, dy: on ? 14 : -14 }); };
  paint(on);
  try {
    await api('favorite', { ids, on });
    if (result) result.fav = [...wall.fav];
    nav.forget(); refreshState();
    if (ids.length > 1) toast(`${plural(ids.length, 'favorite')} added.`);
  } catch (e) { paint(!on); toast(e.message); }
}

// ---- layout, size, screen --------------------------------------------------------------------------------------------------------------

function setLayout(l) { if (l === prefs.layout) return; pref({ layout: l }); wall.relayout(); }
let dens;
function density(v, pointer = null) {
  prefs.density = v = clamp(v, LO, HI); wall.density = v; bar.prefs(prefs, norm(v));
  cancelAnimationFrame(dens); dens = requestAnimationFrame(() => wall.relayout({ pointer: pointer || (bar.root.matches(':hover') ? null : wall.pointer) }));
  clearTimeout(saving); saving = setTimeout(() => api('settings', { ui: prefs }).catch(() => {}), 600);
}
function fullscreen() { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => toast('Fullscreen is not available here. F11 works too.')); }
let lastY = 0;
function scrolled(y) {
  const d = y - lastY;
  if (y < 80 || d < -14) { bar.show(); trail.classList.remove('away'); } else if (d > 6) { bar.hide(); trail.classList.add('away'); }
  lastY = y;
  if (y < 40 && late) { late = false; refreshSoon(); }
}
addEventListener('pointermove', (e) => { if (e.clientY > innerHeight - 110) bar.show(); if (e.clientY < 80) trail.classList.remove('away'); }, { passive: true });

// ---- pages ---------------------------------------------------------------------------------------------------------------------------------

async function showPage(s, back) {
  main.hidden = true; empty.hidden = true; trail.hidden = true; page.hidden = false;
  bar.set(s, null); bar.show();
  if (nav.drawn === nav.key || (s.open != null && page.children.length)) return;
  const was = nav.drawn; nav.drawn = nav.key; document.documentElement.dataset.page = s.page;
  if (back && was == null || !page.children.length || !back || page.kind !== s.page + s.seed) { page.kind = s.page + s.seed; await drawPage(); scrollTo(0, back ? nav.kept()?.y || 0 : 0); light.aim(null); if (!back) for (const e of page.querySelectorAll('h1, .lede')) three(e); }
}
async function drawPage() {
  const s = nav.state;
  if (s.page === 'library') { if (!S) await refreshState(); return (own.library || pages.library)(page, S, prefs, pageOn); }
  if (s.page === 'welcome') return pages.welcome(page, pageOn);
  try { await { rediscover: () => pages.rediscover(page, s.seed, pageOn), collections: () => pages.collections(page, pageOn), tags: () => pages.tags(page, pageOn) }[s.page]?.(); } catch (e) { offline(e); }
}

// ---- what the server says ---------------------------------------------------------------------------------------------------------------------

let late = false, wait;
function refreshSoon() { clearTimeout(wait); wait = setTimeout(refresh, 60); }
/** New work arrives without moving anything you are looking at. */
async function refresh() {
  const s = nav.state;
  if (s.page !== 'wall' || !result) return;
  if (viewer.isOpen || viewer.closing || document.hidden || wall.fast) { late = true; return; }
  const mine = seq, r = await api('search', { ...question(s), wait: 0 }).catch(() => null);
  if (!r || mine !== seq || s !== nav.state || r.semantic === 'waking') return;
  const old = result, same = r.ids.length === old.ids.length && r.ids.every((x, i) => x === old.ids[i]);
  if (same) {
    const moved = r.w.some((w, i) => w !== old.w[i] || r.h[i] !== old.h[i]) || Object.keys(r.v).length !== Object.keys(old.v).length;
    result = r;
    if (moved) wall.show(r, { how: 'refresh', lead: wall.lead, top: wall.top }); else { wall.r = r; wall.fav = new Set(r.fav); }
    bar.set(s, r); nav.keep({ result: r, stale: false });
    return;
  }
  const last = wall.inView().reduce((m, id) => Math.max(m, wall.index(id)), 0);
  if (scrollY < 40 || r.ids.slice(0, last + 1).every((x, i) => x === old.ids[i])) present(r, { how: 'refresh' });
  else late = true;
}
addEventListener('visibilitychange', () => { if (!document.hidden && late) { late = false; refreshSoon(); } });
async function refreshState() {
  try { S = await api('state'); } catch { return; }
  const x = S.index, left = x.meta_left + x.pixels_left, u = S.models.available && !S.understand.paused ? S.understand.images : 0;
  const text = x.paused && left ? `Paused, ${num(left)} to read` : left ? `${num(left)} to read` : u ? `${num(u)} to look at` : '';
  bar.progress(text);
}
function offline(e) { if (e instanceof TypeError) { document.body.classList.add('lost'); console.error(e); } else toast(e.message); }
function events() {
  const es = listen(); let first = true;
  es.addEventListener('hello', () => { document.body.classList.remove('lost'); if (!first) { refreshState(); refreshSoon(); } first = false; });
  es.onerror = () => { if (!quitting) document.body.classList.add('lost'); };
  const st = async () => {
    await refreshState();
    if (nav.state.page === 'library' && !document.activeElement?.matches('.adder input') && !$('.menu, dialog')) { const y = scrollY; drawPage(); scrollTo(0, y); }
    if (!empty.hidden && result) drawEmpty(nav.state, result);
  };
  es.addEventListener('changed', () => { nav.forget(); refreshSoon(); });
  es.addEventListener('reset', () => { nav.forget(); st(); refreshSoon(); });
  for (const n of ['progress', 'models']) es.addEventListener(n, st);
  es.addEventListener('library', (e) => { const d = JSON.parse(e.data); st(); toast(d.online ? `“${d.name}” is connected again.` : `“${d.name}” was disconnected. Its pictures stay here as previews.`); });
  es.addEventListener('drive', (e) => { const d = JSON.parse(e.data); toast(`${d.label} was connected.`, { label: 'Show its pictures', action: () => api('libraries', { path: d.root }).then(r => pageOn.added(r.added), x => toast(x.message)), ms: 12000 }); });
}
let quitting = false;
async function quit(title = 'IRIS is closed', text = 'You can close this window.') { quitting = true; await api('quit', {}).catch(() => {}); light.on = false; document.body.replaceChildren(h('div.bye', h('h1', title), h('p', text))); if (title === 'IRIS is closed') window.close(); }

// ---- keys ------------------------------------------------------------------------------------------------------------------------------------------

addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.isComposing || typing(e) || document.querySelector('dialog[open], .menu')) return;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key, v = viewer, onButton = document.activeElement?.matches('button');
  if (e.ctrlKey || e.metaKey) { if ('=+-0'.includes(k) && !v.isOpen) { e.preventDefault(); density(k === '0' ? 250 : prefs.density * (k === '-' ? .84 : 1.19)); } return; }
  if (e.altKey) return;
  let keys;
  if (compare.isOpen) keys = { Escape: () => compare.close(), ArrowLeft: () => compare.step(-1), ArrowRight: () => compare.step(1), w: () => compare.setWipe(!compare.wipe), c: () => compare.close(), s: () => compare.swap() };
  else if (k === 'f' && e.shiftKey) keys = { f: fullscreen };
  else if (k === '?') keys = { '?': pages.shortcuts };
  else if (v.isOpen && v.inside.on) { const n = v.inside, s = innerHeight * .2; keys = { Escape: () => n.back(), g: () => n.leave(), '+': () => n.zoom(1.5), '=': () => n.zoom(1.5), '-': () => n.zoom(1 / 1.5), 0: () => n.zoom(0), Enter: () => n.choose(), ArrowLeft: () => n.pan(s, 0), ArrowRight: () => n.pan(-s, 0), ArrowUp: () => n.pan(0, s), ArrowDown: () => n.pan(0, -s), h: () => v.setBare(!v.bare) }; }
  else if (v.isOpen) keys = {
    Escape: () => v.timer ? v.stop() : v.bare ? v.setBare(false) : v.isFit ? closeViewer() : v.fit(),
    ArrowRight: () => v.isFit ? v.step(1) : v.nudgePan(-1, 0), ArrowLeft: () => v.isFit ? v.step(-1) : v.nudgePan(1, 0), ArrowDown: () => v.isFit || v.nudgePan(0, -1), ArrowUp: () => v.isFit || v.nudgePan(0, 1),
    PageDown: () => v.step(1), PageUp: () => v.step(-1), ' ': onButton ? null : () => v.timer ? v.stop() : v.step(e.shiftKey ? -1 : 1), Home: () => {}, End: () => {},
    f: () => favorite([v.id]), e: () => explore([v.id]), i: () => { pref({ inspector: !prefs.inspector }); v.fit(); }, c: () => compareFrom(v.id), p: () => v.play(), h: () => v.setBare(!v.bare), t: () => pref({ strip: !prefs.strip }), g: () => v.enter(),
    1: () => v.zoomAt(v.actual, innerWidth / 2, innerHeight / 2), 0: () => v.fit(), '+': () => v.nudge(1.35), '=': () => v.nudge(1.35), '-': () => v.nudge(1 / 1.35),
    x: () => { pick(v.id); toast(wall.picks.has(v.id) ? 'Picked as a reference.' : 'No longer picked.'); }, '/': () => { closeViewer(); setTimeout(() => bar.focus(), 80); },
  };
  else {
    const cur = wall.hot?.id_ ?? wall.focus, some = (f) => cur != null ? f : null;
    keys = { '/': () => bar.focus(), m: () => pages.contents(S, menuGo), s: shuffle,
      Escape: () => { if (wall.picks.size) letGo(); else if (!sameWall(nav.state, START)) { if (nav.depth > 0) history.back(); else home(); } } };
    if (nav.state.page === 'wall') Object.assign(keys, { w: () => setLayout(prefs.layout === 'wall' ? 'curated' : 'wall'), '+': () => density(prefs.density * 1.19), '=': () => density(prefs.density * 1.19), '-': () => density(prefs.density * .84),
      ArrowLeft: () => wall.step(-1, 0), ArrowRight: () => wall.step(1, 0), ArrowUp: () => wall.step(0, -1), ArrowDown: () => wall.step(0, 1), Enter: document.activeElement?.matches('.tile') ? () => openPicture(wall.focus) : null,
      f: some(() => favorite([cur])), e: some(() => explore([cur])), x: some(() => pick(cur)), i: some(() => { pref({ inspector: true }); openPicture(cur); }) });
  }
  if (keys[k]) { e.preventDefault(); keys[k](); if (v.isOpen) v.wake(); }
});

// ---- begin --------------------------------------------------------------------------------------------------------------------------------------------

await refreshState();
Object.assign(prefs, S?.ui || {});
if (innerWidth <= 900) prefs.inspector = false;   // there it covers the picture, so it opens only when asked for
wall.density = prefs.density; apply();
if (S && !S.libraries.length) history.replaceState(null, '', '#/welcome');
else if (location.hash.startsWith('#/welcome')) history.replaceState(null, '', '#/');
begin(); nav.start(); events();
export const iris = { light, wall, viewer, compare, bar, nav, prefs, get result() { return result; }, get state() { return S; } };
if (location.search.includes('test')) window.iris = iris;
