// A very small text model, taught by EmbeddingGemma 2 to give the same answers (site/tools/student.py). 2.4 million weights, two layers,
// written out by hand because it needs no library: a phrase in, 768 numbers out, in a few thousandths of a second.

export function speaker(d, bin) {
  const { d: D, heads: H, layers: L, len: LEN } = d, W = {}, vocab = new Map(d.vocab.split('\n').map((w, i) => [w, i])); let at = 0;
  for (const [name, r, c] of d.shape) {
    const rows = c ? r : 1, cols = c || r, s = new Float32Array(bin, at, rows), q = new Int8Array(bin, at += rows * 4, rows * cols), w = W[name] = new Float32Array(rows * cols); at += Math.ceil(q.length / 4) * 4;
    for (let i = 0; i < rows; i++) for (let k = 0; k < cols; k++) w[i * cols + k] = q[i * cols + k] * s[i];
  }
  const pieces = (text) => {
    const out = [];
    for (const w of text.normalize('NFKD').replace(/\p{Mn}/gu, '').toLowerCase().replace(/([!-/:-@[-`{-~\p{P}])/gu, ' $1 ').split(/\s+/).filter(Boolean)) {
      const own = []; let i = 0;
      while (i < w.length) { let j = w.length, id; while (j > i && (id = vocab.get((i ? '##' : '') + w.slice(i, j))) == null) j--; if (j === i) { own.length = 0; own.push(1); break; } own.push(id); i = j; }
      out.push(...own);
    }
    return out.slice(0, LEN);
  };
  /** y = x·W + b, for n rows. torch keeps a layer as out × in. */
  const linear = (x, n, name) => { const w = W[name + '.weight'], b = W[name + '.bias'], O = b.length, I = w.length / O, y = new Float32Array(n * O); for (let r = 0; r < n; r++) for (let o = 0; o < O; o++) { let s = b[o]; for (let i = 0; i < I; i++) s += x[r * I + i] * w[o * I + i]; y[r * O + o] = s; } return y; };
  const norm = (x, n, name) => { const w = W[name + '.weight'], b = W[name + '.bias'], y = new Float32Array(x.length); for (let r = 0; r < n; r++) { let m = 0, v = 0; for (let i = 0; i < D; i++) m += x[r * D + i] / D; for (let i = 0; i < D; i++) v += (x[r * D + i] - m) ** 2 / D; v = Math.sqrt(v + 1e-5); for (let i = 0; i < D; i++) y[r * D + i] = (x[r * D + i] - m) / v * w[i] + b[i]; } return y; };
  const gelu = (x) => { for (let i = 0; i < x.length; i++) { const v = x[i]; x[i] = .5 * v * (1 + Math.tanh(.7978845608 * (v + .044715 * v * v * v))); } return x; };

  const say = (text) => {
    const ids = pieces(text), n = ids.length, d = D / H; if (!ids.some(i => i > 1)) return null;
    const h = new Float32Array(n * D); for (let r = 0; r < n; r++) for (let i = 0; i < D; i++) h[r * D + i] = W['emb.weight'][ids[r] * D + i] + W.pos[r * D + i];
    const add = (y) => { for (let i = 0; i < h.length; i++) h[i] += y[i]; };
    for (let l = 0; l < L; l++) {
      const p = `l.${l}.`, x = linear(norm(h, n, p + 'n1'), n, p + 'q'), v = new Float32Array(n * D), a = new Float32Array(n);
      for (let k = 0; k < H; k++) for (let r = 0; r < n; r++) {
        let top = -Infinity, sum = 0;
        for (let c = 0; c < n; c++) { let s = 0; for (let i = 0; i < d; i++) s += x[r * 3 * D + k * d + i] * x[c * 3 * D + D + k * d + i]; a[c] = s / Math.sqrt(d); top = Math.max(top, a[c]); }
        for (let c = 0; c < n; c++) sum += a[c] = Math.exp(a[c] - top);
        for (let c = 0; c < n; c++) for (let i = 0; i < d; i++) v[r * D + k * d + i] += a[c] / sum * x[c * 3 * D + 2 * D + k * d + i];
      }
      add(linear(v, n, p + 'o')); add(linear(gelu(linear(norm(h, n, p + 'n2'), n, p + 'a')), n, p + 'b'));
    }
    const m = new Float32Array(D); for (let i = 0; i < h.length; i++) m[i % D] += h[i] / n;
    const y = linear(norm(m, 1, 'n'), 1, 'out'), s = Math.sqrt(y.reduce((a, b) => a + b * b, 0)); return y.map(v => v / s);
  };
  say.pieces = pieces; return say;
}
