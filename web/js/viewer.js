import { h, thumb, clamp, Spring, still, api } from './util.js';
import { light, three } from './light.js';
import { Inside } from './inside.js';

// three ramps, a little apart: blue, green, red. GONE is what LIT leaves over, so the two always add up to white
const LIT = ['#000000', '#000055', '#0055aa', '#55aaff', '#aaffff', '#ffffff'], GONE = ['#ffffff', '#ffffaa', '#ffaa55', '#aa5500', '#550000', '#000000'];
const whole = (v) => Math.round(v * devicePixelRatio) / devicePixelRatio;     // a picture comes to rest on whole pixels, or it would be softened for nothing
const EDGE = 20, DOCK = 84, SIDE = 392;

const word = (t, title, onclick) => h('button', { title, onclick }, t);

/** One picture at a time. A single frame element carries it from its tile to the screen and back.
 *  When you look at a picture, the body is that picture: it lies exactly underneath and shows only while the picture moves. */
export class Viewer {
  constructor(on) {
    this.on = on; this.id = null; this.list = []; this.cache = new Map(); this.low = () => on.low();
    this.root = h('div.viewer', { hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Picture' },
      this.stage = h('div.stage'),
      this.note = h('div.vnote', { hidden: true }),
      this.side = h('aside.inspector', { 'aria-label': 'About this picture' }),
      this.dock = h('div.dock',
        h('div.group', word('Back', 'Back to the wall (Esc)', () => on.close()), this.fav = word('Favorite', 'Favorite (F)', () => on.favorite(this.id)),
          this.near = word('Explore from here', 'Explore from here (E)', () => on.explore(this.id)), this.door = word('Go inside', 'A picture made of its relatives (G)', () => this.enter())),
        this.strip = h('div.strip', { 'aria-label': 'Neighbours' }),
        h('div.group', this.zoomed = h('button.zoom', { title: 'Actual pixels (1), fit (0)', onclick: () => this.toggleZoom() }, 'Fit'),
          word('Compare', 'Compare A and B (C)', () => on.compare(this.id)), this.playB = word('Play', 'Slideshow (P)', () => this.play()),
          word('Full screen', 'Fullscreen (Shift F)', () => on.fullscreen()), this.infoB = word('Details', 'Details (I)', () => on.inspector()))));
    document.body.append(this.root);
    this.box = { w: 1, h: 1 };
    this.spring = new Spring({ x: 0, y: 0, s: 1 }, (v) => this.#paint(v), { stiffness: 300, damping: 31 });
    this.fade = new Spring({ o: 0 }, (v) => on.veil(clamp(v.o, 0, 1)), { stiffness: 260, damping: 32 });
    this.body = { key: 'picture', bound: true, wall: true, rect: () => { const v = this.spring.v; return this.frame ? { s: 'block', x: v.x + 1, y: v.y + 1, w: this.box.w * v.s - 2, h: this.box.h * v.s - 2 } : null; } };      // a pixel inside, so nothing shows at rest
    this.inside = new Inside(this);
    this.#pointer();
    this.root.addEventListener('pointermove', () => this.wake());
    this.root.addEventListener('focusin', () => this.wake());
    addEventListener('resize', () => { if (this.id != null) this.fit({ jump: true }); });
  }
  get isOpen() { return this.id != null; }

  // ---- geometry -------------------------------------------------------------------------------------------------

  room() {
    if (this.on.inspecting() && innerWidth <= 900 && !this.bare && !this.timer) return { x: EDGE, y: EDGE, w: innerWidth - 2 * EDGE, h: innerHeight * .34 - 2 * EDGE };
    const bare = this.bare || this.timer, side = this.on.inspecting() && !bare && innerWidth > 900 ? SIDE : 0;
    return bare ? { x: 0, y: 0, w: innerWidth, h: innerHeight } : { x: EDGE, y: EDGE, w: innerWidth - 2 * EDGE - side, h: innerHeight - EDGE - DOCK };
  }
  target(m = this.m) {
    const r = this.room(), k = Math.min(r.w / m.w, r.h / m.h, Math.max(1, 1.6 / devicePixelRatio));
    const w = m.w * k, hh = m.h * k;
    return { w, h: hh, x: whole(r.x + (r.w - w) / 2), y: whole(r.y + (r.h - hh) / 2) };
  }
  /** Scale at which one image pixel is one screen pixel. */
  get actual() { return this.m.w / devicePixelRatio / this.box.w; }
  fit({ jump = false } = {}) {
    if (!this.m) return;
    const t = this.target(), v = this.spring.v, k = this.box.w / t.w;
    if (Math.abs(k - 1) > .001 || this.box.h !== t.h) {             // new base size: keep what the eye sees, then travel
      this.frame.style.width = t.w + 'px'; this.frame.style.height = t.h + 'px';
      v.s *= k; this.box = { w: t.w, h: t.h };
    }
    this.home = t; this.isFit = true;
    this.spring.set({ x: t.x, y: t.y, s: 1 }, { jump });
    this.#readout(1);
  }
  zoomAt(s, px, py, { jump = false } = {}) {
    const lo = 1, hi = Math.max(8 * this.actual, 4);
    s = clamp(s, lo, hi);
    if (s <= 1.001) return this.fit();
    const t = this.spring.to, u = (px - t.x) / t.s, v = (py - t.y) / t.s;
    this.isFit = false;
    this.spring.set({ ...this.#hold(px - u * s, py - v * s, s), s }, { jump });
    this.#readout(s);
  }
  #hold(x, y, s) {                                                    // the picture never leaves the screen entirely
    const r = this.room(), w = this.box.w * s, hh = this.box.h * s;
    return { x: whole(w <= r.w ? r.x + (r.w - w) / 2 : clamp(x, r.x + r.w - w, r.x)), y: whole(hh <= r.h ? r.y + (r.h - hh) / 2 : clamp(y, r.y + r.h - hh, r.y)) };
  }
  toggleZoom(px, py) {
    const r = this.room();
    if (this.isFit) this.zoomAt(Math.abs(this.actual - 1) < .04 ? 2 : Math.max(this.actual, 1.02), px ?? r.x + r.w / 2, py ?? r.y + r.h / 2);
    else this.fit();
  }
  nudge(f) { const r = this.room(); this.zoomAt(this.spring.to.s * f, r.x + r.w / 2, r.y + r.h / 2); }
  nudgePan(dx, dy) { const t = this.spring.to; this.spring.set(this.#hold(t.x + dx * innerWidth * .18, t.y + dy * innerHeight * .18, t.s)); }
  #readout(s) { const p = Math.round(s / this.actual * 100); this.zoomed.textContent = this.isFit ? 'Fit' : p + '%'; this.stage.classList.toggle('zoomed', !this.isFit); }
  /** At its own size a picture is laid out at that size, not scaled to it: scaling by almost one would soften it. */
  #paint(v) {
    if (!this.frame) return;
    const f = this.frame, own = Math.abs(v.s / this.actual - 1) < 1e-4, w = own ? this.m.w / devicePixelRatio : this.box.w, hh = own ? this.m.h / devicePixelRatio : this.box.h;
    if (own || f.own) { f.style.width = w + 'px'; f.style.height = hh + 'px'; f.own = own; }
    f.style.transform = `translate(${v.x}px,${v.y}px)` + (own ? '' : ` scale(${v.s})`); light.wake();
  }

  // ---- opening, moving on, closing --------------------------------------------------------------------------------

  async open(id, { from = null, src = null, list = [], dir = 0 } = {}) {
    const again = this.isOpen && !this.closing, quick = performance.now() - (this.turned || 0) < 240;
    this.turned = performance.now(); this.inside.leave(true);
    this.closing = false; this.id = id; this.list = list;
    let m = this.on.meta(id);
    if (!m) { const d = await this.details(id).catch(() => null); if (this.id !== id) return; if (!d) return this.on.lost(id); m = { w: d.w, h: d.h, c: d.color, v: d.v }; }
    if (!m.w) m = { ...m, w: 1024, h: 1024 };
    this.root.hidden = false;
    document.documentElement.classList.add('viewing');
    const old = again ? this.frame : null;
    if (!again) this.stage.replaceChildren();
    this.m = m;
    this.frame = h('div.frame', { style: { '--c': m.c || '#333' } }, this.pic = h('div.pic'));
    const lowSrc = src || thumb(id, 'm', m.v);
    const low = h('img.on', { alt: '', draggable: false, decoding: 'sync', src: lowSrc });     // there from the first frame, or its place would blink
    this.pic.append(low);
    if (src && !/\/m(\?|$)/.test(src)) { const mid = new Image(); mid.src = thumb(id, 'm', m.v); mid.decode().then(() => { if (this.id === id) low.src = mid.src; }).catch(() => {}); }
    const t = this.home = this.target();
    this.box = { w: t.w, h: t.h };
    this.frame.style.width = t.w + 'px'; this.frame.style.height = t.h + 'px';
    this.stage.append(this.frame);
    this.isFit = true;
    if (from && !again) {
      this.spring.set({ x: from.left, y: from.top, s: from.width / t.w }, { jump: true });
      this.spring.set({ x: t.x, y: t.y, s: 1 });
    } else {
      this.spring.set({ x: t.x, y: t.y, s: 1 }, { jump: true });
      if (!still() && !quick) this.#mix(this.frame, true);
    }
    if (old) this.#leave(old, quick);
    light.hold(); light.aim(this.body);
    this.fade.set({ o: 1 });
    this.#readout(1); this.#full(id); this.#strip(); this.#preload(); this.wake();
    this.love(this.on.isFav(id));
    this.note.hidden = true;
    this.on.opened?.(id);
    const d = await this.details(id).catch(() => null);
    if (this.id !== id || !d) return;
    this.d = d;
    this.love(d.fav);
    this.on.inspect(d, this.side);
    if (d.error || !d.library.online) this.say(d.error ? `This file is damaged: ${d.error}` : `“${d.library.name}” is not connected. This is the saved preview; the original opens again when it is back.`);
  }
  say(t) { this.note.textContent = t; this.note.hidden = !t; if (t) three(this.note); }
  love(on) { const t = on ? 'In favorites' : 'Favorite'; this.fav.setAttribute('aria-pressed', on); if (this.fav.textContent !== t) { this.fav.textContent = t; return true; } }
  /** One picture becomes the next one light at a time: its blue has already changed while its red still remembers. At every moment
   *  the three add up to one whole picture, and at the end only plain images are left. */
  #mix(f, coming) {
    const ms = this.timer ? 1300 : 300, veil = h('i.veil'), k = coming ? LIT : GONE;
    f.classList.add(coming ? 'arriving' : 'leaving'); f.append(veil);
    return veil.animate(k.map(backgroundColor => ({ backgroundColor })), { duration: ms, fill: 'both' }).finished.then(() => { veil.remove(); f.classList.remove('arriving'); }, () => {});
  }
  #leave(old, quick) {
    for (const f of [...this.stage.children]) if (f !== old && f !== this.frame) f.remove();
    if (still() || quick) return old.remove();
    this.#mix(old, false).then(() => old.remove());
  }
  #full(id) {
    clearTimeout(this.fullWait);
    this.fullWait = setTimeout(() => {                                // keys held down should not start decoding every original on the way
      const im = this.near2(id);
      im.decode().then(() => {
        if (this.id !== id || !this.frame) return;
        const big = h('img.full', { alt: '', draggable: false, src: im.src });
        this.pic.append(big);
        big.decode().catch(() => {}).then(() => big.classList.add('on'));
      }).catch(() => {});
    }, this.low() ? 260 : 110);
  }
  /** Originals held in memory: this one and its two neighbours, never more. */
  near2(id) {
    let im = this.cache.get(id);
    if (!im) { im = new Image(); im.decoding = 'async'; im.src = `/api/file/${id}`; this.cache.set(id, im); }
    return im;
  }
  #preload() {
    clearTimeout(this.ahead);
    const i = this.list.indexOf(this.id), keep = new Set([this.id, this.list[i + 1], this.list[i - 1]]);
    for (const [k, im] of this.cache) if (!keep.has(k)) { im.src = ''; this.cache.delete(k); }
    if (this.low()) return;
    this.ahead = setTimeout(() => { for (const k of keep) if (k != null) this.near2(k); }, 450);
  }
  async details(id, fresh) {
    if (!fresh && this.d?.id === id) return this.d;
    return api(`images/${id}`);
  }
  async refresh() { const d = await this.details(this.id, true).catch(() => null); if (d && d.id === this.id) { this.d = d; this.love(d.fav); this.on.inspect(d, this.side); } }

  step(dir) {
    if (!this.isOpen || !this.list.length || this.inside.on) return;
    const i = this.list.indexOf(this.id), n = this.list[i + dir] ?? (this.timer ? this.list[0] : null);
    if (n == null) { if (!still()) this.pic.animate([{ transform: 'none' }, { transform: `translateX(${-dir * 14}px)` }, { transform: 'none' }], { duration: 260, easing: 'ease-out' }); return; }
    this.on.step(n, dir);
  }

  /** `to` finds the tile again, wherever it now is. */
  close(to) {
    if (!this.isOpen || this.closing) return;
    this.stop(); this.setBare(false); this.inside.leave(true);
    this.#drop();
    this.closing = true; this.id = null; this.d = null;
    this.root.classList.add('closing');
    this.fade.set({ o: 0 });
    const r = to?.(), end = () => { if (!this.closing) return; this.closing = false; this.root.hidden = true; this.root.classList.remove('closing'); this.stage.replaceChildren(); this.frame = null; document.documentElement.classList.remove('viewing'); this.on.closed?.(); };
    for (const f of [...this.stage.children]) if (f !== this.frame) f.remove();
    if (r && r.width && !still()) { this.spring.set({ x: r.left, y: r.top, s: r.width / this.box.w }); this.spring.then(end); }
    else if (this.frame && !still()) this.pic.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(.96)' }], { duration: 200, fill: 'forwards' }).finished.then(end, end);
    else end();
  }

  /** Gone at once, without a journey back: something else takes the picture from here. */
  vanish() { this.inside.leave(true); this.stop(); this.setBare(false); this.spring.stop(); this.#drop(); this.id = null; this.d = null; this.closing = false; this.root.hidden = true; this.stage.replaceChildren(); this.frame = null; this.fade.set({ o: 0 }, { jump: true }); document.documentElement.classList.remove('viewing'); }
  #drop() { clearTimeout(this.fullWait); clearTimeout(this.ahead); for (const im of this.cache.values()) im.src = ''; this.cache.clear(); }

  // ---- hands --------------------------------------------------------------------------------------------------------

  #pointer() {
    const s = this.stage, live = new Map(); let drag = null, pinch = null;
    s.addEventListener('wheel', (e) => { e.preventDefault(); if (this.isOpen && !this.inside.on) this.zoomAt(this.spring.to.s * Math.exp(-clamp(e.deltaY, -160, 160) * .0024), e.clientX, e.clientY); }, { passive: false });
    this.root.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
    s.addEventListener('pointerdown', (e) => {
      if (e.button || this.inside.on) return;
      s.setPointerCapture(e.pointerId); live.set(e.pointerId, e);
      if (live.size === 2) { const [a, b] = [...live.values()]; pinch = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), s: this.spring.to.s }; drag = null; return; }
      drag = { x: e.clientX, y: e.clientY, ox: this.spring.v.x, oy: this.spring.v.y, t: e.timeStamp, vx: 0, vy: 0, lx: e.clientX, ly: e.clientY, on: !!e.target.closest('.frame') };
    });
    s.addEventListener('pointermove', (e) => {
      if (live.has(e.pointerId)) live.set(e.pointerId, e);
      if (pinch && live.size === 2) { const [a, b] = [...live.values()]; return this.zoomAt(pinch.s * Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / pinch.d, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2, { jump: true }); }
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y, dt = Math.max(1, e.timeStamp - drag.t);
      if (!drag.moved && Math.hypot(dx, dy) < 5) return;
      drag.moved = true; s.classList.add('grabbing');
      drag.vx = .7 * drag.vx + .3 * (e.clientX - drag.lx) / dt; drag.vy = .7 * drag.vy + .3 * (e.clientY - drag.ly) / dt;
      drag.lx = e.clientX; drag.ly = e.clientY; drag.t = e.timeStamp;
      this.spring.set(this.isFit ? { x: this.home.x + dx * .8, y: this.home.y + dy * .8 } : { x: drag.ox + dx, y: drag.oy + dy }, { jump: true });
    });
    const up = (e) => {
      live.delete(e.pointerId); s.classList.remove('grabbing');
      if (pinch) { if (live.size < 2) pinch = null; return; }
      if (!drag) return;
      const d = drag, dx = e.clientX - d.x, dy = e.clientY - d.y; drag = null;
      if (!d.moved) { if (!d.on && e.type === 'pointerup') this.on.close(); return; }
      if (!this.isFit) { const t = this.spring.v; this.spring.set({ ...this.#hold(t.x + d.vx * 170, t.y + d.vy * 170, this.spring.to.s) }); return; }
      if (Math.abs(dx) > 90 && Math.abs(dx) > Math.abs(dy) * 1.4) { this.step(dx < 0 ? 1 : -1); if (this.isFit) this.fit(); }
      else if (dy > 120) this.on.close();
      else this.fit();
    };
    s.addEventListener('pointerup', up); s.addEventListener('pointercancel', up);
    s.addEventListener('dblclick', (e) => {                          // the captured pointer hides the real target, so ask geometry
      const r = this.frame?.getBoundingClientRect();
      if (this.isOpen && !this.inside.on && r && e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom) this.toggleZoom(e.clientX, e.clientY);
    });
  }

  enter() { this.stop(); this.inside.on ? this.inside.leave() : this.inside.enter(this.id); }

  // ---- quiet furniture -----------------------------------------------------------------------------------------------

  wake() {
    this.root.classList.remove('idle');
    clearTimeout(this.sleep);
    this.sleep = setTimeout(() => { if (!this.root.querySelector('.dock:hover, .dock :focus-visible')) this.root.classList.add('idle'); }, this.bare || this.timer ? 1200 : 2600);
  }
  #strip() {
    const on = this.on.strip() && this.list.length > 1;
    this.strip.hidden = !on;
    if (!on) return;
    const i = this.list.indexOf(this.id), n = 14, ids = this.list.slice(Math.max(0, i - n), i + n + 1), old = new Map([...this.strip.children].map(e => [e.id_, e]));
    this.strip.replaceChildren(...ids.map((id) => {
      let b = old.get(id);
      if (!b) { const m = this.on.meta(id); b = h('button', { tabIndex: -1, onclick: () => this.on.step(id, this.list.indexOf(id) > this.list.indexOf(this.id) ? 1 : -1) }, h('img', { src: thumb(id, 's', m?.v), alt: '', loading: 'lazy', draggable: false })); b.id_ = id; b.style.setProperty('--r', m ? clamp(m.w / m.h, .5, 1.9) : 1); }
      b.classList.toggle('on', id === this.id);
      return b;
    }));
    const cur = this.strip.querySelector('.on');
    if (cur) this.strip.scrollTo({ left: cur.offsetLeft - (this.strip.clientWidth - cur.offsetWidth) / 2, behavior: old.size && !still() ? 'smooth' : 'instant' });
  }
  restrip() { if (this.isOpen) this.#strip(); }
  setBare(on) { if (this.bare === on) return; this.bare = on; this.root.classList.toggle('bare', !!on); if (this.isOpen) this.fit(); this.wake(); }
  play() {
    if (this.timer) return this.stop();
    if (this.list.length < 2) return;
    this.timer = setInterval(() => { if (!document.hidden) this.step(1); }, 5000);
    this.root.classList.add('playing'); this.playB.textContent = 'Stop'; this.fit(); this.wake();
  }
  stop() {
    if (!this.timer) return;
    clearInterval(this.timer); this.timer = 0;
    this.root.classList.remove('playing'); this.playB.textContent = 'Play'; if (this.isOpen) this.fit();
  }
}

/** A beside B, or one wiped over the other. Zoom and position are shared, so the same detail is always compared. */
export class Compare {
  constructor(on) {
    this.on = on;
    this.root = h('div.compare', { hidden: true, role: 'dialog', 'aria-label': 'Compare' },
      this.area = h('div.pair', this.a = h('div.pane'), this.b = h('div.pane'), this.line = h('div.wipe')),
      this.diff = h('div.diff'),
      h('div.dock', h('div.group', word('Back', 'Back (Esc)', () => this.close())),
        h('div.seg', this.m1 = h('button.on', { onclick: () => this.setWipe(false) }, 'Side by side'), this.m2 = h('button', { onclick: () => this.setWipe(true) }, 'Wipe')),
        h('div.group', word('Previous', 'Previous B (Left)', () => this.step(-1)), word('Next', 'Next B (Right)', () => this.step(1)), word('Swap', 'Swap A and B (S)', () => this.swap()))));
    // here the body is the line between the two
    this.body = { key: 'line', calm: .5, rect: () => { const r = this.area.getBoundingClientRect(); return this.isOpen ? { s: 'block', x: (this.wipe ? this.at : r.left + r.width / 2) - 1, y: r.top, w: 2, h: r.height } : null; } };
    document.body.append(this.root);
    this.spring = new Spring({ s: 1, u: 0, v: 0 }, (v) => { for (const p of [this.a, this.b]) if (p.firstChild) p.firstChild.style.transform = `translate(${v.u}px,${v.v}px) scale(${v.s})`; }, { stiffness: 320, damping: 34 });
    this.area.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(Math.exp(-clamp(e.deltaY, -160, 160) * .0024), e); }, { passive: false });
    let d = null;
    this.area.addEventListener('pointerdown', (e) => { this.area.setPointerCapture(e.pointerId); d = { x: e.clientX, y: e.clientY, u: this.spring.v.u, v: this.spring.v.v }; });
    this.area.addEventListener('pointermove', (e) => { if (this.wipe && (!d || this.spring.to.s === 1)) this.setLine(e.clientX); else if (d && this.spring.to.s > 1) this.pan(d.u + e.clientX - d.x, d.v + e.clientY - d.y, this.spring.to.s, true); });
    for (const n of ['pointerup', 'pointercancel']) this.area.addEventListener(n, () => d = null);
    this.area.addEventListener('dblclick', (e) => this.zoom(this.spring.to.s > 1 ? 0 : 3, e));
    addEventListener('resize', () => { if (!this.root.hidden) this.draw(); });
  }
  get isOpen() { return !this.root.hidden; }
  open(a, list) { this.ida = a; this.list = list.filter(i => i !== a); this.idb = this.list[0]; this.root.hidden = false; this.setWipe(false); this.root.querySelector('button').focus({ preventScroll: true }); }
  close() { this.root.hidden = true; for (const p of [this.a, this.b]) p.replaceChildren(); this.on.done?.(); }
  swap() { if (!this.list.includes(this.ida)) this.list.push(this.ida); [this.ida, this.idb] = [this.idb, this.ida]; this.draw(); }
  step(dir) { const l = this.list.filter(i => i !== this.ida), i = l.indexOf(this.idb); this.idb = l[(i + dir + l.length) % l.length]; this.draw(); }
  setWipe(on) { this.wipe = on; this.root.classList.toggle('wiping', on); this.m1.classList.toggle('on', !on); this.m2.classList.toggle('on', on); this.draw(); this.setLine(innerWidth / 2); }
  setLine(x) { this.at = x; light.hold(); light.aim(this.body); this.line.style.translate = `${x}px 0`; const r = this.b.getBoundingClientRect(); this.b.style.clipPath = this.wipe ? `inset(0 0 0 ${clamp(x - r.left, 0, r.width)}px)` : ''; }
  zoom(f, e) {
    const s = clamp(f === 0 ? 1 : this.spring.to.s * f, 1, 16), p = e.clientX > this.b.getBoundingClientRect().left && !this.wipe ? this.b : this.a, r = p.getBoundingClientRect(), t = this.spring.to;
    const x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2, k = s / t.s;
    this.pan(x - (x - t.u) * k, y - (y - t.v) * k, s);
  }
  pan(u, v, s, jump) { const r = this.a.getBoundingClientRect(), mx = r.width * (s - 1) / 2, my = r.height * (s - 1) / 2; this.spring.set({ s, u: clamp(u, -mx, mx), v: clamp(v, -my, my) }, { jump }); }
  async draw() {
    this.spring.set({ s: 1, u: 0, v: 0 }, { jump: true });
    const pair = [[this.a, this.ida, 'A'], [this.b, this.idb, 'B']];
    for (const [p, id, l] of pair) {
      const m = this.on.meta(id), im = h('img', { src: thumb(id, 'm', m?.v), alt: '', draggable: false });
      p.replaceChildren(h('div.cmp', im), h('b', l));
      const big = new Image(); big.src = `/api/file/${id}`; big.decode().then(() => { if (im.isConnected) im.src = big.src; }).catch(() => {});
    }
    const key = `${this.ida}/${this.idb}`; this.key = key;
    const [x, y] = await Promise.all([api(`images/${this.ida}`), api(`images/${this.idb}`)]).catch(() => []);
    if (this.key !== key || !y) return;
    const loras = (d) => (d.meta.loras || []).map(l => `${l.name.replace(/^.*[\\/]|\.\w+$/g, '')} ${l.strength ?? ''}`).join(', ') || 'none';
    const f = [['Model', 'model_label'], ['Seed', 'seed'], ['Steps', 'steps'], ['CFG', 'cfg'], ['Sampler', 'sampler'], ['Scheduler', 'scheduler'], ['LoRAs', loras], ['Size', (d) => `${d.w} × ${d.h}`]]
      .map(([n, k]) => [n, ...[x, y].map(d => typeof k === 'function' ? k(d) : d[k])]).filter(([, p, q]) => String(p) !== String(q));
    const same = x.prompt === y.prompt;
    this.diff.replaceChildren(...(f.length || !same ? [...f.map(([n, p, q]) => h('span', h('em', n), h('i.a', `${p ?? 'unknown'} `), h('i.b', `${q ?? 'unknown'}`))), !same && h('span', h('em', 'Prompt'), x.prompt && y.prompt ? 'differs' : 'only one has a prompt')] : [h('span', 'Same recorded settings')]).filter(Boolean));
  }
}
