// The part of IRIS that is a Python server on your computer, for the demonstration's fixed collection: iris/search.py, enrich.py and
// collect.py, said again in JavaScript. site/tools/parity.py asks both the same questions and compares the answers.
import { fold, modelLabel, tokens, parse, KEYS, HAS, IS, SHAPES } from './query.js';

const RRF_K = 60, DEPTH = 400, NEAREST = 240, DIM = 768;
const MODES = { all: ['words', 'prompt', 'image'], looks: ['image'], says: ['prompt', 'words'], exact: ['words'] };
const COMMON = new Set('a an the of in on at with and or to by for from is it under over der das ein eine und mit von le les un une et avec dans el los las una y con en por para bir ve ile bu için gibi altında üstünde'.split(' ').map(fold));
const EMPTY = { fav: {}, tags: {}, rules: {}, collections: null, ungrouped: {}, covers: {}, ui: {}, n: 100 };

export class Engine {
  /** d: index.json. bin: the vectors. say(text) gives the vector of a phrase, or null. mine: what this visitor made. */
  constructor(d, bin, say, mine, save = () => {}) {
    this.name = d.name; this.d = d; this.images = d.images; this.by = new Map(d.images.map(r => [r.id, r])); this.say = say; this.save = () => save(this.mine);
    this.mine = { ...structuredClone(EMPTY), ...mine }; this.mine.collections ||= structuredClone(d.collections || []);
    let at = 0; const q = new Int8Array(bin), part = (n) => { const m = new Float32Array(n * DIM); for (let i = 0; i < n; i++, at += DIM) { let s = 0; for (let k = 0; k < DIM; k++) s += q[at + k] ** 2; s = Math.sqrt(s) || 1; for (let k = 0; k < DIM; k++) m[i * DIM + k] = q[at + k] / s; } return m; };
    this.vec = { image: part(d.vec.image.length), prompt: part(d.vec.prompt.length) }; this.row = { image: new Map(d.vec.image.map((k, i) => [k, i])), prompt: new Map(d.vec.prompt.map((k, i) => [k, i])) };
    this.vocab = part(d.vocab.tags.length);
    for (const r of this.images) r.tok = r.fts.map(tokens);
    this.avg = this.images.reduce((s, r) => s + r.tok.reduce((a, t) => a + t.length, 0), 0) / this.images.length;
    this.queries = new Map(); this.restack();
  }

  // ---- words: SQLite's full-text index, on a few hundred texts ---------------------------------------------------------------------

  /** How often a phrase begins at a word, column by column. The last word may be unfinished when `prefix`. */
  #hits(r, phrase, cols, prefix) {
    const out = [0, 0, 0, 0, 0];
    for (const c of cols) { const t = r.tok[c]; for (let i = 0; i + phrase.length <= t.length; i++) if (phrase.every((w, k) => prefix && k === phrase.length - 1 ? t[i + k].startsWith(w) : t[i + k] === w)) out[c]++; }
    return out;
  }
  match(phrases, cols, prefix = false) { const p = phrases.map(tokens); return (r) => p.every(x => x.length && this.#hits(r, x, cols, prefix).some(Boolean)); }
  word(w) { const a = this.match([w], [0, 1, 3, 4], true), b = this.tagged(w, true); return (r) => a(r) || b(r); }
  #bm25(phrases, prefix, all, allowed) {
    const W = [6, 3, 0, 5, 8], P = phrases.map(tokens).filter(p => p.length), N = this.images.length, hit = this.images.map(r => P.map(p => this.#hits(r, p, [0, 1, 3, 4], prefix)));
    const idf = P.map((_, k) => { const n = hit.filter(h => h[k].some(Boolean)).length, v = Math.log((N - n + .5) / (n + .5)); return v <= 0 ? 1e-6 : v; });
    return this.images.map((r, i) => {
      const has = hit[i].map(h => h.some(Boolean)); if (all ? !has.every(Boolean) : !has.some(Boolean)) return null;
      const D = r.tok.reduce((a, t) => a + t.length, 0);
      return [r, hit[i].reduce((s, h, k) => { const f = h.reduce((a, n, c) => a + n * W[c], 0); return s + idf[k] * f * 2.2 / (f + 1.2 * (.25 + .75 * D / this.avg)); }, 0)];
    }).filter(Boolean).sort((a, b) => b[1] - a[1] || a[0].id - b[0].id).filter(x => allowed.has(x[0].id));
  }
  #words(q, allowed) {
    const out = new Map(); if (!q.words.length) return out;
    const w = [...new Set(q.words)], content = w.filter(x => !COMMON.has(x)), c = content.length ? content : w;
    for (const [r] of this.#bm25(c, true, true, allowed)) out.set(r.id, [out.size + 1, 'all']);
    if (c.length > 1) for (const [r] of this.#bm25(c, false, false, allowed)) if (!out.has(r.id)) out.set(r.id, [out.size + 1, 'some']);
    return out;
  }

  // ---- tags -------------------------------------------------------------------------------------------------------------------------

  #shown(t) { return this.mine.rules[t]?.target || t; }
  tagged(term, exact = false, source = null) {
    const want = fold(term).trim(), auto = new Set(Object.values(this.d.tags).flatMap(l => l.map(t => t[0]))), mine = new Set(Object.values(this.mine.tags).flatMap(Object.keys));
    const pick = (f) => [auto, mine].map(s => new Set([...s].filter(t => f(fold(this.#shown(t))))));
    let [a, m] = pick(t => t === want); if (!a.size && !m.size && !exact) [a, m] = pick(t => t.includes(want));
    return (r) => {
      const said = this.mine.tags[r.cid] || {}, no = [...a, ...m].some(t => said[t] === 'dismissed');
      const seen = [[r.cid, false], [r.tk, true]].some(([k, prompt]) => this.d.tags[k]?.some(t => a.has(t[0]) && (t[1] === 'prompt') === prompt && (!source || t[1] === source)));
      return seen && !no || !source && [...a, ...m].some(t => said[t] && said[t] !== 'dismissed');
    };
  }
  tagList(prefix = '', limit = 60, source = null) {
    const n = new Map(), count = (prompt) => { const c = new Map(); for (const r of this.images) for (const t of this.d.tags[prompt ? r.tk : r.cid] || []) if ((t[1] === 'prompt') === prompt && (!source || t[1] === source)) { if (!c.has(t[0])) c.set(t[0], new Set()); c.get(t[0]).add(r.id); } return c; };
    for (const [t, s] of count(false)) n.set(t, s.size);
    if (!source) { for (const [t, s] of count(true)) n.set(t, Math.max(n.get(t) || 0, s.size)); for (const l of Object.values(this.mine.tags)) for (const [t, s] of Object.entries(l)) if (s === 'manual') n.set(t, (n.get(t) || 0) + 1); }
    const merged = new Map(); for (const [t, k] of n) { if (this.mine.rules[t]?.hidden) continue; const s = this.#shown(t); merged.set(s, (merged.get(s) || 0) + k); }
    const pin = (t) => this.mine.rules[t]?.pinned ? 0 : 1;
    return [...merged].sort((a, b) => pin(a[0]) - pin(b[0]) || b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).filter(([t]) => !prefix || [fold(t), ...fold(t).split(' ')].some(w => w.startsWith(prefix))).slice(0, limit);
  }
  allTags(prefix = '') { return this.tagList(fold(prefix), 200).map(([tag, n]) => ({ tag, n, pinned: !!this.mine.rules[tag]?.pinned, from: Object.keys(this.mine.rules).filter(k => this.mine.rules[k].target === tag) })); }
  tagsOf(r) {
    const said = this.mine.tags[r.cid] || {}, out = new Map(), R = this.mine.rules, l = [...this.d.tags[r.cid] || [], ...this.d.tags[r.tk] || []].sort((a, b) => a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : b[3] - a[3]);
    for (const [tag, source, grp] of l) {
      if (R[tag]?.hidden || said[tag] === 'dismissed') continue;
      const name = this.#shown(tag), t = out.get(name) || { tag: name, raw: tag, sources: [], group: grp, pinned: !!R[name]?.pinned }; out.set(name, t); t.sources.push(source);
      if (said[tag] === 'accepted' || said[name] === 'accepted') t.accepted = true;
    }
    for (const [n, s] of Object.entries(said)) if (s !== 'dismissed') { const name = this.#shown(n), t = out.get(name) || { tag: name, raw: n, sources: [], group: 'yours', pinned: !!R[name]?.pinned }; out.set(name, t); if (s === 'manual') t.sources.push('you'); }
    return [...out.values()].sort((a, b) => b.pinned - a.pinned);
  }

  // ---- stacks: pictures of one prompt and model share a place ----------------------------------------------------------------------------

  restack() {
    const rs = [...this.images].sort((a, b) => a.mtime - b.mtime || a.id - b.id), up = new Map(rs.map(r => [r.id, r.id])), find = (x) => { while (up.get(x) !== x) x = up.get(x); return x; }, apart = this.mine.ungrouped, first = new Map(); this.why = {};
    const join = (a, b, kind) => { const x = find(a), y = find(b); if (x !== y) up.set(Math.max(x, y), Math.min(x, y)); for (const i of [a, b]) if (!(this.why[i] === 'near' && kind === 'family')) this.why[i] = kind; };
    for (const r of rs) if (r.recipe && !(r.cid in apart)) first.has(r.recipe) ? join(first.get(r.recipe), r.id, 'family') : first.set(r.recipe, r.id);
    for (const [a, b] of this.d.near || []) if (!(this.by.get(a).cid in apart) && !(this.by.get(b).cid in apart)) join(a, b, 'near');
    this.stacks = new Map(); for (const r of rs) { const k = find(r.id); this.stacks.set(k, [...this.stacks.get(k) || [], r.id]); }
    this.stackOf = new Map(); for (const [k, l] of [...this.stacks]) if (l.length > 1) for (const i of l) this.stackOf.set(i, k); else this.stacks.delete(k);
  }
  #collapse(rs, browsing) {
    const seen = new Map(), count = {}, out = [], cover = (r) => browsing && r.cid in this.mine.covers;
    for (const r of rs) {
      const s = this.stackOf.get(r.id); if (s == null) { out.push(r); continue; }
      if (seen.has(s)) { const k = seen.get(s); count[out[k].id]++; if (cover(r) && !cover(out[k])) { count[r.id] = count[out[k].id]; delete count[out[k].id]; out[k] = r; } continue; }
      seen.set(s, out.length); count[r.id] = 1; out.push(r);
    }
    return [out, count];
  }

  // ---- ranking: three witnesses heard apart, then fused by rank -----------------------------------------------------------------------------

  get(kind, key) { const i = this.row[kind].get(key); return i == null ? null : this.vec[kind].subarray(i * DIM, (i + 1) * DIM); }
  sims(kind, q) { const m = this.vec[kind], n = m.length / DIM, out = new Float32Array(n); for (let i = 0, p = 0; i < n; i++) { let s = 0; for (let k = 0; k < DIM; k++) s += m[p++] * q[k]; out[i] = s; } return out; }
  vector(text) { const k = text.trim().split(/\s+/).join(' '); if (!this.queries.has(k)) this.queries.set(k, this.say(k)); return this.queries.get(k); }

  #rank(rs, q, use, refs, blend, least) {
    if (!rs.length) return [[], {}, 'ready'];
    const [steer, phrase] = refs.length ? steering(q.free) : [{}, q.free], turns = Object.entries(steer), scores = {}, weight = { words: 1, prompt: use.includes('image') ? .6 : 1, image: 1 }; let state = 'unused', qv = null;
    if (refs.length) { weight.image = 2 * blend; weight.prompt = 2 * (1 - blend); }
    if (phrase && !/^\d{5,}$/.test(phrase) && (use.includes('prompt') || use.includes('image'))) { qv = this.vector(phrase); state = qv ? 'ready' : 'failed'; }
    const R = refs.map(i => this.by.get(i)).filter(Boolean);
    for (const [kind, col] of [['prompt', 'tk'], ['image', 'cid']]) {
      if (!use.includes(kind) || weight[kind] <= 0) continue;
      const anchors = R.map(r => r[col] && this.get(kind, r[col])).filter(Boolean), at = rs.map(r => this.row[kind].get(r[col]) ?? -1), total = new Float32Array(rs.length); let asked = 0;
      const add = (sims, k = 1) => { const z = standard(sims, at); for (let i = 0; i < total.length; i++) total[i] += z[i] * k; asked++; };
      if (anchors.length) { const s = anchors.map(a => this.sims(kind, a)); add(s[0].map((_, i) => .5 * Math.max(...s.map(x => x[i])) + .5 * s.reduce((a, x) => a + x[i], 0) / s.length)); }
      if (qv) add(this.sims(kind, qv), anchors.length ? .9 : 1);
      if (asked && kind === 'image') for (const [k, sign] of turns) { const v = rs.map(r => r.tones[k]), m = mean(v), d = std(v, m) + 1e-6; for (let i = 0; i < total.length; i++) total[i] += sign * 1.1 * (v[i] - m) / d; }
      if (asked) { at.forEach((a, i) => { if (a < 0) total[i] = -Infinity; }); scores[kind] = total; if (state === 'unused') state = 'ready'; }
    }
    const fused = new Float64Array(rs.length), why = {}, place = new Map(rs.map((r, i) => [r.id, i]));
    const words = use.includes('words') && q.words.length && !turns.length ? this.#words(q, place) : new Map();
    for (const [i, [rank, how]] of words) { fused[place.get(i)] += weight.words / (RRF_K + rank) * (how === 'all' ? 1 : .15); (why[i] ||= {}).words = [rank, how]; }
    for (const [kind, s] of Object.entries(scores)) order(s).slice(0, DEPTH).filter(k => isFinite(s[k])).forEach((k, n) => { fused[k] += weight[kind] / (RRF_K + n + 1); (why[rs[k].id] ||= {})[kind] = n + 1; });
    const typed = fold(q.free).trim();                                    // a name or number typed exactly is an address, not a hint
    if (typed && use.includes('words') && (typed.length > 4 || /^\d+$/.test(typed))) for (const r of rs) { const n = r.name.toLowerCase(); if (n === typed || n.startsWith(typed + '.') || typed.length > 4 && r.seed === typed) { fused[place.get(r.id)] += 1; (why[r.id] ||= {}).exact = 1; } }
    const S = Object.values(scores), best = rs.map((_, i) => S.length ? Math.max(...S.map(s => s[i])) : -Infinity), bar = Math.max(.8, .3 * Math.max(...best)); least ||= refs.length ? 60 : 12;
    let out = order(fused).filter(k => fused[k] > 0).filter((k, n) => { const w = words.get(rs[k].id); return w && (w[1] === 'all' || !S.length) || n < NEAREST && (best[k] >= bar || n < least); }).map(k => rs[k].id);
    for (const r of refs) if (place.has(r)) out = [r, ...out.filter(i => i !== r)];
    return [out, why, state];
  }

  search({ q = '', mode = 'all', refs = [], blend = .5, sources = null, sort = 'new', seed = 0, collapse = true, offset = 0, limit = 20000, expand = null, least = 0, seq = 0 } = {}) {
    const t0 = performance.now(), p = parse(q, this); mode = MODES[mode] ? mode : 'all'; refs ||= [];
    const use = MODES[mode].filter(s => !sources || sources.includes(s)); let ranked = !!(p.free || refs.length), semantic = 'unused', why = {}, count = {};
    let rs = this.images.filter(r => p.clauses.every(c => c.test(r)));
    if (mode === 'exact') { const w = p.words.map(x => this.word(x)); rs = rs.filter(r => w.every(f => f(r))); }
    if (expand) { const l = this.stacks.get(this.stackOf.get(expand)) || [expand]; rs = this.images.filter(r => l.includes(r.id)); ranked = collapse = false; }
    const newest = (a, b) => b.mtime - a.mtime || b.id - a.id;
    if (ranked && mode !== 'exact' || refs.length) { let ids; [ids, why, semantic] = this.#rank(rs, p, use, refs, +blend, least); rs = ids.map(i => this.by.get(i)); }
    else if (p.free && mode === 'exact') { const s = this.#words(p, new Map(rs.map(r => [r.id, 1]))); rs.sort((a, b) => (s.get(a.id)?.[0] ?? 1e9) - (s.get(b.id)?.[0] ?? 1e9) || b.mtime - a.mtime); }
    else if (sort === 'shuffle') { const m = new Map(rs.map(r => [r.id, mix(r.id, seed)])); rs.sort((a, b) => m.get(a.id) < m.get(b.id) ? -1 : 1); }
    else if (sort === 'added') rs.sort((a, b) => b.added - a.added || newest(a, b));
    else rs.sort(sort === 'old' ? (a, b) => newest(b, a) : newest);
    const found = rs.length; if (collapse) [rs, count] = this.#collapse(rs, !ranked);
    const page = rs.slice(offset, offset + limit), of = (f) => Object.fromEntries(page.map(f).filter(Boolean)), fav = this.mine.fav;
    return { total: rs.length, found, offset, ids: page.map(r => r.id), w: page.map(r => r.w), h: page.map(r => r.h), c: page.map(r => r.color), fav: page.filter(r => r.cid in fav).map(r => r.id),
      n: of(r => count[r.id] > 1 && [r.id, count[r.id]]), v: of(r => [r.id, r.cid.slice(0, 8)]), why: of(r => why[r.id] && [r.id, why[r.id]]),
      chips: p.clauses.map(({ label, raw, kind, neg }) => ({ label, raw, kind, neg })), free: p.free, warnings: p.warnings, semantic,
      steer: Object.entries(refs.length ? steering(p.free)[0] : {}).map(([k, n]) => (n > 0 ? ['warmer', 'brighter', 'more colourful'] : ['cooler', 'darker', 'more muted'])[k]),
      nearest: ranked && mode !== 'exact' && semantic === 'ready', note: null, ms: +(performance.now() - t0).toFixed(1), seq };
  }

  suggest(q) {
    const last = q.endsWith(' ') ? '' : q.split(' ').at(-1), head = q.slice(0, q.length - last.length), neg = last.startsWith('-') ? '-' : '', word = last.slice(neg.length), out = [];
    const add = (kind, text, insert, n = null) => out.push({ kind, text, q: head + neg + insert + ' ', n }), quote = (s) => /[ :]/.test(s) ? `"${s}"` : s, label = (k, v) => ['model', 'lora', 'vae', 'upscaler'].includes(k) ? modelLabel(v) : v;
    const facets = (kinds, test) => { const m = new Map(); for (const r of this.images) for (const [k, v, n] of r.facets) if (kinds.includes(k) && test(n)) { const x = `${k}\n${n}`; if (!m.has(x)) m.set(x, [k, v, new Set()]); m.get(x)[2].add(r.id); } return [...m.values()].map(([k, v, s]) => [k, v, s.size]).sort((a, b) => b[2] - a[2]); };
    const i = word.indexOf(':'), key = word.slice(0, i), kind = i > 0 && KEYS[fold(key)];
    if (kind) {
      const f = fold(word.slice(i + 1).replaceAll('"', ''));
      if (['model', 'lora', 'vae', 'sampler', 'scheduler', 'upscaler', 'tool'].includes(kind)) for (const [k, v, n] of facets([kind], n => n.includes(f)).slice(0, 8)) add(k, label(k, v), `${key}:${quote(label(k, v))}`, n);
      else if (kind === 'tag' || kind === 'color') for (const [t, n] of this.tagList(f, 8, kind === 'color' ? 'palette' : null)) add(kind, t, `${key}:${quote(t)}`, n);
      else if (kind === 'has' || kind === 'is') { for (const o of kind === 'has' ? Object.keys(HAS) : [...Object.keys(IS), ...Object.keys(SHAPES)]) if (o.startsWith(f)) add(kind, o, `${key}:${o}`); }
      else if (kind === 'folder') { const m = new Map(); for (const r of this.images) if (fold(r.folder).includes(f)) m.set(r.folder, (m.get(r.folder) || 0) + 1); for (const [d, n] of [...m].sort((a, b) => b[1] - a[1]).slice(0, 8)) add('folder', d, `${key}:${quote(d)}`, n); }
      return out.slice(0, 8);
    }
    const f = fold(word); if (f.length < 2) return [];
    for (const [t, n] of this.tagList(f, 4)) add('tag', t, `tag:${quote(t)}`, n);
    for (const [k, v, n] of facets(['model', 'lora'], n => (' ' + n).includes(' ' + f)).slice(0, 4)) add(k, label(k, v), `${k}:${quote(label(k, v))}`, n);
    for (const k of new Set(Object.values(KEYS))) if (k.startsWith(f) && k.length > 2) out.push({ kind: 'filter', text: k + ':', q: head + neg + k + ':', n: null });
    return out.slice(0, 8);
  }

  // ---- one picture, and what you make of them -------------------------------------------------------------------------------------------------

  details(i) {
    const r = this.by.get(+i); if (!r) return null;
    const stack = this.stacks.get(this.stackOf.get(r.id)) || [];
    return { id: r.id, name: r.name, folder: r.folder, library: { id: 1, name: this.name, online: true, kind: 'local' }, path: null, size: r.size, mtime: r.mtime, added: r.added, w: r.w, h: r.h, format: r.fmt, error: null, source: r.source, prompt: r.prompt, negative: r.negative, seed: r.seed,
      model: r.model, model_label: r.model && modelLabel(r.model), steps: r.steps, cfg: r.cfg, sampler: r.sampler, scheduler: r.scheduler, meta: r.meta, graph: r.graph, palette: r.palette, color: r.color, fav: r.cid in this.mine.fav, tags: this.tagsOf(r), concepts: [], stack, stack_why: Object.fromEntries(stack.map(k => [k, this.why[k]])),
      vectors: { image: true, prompt: !!r.tk }, v: r.cid.slice(0, 8), ungrouped: r.cid in this.mine.ungrouped };
  }
  #cid(i) { const r = this.by.get(+i); if (!r) throw new Error('That picture is no longer in the index.'); return r.cid; }
  favorite(ids, on) { for (const i of ids) { const c = this.#cid(i); if (on) this.mine.fav[c] ??= Date.now(); else delete this.mine.fav[c]; } this.save(); }
  tag(ids, name, state) {
    name = clean(name); const names = [...Object.keys(this.mine.rules).filter(k => this.mine.rules[k].target === name), name];
    for (const i of ids) { const t = this.mine.tags[this.#cid(i)] ||= {}; for (const n of names) if (state == null) delete t[n]; else if (n === name || state === 'dismissed') t[n] = state; }
    this.save();
  }
  rule(name, { target, pinned, hidden }) {
    name = clean(name); const R = this.mine.rules, olds = Object.keys(R).filter(k => R[k].target === name);
    if (target != null) { target = target ? clean(target) : null; for (const t of target ? [name, ...olds] : [name]) (R[t] ||= {}).target = target === t ? null : target; if (target && R[target]) R[target].target = null; }
    for (const [k, v] of [['pinned', pinned], ['hidden', hidden]]) if (v != null) (R[name] ||= {})[k] = v;
    for (const t in R) if (!R[t].target && !R[t].pinned && !R[t].hidden) delete R[t];
    this.save();
  }
  stack(i, what) {
    const c = this.#cid(i), m = this.mine;
    if (what === 'cover') { for (const x of this.stacks.get(this.stackOf.get(+i)) || []) delete m.covers[this.#cid(x)]; m.covers[c] = 1; }
    else { if (what === 'ungroup') m.ungrouped[c] = 1; else delete m.ungrouped[c]; this.restack(); }
    this.save();
  }
  collections() { return this.mine.collections.map(c => { const hit = this.search({ ...c.state, limit: 400 }), ids = hit.nearest ? hit.ids.slice(0, Math.max(5, hit.ids.length / 3 | 0)) : hit.ids; return { id: c.id, name: c.name, state: c.state, count: hit.total, mosaic: this.mosaic(ids), waking: false }; }); }
  saveCollection(name, state, id) {
    const keep = {}; for (const k of ['q', 'mode', 'refs', 'blend', 'sources', 'sort', 'seed']) { const v = state[k]; if (v != null && v !== '' && !(Array.isArray(v) && !v.length)) keep[k] = v; }
    name = name.trim().split(/\s+/).join(' ').slice(0, 80) || 'Untitled'; const old = this.mine.collections.find(c => c.id === id);
    if (old) Object.assign(old, { name, state: keep }); else this.mine.collections.unshift({ id: id = ++this.mine.n, name, state: keep });
    this.save(); return id;
  }
  dropCollection(id) { this.mine.collections = this.mine.collections.filter(c => c.id !== id); this.save(); }

  /** A few pictures that show the range of a set, not five of the same. */
  mosaic(ids, n = 5) {
    if (!ids.length) return [];
    ids = ids.slice(0, 400); const v = ids.map(i => this.get('image', this.by.get(i).cid)), picked = [0], near = v.map(x => dot(x, v[0]));
    while (picked.length < Math.min(n, ids.length)) { let k = 0; near.forEach((s, i) => { if (s < near[k]) k = i; }); picked.push(k); v.forEach((x, i) => near[i] = Math.max(near[i], dot(x, v[k]))); }
    return picked.map(k => this.brief(ids[k]));
  }
  brief(i) { const r = this.by.get(i); return { id: i, w: r.w, h: r.h, c: r.color, v: r.cid.slice(0, 8) }; }
  rediscover(seed) {
    const lead = [], seen = new Set(), rnd = random(seed + 1); for (const r of [...this.images].sort((a, b) => a.mtime - b.mtime)) { const s = this.stackOf.get(r.id) ?? -r.id; if (!seen.has(s)) { seen.add(s); lead.push(r); } }
    const x = lead.map(r => Float32Array.from(this.get('image', r.cid))), m = new Float32Array(DIM); for (const v of x) for (let k = 0; k < DIM; k++) m[k] += v[k] / x.length; for (const v of x) { for (let k = 0; k < DIM; k++) v[k] -= m[k]; unit(v); }
    const [who, c] = kmeans(x, Math.min(16, Math.max(4, Math.round(x.length / 7))), rnd), used = new Set(), families = [], { tags, std: vs } = this.d.vocab, mid0 = new Float32Array(DIM);
    for (let i = 0; i < this.vocab.length; i++) mid0[i % DIM] += this.vocab[i] / tags.length;
    c.forEach((ce, j) => {
      const mine = who.map((w, i) => w === j ? i : -1).filter(i => i >= 0).sort((a, b) => dot(x[b], ce) - dot(x[a], ce)); if (mine.length < 3) return;
      const mid = new Float32Array(DIM); for (const i of mine) for (let k = 0; k < DIM; k++) mid[k] += x[i][k] / mine.length;
      const z = tags.map((_, t) => { let s = 0; for (let k = 0; k < DIM; k++) s += mid[k] * (this.vocab[t * DIM + k] - mid0[k]); return s / vs[t]; }), name = [];
      for (const t of order(z)) { const [g, tag] = tags[t]; if (g === 'composition' || used.has(tag) || this.mine.rules[tag]?.hidden || name.length && g === name[0][0]) continue; name.push([g, this.#shown(tag)]); used.add(tag); if (name.length === 2) break; }
      name.sort((a, b) => !['subject', 'setting'].includes(a[0]) - !['subject', 'setting'].includes(b[0])); const ids = mine.map(i => lead[i].id);
      families.push({ name: name.map(n => n[1]), count: mine.length, refs: ids.slice(0, 3), mosaic: this.mosaic(ids) });
    });
    families.sort((a, b) => b.count - a.count);
    const pairs = new Map(), skip = new Set(['dark', 'bright', 'gray', 'black', 'white']), vivid = (h) => { const v = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)); return Math.max(...v) - Math.min(...v); };
    for (const r of lead) { const n = (this.d.tags[r.cid] || []).filter(t => t[1] === 'palette' && !skip.has(t[0])).sort((a, b) => b[3] - a[3]).map(t => t[0]), k = n.includes('monochrome') ? 'monochrome' : n.slice(0, 2).sort().join('\n'); if (k) pairs.set(k, [...pairs.get(k) || [], r]); }
    const palettes = [...pairs].sort((a, b) => b[1].length - a[1].length).slice(0, 10).filter(p => p[1].length >= 3).map(([k, g]) => { const hex = g.slice(-24).flatMap(r => r.palette.slice(0, 3).map(p => p[0])).sort((a, b) => vivid(b) - vivid(a)), st = Math.max(1, hex.length / 5 | 0), name = k.split('\n'); return { name, count: g.length, q: name.map(n => `color:${n}`).join(' '), colors: hex.filter((_, i) => i % st === 0).slice(0, 5), mosaic: this.mosaic(g.map(r => r.id).reverse(), 4) }; });
    const old = lead.slice(0, Math.max(8, lead.length / 2 | 0)), pick = new Set(); while (pick.size < Math.min(12, old.length)) pick.add(rnd() * old.length | 0);
    return { families, palettes, old: [...pick].sort((a, b) => a - b).map(k => ({ ...this.brief(old[k].id), mtime: old[k].mtime })) };
  }
}

const dot = (a, b) => { let s = 0; for (let k = 0; k < DIM; k++) s += a[k] * b[k]; return s; };
const unit = (v) => { const n = Math.sqrt(dot(v, v)) + 1e-9; for (let k = 0; k < DIM; k++) v[k] /= n; return v; };
const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length, std = (v, m) => Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length);
const order = (s) => Array.from(s, (_, i) => i).sort((a, b) => s[b] - s[a] || a - b);
const clean = (t) => { t = t.replaceAll('"', '').trim().split(/\s+/).join(' ').slice(0, 60).replace(/^[ ,]+|[ ,]+$/g, ''); if (!t) throw new Error('A tag needs a name.'); return t; };
function standard(sims, at) { const v = at.map(a => a >= 0 ? sims[a] : 0), ok = v.filter((_, i) => at[i] >= 0); if (ok.length < 2) return v; const m = mean(ok), d = std(ok, m) + 1e-6; return v.map(x => (x - m) / d); }
const random = (s) => () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
function kmeans(x, k, rnd) {
  const c = [x[rnd() * x.length | 0]]; let who = [];
  while (c.length < k) { const d = x.map(v => Math.max(1e-6, 1 - Math.max(...c.map(y => dot(v, y)))) ** 2); let r = rnd() * d.reduce((a, b) => a + b, 0), i = 0; while (i < d.length - 1 && (r -= d[i]) > 0) i++; c.push(x[i]); }
  const near = () => x.map(v => { let b = 0, s = -9; c.forEach((y, j) => { const q = dot(v, y); if (q > s) { s = q; b = j; } }); return b; });
  for (let n = 0; n < 15; n++) { who = near(); for (let j = 0; j < k; j++) { const m = new Float32Array(DIM); let n = 0; who.forEach((w, i) => { if (w === j) { n++; for (let q = 0; q < DIM; q++) m[q] += x[i][q]; } }); if (n) c[j] = unit(m); } }
  return [near(), c];
}
const M64 = (1n << 64n) - 1n;
function mix(i, seed) { let x = (BigInt(i) * 0x9E3779B97F4A7C15n + BigInt(seed) * 0xBF58476D1CE4E5B9n) & M64; x = ((x ^ x >> 30n) * 0xBF58476D1CE4E5B9n) & M64; x = ((x ^ x >> 27n) * 0x94D049BB133111EBn) & M64; return x ^ x >> 31n; }

const STEER = [[0, 1, 'warm(?:er)?(?: colou?rs?| tones?| light)?'], [0, -1, 'cool(?:er)?(?: colou?rs?| tones?)?|cold(?:er)?(?: colou?rs?)?'], [1, 1, 'bright(?:er)?|lighter'], [1, -1, 'dark(?:er)?'], [2, 1, 'more colou?rful|more vivid'], [2, -1, 'muted|less colou?rful|paler?']];
export function steering(text) {
  let s = fold(text); const out = {};
  for (const [k, sign, pat] of STEER) { const t = s.replace(RegExp(`\\b(?:${pat})\\b`, 'g'), ' '); if (t !== s) { out[k] = sign; s = t; } }
  if (!Object.keys(out).length) return [{}, text];
  s = s.replace(/\b(?:(?:the )?same (?:atmosphere|mood|vibe|feeling|scene|style)|similar|but|with)\b/g, ' ');
  return [out, (s.match(/[\p{L}\p{M}\p{N}_]+/gu) || []).join(' ')];
}
