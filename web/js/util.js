import { three } from './light.js';

export const $ = (s, r = document) => r.querySelector(s);

/** h('div.name', {onclick, title}, child, …): small and explicit, text is always text. */
export function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.');
  const svg = name === 'svg' || name === 'path' || name === 'g' || name === 'circle';
  const e = svg ? document.createElementNS('http://www.w3.org/2000/svg', name) : document.createElement(name);
  if (cls.length) e.setAttribute('class', cls.join(' '));
  if (props && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) { kids.unshift(props); props = null; }
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || (v === false && (svg || !(k in e)))) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') typeof v === 'string' ? e.style.cssText = v : Object.entries(v).forEach(([a, b]) => e.style.setProperty(a, b));
    else if (k in e && !svg && k !== 'list' && k !== 'role') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(3)) if (k != null && k !== false) e.append(k);
  return e;
}

export async function api(path, body, { method, signal } = {}) {
  const r = await fetch('/api/' + path, body === undefined && !method ? { signal } : { method: method || 'POST', signal, headers: { 'X-IRIS': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || 'IRIS could not do that.'), { status: r.status });
  return data;
}

export const thumb = (id, size, v) => `/api/thumb/${id}/${size}${v ? `?v=${v}` : ''}`;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const num = (n) => Number(n).toLocaleString('en-US');
export const plural = (n, one, many = one + 's') => `${num(n)} ${n === 1 ? one : many}`;
export const bytes = (n) => n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`;
export const date = (t, long) => new Date(t * 1000).toLocaleDateString('en-GB', long ? { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short', year: 'numeric' });
export const debounce = (f, ms) => { let t; const g = (...a) => { clearTimeout(t); t = setTimeout(f, ms, ...a); }; g.cancel = () => clearTimeout(t); return g; };

const calm = matchMedia('(prefers-reduced-motion: reduce)');
export const still = () => calm.matches || document.documentElement.dataset.motion === 'off';

/** A spring as a CSS easing. Runs on the compositor, so a busy page cannot make it stutter. */
export const SPRING = (() => {
  const zeta = .86, w0 = 9.2, wd = w0 * Math.sqrt(1 - zeta * zeta), pts = [];
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    pts.push(i === 40 ? 1 : +(1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + (zeta * w0 / wd) * Math.sin(wd * t))).toFixed(4));
  }
  return `linear(${pts.join(',')})`;
})();

/** A real spring for things a hand can grab: numbers with velocity, retargetable at any moment. */
export class Spring {
  constructor(values, paint, { stiffness = 260, damping = 30 } = {}) {
    this.v = { ...values }; this.to = { ...values }; this.s = Object.fromEntries(Object.keys(values).map(k => [k, 0]));
    this.paint = paint; this.k = stiffness; this.c = damping; this.raf = 0;
  }
  set(to, { jump = false } = {}) {
    Object.assign(this.to, to);
    if (jump || still()) {
      Object.assign(this.v, this.to);
      for (const k in this.s) this.s[k] = 0;
      cancelAnimationFrame(this.raf); this.raf = 0;
      this.paint(this.v); this.done?.(); this.done = null;
    } else if (!this.raf) { this.t = 0; this.raf = requestAnimationFrame(this.tick); }
    return this;
  }
  then(f) { this.raf ? this.done = f : f(); }
  tick = (now) => {
    let left = Math.min(.04, this.t ? (now - this.t) / 1000 : 1 / 120), moving = false;
    this.t = now;
    while (left > 0) {                                                 // small fixed steps: the same feel at 60, 165 or 180 Hz
      const dt = Math.min(1 / 240, left); left -= dt;
      for (const k in this.v) {
        this.s[k] += (this.k * (this.to[k] - this.v[k]) - this.c * this.s[k]) * dt;
        this.v[k] += this.s[k] * dt;
      }
    }
    for (const k in this.v) {
      const eps = k === 's' || k === 'o' ? .0008 : .15;
      if (Math.abs(this.to[k] - this.v[k]) > eps || Math.abs(this.s[k]) > eps * 12) moving = true;
    }
    if (!moving) { Object.assign(this.v, this.to); for (const k in this.s) this.s[k] = 0; }
    this.paint(this.v);
    this.raf = moving ? requestAnimationFrame(this.tick) : 0;
    if (!moving) { const f = this.done; this.done = null; f?.(); }
  };
  stop() { cancelAnimationFrame(this.raf); this.raf = 0; this.done = null; }
}

export async function copy(text, what = 'Copied') {
  try { await navigator.clipboard.writeText(text); toast(what); } catch { toast('The clipboard is not available here.'); }
}

export function toast(text, { action, label, ms = 3200 } = {}) {
  let box = $('.toasts');
  if (!box) document.body.append(box = h('div.toasts', { role: 'status' }));
  const t = h('div.toast', h('span', text), action && h('button', { onclick: () => { t.remove(); action(); } }, label));
  box.append(t); three(t, { dx: 0, dy: 16 });
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => { t.classList.add('off'); setTimeout(() => t.remove(), 260); }, action ? Math.max(ms, 7000) : ms);
  return t;
}

export const typing = (e) => { const t = e.target; return t && (t.isContentEditable || /^(TEXTAREA|SELECT)$/.test(t.tagName) || (t.tagName === 'INPUT' && t.type !== 'range')); };
