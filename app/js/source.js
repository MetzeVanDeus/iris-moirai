// On the website this file takes the place of web/js/source.js. The interface is the same; its questions are answered here in the page,
// from a fixed collection, and never sent anywhere. What you mark stays in this browser.
import { Engine } from './engine.js';
import { speaker } from './say.js';
import { h, num, toast } from './util.js';

const at = (p) => new URL('../../demo/' + p, import.meta.url).href, KEY = 'iris-demonstration';
const get = async (p, kind) => { const r = await fetch(at(p)); if (!r.ok) throw new Error(`${p}: ${r.status}`); return r[kind](); };
const kept = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const keep = (m) => { try { localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* a private window: it lasts as long as the page */ } };

let made = null;
/** Everything the answers need: about 3 MB, fetched once, when someone first asks. */
export const ready = () => made ||= Promise.all([get('index.json', 'json'), get('vectors.bin', 'arrayBuffer'), get('say.json', 'json'), get('say.bin', 'arrayBuffer')])
  .then(([d, v, sj, sb]) => new Engine(d, v, speaker(sj, sb), kept(), keep), (e) => { made = null; throw e; });

export const thumb = (id, size) => at(`${size}/${id}.webp`);
export const file = (id) => at(`l/${id}.webp`);
export const graph = async (id) => JSON.stringify((await get('graphs.json', 'json'))[id], null, 2);

const bell = new EventTarget();                                     // what the server would call out
export const events = () => { setTimeout(() => bell.dispatchEvent(new Event('hello'))); return bell; };
const changed = (what = 'changed') => { bell.dispatchEvent(new Event(what)); return {}; };

const state = (e) => ({
  version: e.d.version, libraries: [{ id: 1, name: e.name, path: '', kind: 'local', label: '', online: true, scanned: 1, error: null, count: e.images.length, left: 0, scanning: false }],
  index: { total: e.images.length, meta_left: 0, pixels_left: 0, scanning: {}, paused: false, with_source: e.images.length, with_prompt: e.images.length, with_graph: e.images.length, damaged: 0 },
  understand: { images: 0, prompts: 0, paused: false, seen: true }, models: { list: [], state: 'ready', mode: 'auto', info: {}, download: {}, runtime: true, available: true, idle: 0 },
  favorites: Object.keys(e.mine.fav).length, data: '', ui: e.mine.ui,
});

/** The same questions and answers as iris/server.py. */
export async function api(path, body, { method, signal } = {}) {
  const e = await ready(); if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const [p, query] = path.split('?'), q = new URLSearchParams(query), [room, id] = p.split('/');
  if (room === 'search') return e.search(body);
  if (room === 'state') return state(e);
  if (room === 'suggest') return e.suggest(q.get('q') || '');
  if (room === 'images') { const d = e.details(id); if (!d) throw Object.assign(new Error('That picture is no longer in the index.'), { status: 404 }); return d; }
  if (room === 'rediscover') return e.rediscover(+q.get('seed') || 0);
  if (room === 'favorite') { e.favorite(body.ids, body.on); return {}; }
  if (room === 'tag') { e.tag(body.ids, body.tag, body.state); return {}; }
  if (room === 'tags') return e.allTags(q.get('q') || '');
  if (room === 'tag-rule') { e.rule(body.tag, body); return changed(); }
  if (room === 'stack') { e.stack(body.id, body.do); return changed(); }
  if (room === 'collections') { if (method === 'DELETE') { e.dropCollection(+id); return {}; } return body ? { id: e.saveCollection(body.name || '', body.state || {}, body.id) } : e.collections(); }
  if (room === 'settings') { Object.assign(e.mine.ui, body.ui); e.save(); return {}; }
  if (room === 'visible') return {};
  throw new Error('This belongs to the installed IRIS.');
}

/** The one room that differs: here are no folders to add and no model to manage, so it says what this is instead. */
function library(page, s, prefs, on) {
  const sw = (key, title, hint) => h('label.switch', h('input', { type: 'checkbox', checked: !!prefs[key], onchange: (e) => on.pref({ [key]: e.target.checked }) }), h('span', h('b', title), h('i', hint)), h('span.state', { 'aria-hidden': 'true' }));
  const forget = async () => (await import('./inspector.js')).confirm('Forget everything you marked here?', 'Favorites, tags, collections and settings of this demonstration are deleted from this browser.', 'Forget', () => { localStorage.removeItem(KEY); location.assign(location.pathname + '#/'); location.reload(); });
  page.replaceChildren(h('div.sheet-page.narrow', h('header.big', h('h1', 'This is a demonstration')),
    h('section', h('p.lede', `The interface is the real one. It is showing ${num(s.index.total)} pictures made for this page, and everything it answers is worked out in your browser. Nothing you type or mark is sent anywhere.`)),
    h('section', h('h2', 'What is different at home'), h('ul.plainlist.differs',
      h('li', h('b', 'Your pictures'), ' instead of these: any folder, drive or NAS, read and never changed.'),
      h('li', h('b', 'The full model'), ' for search by meaning. Here a very small one stands in, taught by it. It understands short descriptions in English, and is right less often.'),
      h('li', h('b', 'Untouched originals.'), ' Here pictures are compressed for the web, at up to 1600 pixels.'),
      h('li', h('b', 'Every size of library.'), ' Going inside a picture gets better with every thousand you own.')),
      h('div.acts', h('a.go', { href: 'https://github.com/MetzeVanDeus/iris-moirai/releases/latest' }, 'Download IRIS for Windows'))),
    h('section', h('h2', 'Comfort'), sw('strip', 'Filmstrip', 'Neighbours along the bottom of the viewer, gone when you rest'), sw('motion', 'Motion', 'Off makes every change instant. The setting of your system is always respected.'), sw('low', 'Low impact', 'No light between moving pictures and no reading ahead. For slow connections and small batteries.')),
    h('section', h('h2', 'Kept for you'), h('p', 'Favorites, tags and collections stay in this browser until you forget them.'), h('div.acts', h('button', { onclick: () => on.page('tags') }, 'Manage tags'), h('button', { onclick: () => { on.pref({ recent: [] }); toast('Recent searches are forgotten.'); } }, 'Forget recent searches'), h('button', { onclick: forget }, 'Forget everything'))),
    h('p.dim.foot', `IRIS ${s.version}. Pictures made with FLUX.2 [klein] 4B (Apache 2.0).`)));
}
export const own = { library };
