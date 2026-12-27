// ONE DESCENT. The whole website is one camera. How far you have scrolled is how deep it is; every picture is made of the others, and the one
// at the end of a dive is made of others again. Grown out of web/js/inside.js, the "Go inside" of IRIS.
//
// Everything is seen three times, by three lights that follow the scroll at their own speeds: blue first, green on time, red last.
// Together they are white, so at rest each picture has exactly its own colours. Nothing is drawn unless something moves.
import { clamp, still } from '../app/js/util.js';

const LIGHTS = [.840, .056, .036, .100, .704, .062, .060, .240, .902], SPEED = [.62, .44, .31];      // seconds a light needs to arrive: before, now, next
const VS = `#version 300 es
void main(){ vec2 u=vec2(gl_VertexID&1,gl_VertexID>>1); gl_Position=vec4(u*4.-1.,0,1); }`;
const FS = (T, LV) => `#version 300 es
precision highp float; precision highp int; precision highp sampler2DArray; precision highp usampler2D;
uniform sampler2D whole, near, slots; uniform sampler2DArray parts; uniform usampler2D map;
uniform vec3 cam[3], lamp[3], form, alone, wake, hot; uniform vec4 wave[3], hole[2]; uniform vec2 res, off[3], G, soft; uniform float dpr, a, texH, lit, all; uniform ivec3 focus; uniform int hs; uniform mat3 L; out vec4 o;
float lum(vec3 c){ return dot(c,vec3(.22,.7,.08)); }
vec3 look(int c, vec2 px){
  px+=off[c];
  for(int k=0;k<3;k++) if(wave[k].w>0.){ float t=wave[k].z+(float(c)-1.)*.035; vec2 v=px-wave[k].xy; float l=length(v)+.01, d=l-t*1050.; if(t>0.) px-=v/l*exp(-d*d/(d>0.?900.:5200.))*wave[k].w*22.*exp(-t*2.4); }
  float z=cam[c].z; vec2 cell=vec2(z*a,z), mid=res*.5;
  if(hot.z>z&&hs>=0){                                                                 // the one you point at comes forward, as itself
    float r=texelFetch(slots,ivec2(hs,1),0).r; vec2 s=hot.z*(r>1.?vec2(1.,1./r):vec2(r,1.)), q=(px-((hot.xy-cam[c].xy)*cell+mid))/s;
    if(max(abs(q.x)*s.x,0.)<s.x*.5+3.&&abs(q.y)*s.y<s.y*.5+3.) return max(abs(q.x),abs(q.y))<.5?textureLod(parts,vec3(q+.5,float(hs)),max(0.,log2(${T}./(s.y*dpr)))).rgb:vec3(0);
  }
  vec2 p=cam[c].xy+(px-mid)/cell; if(p.x<0.||p.y<0.||p.x>=G.x||p.y>=G.y) return vec3(0);
  ivec2 ij=ivec2(p); vec2 f=fract(p); int s=int(texelFetch(map,ij,0).r); vec4 on=texelFetch(slots,ivec2(s,0),0);
  vec3 full=form[c]<1.?textureLod(whole,p/G,max(0.,log2(texH/(G.y*z*dpr)))).rgb:vec3(0); if(form[c]<=0.) return full;
  vec3 par=textureLod(whole,(vec2(ij)+.5)/G,log2(texH/G.y)).rgb; float P=lum(par);
  float r=texelFetch(slots,ivec2(s,1),0).r/a, w=smoothstep(120.,280.,z); vec2 cover=r>1.?vec2(1./r,1.):vec2(1.,r), contain=r>1.?vec2(1.,r):vec2(1./r,1.), u=(f-.5)*mix(cover,contain,w)+.5;
  bool mine=ij==focus.xy; float q=max(abs(u.x-.5),abs(u.y-.5)), fine=max(0.,log2(${T}./(z*dpr)));
  vec3 im=mine&&focus.z==1?textureLod(near,u,max(0.,log2(float(textureSize(near,0).y)*(r>1.?r:1.)/(z*dpr)))).rgb:textureLod(parts,vec3(u,float(s)),fine).rgb;
  float k=smoothstep(26.,64.,z)*on.a, m0=lum(textureLod(parts,vec3(.5,.5,float(s)),${LV}.).rgb);
  vec3 tint=mix(par*1.12*clamp(lum(im)/max(m0,.03),.35,2.4),im*clamp(P/max(m0,.03),.3,2.6),.26), col=mix(mix(par*1.15,tint,on.a),im,k);
  vec2 sc=(vec2(ij)+.5-cam[c].xy)*cell+mid; float room=1.;                              // the lattice makes room for words
  for(int h=0;h<2;h++) if(hole[h].z>0.){ vec2 e=abs(sc-hole[h].xy)-hole[h].zw; float d=length(max(e,0.))+min(max(e.x,e.y),0.); room*=1.-soft[h]*(1.-smoothstep(z*.45,z*.45+130.,d)); }
  float any=max(on.r,max(on.g,on.b)), heard=mix(1.,mix(.16+.42*any,1.,on[c]),lit), solid=mix(clamp(.5+.66*pow(P,.23),0.,1.),mix(.93,1.,w),k)*smoothstep(.0006,.005,P+smoothstep(70.,130.,z)*.005);
  float t=clamp(wake[c]*2.1-length((p-G*.5)*vec2(a,1.))/length(G*vec2(a,1.))*2.2,0.,1.);
  float size=solid*room*mix(.4,1.,max(heard,any))*(mine?1.:1.-alone[c])*all*t; col*=mix(.42,1.,heard);
  vec2 e=abs(f-.5)*2.; float d=mix(max(e.x,e.y),length(e),1.-smoothstep(16.,48.,z)*(.3+.7*heard)), aa=2./(z*dpr), m=q>.5?0.:smoothstep(size+aa,size-aa,d);
  if(size<.1) m=0.;
  if(mine&&c==2&&alone[c]<1.&&z>34.){                                                    // what comes next is blue
    vec2 ps=(.5-abs(u-.5))*cell/mix(cover,contain,w), cs=(.5-abs(f-.5))*cell; float n=min(min(ps.x,ps.y),min(cs.x,cs.y)), v=step(0.,n)*step(n,3.)*(1.-alone[c])*smoothstep(34.,60.,z)*room*all*t; col+=v; m=max(m,v);
  }
  return mix(full,col*m,form[c]);
}
float spot(int c, vec2 px){ return mix(1.,smoothstep(lamp[c].z,lamp[c].z*.62,distance(px,lamp[c].xy)),step(1.,lamp[c].z)); }
void main(){
  vec2 px=vec2(gl_FragCoord.x/dpr,res.y-gl_FragCoord.y/dpr); vec3 g=look(1,px), r=g, b=g;
  if(focus.z<9&&(cam[0]!=cam[1]||cam[2]!=cam[1]||off[0]!=off[1]||off[2]!=off[1]||wave[0].w>0.||lit>0.||form.x!=form.z||wake.x!=wake.z||hot.z<0.||alone.x!=alone.z)){ r=look(0,px); b=look(2,px); }
  else if(ivec2(cam[1].xy+(px-res*.5)/vec2(cam[1].z*a,cam[1].z))==focus.xy&&form.z>0.&&alone.z<1.) b=look(2,px);
  vec3 c=vec3(L[0][0],L[0][1],L[0][2])*r*spot(0,px)+vec3(L[1][0],L[1][1],L[1][2])*g*spot(1,px)+vec3(L[2][0],L[2][1],L[2][2])*b*spot(2,px);
  c=clamp(c,0.,1.); o=vec4(mix(12.92*c,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c)),1);
}`;

const ramp = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
const lin = Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2);
const hex = (x) => { const n = parseInt((x || '#444').slice(1), 16); return [n >> 16, n >> 8 & 255, n & 255]; };

export class Descent {
  /** pics: every picture there is, [{ id, w, h, c }]; its place in this list is its layer. rect(k): where picture k rests on the screen. */
  constructor(canvas, pics, rect, { size = 160, rows = 50 } = {}) {
    this.c = canvas; this.pics = pics; this.rect = rect; this.S = size; this.rows = rows; this.worlds = []; this.on = false;
    this.D = 0; this.d = [0, 0, 0]; this.vd = [0, 0, 0]; this.off = [[-260, 150], [0, -300], [260, 150]]; this.wake_ = [0, 0, 0]; this.Off = [0, 0]; this.vo = [[0, 0], [0, 0], [0, 0]]; this.awake = false;
    this.hot = [0, 0, 0]; this.hs = -1; this.hz = 0; this.waves = []; this.all = 1; this.All = 1; this.lit = 0; this.Lit = 0; this.holes = []; this.lamp = null; this.lamps = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; this.vl = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; this.lampOn = 0;
    this.N = pics.length; this.slots = new Float32Array(this.N * 8); this.want = new Float32Array(this.N * 4); pics.forEach((p, i) => { this.slots[(this.N + i) * 4] = p.w / p.h; for (let k = 0; k < 3; k++) this.slots[i * 4 + k] = this.want[i * 4 + k] = 1; });
    this.scale = 1; this.slow = 0; this.frames = 0; this.stale = true; this.rgb = pics.map(p => hex(p.c));
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.on = false; this.lost?.(); });
    canvas.addEventListener('webglcontextrestored', () => { this.#setup(); for (const w of this.worlds) { w.tex = w.mt = null; } this.restored?.(); this.wake(); });
    this.#setup();
  }
  #setup() {
    const gl = this.gl = this.c.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' }); if (!gl) throw new Error('WebGL 2 is not available');
    const lv = Math.floor(Math.log2(this.S)) + 1; this.P = null; this.on = true; this.#compile(gl, FS(this.S, lv - 1));
    this.parts = this.#tex(1, gl.TEXTURE_2D_ARRAY, gl.LINEAR_MIPMAP_LINEAR); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, lv, gl.SRGB8_ALPHA8, this.S, this.S, this.N);
    this.st = this.#tex(4, gl.TEXTURE_2D, gl.NEAREST); this.stale = true;
    this.none = this.#tex(3, gl.TEXTURE_2D, gl.LINEAR); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }
  /** The one large shader takes some machines half a second. It is prepared beside the page, which already works meanwhile. */
  #compile(gl, src) {
    const ext = gl.getExtension('KHR_parallel_shader_compile'), p = gl.createProgram(), sh = [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, src]].map(([t, s]) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); gl.attachShader(p, x); return x; }); gl.linkProgram(p);
    const look = () => {
      if (gl.isContextLost() || this.gl !== gl) return; if (ext && !gl.getProgramParameter(p, ext.COMPLETION_STATUS_KHR)) return setTimeout(look, 16);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.warn(sh.map(x => gl.getShaderInfoLog(x)).join('\n')); this.on = false; return this.lost?.(); }
      const u = {}; for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { const a = gl.getActiveUniform(p, i).name; u[a.replace('[0]', '')] = gl.getUniformLocation(p, a); }
      this.P = { p, u }; this.wake();
    };
    setTimeout(look, 0);
  }
  #tex(unit, target, min) { const gl = this.gl, t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(target, t); for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(target, k, gl.CLAMP_TO_EDGE); gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, min); gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, min === gl.NEAREST ? gl.NEAREST : gl.LINEAR); return t; }

  // ---- worlds: a picture, and the pictures it is made of ------------------------------------------------------------------------------------

  /** World k shows picture `slot`. order: the slots it may be made of, nearest relatives first. next: the slot that lies at its bottom. */
  world(k, slot, { order = null, next = null } = {}) { const p = this.pics[slot], w = { slot, order, next, s: p.w / p.h, img: null, T: null, vt: [0, 0] }; this.#drop(this.worlds[k]); this.worlds[k] = w; this.wake(); return w; }
  /** Its image, at whatever size has arrived. The first one is enough to know what goes where. */
  image(k, img) {
    const w = this.worlds[k]; if (!w) return; const before = w.img; w.img = img; w.iw = img.naturalWidth || img.width; w.ih = img.naturalHeight || img.height; if (w.tex) { this.gl.deleteTexture(w.tex); w.tex = null; }
    if (!w.map) this.#place(w); else if (!before) this.#place(w);
    this.wake();
  }
  has(k) { return !!this.worlds[k]?.img; }
  #drop(w) { if (!w) return; for (const t of [w.tex, w.mt]) if (t) this.gl.deleteTexture(t); }
  #ready(w) {
    const gl = this.gl;
    if (!w.tex) { w.tex = this.#tex(0, gl.TEXTURE_2D, gl.LINEAR_MIPMAP_LINEAR); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, w.img); gl.generateMipmap(gl.TEXTURE_2D); }
    if (!w.mt && w.map) { w.mt = this.#tex(2, gl.TEXTURE_2D, gl.NEAREST); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16UI, w.gx, w.gy, 0, gl.RED_INTEGER, gl.UNSIGNED_SHORT, w.map); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); }
  }
  /** Each cell takes the picture whose own colour fits it, nearer relatives first, and avoids repeating its neighbours. */
  #place(w) {
    const n = this.rows * this.rows, gx = w.gx = clamp(Math.round(Math.sqrt(n * w.s)), 14, 120), gy = w.gy = clamp(Math.round(gx / w.s), 14, 120), c = document.createElement('canvas'); w.a = w.s * gy / gx; c.width = gx; c.height = gy;
    const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(w.img, 0, 0, gx, gy);
    const px = g.getImageData(0, 0, gx, gy).data, N = gx * gy, out = w.map = new Uint16Array(N), ord = (w.order || this.pics.map((_, i) => i)).filter(i => i !== w.slot), M = ord.length, R = new Float32Array(M), V = new Float32Array(M), U = new Float32Array(M), used = new Float32Array(M), near = new Float32Array(M), seen = new Int16Array(N).fill(-1);
    ord.forEach((s, i) => { [R[i], V[i], U[i]] = this.rgb[s]; if (w.order) used[i] = i * 3; });
    const step = 7919 % N, turn = gcd(step, N) === 1 ? step : 1;
    for (let q = 0, k = N >> 1; q < N; q++, k = (k + turn) % N) {
      const x = k % gx, y = k / gx | 0, r = px[k * 4], gr = px[k * 4 + 1], b = px[k * 4 + 2]; let best = 0, s = Infinity; near.fill(0);
      for (let v = Math.max(0, y - 3); v <= Math.min(gy - 1, y + 3); v++) for (let u = Math.max(0, x - 3); u <= Math.min(gx - 1, x + 3); u++) { const e = seen[v * gx + u]; if (e >= 0) near[e] += 5200 / ((u - x) ** 2 + (v - y) ** 2); }
      for (let i = 0; i < M; i++) { const d = .3 * (r - R[i]) ** 2 + .59 * (gr - V[i]) ** 2 + .2 * (b - U[i]) ** 2 + used[i] + near[i]; if (d < s) { s = d; best = i; } }
      out[k] = ord[best]; seen[k] = best; used[best] += 160;
    }
    w.lum = (i, j) => { const k = (j * gx + i) * 4; return px[k] + px[k + 1] * 2 + px[k + 2]; };
    if (w.next != null) this.aim(this.worlds.indexOf(w), w.next, true); if (w.mt) { this.gl.deleteTexture(w.mt); w.mt = null; }
  }
  /** The picture at the bottom of world k. It gets the fitting place nearest to where you look, or `cell` if you chose that one. */
  aim(k, slot, jump = false, cell = null) {
    const w = this.worlds[k]; if (!w) return; w.next = slot; if (!w.map) return;
    if (!cell) {
      const [cx, cy] = this.level === k && this.now ? this.now : [w.gx / 2, w.gy / 2]; let best = 1e9, c = hex(this.pics[slot].c), L = c[0] + c[1] * 2 + c[2];
      for (let j = 1; j < w.gy - 1; j++) for (let i = 1; i < w.gx - 1; i++) { const d = Math.hypot(i + .5 - cx, j + .5 - cy) * 26 + (w.map[j * w.gx + i] === slot ? 0 : 200 + Math.abs(w.lum(i, j) - L)) + (w.lum(i, j) < 24 ? 900 : 0); if (d < best) { best = d; cell = [i, j]; } }
      if (w.map[cell[1] * w.gx + cell[0]] !== slot) { w.map[cell[1] * w.gx + cell[0]] = slot; if (w.mt) { this.gl.deleteTexture(w.mt); w.mt = null; } }
    }
    w.cell = cell; if (!w.T || jump || still()) { w.T = [cell[0] + .5, cell[1] + .5]; w.vt = [0, 0]; } this.wake();
  }

  // ---- parts ------------------------------------------------------------------------------------------------------------------------------------

  /** A sheet of small copies, `cols` in a row, of the pictures from `at` on. A few in each frame, so nothing stutters. */
  async sheet(img, cols, px, at, n) {
    const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true }), S = c.width = c.height = this.S; g.imageSmoothingQuality = 'high';
    for (let i = 0; i < n; i++) {
      if (i % 14 === 13) await new Promise(requestAnimationFrame);
      const gl = this.gl; if (!this.on) return; g.drawImage(img, i % cols * px, (i / cols | 0) * px, px, px, 0, 0, S, S);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.parts); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, at + i, S, S, 1, gl.RGBA, gl.UNSIGNED_BYTE, c); this.want[(at + i) * 4 + 3] = 1;
    }
    this.dirty = true; this.wake();
  }

  // ---- the camera ---------------------------------------------------------------------------------------------------------------------------------

  /** Camera that puts world w exactly on rectangle t: centre in cells, height of a cell in pixels. */
  #fit(w, t) { const z = t.h / w.gy; return [w.gx / 2 + (innerWidth / 2 - t.x - t.w / 2) / (z * w.a), w.gy / 2 + (innerHeight / 2 - t.y - t.h / 2) / z, z]; }
  #path(k, t, off = [0, 0]) {
    const w = this.worlds[k], A = this.#fit(w, this.rect(k)); if (w.next == null || !w.T || !this.worlds[k + 1] || t <= 0) return A;
    const n = this.pics[w.next], r = n.w / n.h, R = this.rect(k + 1), z = r > w.a ? R.w / w.a : R.h, B = [w.T[0] + (innerWidth / 2 - R.x - R.w / 2) / (z * w.a), w.T[1] + (innerHeight / 2 - R.y - R.h / 2) / z, z];
    const s = t * .55 + ramp(0, 1, t) * .45, Z = A[2] * (z / A[2]) ** s, P = [0, 1].map(i => (B[i] * z - A[i] * A[2]) / (z - A[2]));      // one point of the screen stays where it is
    return [P[0] - (P[0] - A[0]) * A[2] / Z, P[1] - (P[1] - A[1]) * A[2] / Z, Z];
  }
  get top() { return this.worlds.length - 1; }

  to(d) { if (d === this.D) return; this.D = d; this.wake(); }
  jump(d) { this.D = d; this.d = [d, d, d]; this.vd = [0, 0, 0]; this.wake(); }
  begin() { this.awake = true; this.wake(); }
  settled() { this.awake = true; this.off = [[0, 0], [0, 0], [0, 0]]; this.wake_ = [1, 1, 1]; }
  wave(x, y, amp = 1) { if (still()) return; this.waves.push({ x, y, t: 0, amp }); if (this.waves.length > 3) this.waves.shift(); this.wake(); }
  /** Who recognised which picture: Map slot → [words, picture, prompt], each 0..1. Null: nobody is asked. */
  hear(m) { for (let i = 0; i < this.N; i++) { const v = m?.get(i) || (m ? [0, 0, 0] : [1, 1, 1]); for (let k = 0; k < 3; k++) this.want[i * 4 + k] = v[k]; } this.Lit = m ? 1 : 0; this.wake(); }
  point(h) { const n = h && h.slot >= 0 ? h : null; if (n) { this.hot = [n.i + .5, n.j + .5, 0]; this.hs = n.slot; this.hz = Math.max(innerWidth < 700 ? 96 : 132, this.now ? this.now[2] * 1.35 : 0); if (this.hz > innerHeight * .4) this.hz = 0; } else this.hz = 0; this.wake(); }
  at(px, py) {
    const w = this.worlds[this.level], c = this.now; if (!w || !c || this.f1 < .6) return null;
    const i = Math.floor(c[0] + (px - innerWidth / 2) / (c[2] * w.a)), j = Math.floor(c[1] + (py - innerHeight / 2) / c[2]);
    if (i < 0 || j < 0 || i >= w.gx || j >= w.gy || w.lum(i, j) < 26 && c[2] < 60) return null;
    for (const h of this.holes) if (h.k > .5 && px > h.x && px < h.x + h.w && py > h.y && py < h.y + h.h) return null;
    return { i, j, slot: w.map[j * w.gx + i] };
  }
  /** Every cell now on the screen, and where. The app's wall grows out of these. */
  cells() {
    const w = this.worlds[this.level], c = this.now, out = []; if (!w || !c) return out;
    const W = c[2] * w.a, H = c[2], x0 = Math.max(0, Math.floor(c[0] - innerWidth / 2 / W)), y0 = Math.max(0, Math.floor(c[1] - innerHeight / 2 / H));
    for (let j = y0; j < w.gy && (j - c[1]) * H < innerHeight / 2; j++) for (let i = x0; i < w.gx && (i - c[0]) * W < innerWidth / 2; i++) out.push({ slot: w.map[j * w.gx + i], x: (i - c[0]) * W + innerWidth / 2, y: (j - c[1]) * H + innerHeight / 2, w: W, h: H });
    return out;
  }

  wake() { if (!this.raf && this.on && this.P && !this.asleep) { this.raf = requestAnimationFrame((t) => this.#frame(t)); } }
  sleep(on) { this.asleep = on; if (on) { cancelAnimationFrame(this.raf); this.raf = 0; } else { this.last = performance.now(); this.wake(); } }

  #frame(now) {
    this.raf = 0; const raw = now - (this.last || now), dt = clamp(raw / 1000, .001, .05); this.last = now; if (!this.on || !this.worlds[0]?.map) return;
    const calm = still(); let busy = false;
    const spring = (x, v, X, w, eps) => { const e = Math.exp(-w * dt), q = x - X, n = (q + (v + w * q) * dt) * e, u = (v - (v + w * q) * w * dt) * e; if (calm || Math.abs(n) < eps && Math.abs(u) < eps * 12) return [X, 0]; busy = true; return [X + n, u]; };
    for (let c = 0; c < 3; c++) [this.d[c], this.vd[c]] = spring(this.d[c], this.vd[c], this.D, 6.283 / SPEED[c] * .72, .00012);
    for (const c of [0, 2]) { const n = clamp(this.d[c], this.d[1] - .007, this.d[1] + .007); if (n !== this.d[c]) this.d[c] = n; }
    if (this.awake) for (let c = 0; c < 3; c++) { const w = [2.5, 3.2, 4.2][c]; for (const i of [0, 1]) [this.off[c][i], this.vo[c][i]] = spring(this.off[c][i], this.vo[c][i], 0, w * 1.5, .05); if (this.wake_[c] < 1) { this.wake_[c] = calm ? 1 : Math.min(1, this.wake_[c] + dt / [1.5, 1.25, 1][c]); busy = true; } }
    const top = this.top, k = this.level = clamp(Math.floor(this.d[1] + 1e-6), 0, top), w = this.worlds[k], next = this.worlds[k + 1];
    if (w.T && w.cell) for (const i of [0, 1]) [w.T[i], w.vt[i]] = spring(w.T[i], w.vt[i], w.cell[i] + .5, 9, .002);
    const t = this.d.map(d => clamp(d - k, 0, 1)), cam = w.map ? t.map(x => this.#path(k, next ? x : 0)) : [[0, 0, 1], [0, 0, 1], [0, 0, 1]], form = t.map(x => k === 0 ? 1 : ramp(.015, .2, x)), alone = t.map(x => next ? ramp(.72, .97, x) : 0); this.now = cam[1]; this.f1 = form[1]; this.t = t[1]; if (this.before?.(dt)) busy = true;
    if (!w.map) { if (busy) this.wake(); return; }
    const step = calm ? 1 : 1 - Math.exp(-dt * 11), near = (a, b, e = .004) => { const n = a + (b - a) * step; if (Math.abs(n - b) < e) return b; busy = true; return n; };
    this.hot[2] = near(this.hot[2], this.hz, .4); this.lit = near(this.lit, this.Lit); this.all = near(this.all, this.All);
    let moved = this.stale; for (let i = 0; i < this.N * 4; i++) if (this.slots[i] !== this.want[i]) { this.slots[i] = near(this.slots[i], this.want[i], .01); moved = true; }
    for (const q of this.waves) q.t += dt; this.waves = this.waves.filter(q => q.t < 1.5); if (this.waves.length) busy = true;
    const L = this.lamp; this.lampOn = near(this.lampOn, L ? 1 : 0); for (let c = 0; c < 3; c++) if (L) for (let i = 0; i < 3; i++) [this.lamps[c][i], this.vl[c][i]] = this.lampOn < .02 ? [L[c][i], 0] : spring(this.lamps[c][i], this.vl[c][i], L[c][i], [4.4, 6.4, 9][c], .3);

    // what it costs decides how finely it moves; at rest it is always drawn at full sharpness
    if (raw < 120 && busy && this.was && this.frames > 60) {
      this.slow = this.slow ? this.slow * .94 + raw * .06 : raw; this.good = raw < 20 ? (this.good || 0) + 1 : 0;
      if (this.slow > 23 && this.scale > .5) { this.scale = Math.max(.5, this.scale * .8); this.slow = 0; this.falls = (this.falls || 0) + 1; } else if (this.good > 240 && this.scale < 1 && this.falls < 4) { this.scale = Math.min(1, this.scale * 1.25); this.good = 0; }
    }
    this.was = busy; const gl = this.gl, dpr = Math.min(2, devicePixelRatio), D = busy ? Math.min(dpr, Math.max(.6, dpr * this.scale)) : dpr, W = Math.round(innerWidth * D), H = Math.round(innerHeight * D), u = this.P.u; if (!W || !H) return;
    if (this.c.width !== W || this.c.height !== H) { this.c.width = W; this.c.height = H; }
    this.#ready(w); if (next?.img && t[1] > .3) this.#ready(next);
    const bind = (n, target, x) => { gl.activeTexture(gl.TEXTURE0 + n); gl.bindTexture(target, x); }, focus = next && w.cell && w.next != null ? [...w.cell, next.tex && next.img ? 1 : 0] : [-1, -1, 0];
    bind(0, gl.TEXTURE_2D, w.tex); bind(1, gl.TEXTURE_2D_ARRAY, this.parts); bind(2, gl.TEXTURE_2D, w.mt); bind(3, gl.TEXTURE_2D, focus[2] ? next.tex : this.none); bind(4, gl.TEXTURE_2D, this.st);
    if (moved) { gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, this.N, 2, 0, gl.RGBA, gl.FLOAT, this.slots); this.stale = false; }
    if (this.dirty) { gl.activeTexture(gl.TEXTURE1); gl.generateMipmap(gl.TEXTURE_2D_ARRAY); this.dirty = false; }
    gl.viewport(0, 0, W, H); gl.useProgram(this.P.p); ['whole', 'parts', 'map', 'near', 'slots'].forEach((n, i) => gl.uniform1i(u[n], i));
    gl.uniform3fv(u.cam, cam.flat()); gl.uniform3fv(u.form, form); gl.uniform3fv(u.alone, alone); gl.uniform3fv(u.wake, this.wake_); gl.uniform3fv(u.hot, this.hot); gl.uniform1i(u.hs, this.hs); gl.uniform2fv(u.off, this.off.flat());
    const F = this.lampOn > 0 ? this.lamps.map(l => [l[0], l[1], l[2] + (1 - this.lampOn) ** 2 * 6000]).flat() : [0, 0, 0, 0, 0, 0, 0, 0, 0]; gl.uniform3fv(u.lamp, F);
    const wv = new Float32Array(12); this.waves.forEach((q, i) => wv.set([q.x, q.y, q.t, q.amp], i * 4)); gl.uniform4fv(u.wave, wv);
    const hl = new Float32Array(8), sf = [0, 0]; this.holes.slice(0, 2).forEach((h, i) => { if (h.k > 0) { hl.set([h.x + h.w / 2, h.y + h.h / 2, h.w / 2, h.h / 2], i * 4); sf[i] = h.k; } }); gl.uniform4fv(u.hole, hl); gl.uniform2fv(u.soft, sf);
    gl.uniform2f(u.res, innerWidth, innerHeight); gl.uniform2f(u.G, w.gx, w.gy); gl.uniform1f(u.dpr, D); gl.uniform1f(u.a, w.a); gl.uniform1f(u.texH, w.ih); gl.uniform1f(u.lit, this.lit); gl.uniform1f(u.all, this.all); gl.uniform3iv(u.focus, focus); gl.uniformMatrix3fv(u.L, false, LIGHTS);
    gl.drawArrays(gl.TRIANGLES, 0, 3); this.frames++; this.part = Math.abs(this.d[2] - this.d[0]) + Math.hypot(this.off[0][0] - this.off[2][0], this.off[0][1] - this.off[2][1]) / 4000;
    this.after?.(busy); if (busy) this.wake();
  }
}
const gcd = (a, b) => b ? gcd(b, a % b) : a;
