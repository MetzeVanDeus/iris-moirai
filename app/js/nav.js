// Where you are. Every place is a history entry, so Back always means "exactly what I had before".
export const START = { page: 'wall', q: '', mode: 'all', refs: [], blend: .5, sources: null, sort: 'new', seed: 0, trail: [], open: null, tag: null };
const kept = new Map();          // entry key -> whatever the wall wants to find again (results, anchor)
const PAGES = ['wall', 'rediscover', 'collections', 'tags', 'library', 'welcome'];
let serial = Date.now(), listener = () => {};

export const nav = {
  state: { ...START }, key: 0,
  onchange(f) { listener = f; },

  /** Go somewhere. `replace` refines the current place instead of leaving it. */
  go(patch, { replace = false, how = 'go', from = null } = {}) {
    const prev = this.state, next = { ...prev, ...patch };
    if (JSON.stringify(prev) === JSON.stringify(next)) return;
    if (!replace) { this.depth++; this.key = ++serial; }
    this.state = next;
    history[replace ? 'replaceState' : 'pushState']({ s: next, k: this.key, d: this.depth }, '', url(next));
    listener(prev, next, { how: replace ? 'refine' : how, from });
  },
  /** One step back if IRIS made this step, otherwise home. */
  back(fallback = START) { if (this.depth > 0) history.back(); else this.go(fallback, { how: 'back' }); },
  jump(n) { history.go(n); },
  keep(data) { kept.set(this.key, { ...kept.get(this.key), ...data }); if (kept.size > 40) kept.delete(kept.keys().next().value); },
  kept(key = this.key) { return kept.get(key); },
  forget() { for (const v of kept.values()) v.stale = true; },
  depth: 0,

  start() {
    const h = history.state;
    if (h?.s) { this.state = { ...START, ...h.s }; this.key = h.k; this.depth = h.d || 0; }
    else { this.state = parse(location.hash); this.key = ++serial; this.depth = 0; }
    history.replaceState({ s: this.state, k: this.key, d: this.depth }, '', url(this.state));
    history.scrollRestoration = 'manual';
    addEventListener('popstate', (e) => {
      const prev = this.state;
      if (!e.state?.s) { this.state = parse(location.hash); this.key = ++serial; history.replaceState({ s: this.state, k: this.key, d: this.depth }, '', url(this.state)); }
      else { this.state = { ...START, ...e.state.s }; this.key = e.state.k; this.depth = e.state.d || 0; }
      listener(prev, this.state, { how: 'back' });
    });
    listener(null, this.state, { how: 'start' });
  },
};

/** The address leaves out the words of a search, because browsers write addresses into their history. Reload, Back and Forward still have them. */
export function url(s) {
  const p = new URLSearchParams();
  for (const k of ['mode', 'sort', 'seed', 'open', 'blend', 'tag']) if (s[k] != null && s[k] !== START[k]) p.set(k, s[k]);
  for (const k of ['refs', 'sources']) if (s[k]?.length) p.set(k, s[k].join(','));
  const q = p.toString();
  return '#/' + (s.page === 'wall' ? '' : s.page) + (q ? '?' + q : '');
}

export function parse(hash) {
  const [page, q] = hash.replace(/^#\/?/, '').split('?'), p = new URLSearchParams(q || ''), s = { ...START, page: PAGES.includes(page) ? page : 'wall' };
  for (const k of ['q', 'mode', 'sort', 'tag']) if (p.has(k)) s[k] = p.get(k);
  for (const k of ['seed', 'open', 'blend']) if (p.has(k) && Number.isFinite(+p.get(k))) s[k] = +p.get(k);
  if (p.has('refs')) s.refs = p.get('refs').split(',').map(Number).filter(Boolean);
  if (p.has('sources')) s.sources = p.get('sources').split(',');
  return s;
}
/** Same wall, ignoring what is open on top of it. */
export const sameWall = (a, b) => a && b && ['page', 'q', 'mode', 'blend', 'sort', 'seed', 'tag'].every(k => a[k] === b[k]) && String(a.refs) === String(b.refs) && String(a.sources) === String(b.sources);
