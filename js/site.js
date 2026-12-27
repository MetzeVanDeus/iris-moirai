// The page: where each place lies in the depth, what is said there, and the way from here into IRIS and back.
import { Descent } from './descent.js';
import { begin, light, three, caret, isText } from '../app/js/light.js';
import { clamp, still, SPRING, h } from '../app/js/util.js';
import { ready, thumb, file } from '../app/js/source.js';

const root = document.documentElement, $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)], first = JSON.parse($('#first').textContent);
const site = $('#site'), canvas = $('#descent'), voice = $('.voice'), lean = navigator.connection?.saveData, small = () => innerWidth < 700, sleep = (ms) => new Promise(r => setTimeout(r, ms));
const HINT = { top: 'Scroll down, or choose a picture to fall into', remember: 'What lights up is what fits. Choose one to go there', iris: 'Any picture here opens in IRIS' };
const EYE = first.eye, FILM = first.pics.length, pics = [...first.pics.map(([id, w, h, c]) => ({ id, w, h, c })), { id: 'film', w: 1920, h: 1080, c: first.film }], slotOf = new Map(pics.map((p, i) => [p.id, i]));
const story = [EYE, first.p1, first.p2, FILM, EYE];                                   // the picture at the end of each dive; the visitor may choose others
const load = async (src) => { const i = new Image(); i.decoding = 'async'; i.src = src; await i.decode(); return i; };
const idle = () => new Promise(r => (window.requestIdleCallback || ((f) => setTimeout(f, 120)))(r, { timeout: 900 }));

// ---- places ------------------------------------------------------------------------------------------------------------------------------------

const places = $$('section').map((el) => ({ el, id: el.id, d: +el.dataset.d, stay: +el.dataset.stay, leg: +el.dataset.leg, say: $('.say', el), hole: $('[data-hole]', el) }));
for (const p of places) { p.el.style.setProperty('--stay', p.stay); p.el.style.setProperty('--leg', p.leg); }
const figures = $$('.shot').map(f => ({ f, scene: f.closest('.scene') }));
let boxes = [], view = null;
function measure() {
  if (room !== 'site') return;
  boxes = figures.map(({ f, scene }) => { const a = f.getBoundingClientRect(), b = scene.getBoundingClientRect(); return { x: a.left - b.left, y: a.top - b.top, w: a.width, h: a.height }; });
  for (const p of places) { p.y = p.el.offsetTop; p.h = p.el.offsetHeight; if (p.hole) { const a = p.hole.getBoundingClientRect(), b = p.hole.closest('.scene').getBoundingClientRect(), m = 14; p.box = { x: a.left - b.left - m, y: a.top - b.top - m, w: a.width + 2 * m, h: a.height + 2 * m }; } }
  scrolled(); view?.wake();
}
/** Where picture k lies when it is at rest: as large as its frame allows. The page's own layout decides. */
function rect(k) { const b = boxes[k], p = pics[story[k]], s = Math.min(b.w / p.w, b.h / p.h); return { x: b.x + (b.w - p.w * s) / 2, y: b.y + (b.h - p.h * s) / 2, w: p.w * s, h: p.h * s }; }

let here = null;
function scrolled() {
  if (room !== 'site' || !places[0].h) return;
  const y = scrollY, vh = innerHeight; let i = places.length - 1; while (i > 0 && y < places[i].y - 1) i--;
  const p = places[i], n = places[i + 1], calm = still(), end = n ? p.h : p.h - vh, stay = clamp(p.stay * vh, 0, end), t = clamp((y - p.y - stay) / Math.max(1, end - stay), 0, 1);
  let d = calm ? (n && y > p.y + p.h * .5 ? n.d : p.d) : n ? p.d + (n.d - p.d) * t : p.d + .3 * t;
  if (view) { if (calm) view.jump(d); else view.to(d); } else arrive(calm ? places.find(q => q.d === d) : p);
}
/** The words of a place are there when the picture is. */
function arrive(p) {
  if (p === here) return;
  here?.el.classList.remove('here'); if (here?.id === 'film' && !p) film.rest(); here = p; voice.textContent = p && HINT[p.id] || '';
  for (const a of $$('.helm .ch[href]')) a.classList.toggle('on', a.hash === '#' + p?.id);
  if (!p) return;
  if (!view) sound?.follow(p.d, 0, 0);
  p.el.classList.add('here'); if (view) $$('[data-l]', p.say).forEach((e, i) => three(e, { dx: 30 - i * 4, delay: i * 70 })); light.wake(700);
  if (p.id === 'lights') lamps(true);
}
function go(id, instant) { const p = places.find(p => p.id === id); if (p) scrollTo({ top: p.y + (p.id === 'top' ? 0 : 2), behavior: instant || still() ? 'instant' : 'smooth' }); }

// ---- pictures arrive in the order they are needed ----------------------------------------------------------------------------------------------------

const src = (slot, size) => slot === FILM ? 'poster.webp' : thumb(pics[slot].id, size), got = [];
/** Image of world k: 0 nothing, 1 the middle size, 2 the largest. */
async function fetchWorld(k, want = 1) {
  const slot = story[k]; if (slot == null || !view || (got[k]?.slot === slot && got[k].n >= want)) return;
  got[k] = { slot, n: want };
  try { const im = await load(slot === FILM ? 'poster.webp' : want > 1 ? file(pics[slot].id) : src(slot, 'm')); if (story[k] === slot && got[k].n === want) view.image(k, im); } catch { got[k] = null; }
}
let relatives = null;
function tell(k, slot) {                                                              // world k is now another picture
  story[k] = slot; got[k] = null; view.world(k, slot, { order: relatives?.(slot), next: story[k + 1] }); const f = figures[k].f.firstElementChild; if (slot !== FILM) f.src = src(slot, 'm'); f.alt = said(slot);
}
let engine = null; const said = (slot) => engine?.by.get(pics[slot]?.id)?.prompt || '';
async function wakeEngine() {
  if (engine) return engine; engine = await ready();
  relatives = (slot) => slot === FILM ? null : engine.search({ refs: [pics[slot].id], blend: .35, least: 900, collapse: false }).ids.map(i => slotOf.get(i)).slice(0, 224);
  if (view) for (const k of [1, 2]) if (view.worlds[k] && !view.worlds[k].order && view.level < k) { view.worlds[k].order = relatives(story[k]); view.worlds[k].map = null; got[k] = null; }
  return engine;
}
async function arrivals() {
  const sheet = async (n, cols, px, at, count) => { try { await view.sheet(await load(`demo/atlas-${n}.webp`), cols, px, at, count); } catch { /* dots stay dots */ } };
  await sheet(0, 16, 64, 0, FILM); fetchWorld(0); fetchWorld(1); await idle();
  const c = document.createElement('canvas'); c.width = c.height = 160; try { c.getContext('2d').drawImage(await load('poster.webp'), 0, 0, 160, 160); view.sheet(c, 1, 160, FILM, 1); } catch { /* */ }
  if (lean) return; for (let i = 0; i < Math.ceil(FILM / 70); i++) { await idle(); await sheet(i + 1, 10, 160, i * 70, Math.min(70, FILM - i * 70)); }
}

// ---- what the camera tells the page ----------------------------------------------------------------------------------------------------------------------

const holes = places.filter(p => p.hole).map(p => ({ p, k: 0, x: 0, y: 0, w: 0, h: 0 })); let sharp;
function each(dt) {
  const d = view.d[1]; let busy = false, near = null;
  for (const p of places) if (Math.abs(d - p.d) < .05 || p.d === 4 && d > 3.95) near = p;
  if (near !== here) arrive(near);
  for (const o of holes) {
    const b = o.p.box; o.k = 1 - clamp((Math.abs(d - o.p.d) - .02) / .16, 0, 1); if (!b || !o.k) { o.w = 0; continue; }
    if (!o.w) Object.assign(o, b); else for (const n of 'xywh') { const e = b[n] - o[n]; if (Math.abs(e) > .5) { o[n] += e * (1 - Math.exp(-dt * 9)); busy = true; } else o[n] = b[n]; }
  }
  view.holes = holes.filter(o => o.k > 0);
  const k = Math.floor(d + .3); for (const n of [k, k + 1]) if (n < story.length && d > n - 1.25) fetchWorld(n);
  if (d > .25 && !engine && !lean && !each.asked) { each.asked = true; wakeEngine().catch(() => {}); }
  if (Math.abs(d - 2) < .12) { if (!view.lamp) lamps(true); } else if (view.lamp) lamps(false);
  if (Math.abs(d - 2) < .2 && view.Lit) hush(); film.follow(d); sound?.follow(d, view.vd[1], dt);
  return busy;
}
function rested(busy) {
  clearTimeout(sharp); if (busy || lean) return;
  sharp = setTimeout(() => { const k = Math.round(view.d[1]); if (Math.abs(view.d[1] - k) < .01 && k && story[k] !== FILM && rect(k).h * Math.min(2, devicePixelRatio) > 900) fetchWorld(k, 2); }, 350);
}

// ---- hands -------------------------------------------------------------------------------------------------------------------------------------------

const free = (e) => !e.target.closest?.('a, button, input, label, video, .helm, .reel'); let mouse = null, lampAt = 0, lampTimer;
function lamps(on) {
  clearTimeout(lampTimer); if (!view || still()) return view && (view.lamp = null); if (!on) { view.lamp = null; return view.wake(); }
  const r = rect(2), cx = r.x + r.w / 2, cy = r.y + r.h / 2, m = Math.min(r.w, r.h);
  if (mouse && performance.now() - lampAt < 1500) { view.lamp = [0, 1, 2].map(() => [mouse.x, mouse.y, m * .36]); lampTimer = setTimeout(() => { if (view.lamp) { view.lamp = [0, 1, 2].map(() => [mouse.x, mouse.y, Math.hypot(r.w, r.h) * 1.7]); view.wake(); sound?.merge(); } }, 1500); }
  else { view.lamp = [[cx - m * .3, cy + m * .16, m * .46], [cx, cy - m * .22, m * .46], [cx + m * .3, cy + m * .16, m * .46]]; lampTimer = setTimeout(() => { if (view.lamp) { view.lamp = [0, 1, 2].map(() => [cx, cy, Math.hypot(r.w, r.h) * 1.7]); view.wake(); sound?.merge(); } }, 2200); }
  view.wake();
}
const side = (x) => x / innerWidth * 2 - 1;
function hands() {
  addEventListener('pointermove', (e) => {
    if (room !== 'site') return; mouse = { x: e.clientX, y: e.clientY };
    if (here?.id === 'lights') { lampAt = performance.now(); lamps(true); }
    if (e.pointerType === 'touch') return; const c = free(e) ? view.at(e.clientX, e.clientY) : null, key = c ? c.i * 1000 + c.j : -1; if (key !== hands.key) { hands.key = key; view.point(c); if (c) sound?.note(pics[c.slot].c, side(e.clientX)); root.classList.toggle('aimed', !!c); }
  }, { passive: true });
  addEventListener('pointerdown', (e) => { if (room === 'site' && !e.button && free(e)) view.wave(e.clientX, e.clientY); }, { passive: true });
  addEventListener('click', (e) => { if (room !== 'site' || e.button || !free(e) || String(getSelection())) return; const c = view.at(e.clientX, e.clientY); if (c) choose(c); else if (here?.id === 'film' && !film.v) film.start(); });
  addEventListener('scroll', () => { if (hands.key !== -1) { hands.key = -1; view.point(null); root.classList.remove('aimed'); } }, { passive: true });
}
/** Fall into the picture you point at. From the last mosaics on, it opens in the app. */
function choose(c) {
  const k = view.level; view.point(null); sound?.note(pics[c.slot].c, 0, true); if (k > 1 || c.slot === FILM || c.slot === story[k]) return enter(c.slot === FILM ? null : pics[c.slot].id);
  tell(k + 1, c.slot); view.aim(k, c.slot, false, [c.i, c.j]); fetchWorld(k + 1); go(k ? 'lights' : 'lost');
}

// ---- remembering ----------------------------------------------------------------------------------------------------------------------------------------

const field = $('#q'), found = $('.found'), heard = $('#heard'), asIs = heard.innerHTML, WHO = { words: ['its words', 0], image: ['the picture', 1], prompt: ['what its prompt meant', 2] }; let asked = 0, typing;
const LINEAR = [[.840, .056, .036], [.100, .704, .062], [.060, .240, .902]];
const rim = (w) => { const c = [0, 0, 0]; for (const k in WHO) if (w?.[k]) LINEAR[WHO[k][1]].forEach((v, i) => c[i] += v); return `rgb(${c.map(v => Math.round(255 * (v <= .0031308 ? 12.92 * v : 1.055 * Math.min(1, v) ** (1 / 2.4) - .055))).join(' ')})`; };
async function ask(q) {
  const n = ++asked; if (!q.trim()) return hush(); let e; try { e = await wakeEngine(); } catch { heard.textContent = 'The pictures could not be reached. Try again.'; return; } if (n !== asked) return;
  const r = e.search({ q, least: 9 }), ids = r.ids.slice(0, small() ? 6 : 6), all = r.ids.slice(0, 40);
  if (!ids.length) { found.hidden = true; heard.textContent = 'Nothing here fits. Try fewer or different words.'; view?.hear(new Map()); return measure(); }
  // a witness speaks up for what it placed near the top
  const close = (id) => { const w = r.why[id] || {}, o = {}; if (w.words) o.words = 1; for (const k of ['image', 'prompt']) if (w[k] && w[k] <= 24) o[k] = 1; return o; }, W = new Map(all.map(id => [id, close(id)]));
  const ar = (p) => clamp(p.w / p.h, .62, 1.6); found.style.setProperty('--sum', ids.reduce((s, id) => s + ar(pics[slotOf.get(id)]), 0));
  found.hidden = false; found.replaceChildren(...ids.map((id, i) => { const p = pics[slotOf.get(id)], w = W.get(id), by = Object.keys(w).map(k => WHO[k][0]).join(' and '); return h('button.coming', { type: 'button', title: by && `Found by ${by}`, 'aria-label': said(slotOf.get(id)), style: { '--rim': rim(w), '--wait': i * 45 + 'ms', '--ar': ar(p) }, onpointerenter: (e) => e.pointerType !== 'touch' && sound?.note(p.c, side(e.clientX)), onclick: () => { sound?.note(p.c, 0, true); fall(slotOf.get(id)); } }, h('img', { src: thumb(id, 's'), alt: '' })); }));
  const top = W.get(ids[0]), by = Object.keys(WHO).filter(k => top[k]).map(k => WHO[k][0]); heard.textContent = by.length === 3 ? 'All three witnesses agree on the first one. Its light is white.' : by.length ? `The first was recognised by ${by.join(' and ')}.` : 'Nobody is certain. These come closest.';
  sound?.found(top, ids.length); view?.hear(new Map([...W].map(([id, w]) => [slotOf.get(id), [w.words || 0, w.image || 0, w.prompt || 0]]))); if (view && story[2] !== slotOf.get(ids[0])) { tell(2, slotOf.get(ids[0])); view.aim(1, story[2]); fetchWorld(2); }
  measure(); light.wake(600);
}
function hush() { asked++; found.hidden = true; found.replaceChildren(); heard.innerHTML = asIs; view?.hear(null); measure(); }
function fall(slot) { if (!view) return enter(pics[slot].id); if (story[2] !== slot) { tell(2, slot); view.aim(1, slot); } fetchWorld(2); go('lights'); }
field.addEventListener('input', () => { sound?.key(); clearTimeout(typing); typing = setTimeout(() => ask(field.value), 160); }); field.addEventListener('focus', () => wakeEngine().catch(() => {}), { once: true });
$('.question').addEventListener('submit', (e) => { e.preventDefault(); clearTimeout(typing); ask(field.value); });
for (const b of $$('.tries button')) b.onclick = () => { field.value = b.textContent; ask(field.value); };

// ---- the film ---------------------------------------------------------------------------------------------------------------------------------------------

const film = {
  v: null, el: $('#film'), play: $('.play'), bar: $('.time input'), out: $('.reel output'),
  start() {
    if (!this.v) {
      const v = this.v = h('video', { src: small() || lean ? 'film-720.mp4' : 'film.mp4', playsInline: true, poster: 'poster.webp', 'aria-label': 'The film: a wall of pictures answers to the words “rain at night”, a painting opens into hundreds of smaller ones, and one of them becomes the next.' }); this.place(); $('.shot', this.el).append(v);
      const paint = () => { this.bar.style.setProperty('--k', v.currentTime / (v.duration || 68)); this.bar.style.setProperty('--l', v.buffered.length ? v.buffered.end(v.buffered.length - 1) / (v.duration || 68) : 0); this.out.textContent = `${v.currentTime / 60 | 0}:${String(v.currentTime % 60 | 0).padStart(2, '0')}`; if (document.activeElement !== this.bar || !this.held) this.bar.value = v.currentTime; light.wake(); };
      v.ontimeupdate = v.onprogress = paint; v.onplay = v.onpause = v.onended = () => { this.play.textContent = v.paused ? v.ended ? 'Again' : 'Play' : 'Pause'; sound?.quiet('film', !v.paused); }; v.onclick = () => this.toggle(); v.onerror = () => { heardFilm.textContent = 'The film could not be loaded.'; heardFilm.hidden = false; this.el.classList.remove('playing'); };
      for (const n of ['.time', 'output', '.mute', '.wide']) $('.reel ' + n).hidden = false; this.el.classList.add('playing');
    }
    this.v.play().catch(() => {});
  },
  toggle() { if (!this.v || this.v.paused) this.start(); else this.v.pause(); },
  rest() { this.v?.pause(); },
  place() { if (!this.v) return; const r = rect(3), b = boxes[3]; Object.assign(this.v.style, { left: r.x - b.x + 'px', top: r.y - b.y + 'px', width: r.w + 'px', height: r.h + 'px' }); },
  follow(d) { if (this.v) { const on = Math.abs(d - 3) < .004; if (this.on !== on) { this.on = on; this.v.style.visibility = on ? '' : 'hidden'; } } },
};
const heardFilm = $('.reel .len');
film.play.onclick = () => film.toggle(); film.bar.oninput = () => { film.v.currentTime = +film.bar.value; };
$('.mute').onclick = (e) => { film.v.muted = !film.v.muted; e.target.textContent = film.v.muted ? 'Unmute' : 'Mute'; }; $('.wide').onclick = () => (film.v.requestFullscreen || film.v.webkitEnterFullscreen)?.call(film.v);
addEventListener('keydown', (e) => { if (room !== 'site' || here?.id !== 'film' || !film.v || e.target.closest('button, input, a') || e.ctrlKey || e.metaKey) return; if (e.key === ' ') { e.preventDefault(); film.toggle(); } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); film.v.currentTime += e.key === 'ArrowRight' ? 5 : -5; } });

// ---- into IRIS, and back ----------------------------------------------------------------------------------------------------------------------------------------

let room = root.classList.contains('app') ? 'app' : 'site', app = null, back = 0, appY = 0, between = false, title = document.title;
const block = h('i.menu', { hidden: true });                                              // while it is in the document, the app's keys are silent
const isApp = () => location.hash.startsWith('#/');
function setRoom(r) {
  if (room === 'site' && r !== 'site') back = scrollY; else if (room === 'app' && r !== 'app') appY = scrollY;
  room = r; root.classList.toggle('site', r === 'site'); root.classList.toggle('app', r === 'app'); if (r === 'app') { block.remove(); film.rest(); sound?.quiet('app', true); } else { document.body.append(block); sound?.quiet('app', false); }
  document.title = r === 'app' ? 'IRIS × MOIRAI, demonstration' : title;
}
async function boot() {
  if (app) return app;
  app = (await import('../app/js/app.js')).iris; const theirs = light.rest; light.rest = () => room === 'site' ? resting() : theirs();
  $('.bar .tools').after(h('div.way-out', h('a', { href: './', title: 'Back to the website', onclick: (e) => { if (e.ctrlKey || e.metaKey) return; e.preventDefault(); leave(); } }, 'Website'), h('a', { href: $('.get').href }, 'Download')));
  return app;
}
/** The pictures you see are the pictures you get: each tile of the wall comes out of the place where it just was. */
async function enter(open = null) {
  if (between || room !== 'site') return; between = true; hands.key = -1; sound?.enter();
  const cells = view && !still() ? view.cells() : [], s = { page: 'wall', q: '', mode: 'all', refs: [], blend: .5, sources: null, sort: 'new', seed: 0, trail: [], open: null, tag: null };
  setRoom('app'); const again = !!app; history.pushState({ s, k: Date.now(), d: 0 }, '', '#/'); scrollTo(0, 0);
  try { await boot(); if (again) dispatchEvent(new PopStateEvent('popstate', { state: history.state })); } catch (e) { console.error(e); between = false; setRoom('site'); history.replaceState(null, '', './'); heard.textContent = 'IRIS could not be loaded. Try again.'; return; }
  for (let i = 0; i < 60 && !app.wall.tiles.size; i++) await sleep(16); app.nav.depth = 0; $('.opening')?.remove(); if (again) scrollTo(0, 0);
  const done = travel(cells, false); if (view) { view.All = 0; view.wake(); }
  setTimeout(() => { if (room === 'app') { canvas.classList.add('off'); view?.sleep(true); } between = false; }, 640); await done;
  if (open != null) { await sleep(260); const el = app.wall.tiles.get(open); app.nav.go({ open }, { how: 'open', from: el ? { el } : null }); }
  light.aim(null);
}
function travel(cells, out) {
  if (!cells.length) return; const by = new Map(); for (const c of cells) { const id = pics[c.slot].id; if (!by.has(id)) by.set(id, []); by.get(id).push(c); }
  let last = null; for (const [id, t] of app.wall.tiles) {
    const r = t.getBoundingClientRect(); if (r.bottom < 0 || r.top > innerHeight) continue;
    const near = (by.get(id) || []).sort((a, b) => Math.hypot(a.x - r.left, a.y - r.top) - Math.hypot(b.x - r.left, b.y - r.top))[0], x = near ? near.x : r.left + r.width / 2 - 8, y = near ? near.y : r.top + r.height / 2 - 8, w = near ? near.w : 16, hh = near ? near.h : 16;
    const far = { transform: `translate(${x - r.left}px,${y - r.top}px) scale(${w / r.width},${hh / r.height})`, opacity: near ? 1 : 0 }, there = { transform: 'none', opacity: 1 }; if (!out) t.lag = [x, y, w, hh];
    last = t.animate(out ? [there, far] : [far, there], { duration: out ? 420 : 900, easing: out ? 'cubic-bezier(.4,0,.7,.4)' : SPRING, fill: out ? 'both' : 'backwards' });
  }
  app.wall.flown = 0; light.fly(1000); return sleep(out ? 400 : 420);
}
/** Out again, to where you came from. The body stays in its corner. */
async function leave(push = true) {
  if (between || room !== 'app') return; between = true; const wall = app && !app.viewer.isOpen && !app.compare.isOpen && app.nav.state.page === 'wall';
  if (push) history.pushState({ site: 1 }, '', './'); canvas.classList.remove('off');
  if (!view) show(); else { view.sleep(false); }
  if (wall && view && !still()) { view.All = 0; view.all = 0; view.wake(); await sleep(30); const cells = view.level === Math.floor(view.D) ? view.cells() : []; view.All = 1; view.wake(); await travel(cells, true); }
  setRoom('site'); measure(); scrollTo({ top: back, behavior: 'instant' }); if (view) { view.All = 1; view.wake(); } for (const t of app?.wall.tiles.values() || []) for (const a of t.getAnimations()) a.cancel(); between = false; light.aim(null);
}
addEventListener('popstate', (e) => {                                                       // registered before the app's own, which only sees what is meant for it
  if (isApp()) { if (room === 'site') { if (app) { setRoom('app'); canvas.classList.add('off'); view?.sleep(true); } else { e.stopImmediatePropagation(); history.replaceState(null, '', './'); enter(); } } return; }
  if (room === 'app') { e.stopImmediatePropagation(); between = false; leave(false); } else if (location.hash) go(location.hash.slice(1)); else go('top');
});
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('#site a'); if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
  if (a.matches('[data-enter]')) { e.preventDefault(); enter(); } else if (a.hash && a.origin + a.pathname === location.origin + location.pathname) { e.preventDefault(); history.pushState({ site: 1 }, '', a.hash === '#top' ? './' : a.hash); go(a.hash.slice(1)); if (a.hash === '#film') film.el.focus?.(); }
});
document.addEventListener('focusin', (e) => { const s = e.target.closest?.('section'); if (s && room === 'site' && here?.el !== s && e.target.matches(':focus-visible')) go(s.id); });

// ---- sound, only if asked ------------------------------------------------------------------------------------------------------------------------------------------

let sound = null; const bSound = $('.sound');
const shown = (on) => { bSound.setAttribute('aria-pressed', on); bSound.classList.toggle('on', on); };
bSound.onclick = async () => {
  shown(bSound.getAttribute('aria-pressed') !== 'true');
  try { if (!sound) { const { Sound } = await import('./sound.js'); sound ||= new Sound(); } sound.follow(view ? view.d[1] : here?.d || 0, 0, 0); await sound.toggle(); } catch (e) { console.warn('No sound.', e); sound = null; shown(false); return; }
  shown(sound.on); view?.wake();
};

// ---- begin ------------------------------------------------------------------------------------------------------------------------------------------------------------

const ring = { el: $('.helm .home'), s: 'ring', key: 'home' };
const resting = () => { const a = document.activeElement; return isText(a) && a.checkVisibility({ visibilityProperty: true }) ? caret(a) : { ...ring }; };
function show() {
  measure(); let ok = true;
  try {
    view = new Descent(canvas, pics, rect, { size: small() ? 128 : 160, rows: small() ? 44 : 52 }); root.classList.add('gl'); view.before = each; view.after = rested; view.lost = () => { root.classList.remove('gl'); root.classList.add('flat'); }; view.restored = () => { root.classList.add('gl'); root.classList.remove('flat'); view.want.fill(0, 3); got.length = 0; arrivals(); };
    story.forEach((slot, k) => view.world(k, slot, { next: story[k + 1] }));
  } catch (e) { console.warn('The page continues without its descent.', e); ok = false; view = null; root.classList.remove('gl'); root.classList.add('flat'); figures.forEach(({ f }) => f.firstElementChild.loading = 'lazy'); }
  if (!ok) { measure(); return; }
  const tiny = new Image(); tiny.src = first.tiny; tiny.decode().then(() => { if (!got[0]) view.image(0, tiny); measure(); const deep = view.D > .02; view.jump(view.D); if (deep || still()) view.settled(); view.begin(); arrivals(); }); hands();
}
history.scrollRestoration = 'manual'; let kept = 0; try { kept = +sessionStorage.y || 0; addEventListener('pagehide', () => sessionStorage.y = room === 'site' ? scrollY : back); } catch { /* */ }
begin(); light.rest = resting;
if (room === 'app') { canvas.classList.add('off'); boot(); } else {
  document.body.append(block); measure(); if (location.hash.length > 1 && places.some(p => p.id === location.hash.slice(1))) go(location.hash.slice(1), true); else if (kept && performance.getEntriesByType('navigation')[0]?.type !== 'navigate') scrollTo(0, kept);
  show(); light.aim(null);
}
addEventListener('scroll', scrolled, { passive: true }); addEventListener('resize', () => { measure(); film.place(); view?.wake(); }); document.fonts?.ready.then(measure);
new ResizeObserver(() => measure()).observe($('#remember .say'));
matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', measure);
document.addEventListener('visibilitychange', () => { sound?.quiet('hidden', document.hidden); if (document.hidden) film.rest(); else view?.wake(); });
if (location.search.includes('test')) window.site = { get view() { return view; }, get app() { return app; }, get room() { return room; }, get sound() { return sound; }, set sound(s) { sound = s; }, enter, leave, go, ask, places, light, rect, story };
