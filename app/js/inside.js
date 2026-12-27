// INSIDE. The whole is made of its parts: an open picture resolves into the pictures that are actually nearest to it in your library,
// each placed where its own average colour belongs. Go close to one and it is itself again, in its true colours; choose it and it is the whole.
// Adapted from the recursive gallery of the MOIRAI reference. It has its own canvas, which exists only while you are inside.
import { h, api, thumb, clamp, still, toast } from './util.js';
import { program, duration, light } from './light.js';

const CELLS = 2700, SLOTS = 224, T = 192, LEVELS = Math.floor(Math.log2(T)) + 1;
const VS = `#version 300 es
void main(){ vec2 u=vec2(gl_VertexID&1,gl_VertexID>>1); gl_Position=vec4(u*4.-1.,0,1); }`;
const FS = `#version 300 es
precision highp float; precision highp int; precision highp sampler2DArray; precision highp usampler2D;
uniform sampler2D whole, near; uniform sampler2DArray parts; uniform usampler2D map; uniform vec3 cam[3]; uniform vec2 res; uniform float dpr, a, form, texH, on[${SLOTS}], asp[${SLOTS}]; uniform ivec3 focus; uniform ivec2 hot; uniform vec2 G; out vec4 o;
vec3 look(vec3 c, vec2 px){
  float z=c.z; vec2 cell=vec2(z*a,z), p=c.xy+(px-res*.5)/cell; if(p.x<0.||p.y<0.||p.x>=G.x||p.y>=G.y) return vec3(0);
  ivec2 ij=ivec2(p); vec2 f=fract(p); int s=int(texelFetch(map,ij,0).r);
  vec3 full=textureLod(whole,p/G,max(0.,log2(texH/(G.y*z*dpr)))).rgb, par=textureLod(whole,(vec2(ij)+.5)/G,log2(texH/G.y)).rgb;
  float r=asp[s]/a, w=smoothstep(120.,280.,z); vec2 cover=r>1.?vec2(1./r,1.):vec2(1.,r), contain=r>1.?vec2(1.,r):vec2(1./r,1.), u=(f-.5)*mix(cover,contain,w)+.5;
  bool mine=ij==focus.xy; float q=max(abs(u.x-.5),abs(u.y-.5));
  vec3 im=mine&&focus.z==1?textureLod(near,u,max(0.,log2(float(textureSize(near,0).y)/(z*dpr)))).rgb:textureLod(parts,vec3(u,float(s)),max(0.,log2(${T}./(z*dpr)))).rgb;
  float k=max(smoothstep(34.,96.,z),ij==hot?1.:0.), L=dot(par,vec3(.3,.55,.15)), l=dot(im,vec3(.3,.55,.15));
  float mid=dot(textureLod(parts,vec3(.5,.5,float(s)),${LEVELS - 1}.).rgb,vec3(.3,.55,.15));
  vec3 col=mix(clamp(par*(1.22+(l-mid)*1.3),0.,1.),im,k);
  float size=mix(clamp(.5+.66*sqrt(L),0.,1.),mix(.95,1.,w),k)*on[s]; vec2 e=abs(f-.5)*2.; float round_=1.-smoothstep(22.,80.,z)*1.; if(ij==hot) round_=0.;
  float d=mix(max(e.x,e.y),length(e),round_), aa=2./(z*dpr), m=smoothstep(size+aa,size-aa,d); if(q>.5) m=0.;
  float t=clamp(form*1.9-length(p-G*.5)/length(G)*1.7,0.,1.);
  return mix(full,col*m,t);
}
void main(){ vec2 px=vec2(gl_FragCoord.x/dpr,res.y-gl_FragCoord.y/dpr); vec3 c=look(cam[1],px);
  if(distance(cam[0],cam[1])+distance(cam[2],cam[1])>.004){ c.r=look(cam[0],px).r; c.b=look(cam[2],px).b; }
  o=vec4(c,1); }`;

const rgb = (x) => { const n = parseInt((x || '#444').slice(1), 16); return [n >> 16, n >> 8 & 255, n & 255]; };
const load = async (src) => { const i = new Image(); i.src = src; await i.decode(); return i; };

export class Inside {
  constructor(viewer) { this.v = viewer; this.on = false; }

  async enter(id) {
    if (this.on || this.waiting) return;
    this.waiting = true; light.aim({ ...light.target });
    try {
      const v = this.v, m = v.m, r = await api('search', { q: '', mode: 'all', refs: [id], blend: .35, sources: null, sort: 'new', seed: 0, expand: null, wait: 60, least: SLOTS * 3 });
      const ids = r.ids.map((x, i) => ({ id: x, w: r.w[i] || 1, h: r.h[i] || 1, c: r.c[i], v: r.v[x] })).filter(x => x.id !== id && x.c).slice(0, SLOTS);
      if (v.id !== id) return;
      if (r.semantic === 'off') return this.v.on.needsModel('Going inside');
      if (ids.length < 24) return toast('Too few related pictures yet. Going inside needs IRIS to have looked at a few dozen.');
      const whole = await load(thumb(id, 'm', m.v));
      if (v.id !== id) return;
      this.#build(ids, whole, m); this.v.on.know(ids);
      this.on = true; v.door.textContent = 'Come out'; v.root.classList.add('within'); this.wake();
    } catch (e) { console.warn(e); toast('This picture cannot be entered right now.'); this.leave(true); } finally { this.waiting = false; }
  }

  #build(ids, whole, m) {
    const s = m.w / m.h, gx = this.gx = clamp(Math.round(Math.sqrt(CELLS * s)), 12, 140), gy = this.gy = clamp(Math.round(gx / s), 12, 140);
    this.ids = ids; this.a = s * gy / gx;                                             // cells are as good as square, so dots are round
    this.c = h('canvas', { 'aria-label': 'This picture, made of its relatives. Scroll to go closer, click to choose one.', role: 'img' }); this.el = h('div.inside', this.c, this.say = h('p.says', { role: 'status' }));
    this.v.stage.after(this.el);
    const gl = this.gl = this.c.getContext('webgl2', { alpha: false, antialias: false, depth: false });
    this.P = program(gl, VS, FS);
    const tex = (unit, target, wrap) => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(target, t); for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(target, k, gl.CLAMP_TO_EDGE); gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, wrap); gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, wrap === gl.NEAREST ? gl.NEAREST : gl.LINEAR); return t; };
    tex(0, gl.TEXTURE_2D, gl.LINEAR_MIPMAP_LINEAR); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, whole); gl.generateMipmap(gl.TEXTURE_2D);
    tex(1, gl.TEXTURE_2D_ARRAY, gl.LINEAR_MIPMAP_LINEAR); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, LEVELS, gl.RGBA8, T, T, SLOTS);
    tex(2, gl.TEXTURE_2D, gl.NEAREST); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); this.map = this.#place(whole); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8UI, gx, gy, 0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, this.map); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    tex(3, gl.TEXTURE_2D, gl.LINEAR_MIPMAP_LINEAR); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    this.lit = new Float32Array(SLOTS); this.Lit = new Float32Array(SLOTS); this.asp = Float32Array.from({ length: SLOTS }, (_, i) => ids[i] ? ids[i].w / ids[i].h : 1);
    this.texH = whole.naturalHeight; this.form = 0; this.Form = 1; this.focus = [-1, -1, 0]; this.hot = [-1, -1]; this.dirty = false; this.last = 0;
    const p = this.v.spring.v, b = this.v.box, now = this.#fit({ x: p.x, y: p.y, w: b.w * p.s, h: b.h * p.s });         // from where the picture is now, which may be close to it
    this.home = this.#fit(this.v.target()); this.to = [...this.home]; this.cam = [0, 1, 2].map(() => [...now]); this.vel = [0, 1, 2].map(() => [0, 0, 0]);
    this.#hands(); this.#parts(); this.last = performance.now(); this.#frame(this.last);     // drawn before it is shown
  }
  /** Camera that puts the grid exactly on rectangle t: centre in cells, height of a cell in pixels. */
  #fit(t) { const z = t.h / this.gy; return [this.gx / 2 + (innerWidth / 2 - t.x - t.w / 2) / (z * this.a), this.gy / 2 + (innerHeight / 2 - t.y - t.h / 2) / z, z]; }
  /** Each cell takes the relative whose own colour fits it, nearer relatives first, and avoids repeating its neighbours. */
  #place(whole) {
    const gx = this.gx, gy = this.gy, c = h('canvas', { width: gx, height: gy }), g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(whole, 0, 0, gx, gy);
    const px = g.getImageData(0, 0, gx, gy).data, out = new Uint8Array(gx * gy), col = this.ids.map(x => rgb(x.c)), used = new Float32Array(this.ids.length);
    const N = gx * gy, order = Array.from({ length: N }, (_, i) => i).sort((a, b) => (a * 7919 % 10007) - (b * 7919 % 10007));
    const near = new Float32Array(this.ids.length), seen = new Uint8Array(N);
    for (const k of order) {
      const x = k % gx, y = k / gx | 0, r = px[k * 4], gr = px[k * 4 + 1], b = px[k * 4 + 2]; let best = 0, s = Infinity;
      near.fill(0);
      for (let v = Math.max(0, y - 3); v <= Math.min(gy - 1, y + 3); v++) for (let u = Math.max(0, x - 3); u <= Math.min(gx - 1, x + 3); u++) { const q = v * gx + u; if (seen[q]) near[out[q]] += 5200 / ((u - x) ** 2 + (v - y) ** 2); }
      for (let i = 0; i < col.length; i++) {
        const [R, V, U] = col[i], d = .3 * (r - R) ** 2 + .59 * (gr - V) ** 2 + .2 * (b - U) ** 2 + used[i] * 160 + i * 2 + near[i];
        if (d < s) { s = d; best = i; }
      }
      out[k] = best; seen[k] = 1; used[best]++;
    }
    return out;
  }
  async #parts() {
    const gl = this.gl, c = h('canvas', { width: T, height: T }), g = c.getContext('2d'); let i = 0;
    g.imageSmoothingQuality = 'high';
    const lane = async () => { while (i < this.ids.length && this.gl === gl) { const k = i++, x = this.ids[k]; try { const im = await load(thumb(x.id, 's', x.v)); if (this.gl !== gl) return; g.drawImage(im, 0, 0, T, T); gl.activeTexture(gl.TEXTURE1); gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, k, T, T, 1, gl.RGBA, gl.UNSIGNED_BYTE, c); this.Lit[k] = 1; this.dirty = true; this.wake(); } catch { /* its place stays dark */ } } };
    await Promise.all(Array.from({ length: 8 }, lane));
  }

  wake() { if (!this.raf && this.gl) this.raf = requestAnimationFrame((t) => this.#frame(t)); }
  #frame(now) {
    this.raf = 0; const gl = this.gl; if (!gl) return;
    const dt = clamp((now - this.last) / 1000, .001, .05); this.last = now; let busy = false;
    const df = this.Form - this.form, step = still() ? 1 : dt / .75;
    if (df) { this.form = Math.abs(df) <= step ? this.Form : this.form + Math.sign(df) * step; busy = true; }
    if (!this.form && !this.Form) return this.#end();
    for (let i = 0; i < SLOTS; i++) if (this.lit[i] !== this.Lit[i]) { this.lit[i] = Math.min(this.Lit[i], this.lit[i] + dt * 5); busy = true; }
    for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) {                       // critically damped, in log scale for the zoom: nothing overshoots a picture
      const w = 2 * Math.PI / (duration(c) * 1.5), lg = k === 2, X = lg ? Math.log(this.to[2]) : this.to[k], x = (lg ? Math.log(this.cam[c][2]) : this.cam[c][k]) - X, v = this.vel[c][k], e = Math.exp(-w * dt), n = (x + (v + w * x) * dt) * e; this.vel[c][k] = (v - (v + w * x) * w * dt) * e;
      const done = still() || Math.abs(n) * (lg ? 400 : this.to[2]) < .08 && Math.abs(this.vel[c][k]) * (lg ? 60 : this.to[2]) < 1; if (done) this.vel[c][k] = 0; else busy = true;
      this.cam[c][k] = lg ? Math.exp(X + (done ? 0 : n)) : X + (done ? 0 : n);
    }
    const far = Math.min(7, this.cam[1][2] * .045), sc = Math.min(.008, far / (innerWidth / 2));      // never more than a sliver of a cell, however small the cells are
    for (const c of [0, 2]) for (let k = 0; k < 2; k++) { const lim = far / this.cam[1][2]; this.cam[c][k] = clamp(this.cam[c][k], this.cam[1][k] - lim, this.cam[1][k] + lim); }
    for (const c of [0, 2]) this.cam[c][2] = clamp(this.cam[c][2], this.cam[1][2] * (1 - sc), this.cam[1][2] * (1 + sc));
    this.#attend();
    const D = Math.min(2, devicePixelRatio), W = Math.round(innerWidth * D), H = Math.round(innerHeight * D), u = this.P.u;
    if (this.c.width !== W || this.c.height !== H) { this.c.width = W; this.c.height = H; }
    if (this.dirty) { gl.activeTexture(gl.TEXTURE1); gl.generateMipmap(gl.TEXTURE_2D_ARRAY); this.dirty = false; }
    gl.viewport(0, 0, W, H); gl.useProgram(this.P.p);
    gl.uniform1i(u.whole, 0); gl.uniform1i(u.parts, 1); gl.uniform1i(u.map, 2); gl.uniform1i(u.near, 3); gl.uniform3fv(u.cam, this.cam.flat()); gl.uniform2f(u.res, innerWidth, innerHeight); gl.uniform1f(u.dpr, D); gl.uniform1f(u.a, this.a); gl.uniform2f(u.G, this.gx, this.gy); gl.uniform1f(u.form, this.form); gl.uniform1f(u.texH, this.texH); gl.uniform1fv(u.on, this.lit); gl.uniform1fv(u.asp, this.asp); gl.uniform3iv(u.focus, this.focus); gl.uniform2iv(u.hot, this.hot);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (this.chosen && !busy) { const id = this.chosen; this.chosen = null; this.v.turned = performance.now(); return this.v.on.travel(id); }
    if (busy) this.wake();
  }
  /** Close to a cell, its real preview replaces the tiny one. */
  #attend() {
    const [x, y, z] = this.to, i = Math.floor(x), j = Math.floor(y);
    if (z < 90 || i < 0 || j < 0 || i >= this.gx || j >= this.gy || this.focus[0] === i && this.focus[1] === j) return;
    const gl = this.gl, m = this.ids[this.map[j * this.gx + i]]; this.focus = [i, j, 0];
    load(thumb(m.id, 'm', m.v)).then((im) => { if (this.gl !== gl || this.focus[0] !== i || this.focus[1] !== j) return; gl.activeTexture(gl.TEXTURE3); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, im); gl.generateMipmap(gl.TEXTURE_2D); this.focus[2] = 1; this.wake(); }, () => {});
  }

  at(px, py) { const [x, y, z] = this.cam[1], i = Math.floor(x + (px - innerWidth / 2) / (z * this.a)), j = Math.floor(y + (py - innerHeight / 2) / z); return i >= 0 && j >= 0 && i < this.gx && j < this.gy ? [i, j] : null; }
  zoom(f, px = innerWidth / 2, py = innerHeight / 2) {
    const [x, y, z] = this.to, n = clamp(z * f, this.home[2], innerHeight * .9); if (n <= this.home[2] * 1.001) { this.to = [...this.home]; return this.wake(); }
    const u = (px - innerWidth / 2), v = (py - innerHeight / 2); this.to = [clamp(x + u / this.a * (1 / z - 1 / n), 0, this.gx), clamp(y + v * (1 / z - 1 / n), 0, this.gy), n]; this.chosen = null; this.wake();
  }
  pan(dx, dy) { const z = this.to[2]; this.to[0] = clamp(this.to[0] - dx / (z * this.a), 0, this.gx); this.to[1] = clamp(this.to[1] - dy / z, 0, this.gy); this.wake(); }
  choose(cell = this.at(innerWidth / 2, innerHeight / 2)) {
    if (!cell || this.chosen) return;
    const [i, j] = cell, m = this.ids[this.map[j * this.gx + i]], s = m.w / m.h, t = this.v.target(m), z = s > this.a ? t.w / this.a : t.h;
    this.hot = [-1, -1]; this.to = [i + .5 + (innerWidth / 2 - t.x - t.w / 2) / (z * this.a), j + .5 + (innerHeight / 2 - t.y - t.h / 2) / z, z]; this.chosen = m.id; this.wake();
  }
  get isFit() { return Math.abs(this.to[2] - this.home[2]) < .01; }
  back() { if (this.isFit) this.leave(); else { this.chosen = null; this.to = [...this.home]; this.wake(); } }

  #hands() {
    let d = null; const c = this.c;
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(Math.exp(-clamp(e.deltaY, -160, 160) * .0034), e.clientX, e.clientY); }, { passive: false });
    c.addEventListener('pointerdown', (e) => { if (e.button) return; c.setPointerCapture(e.pointerId); d = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY }; });
    c.addEventListener('pointermove', (e) => {
      if (d) { if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return; d.moved = true; this.pan(e.clientX - d.lx, e.clientY - d.ly); d.lx = e.clientX; d.ly = e.clientY; return; }
      const a = this.at(e.clientX, e.clientY) || [-1, -1]; if (a[0] !== this.hot[0] || a[1] !== this.hot[1]) { this.hot = a; this.wake(); }
    });
    c.addEventListener('pointerup', (e) => { const q = d; d = null; if (q && !q.moved) { const a = this.at(e.clientX, e.clientY); if (a) this.choose(a); else this.leave(); } });
    c.addEventListener('pointercancel', () => d = null);
  }
  /** Out again. At once when another picture takes over. */
  leave(now) {
    if (!this.gl) { this.on = false; return; }
    if (now) { const e = this.el; this.el = null; this.#end(); if (e) setTimeout(() => e.remove(), 120); return; }
    this.chosen = null; this.to = [...this.home]; this.Form = 0; this.wake();
  }
  #end() {
    cancelAnimationFrame(this.raf); this.raf = 0; this.on = false; this.v.door.textContent = 'Go inside'; this.v.root.classList.remove('within');
    const gl = this.gl; this.gl = null; this.el?.remove(); this.el = null;
    setTimeout(() => gl?.getExtension('WEBGL_lose_context')?.loseContext(), 160);
    this.v.fit({ jump: true }); this.v.wake();
  }
}
