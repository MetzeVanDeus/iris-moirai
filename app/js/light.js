// LIGHT. Everything here that is not a picture or a word is three lights: before (red), now (green), next (blue).
// Where they agree it is white. Two rules keep the artwork safe:
//   1. The lights are drawn on a canvas underneath the pictures, so they can only ever be seen in the gaps.
//   2. Surfaces that lie over pictures (the search band, menus) get a copy of the light, blended so that words turn black on it,
//      and every picture inside such a surface is cut out of the copy.
// Nothing here runs unless something is moving. The springs, the body and the colours are adapted from the MOIRAI reference.
import { still, clamp } from './util.js';

const root = document.documentElement, N = 128, BN = 6 * N, GAP = 22;            // GAP: how far the lights may part around a picture
export const TUNE = { bounce: 55, duration: 360, spread: .4 };
const LIGHTS = [.840, .056, .036, .100, .704, .062, .060, .240, .902];          // linear, one row per light; the three sum to 1, 1, 1

/** Exact damped spring over dt: the same motion at 30, 60 or 180 Hz. */
function springStep(w, z, dt) {
  z = Math.min(z, .999);
  const wd = w * Math.sqrt(1 - z * z), e = Math.exp(-z * w * dt), c = Math.cos(wd * dt), s = Math.sin(wd * dt), k = z * w / wd;
  return [e * (c + k * s), e * s / wd, -e * s * w * w / wd, e * (c - k * s)];
}
export const duration = (c) => TUNE.duration / 1000 * (c === 2 ? 1 - .55 * TUNE.spread : c === 0 ? 1 + 1.1 * TUNE.spread : 1);

// ---- the one body: 128 outer and 128 inner points, held three times ------------------------------------------------------------

const F = () => new Float32Array(BN);
const B = { X: F(), Y: F(), x: F(), y: F(), vx: F(), vy: F(), k: F().fill(4), gain: [1, 1, 1], Gain: [1, 1, 1], t: 0, q: null, moving: false };
const M4 = N / 4;
const around = (x, y, w, h, f) => { for (let n = 0; n < N; n++) { const s = n / M4 | 0, u = n % M4 / M4; f(n, s === 0 ? x + w * u : s === 1 ? x + w : s === 2 ? x + w * (1 - u) : x, s === 0 ? y : s === 1 ? y + h * u : s === 2 ? y + h : y + h * (1 - u)); } };
const SHAPES = {
  block(q, set) {
    const i = q.p ? Math.min(4, q.h * .1, q.w * .1) : 0, x = q.x + i, y = q.y + i, w = q.w - 2 * i, h = q.h - 2 * i, m = Math.min(w, h) / 2;
    around(x, y, w, h, (n, a, b) => set(n, a, b, clamp(a, x + m, x + w - m), clamp(b, y + m, y + h - m)));
  },
  frame(q, set) { const b = q.b, i = q.p ? Math.min(b, 3) : 0; around(q.x + i, q.y + i, q.w - 2 * i, q.h - 2 * i, (n, a, c) => set(n, a, c, q.x + b + (a - q.x) * (q.w - 2 * b) / q.w, q.y + b + (c - q.y) * (q.h - 2 * b) / q.h)); },
  ring(q, set, t) {                                                                 // heavier on one side, so its turning shows even in white
    const R = q.r * (q.p ? .9 : 1), a = 2.2 + (q.spin || 0) * t, ix = q.x + Math.cos(a) * R * .13, iy = q.y + Math.sin(a) * R * .13, o = q.o ?? .74;
    for (let n = 0; n < N; n++) { const th = -Math.PI * .75 + n / N * Math.PI * 2, c = Math.cos(th), s = Math.sin(th); set(n, q.x + c * R, q.y + s * R, ix + c * R * o, iy + s * R * o); }
  },
};
function targets(q) {
  for (let c = 0; c < 3; c++) { const o = c * 2 * N; SHAPES[q.s](q, (n, a, b, d, e) => { B.X[o + n] = a; B.Y[o + n] = b; B.X[o + N + n] = d; B.Y[o + N + n] = e; }, B.t + (c - 1) * .1); }
}
/** Points on the leading side get the stiffer spring, so the body stretches along its own way and gathers itself on arrival. */
function depart(q) {
  targets(q); B.moving = true;
  for (let c = 0; c < 3; c++) {
    const o = c * 2 * N; let ax = 0, ay = 0, bx = 0, by = 0, ex = 1;
    for (let n = 0; n < N; n++) { ax += B.x[o + n]; ay += B.y[o + n]; bx += B.X[o + n]; by += B.Y[o + n]; }
    let dx = (bx - ax) / N, dy = (by - ay) / N; bx /= N; by /= N; const L = Math.hypot(dx, dy);
    if (L < 2) { B.k.fill(4, o, o + 2 * N); continue; }
    dx /= L; dy /= L;
    for (let n = 0; n < N; n++) ex = Math.max(ex, Math.abs((B.X[o + n] - bx) * dx + (B.Y[o + n] - by) * dy));
    for (let n = 0; n < 2 * N; n++) B.k[o + n] = 4 + clamp(((B.X[o + n] - bx) * dx + (B.Y[o + n] - by) * dy) / ex, -1, 1) * 3.99;
  }
}
function stepBody(dt) {
  const spin = B.q?.spin && !still(); let busy = !!spin;
  if (spin) { B.t += dt; targets(B.q); B.moving = true; }
  for (let c = 0; c < 3; c++) { const d = B.Gain[c] - B.gain[c]; if (Math.abs(d) < .01 || still()) B.gain[c] = B.Gain[c]; else { B.gain[c] += d * (1 - Math.exp(-dt * 12)); busy = true; } }
  if (!B.moving) return busy;
  if (still()) { B.x.set(B.X); B.y.set(B.Y); B.vx.fill(0); B.vy.fill(0); B.moving = false; return busy; }
  const z = 1 - TUNE.bounce / 100 * (B.q?.calm ?? 1); let live = false;
  for (let c = 0; c < 3; c++) {
    const w = 2 * Math.PI / duration(c), M = [];
    for (let b = 0; b < 9; b++) M.push(springStep(w * (1 + (b - 4) * .11), z, dt));
    for (let n = c * 2 * N; n < (c + 1) * 2 * N; n++) {
      const kb = B.k[n] | 0, kf = B.k[n] - kb, A = M[kb], Z = M[Math.min(8, kb + 1)], m0 = A[0] + (Z[0] - A[0]) * kf, m1 = A[1] + (Z[1] - A[1]) * kf, m2 = A[2] + (Z[2] - A[2]) * kf, m3 = A[3] + (Z[3] - A[3]) * kf;
      let e = B.x[n] - B.X[n], v = B.vx[n], ne = m0 * e + m1 * v, nv = m2 * e + m3 * v;
      if (Math.abs(ne) > .15 || Math.abs(nv) > 4) { B.x[n] = B.X[n] + ne; B.vx[n] = nv; live = true; } else { B.x[n] = B.X[n]; B.vx[n] = 0; }
      e = B.y[n] - B.Y[n]; v = B.vy[n]; ne = m0 * e + m1 * v; nv = m2 * e + m3 * v;
      if (Math.abs(ne) > .15 || Math.abs(nv) > 4) { B.y[n] = B.Y[n] + ne; B.vy[n] = nv; live = true; } else { B.y[n] = B.Y[n]; B.vy[n] = 0; }
    }
  }
  B.moving = live;
  return live || busy;
}
/** Leaving a picture, it starts from the edge nearest to where it is going instead of dragging the whole frame along. */
function gather(a, b) {
  const tx = b.x + (b.w || 0) / 2, ty = b.y + (b.h || 0) / 2, ex = clamp(tx, a.x, a.x + a.w), ey = clamp(ty, a.y, a.y + a.h);
  for (let n = 0; n < BN; n++) { B.x[n] = clamp(B.x[n], ex - 34, ex + 34); B.y[n] = clamp(B.y[n], ey - 12, ey + 12); B.vx[n] = B.vy[n] = 0; }
}
function shift(dx, dy) { for (let n = 0; n < BN; n++) { B.x[n] += dx; B.y[n] += dy; } }
/** The body is the picture: green goes exactly where the picture goes, blue runs a little ahead, red has yet to follow. */
function bind(a, b) {
  const sx = b.w / a.w, sy = b.h / a.h;
  for (let c = 1; c < 3; c++) for (let n = c * 2 * N; n < (c + 1) * 2 * N; n++) {
    const nx = b.x + (B.x[n] - a.x) * sx, ny = b.y + (B.y[n] - a.y) * sy, l = c === 2 ? .8 : 0;
    B.x[n] = nx + (nx - B.x[n]) * l; B.y[n] = ny + (ny - B.y[n]) * l;
  }
  targets(b);
  for (let n = 0; n < BN; n++) { B.x[n] = clamp(B.x[n], B.X[n] - GAP, B.X[n] + GAP); B.y[n] = clamp(B.y[n], B.Y[n] - GAP, B.Y[n] + GAP); }
  B.moving = true;
}

// ---- where attention is ---------------------------------------------------------------------------------------------------------

const WELLS = '#page:not([hidden]), #trail:not([hidden]), .panel:not([hidden]), .band, #picks:not([hidden]), .viewer:not([hidden]) :is(.dock, .inspector, .vnote), .compare:not([hidden]), dialog[open], .menu, .toast';
const DEPTH = ['#page', '#trail', '.panel, .band', '#picks', '.dock, .inspector, .vnote', '.compare', 'dialog', '.toast', '.menu'];
function wells() {
  const out = [];
  for (const el of document.querySelectorAll(WELLS)) if (el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
    const r = el.getBoundingClientRect();
    if (r.width && r.bottom > 0 && r.top < innerHeight) out.push({ el, r, z: DEPTH.findIndex(s => el.matches(s)) });
  }
  return out.sort((a, b) => a.z - b.z);
}
/** Light under the wall stops where a surface begins. */
function clip(q, list) {
  let { x, y } = q, r = x + q.w, b = y + q.h;
  for (const { r: s, z } of list) {
    if (z !== 1 && z !== 2 && z !== 4) continue;
    if (s.left > innerWidth / 2 && s.height > innerHeight / 2) r = Math.min(r, s.left); else if (s.top > innerHeight / 3) b = Math.min(b, s.top); else if (s.bottom < innerHeight / 2) y = Math.max(y, s.bottom);
  }
  x = Math.max(x, -40); y = Math.max(y, -40); r = Math.min(r, innerWidth + 40); b = Math.min(b, innerHeight + 40);
  return { ...q, x, y, w: Math.max(1, r - x), h: Math.max(1, b - y) };
}
const px = (v) => Math.round(v * devicePixelRatio) / devicePixelRatio;
function resolve(t, list) {
  if (t.rect) { const q = t.rect(); return q && (t.wall ? clip(q, list) : q); }
  if (!t.el?.isConnected) return null;
  const r = t.el.getBoundingClientRect();
  if (!r.width && !r.height) return null;
  if (t.s === 'ring') return { s: 'ring', x: r.left + r.width / 2, y: r.top + r.height / 2, r: r.width / 2, spin: t.spin, o: t.o };
  const [a, b] = t.pad || [0, 0], x = px(r.left - a), y = px(r.top - b), q = { s: t.s || 'block', x, y, w: px(r.right + a) - x, h: px(r.bottom + b) - y, b: t.b };
  return t.wall ? clip(q, list) : q;
}
const same = (a, b) => a.el === b.el && a.key === b.key && (a.s || 'block') === (b.s || 'block') && a.spin === b.spin;

const isArt = (t) => !!t && (t.bound || t.key === 'tile');
const waves = [], splits = new Set();
export const light = {
  on: false, frames: 0, target: null, rest: () => null, tiles: () => [], low: () => false,
  flying: 0, drift: 0, work: 0, Work: 0, until: 0, raf: 0,
  /** Send the body somewhere. The same place again is not a journey. Nothing means: wherever it rests. */
  aim(t) {
    t ||= this.rest();
    if (!t) return;
    if (!this.target || !same(this.target, t)) this.fresh = true;
    this.target = t; B.Gain = t.gain || [1, 1, 1]; this.moved?.(t); this.wake();
  },
  release(ms = 70) { clearTimeout(this.letgo); this.letgo = setTimeout(() => this.aim(null), ms); },
  hold() { clearTimeout(this.letgo); },
  press(x, y) { if (this.target && !still()) { this.target.p = true; this.fresh = true; } this.wave(x, y); this.wake(); },
  lift() { if (this.target?.p) { this.target.p = false; this.fresh = true; this.wake(); } },
  /** A disturbance that travels through the wall. The pictures are the lattice, so it is seen between them. */
  wave(x, y, amp = 1) { if (still() || this.low() || !this.on) return; waves.push({ x, y, t: 0, amp }); if (waves.length > 4) waves.shift(); this.wake(); },
  think(on) { this.Work = on && !still() && !this.low() ? 1 : 0; this.wake(); },
  scrolled(dy) { if (!still() && !this.low()) this.drift = clamp(this.drift + dy * .22, -GAP, GAP); this.wake(); },
  fly(ms = 900) { if (!this.low() && !still()) this.flying = performance.now() + ms; this.wake(); },
  wake(ms = 0) { this.until = Math.max(this.until, performance.now() + ms); if (!this.raf && this.on) this.raf = requestAnimationFrame(frame); },
};

let last = 0, field = 0, entered = false;
function frame(now) {
  light.raf = 0; light.frames++;
  const dt = clamp((now - last) / 1000, .001, .05); last = now;
  const list = wells(); let busy = now < light.until, q = light.target && resolve(light.target, list);
  if (!q) { const r = light.rest(); q = r && resolve(r, list); if (q) { light.target = r; B.Gain = r.gain || [1, 1, 1]; light.fresh = true; } }
  if (q) {
    const o = B.q; q.p = light.target.p; q.calm = light.target.calm; B.q = q;
    const moved = o && (o.x !== q.x || o.y !== q.y || o.w !== q.w || o.h !== q.h || o.r !== q.r);
    if (!entered) {                                                                 // the three lights come from three sides and find each other
      depart(q); entered = true;
      for (let n = 0; n < BN; n++) { const c = n / (2 * N) | 0, a = c * 2.094 - 1.57; B.x[n] = B.X[n] + Math.cos(a) * 160; B.y[n] = B.Y[n] + Math.sin(a) * 160; }
    } else if (light.fresh || !o || o.s !== q.s) { if (light.art && !isArt(light.target) && o) gather(o, q); depart(q); }
    else if (moved && light.target.bound) bind(o, q);
    else if (moved) { if (o.w === q.w && o.h === q.h && o.r === q.r) { shift(q.x - o.x, q.y - o.y); targets(q); B.moving = true; } else depart(q); }
  }
  light.fresh = false; light.art = isArt(light.target);
  if (stepBody(dt)) busy = true;
  light.drift *= Math.exp(-dt * 9); if (Math.abs(light.drift) < .4) light.drift = 0; else busy = true;
  const dw = light.Work - light.work; if (Math.abs(dw) < .01) light.work = light.Work; else light.work += dw * (1 - Math.exp(-dt * 6));
  if (light.work > 0) { field += dt; busy = true; }
  for (const w of waves) w.t += dt;
  while (waves.length && waves[0].t > 1.1) waves.shift();
  if (waves.length || now < light.flying) busy = true;
  for (const s of splits) s(now);
  if (splits.size) busy = true;
  if (gl && !gl.isContextLost()) draw(list, now);
  if (busy) light.raf ||= requestAnimationFrame(frame);
}

// ---- drawing ------------------------------------------------------------------------------------------------------------------------

const under = document.createElement('canvas'), over = document.createElement('canvas');
under.id = 'light'; over.id = 'ink'; for (const c of [under, over]) c.setAttribute('aria-hidden', 'true');
const MAX = 1800;
let gl = null, ink = null, P = {}, buf, qbuf, vaoBody, vaoQuad, vaoFull, fbo, tex, W = 0, H = 0, D = 1, box = null, shown = false;
const verts = new Float32Array(3 * 3 * (N + 1) * 2 * 3), quads = new Float32Array(5 * MAX), nx = new Float32Array(N), ny = new Float32Array(N);

const V_BODY = `#version 300 es
layout(location=0) in vec3 a; uniform vec2 view; out float cov;
void main(){ cov=a.z; gl_Position=vec4(a.x/view.x*2.-1.,1.-a.y/view.y*2.,0,1); }`;
const F_BODY = `#version 300 es
precision mediump float; in float cov; uniform vec3 ch; out vec4 o; void main(){ o=vec4(ch*cov,1); }`;
const V_QUAD = `#version 300 es
layout(location=0) in vec4 r; layout(location=1) in float c; uniform vec2 view; flat out vec3 ch;
void main(){ vec2 u=vec2(gl_VertexID&1,gl_VertexID>>1), p=r.xy+u*r.zw; ch=c<0.?vec3(0):vec3(c==0.,c==1.,c==2.); gl_Position=vec4(p.x/view.x*2.-1.,1.-p.y/view.y*2.,0,1); }`;
const F_QUAD = `#version 300 es
precision mediump float; flat in vec3 ch; out vec4 o; void main(){ o=vec4(ch,1); }`;
const V_FULL = `#version 300 es
void main(){ vec2 u=vec2(gl_VertexID&1,gl_VertexID>>1); gl_Position=vec4(u*4.-1.,0,1); }`;
// a still, ordered lattice with light passing through it; and the ring of a disturbance
const F_FIELD = `#version 300 es
precision highp float; uniform vec2 px; uniform float t, work, dpr; uniform vec4 w[4]; out vec4 o;
float h(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
void main(){
  vec2 p=vec2(gl_FragCoord.x,px.y-gl_FragCoord.y)/dpr; vec3 c=vec3(0);
  if(work>0.){ const float s=7.; vec2 g=(floor(p/s)+.5)*s; float d=length(p-g);
    for(int i=0;i<3;i++){ float T=t+(float(i)-1.)*.16; vec2 q=g/230.; float v=n(q+vec2(T*.55,-T*.8))*.62+n(q*2.3-vec2(T*.9,T*.3))*.38; v=smoothstep(.36,.74,v);
      float r=s*.7*v*work; c[i]=smoothstep(r+.6,r-.6,d)*step(.05,v); } }
  for(int k=0;k<4;k++) if(w[k].w>0.) for(int i=0;i<3;i++){ float T=w[k].z+(float(i)-1.)*.022, d=distance(p,w[k].xy)-T*1700.; float a=exp(-d*d/(d>0.?700.:5200.))*w[k].w*exp(-T*3.2)*step(0.,T); c[i]=max(c[i],a); }
  o=vec4(c,1); }`;
const F_SHOW = `#version 300 es
precision highp float; uniform sampler2D s; uniform mat3 L; out vec4 o;
void main(){ vec3 c=clamp(L*texelFetch(s,ivec2(gl_FragCoord.xy),0).rgb,0.,1.); o=vec4(mix(12.92*c,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c)),1); }`;

export function program(gl, v, f) {
  const p = gl.createProgram(), u = {};
  for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x); }
  gl.linkProgram(p);
  for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0; i < n; i++) { const a = gl.getActiveUniform(p, i).name; u[a.replace('[0]', '')] = gl.getUniformLocation(p, a); }
  return { p, u };
}
function attrib(i, n, stride, at, div) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride, at); if (div) gl.vertexAttribDivisor(i, 1); }
function setup() {
  P = { body: program(gl, V_BODY, F_BODY), quad: program(gl, V_QUAD, F_QUAD), field: program(gl, V_FULL, F_FIELD), show: program(gl, V_FULL, F_SHOW) };
  vaoFull = gl.createVertexArray();
  gl.bindVertexArray(vaoBody = gl.createVertexArray()); gl.bindBuffer(gl.ARRAY_BUFFER, buf = gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, verts.byteLength, gl.DYNAMIC_DRAW); attrib(0, 3, 0, 0);
  gl.bindVertexArray(vaoQuad = gl.createVertexArray()); gl.bindBuffer(gl.ARRAY_BUFFER, qbuf = gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, quads.byteLength, gl.DYNAMIC_DRAW); attrib(0, 4, 20, 0, 1); attrib(1, 1, 20, 16, 1);
  tex = gl.createTexture(); fbo = gl.createFramebuffer(); W = 0;
}
function size() {
  D = Math.min(2, devicePixelRatio); const w = Math.round(innerWidth * D), h = Math.round(innerHeight * D);
  if (w === W && h === H || !w || !h) return;
  W = under.width = w; H = under.height = h; pane.r = pane.x;
  gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
}
/** The body, its outside edge and its inside edge. At rest a block lands on whole pixels and needs no softening. */
function mesh() {
  let p = 0, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; const x = B.x, y = B.y, f = B.moving || B.q.s === 'ring' ? 1 / D : 0;
  const v = (a, b, c) => { verts[p++] = a; verts[p++] = b; verts[p++] = c; };
  for (let c = 0; c < 3; c++) {
    const a = c * 2 * N, b = a + N;
    for (let n = 0; n < N; n++) {
      const q = a + (n + N - 1) % N, r = a + (n + 1) % N, dx = x[r] - x[q], dy = y[r] - y[q], l = Math.hypot(dx, dy) || 1; nx[n] = dy / l * f; ny[n] = -dx / l * f;
      x0 = Math.min(x0, x[a + n]); x1 = Math.max(x1, x[a + n]); y0 = Math.min(y0, y[a + n]); y1 = Math.max(y1, y[a + n]);
    }
    for (let m = 0; m <= N; m++) { const n = m % N; v(x[a + n], y[a + n], 1); v(x[b + n], y[b + n], 1); }
    for (let m = 0; m <= N; m++) { const n = m % N; v(x[a + n], y[a + n], 1); v(x[a + n] + nx[n], y[a + n] + ny[n], 0); }
    for (let m = 0; m <= N; m++) { const n = m % N; v(x[b + n], y[b + n], 1); v(x[b + n] - nx[n], y[b + n] - ny[n], 0); }
  }
  box = { x: x0 - 2, y: y0 - 2, r: x1 + 2, b: y1 + 2 };
}
function draw(list, now) {
  size();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
  if (light.work > 0 || waves.length) {
    const { p, u } = P.field, w = new Float32Array(16); waves.forEach((a, i) => w.set([a.x, a.y, a.t, a.amp], i * 4));
    gl.useProgram(p); gl.bindVertexArray(vaoFull); gl.uniform2f(u.px, W, H); gl.uniform1f(u.t, field); gl.uniform1f(u.work, light.work); gl.uniform1f(u.dpr, D); gl.uniform4fv(u.w, w); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  // each picture's red and blue copies, seen only where they stick out from under it
  let n = 0; const put = (x, y, w, h, c) => { if (n < MAX) { const o = n++ * 5; quads[o] = x; quads[o + 1] = y; quads[o + 2] = w; quads[o + 3] = h; quads[o + 4] = c; } };
  const flying = now < light.flying, d = light.drift;
  if (flying) for (const t of light.tiles(true, now)) { put(...t.r, 0); put(...t.b, 2); }
  else if (d) for (const t of light.tiles(false)) { put(t.x, t.y + d, t.w, t.h, 0); put(t.x, t.y - d, t.w, t.h, 2); }
  const m = n;
  for (const { r } of list) put(r.left, r.top, r.width, r.height, -1);
  if (n) {
    gl.useProgram(P.quad.p); gl.bindVertexArray(vaoQuad); gl.uniform2f(P.quad.u.view, innerWidth, innerHeight); gl.bindBuffer(gl.ARRAY_BUFFER, qbuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, quads, 0, n * 5);
    if (m) { gl.blendEquation(gl.MAX); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, m); gl.blendEquation(gl.FUNC_ADD); }
    if (n > m) { gl.disable(gl.BLEND); attrib(0, 4, 20, m * 20); attrib(1, 1, 20, m * 20 + 16); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n - m); attrib(0, 4, 20, 0); attrib(1, 1, 20, 16); gl.enable(gl.BLEND); }
  }
  if (B.q) {
    mesh(); gl.useProgram(P.body.p); gl.bindVertexArray(vaoBody); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, verts); gl.uniform2f(P.body.u.view, innerWidth, innerHeight);
    for (let c = 0; c < 3; c++) { gl.uniform3f(P.body.u.ch, c === 0 ? B.gain[0] : 0, c === 1 ? B.gain[1] : 0, c === 2 ? B.gain[2] : 0); for (let k = 0; k < 3; k++) gl.drawArrays(gl.TRIANGLE_STRIP, (c * 3 + k) * (N + 1) * 2, (N + 1) * 2); }
  }
  gl.disable(gl.BLEND); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.useProgram(P.show.p); gl.bindVertexArray(vaoFull); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniformMatrix3fv(P.show.u.L, false, LIGHTS); gl.drawArrays(gl.TRIANGLES, 0, 3);
  reflect(list);
}
/** The copy that lies over surfaces: only where the body actually is, and never over a picture. Its canvas is no larger than the body
 *  needs, in blocks of 128 pixels, because a second full window would cost graphics memory for a ring of 26. */
const pane = { x: 0, y: 0, r: 0, b: 0 }, BLOCK = 128;
function reflect(list) {
  const touch = (r) => box.x < r.right && box.r > r.left && box.y < r.bottom && box.b > r.top, hit = [], u = { x: 1e9, y: 1e9, r: 0, b: 0 };
  if (B.q) for (const { el, r, z } of list) {
    if (!touch(r) || (isArt(light.target) && el.classList.contains('toast')) || (light.target?.bound && z < 4)) continue;      // a message lies over the picture, so the picture's body stays behind it; the wall's own surfaces lie under an open picture
    const x = Math.max(0, Math.floor(Math.max(box.x, r.left) * D)), y = Math.max(0, Math.floor(Math.max(box.y, r.top) * D)), R = Math.min(W, Math.ceil(Math.min(box.r, r.right) * D)), b = Math.min(H, Math.ceil(Math.min(box.b, r.bottom) * D));
    if (R > x && b > y) { hit.push([el, x, y, R - x, b - y]); u.x = Math.min(u.x, x); u.y = Math.min(u.y, y); u.r = Math.max(u.r, R); u.b = Math.max(u.b, b); }
  }
  if (shown !== hit.length > 0) { shown = hit.length > 0; over.style.display = shown ? '' : 'none'; }
  if (!shown) return;
  const area = (p) => (p.r - p.x) * (p.b - p.y), n = { x: Math.floor(u.x / BLOCK) * BLOCK, y: Math.floor(u.y / BLOCK) * BLOCK, r: Math.ceil(u.r / BLOCK) * BLOCK, b: Math.ceil(u.b / BLOCK) * BLOCK };
  if (u.x < pane.x || u.y < pane.y || u.r > pane.r || u.b > pane.b || (!B.moving && area(pane) > area(n))) {
    Object.assign(pane, n); over.width = n.r - n.x; over.height = n.b - n.y;
    Object.assign(over.style, { left: n.x / D + 'px', top: n.y / D + 'px', width: over.width / D + 'px', height: over.height / D + 'px' });
  } else ink.clearRect(0, 0, over.width, over.height);
  for (const [el, x, y, w, h] of hit) {
    ink.clearRect(x - pane.x, y - pane.y, w, h); ink.drawImage(under, x, y, w, h, x - pane.x, y - pane.y, w, h);
    if (!el.classList.contains('compare')) for (const i of el.querySelectorAll('img')) { const a = i.getBoundingClientRect(); if (a.width && touch(a)) ink.clearRect(a.left * D - pane.x, a.top * D - pane.y, a.width * D, a.height * D); }
  }
}

// ---- words and rooms ------------------------------------------------------------------------------------------------------------------

const el = (n, a) => { const e = document.createElementNS('http://www.w3.org/2000/svg', n); for (const k in a) e.setAttribute(k, a[k]); return e; };
const defs = el('svg', { width: 0, height: 0, 'aria-hidden': 'true' }); let serial = 0;
/** Real, selectable words arriving as three lights: blue first, then green, red last. The filter is gone once they agree. */
export function three(node, { dx = 26, dy = 0, delay = 0 } = {}) {
  if (!node || still() || !light.on) return;
  const id = 'l' + ++serial, f = el('filter', { id, x: '-5%', y: '-20%', width: '110%', height: '140%' }), off = [], mat = [];
  for (let c = 0; c < 3; c++) f.append(mat[c] = el('feColorMatrix', { in: 'SourceGraphic', type: 'matrix', result: 'm' + c }), off[c] = el('feOffset', { in: 'm' + c, result: 'o' + c }));
  f.append(el('feComposite', { in: 'o0', in2: 'o1', operator: 'arithmetic', k2: 1, k3: 1, result: 's' }), el('feComposite', { in: 's', in2: 'o2', operator: 'arithmetic', k2: 1, k3: 1 }));
  defs.append(f); node.style.filter = `url(#${id})`;
  const t0 = performance.now() + delay, z = .73;                                     // words bounce half as much as the body
  const step = (now) => {
    const t = (now - t0) / 1000;
    for (let c = 0; c < 3; c++) {
      const u = Math.max(0, t - [.16, .07, 0][c]), w = 2 * Math.PI / duration(c), wd = w * Math.sqrt(1 - z * z), e = Math.exp(-z * w * u) * (Math.cos(wd * u) + z * w / wd * Math.sin(wd * u)), a = 1 - Math.exp(-u * [9, 16, 30][c]);
      const [r, g, b] = LIGHTS.slice(c * 3, c * 3 + 3).map(v => (v * a).toFixed(4));
      off[c].setAttribute('dx', (dx * e).toFixed(2)); off[c].setAttribute('dy', (dy * e).toFixed(2));
      mat[c].setAttribute('values', `${r} 0 0 0 0 0 ${g} 0 0 0 0 0 ${b} 0 0 0 0 0 ${a > .004 ? 1 : 0} 0`);
    }
    if (t > .95 || !node.isConnected) { splits.delete(step); f.remove(); if (node.style.filter.includes(id)) node.style.filter = ''; }
  };
  splits.add(step); step(performance.now()); light.wake();
}
/** The room opens like an iris. What arrives is blue before it is whole; what returns is red. */
export function reveal(x, y, { from = 0, ms = 620, back = false } = {}) {
  if (still() || light.low() || !light.on) return;
  document.querySelector('.opening')?.remove();
  const o = document.createElement('div'), far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) * 1.35, end = () => o.remove();
  o.className = 'opening' + (back ? ' back' : ''); o.style.setProperty('--x', x + 'px'); o.style.setProperty('--y', y + 'px');
  document.body.append(o);
  o.animate([{ '--r': from + 'px' }, { '--r': far + 'px' }], { duration: ms, easing: 'cubic-bezier(.4,.05,.6,1)', fill: 'both' }).finished.then(end, end);
}

/** The body as the caret and the selection of a text field. */
const pen = document.createElement('canvas').getContext('2d');
export function caret(i) {
  return { el: i, key: `${i.value}/${i.selectionStart}/${i.selectionEnd}`, rect() {
    if (document.activeElement !== i) return null;
    const cs = getComputedStyle(i), r = i.getBoundingClientRect(), fs = parseFloat(cs.fontSize), v = i.value;
    if (!r.width) return null;
    pen.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; pen.letterSpacing = cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing;
    const a = i.selectionStart ?? v.length, b = i.selectionEnd ?? a, at = (n) => pen.measureText(v.slice(0, n)).width, x = clamp(r.left + parseFloat(cs.paddingLeft) - i.scrollLeft + at(a), r.left - 2, r.right);
    const wide = b > a ? at(b) - at(a) : a < v.length ? at(a + 1) - at(a) : fs * .46, h = Math.min(r.height, fs * 1.36);
    return { s: 'block', x: px(x), y: px(r.top + (r.height - h) / 2), w: Math.max(3, Math.min(wide, r.right + 6 - x)), h };
  } };
}
export const isText = (e) => e?.tagName === 'INPUT' && e.type === 'text';

/** What a pointer or a focused key is on, as a place for the body. Pictures get a frame around them; words are covered and turn black. */
export function place(e) {
  const t = e?.closest?.('button, summary, label.switch, input[type=range], a[href]:not(.tile)');
  if (!t || t.disabled) return null;
  if (t.type === 'range') return { el: t, key: 'range', rect() { const r = t.getBoundingClientRect(), u = (t.value - t.min) / (t.max - t.min || 1); return r.width ? { s: 'block', x: r.left + u * (r.width - 10), y: r.top + r.height / 2 - 10, w: 10, h: 20 } : null; } };
  const art = t.querySelector('.mosaic') || t.querySelector('img');
  if (art) return { el: t.classList.contains('crumb') ? t : art, s: 'frame', b: 3, pad: [3, 3], wall: !!t.closest('#page') };
  if (t.matches('.swatches button')) return { el: t, s: 'frame', b: 3, pad: [3, 3] };
  return { el: t, pad: parseFloat(getComputedStyle(t).fontSize) > 30 ? [14, 0] : [7, 3] };
}

export function begin() {
  if (gl) return;
  document.body.prepend(under); document.body.append(over, defs); over.style.display = 'none';
  try {
    gl = under.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false }); ink = over.getContext('2d');
    if (!gl) throw new Error('WebGL 2 is not available');
    setup(); light.on = true; root.classList.add('lit');
  } catch (e) { console.warn('IRIS continues without its light layer.', e); gl = null; return; }
  under.addEventListener('webglcontextlost', (e) => { e.preventDefault(); light.on = false; root.classList.remove('lit'); });
  under.addEventListener('webglcontextrestored', () => { setup(); light.on = true; root.classList.add('lit'); light.wake(); });
  addEventListener('resize', () => light.wake(120));
  for (const n of ['transitionrun', 'animationstart']) document.addEventListener(n, (e) => { if (!e.target.closest?.('.sheet, .stage')) light.wake(450); });
  let at = null;
  addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    if (e.target.closest?.('.tile')) { at = null; light.hold(); return; }          // the wall decides for itself
    const p = place(e.target);
    if (p) { light.hold(); if (p.el !== at || light.target?.el !== at) { at = p.el; light.aim(p); } } else if (at) { at = null; light.release(); }
  }, { passive: true });
  document.addEventListener('pointerleave', () => { at = null; light.release(); });
  addEventListener('pointerdown', (e) => light.press(e.clientX, e.clientY), { passive: true, capture: true });
  for (const n of ['pointerup', 'pointercancel']) addEventListener(n, () => light.lift(), { passive: true, capture: true });
  const write = () => { const a = document.activeElement; if (isText(a)) { at = null; light.hold(); light.aim(caret(a)); } };
  document.addEventListener('selectionchange', write);
  addEventListener('input', (e) => { if (e.target.type === 'range') light.wake(60); else write(); });
  document.addEventListener('focusin', (e) => { if (isText(e.target)) return write(); if (e.target.matches(':focus-visible') && !e.target.closest('.tile')) { const p = place(e.target); if (p) { light.hold(); light.aim(p); } } });
  document.addEventListener('focusout', (e) => { if (isText(e.target)) light.release(); });
  addEventListener('scroll', () => light.wake(), { passive: true });
  light.aim(null);
}
