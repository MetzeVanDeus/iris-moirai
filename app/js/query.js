// The search language, as in iris/query.py: free words, "exact phrases", -exclusions and key:value filters.
// There a filter becomes SQL; here it becomes a function that says yes or no to one picture.

const TR = { 'İ': 'i', I: 'i', 'ı': 'i' };
export const fold = (s) => s == null ? '' : String(s).normalize('NFKC').replace(/[İIı]/g, c => TR[c]).toLowerCase().replaceAll('ß', 'ss').normalize('NFKD').replace(/\p{Mn}/gu, '');
export const modelLabel = (raw) => String(raw).trim().split(/[\\/]/).at(-1).replace(/\.(safetensors|ckpt|pt|pth|bin|gguf|sft)$/i, '');
const words = (s) => s.match(/[\p{L}\p{M}\p{N}_]+/gu) || [];
const normName = (raw) => words(fold(modelLabel(raw))).flatMap(w => w.split('_')).filter(Boolean).join(' ');
/** Words as the full-text index cuts them. */
export const tokens = (s) => s.match(/[\p{L}\p{N}\p{Co}\p{M}]+/gu) || [];

export const KEYS = { model: 'model', checkpoint: 'model', ckpt: 'model', lora: 'lora', vae: 'vae', sampler: 'sampler', scheduler: 'scheduler', upscaler: 'upscaler', tool: 'tool', node: 'tool', tag: 'tag', folder: 'folder', path: 'folder', library: 'library', drive: 'library',
  name: 'name', file: 'name', prompt: 'prompt', negative: 'negative', neg: 'negative', seed: 'seed', steps: 'steps', cfg: 'cfg', width: 'w', height: 'h', mp: 'mp', before: 'before', after: 'after', since: 'after', date: 'date', on: 'date',
  favorite: 'favorite', fav: 'favorite', favourite: 'favorite', has: 'has', is: 'is', color: 'color', colour: 'color', source: 'source', format: 'format', stage: 'stage' };
export const SHAPES = { portrait: (r) => r.h > r.w * 1.05, landscape: (r) => r.w > r.h * 1.05, square: (r) => Math.abs(r.w - r.h) <= .05 * Math.min(r.w, r.h) };
const facet = (kind) => (r) => r.facets.some(f => f[0] === kind);
export const HAS = { prompt: (r) => r.prompt != null, 'missing-prompt': (r) => r.prompt == null, 'no-prompt': (r) => r.prompt == null, negative: (r) => r.negative != null, metadata: (r) => r.source != null, 'missing-metadata': (r) => r.source == null, workflow: (r) => r.graph,
  lora: facet('lora'), seed: (r) => r.seed != null, model: (r) => r.model != null, refiner: (r) => r.facets.some(f => f[3] === 'refiner'), upscaler: facet('upscaler'), tags: (r, lib) => Object.values(lib.mine.tags[r.cid] || {}).includes('manual') };
export const IS = { favorite: (r, lib) => r.cid in lib.mine.fav, damaged: () => false, offline: () => false, online: () => true, ambiguous: (r) => r.meta.branch === 'ambiguous', copy: () => false };

const TOKEN = /(-?)(?:([\p{L}\p{M}]+):(>=|<=|>|<)?("[^"]*"?|[^\s"]+)((?:@|:)-?[\d.]+(?:\.\.-?[\d.]+)?)?|"([^"]*)"?|([^\s"]+))/gu;
const NUM = String.raw`-?\d+(?:[.,]\d+)?`, num = (s) => parseFloat(s.replace(',', '.'));

function range(v, op) {
  const m = v.match(RegExp(`^(${NUM})?\\.\\.(${NUM})?$`));
  if (m && (m[1] || m[2])) return [m[1] ? num(m[1]) : null, m[2] ? num(m[2]) : null, true, true];
  if (!RegExp(`^${NUM}$`).test(v)) return null;
  const x = num(v);
  return { '>': [x, null, false, true], '>=': [x, null, true, true], '<': [null, x, true, false], '<=': [null, x, true, true] }[op || ''] || [x, x, true, true];
}
function between(v, [lo, hi, li, ri]) {
  if (v == null) return false;
  if (lo != null && lo === hi) return Math.abs(v - lo) < .0005;
  return (lo == null || (li ? v >= lo : v > lo)) && (hi == null || (ri ? v <= hi : v < hi));
}
function dates(v) {
  const day = (y, m, d) => new Date(y, m, d), stamp = (d) => d.getTime() / 1000, t = new Date(), today = (n) => day(t.getFullYear(), t.getMonth(), t.getDate() + n);
  let m;
  if (v === 'today') return [stamp(today(0)), stamp(today(1))];
  if (v === 'yesterday') return [stamp(today(-1)), stamp(today(0))];
  if ((m = v.match(/^(\d+)([dwmy])$/))) return [stamp(today(-m[1] * { d: 1, w: 7, m: 30, y: 365 }[m[2]])), stamp(today(1))];
  if ((m = v.match(/^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?$/))) {
    const y = +m[1], mo = +(m[2] || 1), d = +(m[3] || 1), a = day(y, mo - 1, d);
    if (a.getMonth() !== mo - 1 || a.getDate() !== d) return null;
    return [stamp(a), stamp(m[3] ? day(y, mo - 1, d + 1) : m[2] ? day(y, mo, 1) : day(y + 1, 0, 1))];
  }
  return null;
}

/** [label, test], or null when the value makes no sense for this key. */
function filter(kind, value, op, extra, lib) {
  const v = value.trim(), f = fold(v); let r;
  if (!v) return null;
  if (kind === 'stage') return [`stage ${v}`, (p) => p.facets.some(x => x[3] === f)];
  if (['model', 'lora', 'vae', 'upscaler', 'sampler', 'scheduler', 'tool'].includes(kind)) {
    const n = ['model', 'lora', 'vae', 'upscaler'].includes(kind) ? normName(v) : f, s = extra && range(extra.slice(1));
    return [`${kind} ${v}${s ? ` at ${extra.slice(1)}` : ''}`, (p) => p.facets.some(x => x[0] === kind && (' ' + x[2]).includes(' ' + n) && (!s || between(x[4], s)))];
  }
  if (kind === 'tag') return [`tagged ${v}`, lib.tagged(v)];
  if (kind === 'color') return [`colour ${v}`, lib.tagged(v, true, 'palette')];
  if (kind === 'folder') return [`in ${v}`, (p) => fold(p.folder).includes(f.replaceAll('/', '\\'))];
  if (kind === 'library') return [`library ${v}`, () => fold(lib.name).includes(f) || f === '1'];
  if (kind === 'name') return [`file ${v}`, (p) => p.fts[0].includes(f)];
  if (kind === 'prompt' || kind === 'negative') { const w = words(f); return w.length ? [`${kind === 'prompt' ? 'prompt says' : 'negative says'} ${v}`, lib.match([w.join(' ')], [kind === 'prompt' ? 1 : 2])] : null; }
  if (kind === 'seed') return /^\d{1,20}$/.test(v) && BigInt(v) < 1n << 64n ? [`seed ${v}`, (p) => p.seed != null && BigInt(p.seed) === BigInt(v)] : null;
  if (['steps', 'cfg', 'w', 'h', 'mp'].includes(kind)) { r = range(v, op); return r && [`${{ w: 'width', h: 'height', mp: 'megapixels' }[kind] || kind} ${op || ''}${v.replace('..', '–')}`, (p) => between(kind === 'mp' ? p.w * p.h / 1e6 : p[kind], r)]; }
  if (['before', 'after', 'date'].includes(kind)) {
    const ends = f.includes('..') ? f.split('..').map(x => x ? dates(x) : null) : [dates(f)];
    if (kind === 'date' && ends.length === 2 && ends.some(Boolean)) { const lo = ends[0]?.[0] ?? 0, hi = ends[1]?.[1] ?? 9e12; return [`made ${v.replace('..', ' – ')}`, (p) => p.mtime >= lo && p.mtime < hi]; }
    if (ends.length !== 1 || !ends[0]) return null;
    const [a, b] = ends[0];
    return { before: [`before ${v}`, (p) => p.mtime < a], after: [`since ${v}`, (p) => p.mtime >= a], date: [`made ${v}`, (p) => p.mtime >= a && p.mtime < b] }[kind];
  }
  if (kind === 'favorite') { const yes = ['true', 'yes', '1', 'evet', 'on'].includes(f); return [yes ? 'favorites' : 'not favorites', (p) => IS.favorite(p, lib) === yes]; }
  if (kind === 'has') { const k = f.replaceAll('_', '-'); return HAS[k] ? [/missing|no-/.test(k) ? k.replace('missing-', 'no ').replace('no-', 'no ') : `has ${k}`, (p) => HAS[k](p, lib)] : null; }
  if (kind === 'is') { const g = SHAPES[f] || IS[f]; return g ? [f, (p) => g(p, lib)] : null; }
  if (kind === 'source') return [`source ${v}`, (p) => p.source === ({ comfy: 'comfyui' }[f] || f)];
  if (kind === 'format') return [`format ${v}`, (p) => p.fmt === (f === 'jpg' ? 'JPEG' : v.toUpperCase())];
  return null;
}

/** Python's difflib, as far as it is needed: the closest known word, or nothing. */
function near(word, options, cut) {
  const match = (a, b) => { let n = 0, at = [0, 0]; for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) { let k = 0; while (i + k < a.length && j + k < b.length && a[i + k] === b[j + k]) k++; if (k > n) { n = k; at = [i, j]; } } return n ? n + match(a.slice(0, at[0]), b.slice(0, at[1])) + match(a.slice(at[0] + n), b.slice(at[1] + n)) : 0; };
  let best = null, top = cut;
  for (const o of options) { const s = 2 * match(o, word) / (o.length + word.length); if (s > top || s === top && !best) { top = s; best = o; } }
  return best;
}

export function parse(text, lib) {
  const q = { clauses: [], words: [], free: '', warnings: [] }, shapes = []; let free = [];
  const add = (label, test, raw, neg, kind) => q.clauses.push({ label: (neg ? 'not ' : '') + label, test: neg ? (p) => !test(p) : test, raw, neg: !!neg, kind });
  for (const m of text.matchAll(TOKEN)) {
    let [raw, neg, key, op, val, extra, phrase, word] = m; neg = !!neg;
    if (key) {
      const kind = KEYS[fold(key)], bare = (s) => s.replace(/^"+|"+$/g, '');
      let made = kind ? filter(kind, bare(val), op, extra, lib) : null;
      if (!made && extra && kind) made = filter(kind, bare(val + extra), op, null, lib);
      if (made) { add(made[0], made[1], raw, neg, kind); continue; }
      if (kind) { const o = { has: Object.keys(HAS), is: [...Object.keys(IS), ...Object.keys(SHAPES)] }[kind], n = o && near(fold(val), o, .5); q.warnings.push({ raw, message: `“${raw}” isn't a value ${key}: understands, so it is searched as words.`, fix: n ? `${kind}:${n}` : null }); }
      else if (/^\p{L}{2,12}$/u.test(key)) { const n = near(fold(key), Object.keys(KEYS), .7); if (n) q.warnings.push({ raw, message: `There is no “${key}:” filter, so it is searched as words.`, fix: raw.replace(key, n) }); }
      phrase = val.startsWith('"') ? bare(val) : undefined; word = phrase ? null : `${key} ${val}`;
    }
    if (phrase != null) {
      const w = words(fold(phrase)); if (!w.length) continue;
      const a = lib.match([w.join(' ')], [0, 1, 3]), b = lib.tagged(phrase, true);
      add(`“${phrase}”`, (p) => a(p) || b(p), raw, neg, 'phrase'); continue;
    }
    if (SHAPES[fold(word)]) { shapes.push([fold(word), raw, neg, word]); free.push([word, raw]); continue; }
    const w = words(fold(word)); if (!w.length) continue;
    if (neg && word.length > 1) { const t = lib.word(w.join(' ')); q.clauses.push({ label: `without ${word}`, test: (p) => !t(p), raw, neg: true, kind: 'exclude' }); } else free.push([word, raw]);
  }
  const alone = free.length === shapes.length;                      // "portrait" is a shape next to filters, but a subject inside a sentence
  for (const [name, raw, neg, word] of shapes) {
    if (alone || neg) { add(name, SHAPES[name], raw, neg, 'shape'); free = free.filter(f => !(f[0] === word && f[1] === raw)); }
    else q.warnings.push({ raw, message: `“${word}” is read as part of your description.`, fix: `is:${name}`, soft: true });
  }
  q.free = free.map(f => f[0]).join(' '); q.words = free.flatMap(f => words(fold(f[0])));
  return q;
}
