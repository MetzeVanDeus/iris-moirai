import { masonry, curated, visible, neighbour } from './layout.js';
import { h, thumb, clamp, SPRING, still, debounce, api } from './util.js';
import { light, reveal } from './light.js';

const WITNESS = { words: 0, image: 1, prompt: 2 };          // three witnesses, three lights: what was written, what is there, what was meant
const CAPTION = 32, GAP = 22;

/** The wall: only what is near the screen exists as elements; everything else is numbers. */
export class Wall {
  constructor(root, on) {
    this.root = root; this.on = on; this.sheet = h('div.sheet', { role: 'list' });
    root.append(this.sheet);
    this.tiles = new Map(); this.r = { ids: [], w: [], h: [], c: [], n: {}, v: {}, why: {} }; this.fav = new Set(); this.picks = new Set();
    this.mode = 'wall'; this.density = 250; this.top = 0; this.lead = 0; this.focus = null; this.pointer = null; this.l = null; this.reach = 0; this.at = new Map();
    this.hud = this.#hud(); this.#mini();
    light.moved = (t) => { if (t.key !== 'tile' && this.hot) { clearTimeout(this.wait); this.#mat(this.hot, false); this.hot = null; } };          // attention is in one place
    addEventListener('scroll', () => this.#scrolled(), { passive: true });
    new ResizeObserver(() => { const w = root.clientWidth; if (w && w !== this.width) this.relayout({ animate: false }); }).observe(root);
    addEventListener('resize', () => { if (this.shown && this.vh !== innerHeight) this.mode === 'curated' ? this.relayout({ animate: false }) : this.render(); });
    root.addEventListener('pointermove', (e) => { const p = this.pointer, near = p && Math.hypot(p.x - e.clientX, p.y - e.clientY) < 1; this.pointer = { x: e.clientX, y: e.clientY }; if (near || this.rolling) return; this.keyed = false; const t = e.target.closest('.tile'); if (t !== this.hot) this.#hover(t); else if (t) this.#dwell(t, t.classList.contains('mat')); }, { passive: true });
    root.addEventListener('pointerleave', () => { this.pointer = null; if (!this.keyed) this.#hover(null); });
    this.sheet.addEventListener('click', (e) => this.#click(e));
    this.sheet.addEventListener('focusin', (e) => { const t = e.target.closest('.tile'); if (t) { this.focus = t.id_; if (t.matches(':focus-visible')) { this.keyed = true; this.#hover(t); } } });
    root.addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); this.on.density(this.density * Math.exp(-e.deltaY * .0022), { x: e.clientX, y: e.clientY }); } }, { passive: false });
    this.tell = debounce(() => { if (this.shown) api('visible', this.inView().slice(0, 80)).catch(() => {}); }, 500);
  }

  get rim() { return clamp(this.gap - 2, 2, 5); }
  get shown() { return !this.root.hidden; }
  get scroll() { return document.scrollingElement.scrollTop; }
  set scroll(v) { document.scrollingElement.scrollTop = v; }
  index(id) { return this.at.get(id) ?? -1; }
  rect(id) { const t = this.tiles.get(id); return t && this.shown ? t.getBoundingClientRect() : null; }
  inView() { return this.l ? visible(this.l, this.scroll, this.scroll + innerHeight, this.reach).map(i => this.r.ids[i]) : []; }

  /** New pictures. how: fresh (start at the top), explore (open outwards from `from`), restore (exactly as left), refresh (nothing may move). */
  show(result, { how = 'fresh', anchor = null, from = null, lead = 0, top = 0 } = {}) {
    const hold = how === 'refresh' ? this.anchor() : anchor;
    const flip = how === 'explore' || how === 'reorder' || how === 'swap' ? this.#snapshot() : null;
    this.r = result; this.fav = new Set(result.fav); this.lead = lead; this.top = top;
    this.at = new Map(result.ids.map((id, i) => [id, i]));
    this.ratio = Float32Array.from(result.ids, (_, i) => clamp((result.w[i] || 1) / (result.h[i] || 1), .12, 9));
    if (how === 'fresh' || how === 'explore') this.focus = null;
    this.#compute();
    this.#calm(); this.jumped = true;
    if (how !== 'refresh') {                                        // what stays, stays the same element and travels; what goes, leaves red
      let n = 0;
      for (const [id, t] of this.tiles) if (!flip || !this.at.has(id)) { const b = flip?.get(id); this.tiles.delete(id); if (b && n < 30 && !still()) { n++; this.#leave(t, b); } else t.remove(); }
    }
    this.scroll = hold ? this.#place(hold) : how === 'refresh' ? this.scroll : 0;
    this.render(true);
    if (how === 'fresh') reveal(innerWidth / 2, innerHeight, { ms: 560 });
    if (how === 'start') reveal(innerWidth / 2, innerHeight / 2, { ms: 1000 });
    if (how === 'restore' && !still()) reveal(innerWidth / 2, innerHeight / 2, { from: innerHeight * .3, ms: 340, back: true });
    if (how === 'explore') this.#open(from, flip);
    if (how === 'reorder' || how === 'swap') this.#flip(flip);
  }

  #compute() {
    this.width = this.root.clientWidth; this.vh = innerHeight;
    const gap = clamp(Math.round(this.density * .024), 3, 12);
    this.gap = gap; this.sheet.style.setProperty('--gap', gap + 'px');
    const o = { width: this.width - 2 * gap, target: this.density, gap, vh: innerHeight, lead: this.lead, top: this.top || gap };
    this.l = this.mode === 'curated' ? curated(this.ratio, o) : masonry(this.ratio, o);
    // a handful of results should fill the room, not huddle at the top of it
    while (this.mode !== 'curated' && this.l.cols > 2 && this.ratio.length && this.l.low < this.vh * .62) { o.target = (o.width - gap * (this.l.cols - 2)) / (this.l.cols - 1); this.l = masonry(this.ratio, o); }
    this.reach = this.l.h.reduce((a, b) => Math.max(a, b), 0);
    this.total = Math.round(this.l.height + gap + 96); this.sheet.style.height = this.total + 'px';
    this.#survey();
  }

  /** What to hold still: the picture under the pointer, or else the one in the middle of the screen. */
  anchor(p = null) {
    if (!this.l || !this.r.ids.length) return null;
    const top = this.scroll, q = p || { x: innerWidth / 2, y: innerHeight * .4 };
    if (!p && top < 4) return { id: this.r.ids[0], fy: 0, py: this.l.y[0] - top, top: true };
    let best = -1, d = Infinity;
    for (const i of visible(this.l, top, top + innerHeight, this.reach)) {
      const dx = Math.max(this.l.x[i] - q.x, 0, q.x - this.l.x[i] - this.l.w[i]), dy = Math.max(this.l.y[i] - top - q.y, 0, q.y - this.l.y[i] + top - this.l.h[i]);
      if (dx + dy < d) { d = dx + dy; best = i; }
    }
    if (best < 0) return null;
    const fy = clamp((q.y + top - this.l.y[best]) / this.l.h[best], 0, 1);
    return { id: this.r.ids[best], i: best, fy, py: this.l.y[best] + fy * this.l.h[best] - top };
  }
  #place(a) {
    if (a.top) return 0;
    const i = this.index(a.id);
    const k = i >= 0 ? i : Math.min(a.i ?? 0, this.r.ids.length - 1);
    return k < 0 ? 0 : Math.max(0, this.l.y[k] + a.fy * this.l.h[k] - a.py);
  }

  relayout({ animate = true, pointer = null } = {}) {
    if (!this.shown || !this.ratio) return;
    this.#calm();
    const a = this.anchor(pointer), before = animate ? this.#snapshot() : null;
    this.#compute();
    if (a) this.scroll = this.#place(a);
    this.render(true);
    if (before) this.#flip(before);
    this.on.moved?.();
  }

  bring(id, { focus = false, near = false } = {}) {
    const i = this.index(id);
    if (i < 0) return;
    const y = this.l.y[i], hh = this.l.h[i], a = this.scroll, m = 24;
    if (near ? y > a + innerHeight || y + hh < a : y < a + m || y + hh > a + innerHeight - 90) this.scroll = Math.max(0, hh > innerHeight - 120 ? y - m : y - (innerHeight - hh) / 2);
    this.render(true);
    if (focus) { this.focus = id; this.tiles.get(id)?.focus({ preventScroll: true }); }
  }
  step(dx, dy) {
    const from = this.index(this.focus);
    const i = from < 0 ? this.index(this.inView()[0]) : neighbour(this.l, from, dx, dy);
    if (i >= 0) { const id = this.r.ids[i]; this.keyed = true; this.bring(id, { focus: true }); this.#hover(this.tiles.get(id)); }
  }

  #scrolled() {
    if (this.raf || !this.shown) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      const now = performance.now(), y = this.scroll, dy = y - (this.lastY ?? y), speed = Math.abs(dy) / Math.max(4, now - (this.lastT ?? now));
      if (this.jumped) this.jumped = false; else if (Math.abs(dy) > 1) { light.scrolled(dy); if (!this.keyed) this.#roll(); }
      this.lastY = y; this.lastT = now;
      this.fast = speed > 9;                                         // flying past: placeholders only, nothing is fetched just to be thrown away
      clearTimeout(this.settle);
      if (this.fast) this.settle = setTimeout(() => { this.fast = false; this.render(); }, 90);
      this.render();
      this.#here(); this.on.scroll?.(y);
    });
  }

  render(force = false) {
    if (!this.l) return;
    const a = this.scroll, over = this.on.low() ? 200 : innerHeight * .8;
    const want = visible(this.l, a - over, a + innerHeight + over, this.reach), ids = new Set();
    let added = null;
    for (const i of want) {
      const id = this.r.ids[i]; ids.add(id);
      let t = this.tiles.get(id);
      if (!t) { t = this.#tile(id, i); this.tiles.set(id, t); (added ||= document.createDocumentFragment()).append(t); }
      else if (force) this.#position(t, i);
      if (!t.loaded && !this.fast) this.#load(t, i);
    }
    if (added) this.sheet.append(added);
    for (const [id, t] of this.tiles) if (!ids.has(id) && id !== this.held) {
      if (t.img) t.img.src = '';                                     // cancels what is still on its way
      if (t === this.hot) this.hot = null;
      t.remove(); this.tiles.delete(id);
    }
    if (this.on.learning()) this.tell();
  }

  #tile(id, i) {
    const t = h('a.tile', { href: `#/?open=${id}`, draggable: false, role: 'listitem' });
    t.id_ = id;
    this.#position(t, i);
    this.mark(t);
    return t;
  }
  #position(t, i) {
    const l = this.l, s = t.style;
    s.width = l.w[i] + 'px'; s.height = l.h[i] + 'px'; s.translate = `${l.x[i]}px ${l.y[i]}px`;
    s.setProperty('--c', this.r.c[i] || '#333');
    const need = this.#size(i);
    if (t.loaded && need === 'm' && t.loaded === 's' || t.v !== this.r.v[t.id_]) t.loaded = null;
  }
  #size(i) { return Math.max(this.l.w[i], this.l.h[i]) * Math.min(2, devicePixelRatio) > 430 ? 'm' : 's'; }
  #load(t, i) {
    const size = this.#size(i), id = t.id_, first = !t.img;
    t.loaded = size; t.v = this.r.v[id];
    const im = h('img', { alt: '', draggable: false, decoding: 'async' });
    im.onload = () => { t.classList.remove('gone'); t.classList.add('here'); if (t.img !== im) t.img?.remove(); t.img = im; im.classList.add('on'); };
    im.onerror = () => { if (!t.img) t.classList.add('gone'); else im.remove(); };
    im.src = thumb(id, size, t.v);
    if (im.complete && im.naturalWidth) { im.classList.add('on', 'now'); t.classList.add('here'); }
    t.prepend(im);
    if (first) t.img = im;
    if (size === 'm' && this.l.w[i] * devicePixelRatio > 1150 && !this.on.low()) {   // a hero deserves its real pixels, once the eye rests on it
      setTimeout(() => {
        if (this.tiles.get(id) !== t || !this.inView().includes(id)) return;
        const big = new Image(); big.src = `/api/file/${id}`;
        big.decode().then(() => { if (this.tiles.get(id) === t) { big.className = 'on'; big.alt = ''; big.draggable = false; t.img?.after(big); } }).catch(() => {});
      }, 700);
    }
  }
  mark(t) {
    const id = t.id_;
    t.classList.toggle('picked', this.picks.has(id));
    const n = this.r.n[id], i = this.index(id);
    t.setAttribute('aria-label', `Picture ${i + 1} of ${this.r.ids.length}${n > 1 ? `, stack of ${n}` : ''}${this.fav.has(id) ? ', favorite' : ''}${this.picks.has(id) ? ', picked' : ''}`);
  }
  remark(id) { const t = this.tiles.get(id); if (t) { this.mark(t); if (t.classList.contains('mat')) this.#fill(t); } }

  // ---- attention ----------------------------------------------------------------------------------------------------
  // The body lies under the picture you point at and shows as a rim in the gap. If you stay, the picture draws in a little and the
  // light becomes its mount, with room for words. If you stay longer than you need the words, the picture takes its place back.

  #hud() {
    return h('span.hud',
      this.bNear = h('button', { title: 'Explore from here (E)', 'data-do': 'explore', tabIndex: -1 }, 'Explore'),
      this.bFav = h('button', { title: 'Favorite (F)', 'data-do': 'favorite', tabIndex: -1 }), this.bPick = h('button', { title: 'Pick as a reference (X)', 'data-do': 'pick', tabIndex: -1 }),
      this.why = h('span.why'));
  }
  #hover(t) {
    if (this.hot && this.hot !== t) this.#mat(this.hot, false);
    this.hot = t;
    if (!t) return light.release();
    light.hold(); this.#rim(t); this.#dwell(t);
  }
  #rim(t) { const a = this.rim; light.aim({ el: t, wall: true, pad: [a, a], gain: this.#agreement(t.id_), key: 'tile' }); }
  #dwell(t, open) {
    clearTimeout(this.wait);
    if (!open) this.wait = setTimeout(() => { if (t === this.hot && t.isConnected && !this.rolling) this.#mat(t, true); }, 260);
    clearTimeout(this.rest); this.rest = setTimeout(() => { if (t === this.hot && !t.contains(document.activeElement?.closest('button')) && !t.querySelector('.hud button:hover')) this.#mat(t, false); }, 4200);
  }
  #mat(t, on) {
    const W = t.offsetWidth, H = t.offsetHeight;
    if (on && (W < 150 || H < 110 || t.classList.contains('lifted'))) return;
    if (on) {
      this.#fill(t); t.append(this.hud);
      const top = 7, k = (H - CAPTION - top) / H; t.style.setProperty('--mat', `translateY(${top}px) scale(${k.toFixed(4)})`);
      this.hud.style.paddingInline = clamp(W * (1 - k) / 2 - 7, 0, 60) + 'px';
      this.hud.classList.toggle('slim', W < 230);
    } else if (this.hud.parentNode === t) this.hud.remove();
    t.classList.toggle('mat', on);
  }
  #fill(t) {
    const id = t.id_, n = this.r.n[id], w = this.r.why?.[id], say = [];
    this.bFav.textContent = this.fav.has(id) ? 'Favorite ✓' : 'Favorite'; this.bPick.textContent = this.picks.has(id) ? 'Picked ✓' : 'Pick';
    if (w && !this.lead) { if (w.words) say.push(w.words[1] === 'all' ? 'words' : 'some words'); if (w.image) say.push('picture'); if (w.prompt) say.push('meaning'); }
    else if (n > 1) say.push(`${n} variations`);
    this.why.textContent = say.join(', ');
    this.why.title = w ? ['Found by', w.words && 'its words', w.image && `the picture itself (rank ${w.image})`, w.prompt && `the meaning of its prompt (rank ${w.prompt})`].filter(Boolean).join(' ') : '';
  }
  /** Three sources printed over each other. Where they all found it, the light is white. */
  #agreement(id) {
    const w = this.r.why?.[id];
    if (this.heard !== this.r) { this.heard = this.r; const k = new Set(Object.values(this.r.why || {}).flatMap(Object.keys)); this.voices = Object.keys(WITNESS).filter(x => k.has(x)).length; }
    if (this.voices < 2) return null;                                // a single witness cannot agree or disagree with anyone
    if (!w || this.lead || w.exact) return null;
    const g = [0, 0, 0]; for (const k in WITNESS) if (w[k]) g[WITNESS[k]] = 1;
    return g[0] + g[1] + g[2] ? g : null;
  }
  #calm() { clearTimeout(this.wait); if (this.hot) this.#mat(this.hot, false); }
  /** While the wall moves, nothing points at anything. */
  #roll() {
    this.rolling = true; clearTimeout(this.rolled);
    if (this.hot) this.#hover(null);
    this.rolled = setTimeout(() => {
      this.rolling = false; const p = this.pointer, e = p && document.elementFromPoint(p.x, p.y), t = e?.closest('.tile');
      if (t && this.shown && !document.documentElement.classList.contains('viewing')) this.#hover(t);
    }, 160);
  }

  #click(e) {
    const t = e.target.closest('.tile');
    if (!t || e.button || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const act = e.target.closest('button')?.dataset.do || (e.shiftKey ? 'pick' : 'open');
    this.on[act](t.id_);
  }

  // ---- motion: transform and opacity only -------------------------------------------------------------------------

  #snapshot() { const m = new Map(); for (const [id, t] of this.tiles) { const r = t.getBoundingClientRect(); if (r.bottom > -200 && r.top < innerHeight + 200) m.set(id, r); } return m; }
  #flip(before) {
    if (still()) return;
    this.#fly(before);
    for (const [id, t] of this.tiles) {
      for (const a of t.getAnimations()) a.cancel();
      const b = before.get(id), r = t.getBoundingClientRect();
      if (r.bottom < -300 || r.top > innerHeight + 300) continue;
      if (b) t.animate([{ transform: `translate(${b.left - r.left}px,${b.top - r.top}px) scale(${b.width / r.width},${b.height / r.height})` }, { transform: 'none' }], { duration: 620, easing: SPRING });
      else if (r.bottom > 0 && r.top < innerHeight) this.#come(t, clamp((r.top + r.left) * .08, 0, 160));
    }
  }
  /** New: blue before it is whole. */
  #come(t, delay = 0) { t.style.setProperty('--wait', delay + 'ms'); t.classList.add('coming'); setTimeout(() => t.classList.remove('coming'), 460 + delay); }
  /** Gone: red leaves last. */
  #leave(t, b) {
    if (this.hud.parentNode === t) this.hud.remove();
    t.className = 'tile leaving here'; t.style.translate = ''; Object.assign(t.style, { left: b.left + 'px', top: b.top + 'px', width: b.width + 'px', height: b.height + 'px' });
    this.root.prepend(t); setTimeout(() => t.remove(), 330);
  }
  /** While pictures travel, each has a red copy that lags and a blue one that leads, lying underneath. */
  #fly(before) { for (const [id, t] of this.tiles) { const b = before?.get(id); t.lag = b ? [b.left, b.top, b.width, b.height] : null; } this.flown = 0; light.fly(1000); }
  lights(flying, now) {
    const out = [], a = this.scroll, ox = this.root.getBoundingClientRect().left + this.gap;
    if (!this.l || !this.shown || this.root.style.opacity === '0') return out;
    if (!flying) { for (const i of visible(this.l, a - 40, a + innerHeight + 40, this.reach)) out.push({ x: this.l.x[i] + ox, y: this.l.y[i] - a, w: this.l.w[i], h: this.l.h[i] }); return out; }
    const f = 1 - Math.exp(-Math.min(.05, (now - (this.flown || now - 8)) / 1000) * 11); this.flown = now;
    for (const t of this.tiles.values()) {
      const r = t.getBoundingClientRect(); if (r.bottom < -30 || r.top > innerHeight + 30 || t.classList.contains('coming')) { t.lag = null; continue; }   // one that arrives brings its own blue
      const n = [r.left, r.top, r.width, r.height], l = t.lag ||= [...n];
      for (let k = 0; k < 4; k++) l[k] = clamp(l[k] + (n[k] - l[k]) * f, n[k] - GAP, n[k] + GAP);
      if (Math.abs(l[0] - n[0]) + Math.abs(l[1] - n[1]) + Math.abs(l[2] - n[2]) < .5) continue;
      out.push({ r: [...l], b: n.map((v, k) => v + (v - l[k]) * .6) });
    }
    return out;
  }
  /** The signature: the chosen piece travels to the head of its new wall and the rest opens around it like an iris. */
  #open(from, before) {
    if (still()) return;
    const id = this.r.ids[0], lead = this.tiles.get(id);
    if (!lead) return;
    for (const t of this.tiles.values()) for (const a of t.getAnimations()) a.cancel();
    const to = lead.getBoundingClientRect(), b = from || before?.get(id);
    this.#fly(null);
    if (b?.width) {
      lead.style.zIndex = 3; lead.lag = [b.left, b.top, b.width, b.height];
      lead.animate([{ transform: `translate(${b.left - to.left}px,${b.top - to.top}px) scale(${b.width / to.width},${b.height / to.height})` }, { transform: 'none' }], { duration: 820, easing: SPRING }).finished.then(() => lead.style.zIndex = '', () => {});
    }
    const cx = to.left + to.width / 2, cy = to.top + to.height / 2;
    for (const t of this.tiles.values()) {
      if (t === lead) continue;
      const r = t.getBoundingClientRect(), dx = r.left + r.width / 2 - cx, dy = r.top + r.height / 2 - cy, d = Math.hypot(dx, dy);
      if (r.top > innerHeight + 100) continue;
      const wait = 60 + clamp(d * .3, 0, 420);
      this.#come(t, wait);
      t.animate([{ transform: `translate(${-dx * .1}px,${-dy * .1}px) scale(.86)` }, { transform: 'none' }], { duration: 640, delay: wait, easing: SPRING, fill: 'backwards' });
    }
  }
  // ---- the whole, beside its part: every picture as one stroke of its own colour, at the size of a scrollbar ------------------

  #mini() {
    this.map = h('div.mini', { 'aria-hidden': 'true' }, this.chart = h('canvas'), this.dimA = h('i'), this.dimB = h('i'));
    this.root.append(this.map);
    const go = (e) => { this.jumped = true; this.scroll = e.clientY / innerHeight * this.total - innerHeight / 2; };
    this.map.addEventListener('pointerdown', (e) => { if (e.button) return; e.preventDefault(); this.map.setPointerCapture(e.pointerId); this.map.held = true; go(e); });
    this.map.addEventListener('pointermove', (e) => { if (this.map.held) go(e); });
    for (const n of ['pointerup', 'pointercancel']) this.map.addEventListener(n, () => this.map.held = false);
    this.survey = debounce(() => {
      const l = this.l, c = this.chart, d = Math.min(2, devicePixelRatio), W = c.width = Math.round(14 * d), H = c.height = Math.round(innerHeight * d), g = c.getContext('2d'), k = H / this.total, kx = W / this.width, n = l.y.length;
      let tall = 0; for (let i = 0; i < n; i++) tall += l.h[i] * k;
      if (tall < n * 2.5) {                                              // too many for a stroke each: every line is the average of what lies there, or it would be static
        const sum = new Float32Array(H * 4);
        for (let i = 0; i < n; i++) {
          const v = parseInt((this.r.c[i] || '#333333').slice(1), 16), a = l.y[i] * k, b = a + l.h[i] * k;
          for (let y = Math.max(0, Math.floor(a)); y < b && y < H; y++) { const m = (Math.min(b, y + 1) - Math.max(a, y)) * l.w[i], o = y * 4; sum[o] += (v >> 16 & 255) * m; sum[o + 1] += (v >> 8 & 255) * m; sum[o + 2] += (v & 255) * m; sum[o + 3] += m; }
        }
        for (let y = 0; y < H; y++) { const o = y * 4, m = sum[o + 3] || 1; g.fillStyle = `rgb(${sum[o] / m} ${sum[o + 1] / m} ${sum[o + 2] / m})`; g.fillRect(0, y, W, 1); }
        return;
      }
      for (let i = 0; i < l.y.length; i++) { g.fillStyle = this.r.c[i] || '#333'; g.fillRect(l.x[i] * kx, l.y[i] * k, Math.max(1, l.w[i] * kx - .5), Math.max(1, l.h[i] * k - .5)); }
    }, 140);
  }
  #survey() { this.map.hidden = this.total <= this.vh + 100; if (!this.map.hidden) { this.survey(); this.#here(); } }
  #here() { const a = this.scroll / this.total * innerHeight, b = (this.scroll + innerHeight) / this.total * innerHeight; this.dimA.style.height = Math.max(0, a) + 'px'; this.dimB.style.top = Math.max(a + 6, b) + 'px'; }
}
