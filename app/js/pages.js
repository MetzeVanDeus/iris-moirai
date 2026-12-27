import { h, api, thumb, num, plural, bytes, date, toast, clamp } from './util.js';
import { menu, ask, confirm, show } from './inspector.js';
import { three } from './light.js';

const KIND = { local: 'This PC', removable: 'External drive', network: 'Network', optical: 'Disc' };
const and = (l) => l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l.at(-1);
const cap = (s) => s && s[0].toLocaleUpperCase('en') + s.slice(1);

/** Several pictures as one block: justified rows in their own proportions, nothing cropped. */
export function mosaic(items, { rows = items.length > 3 ? 2 : 1 } = {}) {
  const r = items.map(m => clamp((m.w || 1) / (m.h || 1), .3, 4));
  let cut = items.length;
  if (rows === 2) {
    const half = r.reduce((a, b) => a + b, 0) / 2; let s = 0, best = Infinity;
    r.forEach((x, i) => { s += x; if (i < r.length - 1 && Math.abs(s - half) < best) { best = Math.abs(s - half); cut = i + 1; } });
  }
  const line = (a, b) => h('div.mrow', items.slice(a, b).map((m, i) => h('span', { style: { 'flex-grow': r[a + i], 'aspect-ratio': r[a + i], '--c': m.c || '#333' } },
    h('img', { src: thumb(m.id, 'm', m.v), alt: '', loading: 'lazy', draggable: false, onload: (e) => e.target.classList.add('on') }))));
  return h('div.mosaic', line(0, cut), cut < items.length && line(cut));
}

export async function rediscover(page, seed, on) {
  page.replaceChildren(h('div.sheet-page', h('header.big', h('h1', 'Rediscover')), h('p.lede.wait', 'Looking through your work…')));
  const d = await api('rediscover?seed=' + seed);
  const fam = d.families.map((f, i) => h(`button.card.s${i % 5}`, { onclick: (e) => on.explore(f.refs, e.currentTarget), 'aria-label': `Explore ${and(f.name) || 'this family'}` }, mosaic(f.mosaic), h('span.cap', h('b', cap(f.name.join(', ')) || 'A family of its own'), h('i', num(f.count)))));
  page.replaceChildren(h('div.sheet-page',
    h('header.big', h('h1', 'Rediscover'), h('div', h('button', { onclick: () => on.reseed() }, 'Look again'))),
    fam.length ? [h('p.lede', 'Pictures that belong together, whatever folder they are in. Open one to walk outwards from it.'), h('div.cards', fam)]
      : h('p.lede', on.hasModel() ? 'Visual families appear once IRIS has looked at a dozen or more pictures.' : ['Visual families need the local model. ', h('button.link', { onclick: () => on.models() }, 'Set it up once'), ', or start from a palette.']),
    d.palettes.length > 0 && [h('h2', 'By palette'), h('div.palettes', d.palettes.map(p => h('button.pal', { onclick: () => on.query(p.q) }, h('span.stripe', p.colors.map(c => h('i', { style: { background: c } }))), mosaic(p.mosaic, { rows: 1 }), h('span.cap', h('b', cap(and(p.name))), h('i', num(p.count))))))],
    d.old.length > 0 && [h('h2', 'From further back'), h('div.old', d.old.map(o => h('button', { style: { 'flex-grow': o.w / o.h, 'aspect-ratio': o.w / o.h, '--c': o.c }, title: date(o.mtime), onclick: (e) => on.openIn(o.id, d.old, e.currentTarget) },
      h('img', { src: thumb(o.id, 'm', o.v), alt: `Picture from ${date(o.mtime)}`, loading: 'lazy', onload: (e) => e.target.classList.add('on') }))))]));
}

export async function collections(page, on) {
  page.replaceChildren(h('div.sheet-page', h('header.big', h('h1', 'Collections'))));
  const l = await api('collections'), again = () => collections(page, on);
  const card = (c, i) => h(`div.card.s${i % 5}`, h('button.face', { onclick: () => on.openState(c.state), 'aria-label': c.name }, c.mosaic.length ? mosaic(c.mosaic) : h('span.nothing', 'Nothing matches yet')),
    h('span.cap', h('b', c.name), h('i', num(c.count)), h('button.more', { title: 'Rename or delete', 'aria-label': `Options for ${c.name}`, onclick: (e) => menu(e.currentTarget, [
      ['Rename…', () => ask('Name this collection', c.name, (v) => api('collections', { id: c.id, name: v, state: c.state }).then(again))],
      ['Delete', () => api('collections/' + c.id, undefined, { method: 'DELETE' }).then(() => { again(); toast(`Deleted “${c.name}”. Your pictures are untouched.`, { label: 'Undo', action: () => api('collections', { name: c.name, state: c.state }).then(again) }); })]]) }, '…')));
  page.replaceChildren(h('div.sheet-page', h('header.big', h('h1', 'Collections')),
    l.length ? h('div.cards', l.map(card)) : h('div.lede', h('p', 'A collection is a search you want to keep. It stays alive: new pictures join it by themselves.'), h('p', 'Search for anything, or explore from a picture, then choose “Save collection” in the search panel.'), h('button.go', { onclick: () => on.search() }, 'Start a search')),
    l.some(c => c.waking) && h('p.dim', 'Some of these need the local model, which is waking up.')));
}

export async function tags(page, on) {
  const l = await api('tags');
  const rule = async (tag, x, say) => {
    await api('tag-rule', { tag, ...x }).catch(e => toast(e.message));
    if (say) toast(say, { label: 'Undo', action: () => rule(tag, { hidden: false }) });
    tags(page, on);
  };
  page.replaceChildren(h('div.sheet-page', h('header.big', h('h1', 'Tags')), h('p.lede', 'What IRIS sees, what your prompts ask for and what you added. Renaming to an existing name merges two tags. Your choices are kept when pictures are scanned again or models change.'),
    h('div.taglist', l.map(t => h('span.tag', { title: t.from.length ? `Includes ${t.from.join(', ')}` : '' }, h('button', { onclick: () => on.query(`tag:${/\s/.test(t.tag) ? `"${t.tag}"` : t.tag}`) }, t.tag, h('i', num(t.n) + (t.pinned ? ', pinned' : ''))),
      h('button.more', { title: 'Options', 'aria-label': `Options for ${t.tag}`, onclick: (e) => menu(e.currentTarget, [
        [t.pinned ? 'Unpin' : 'Pin to the search panel', () => rule(t.tag, { pinned: !t.pinned })],
        ['Rename or merge…', () => ask('Call this tag', t.tag, v => rule(t.tag, { target: v }))],
        ...t.from.map(f => [`Split off “${f}” again`, () => rule(f, { target: '' })]),
        ['Never show this tag', () => rule(t.tag, { hidden: true }, `“${t.tag}” is hidden.`)]]) }, '…'))))));
}

// ---- library and settings ---------------------------------------------------------------------------------------------------

export function adder(on) {
  const input = h('input', { type: 'text', placeholder: String.raw`D:\Art or \\nas\pictures`, 'aria-label': 'Folder path', spellcheck: false });
  const err = h('p.error', { hidden: true, role: 'alert' });
  const tell = (r) => { const m = r.errors?.join(' ') || ''; err.textContent = m; err.hidden = !m; if (r.added?.length) { input.value = ''; on.added(r.added); } };
  const pick = async (e) => { const b = e.currentTarget; b.disabled = true; try { tell(await api('libraries/pick', {})); } catch (x) { tell({ errors: [x.message] }); } b.disabled = false; };
  const add = (path) => api('libraries', { path }).then(tell, x => tell({ errors: [x.message] }));
  const places = h('div.places');
  api('places').then(l => places.replaceChildren(...l.filter(p => p.kind !== 'local').map(p => h('button', { title: `Add everything on ${p.root}`, onclick: () => add(p.root) }, `${KIND[p.kind] || 'Drive'}: `, p.label ? `${p.label} (${p.root.replace('\\', '')})` : p.root))), () => {});
  return h('div.adder', h('div.addrow', h('button.go', { onclick: pick }, 'Choose folders'), h('form', { onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) add(input.value); } }, input, h('button', 'Add path'))), places, err);
}

export function welcome(page, on) {
  page.replaceChildren(h('div.welcome', h('div.eye'), h('div.words', h('h1', 'Show IRIS where your pictures live'),
    h('p', 'Any folder works: on this PC, an external drive or a NAS. Your files stay where they are.'), adder(on),
    h('ul.promise', h('li', h('b', 'Your originals are only ever read.'), ' IRIS has no way to change, move or delete them, and puts nothing in your folders.'), h('li', h('b', 'Nothing leaves this computer.'), ' No account, no cloud, no usage reports.'), h('li', h('b', 'Drives may come and go.'), ' Previews and everything you mark stay with IRIS while a drive is away.')))));
}

export function library(page, s, prefs, on) {
  const x = s.index, u = s.understand, scanning = Object.keys(x.scanning).length, md = s.models;
  const sw = (key, title, hint) => h('label.switch', h('input', { type: 'checkbox', checked: !!prefs[key], onchange: (e) => on.pref({ [key]: e.target.checked }) }), h('span', h('b', title), h('i', hint)), h('span.state', { 'aria-hidden': 'true' }));
  const libs = s.libraries.map(l => h(`div.lib${l.online ? '' : '.off'}`, h('div', h('b', l.name), h('span.dim', `${KIND[l.kind] || 'Drive'}, ${l.path}`)),
    h('span.dim', !l.online ? `Not connected. ${plural(l.count, 'picture')} remembered.` : l.scanning ? 'Looking for pictures…' : [plural(l.count, 'picture'), l.left ? `${num(l.left)} still to read` : null, l.error].filter(Boolean).join(', ')),
    h('button.more', { title: 'Options', 'aria-label': `Options for ${l.name}`, onclick: (e) => menu(e.currentTarget, [
      ['Show only this', () => on.query(`library:"${l.name}"`)],
      l.online && ['Look for changes now', () => api('rescan', { id: l.id, force: false }).then(() => toast('Looking for changes.'))],
      l.online && ['Read all metadata again', () => api('rescan', { id: l.id, force: true }).then(() => toast('Reading again. Favorites and tags are kept.'))],
      ['Remove from IRIS…', () => confirm(`Remove “${l.name}” from IRIS?`, 'The files are not touched. Its previews and index are deleted. Favorites, tags and collections are kept and return if you add the folder again.', 'Remove', () => api('libraries/' + l.id, undefined, { method: 'DELETE' }).then(on.refresh))]]) }, '…')));

  const need = md.list.filter(m => !m.installed && !m.optional), dl = md.download;
  const setup = !md.runtime ? h('div.setup', h('p', 'Describe a picture and find it, explore what looks alike, go inside one. This needs a local model and its libraries. It all runs on this PC.'),
    h('p.dim', 'First the libraries: about 2.2 GB for an NVIDIA card, about 250 MB without one. IRIS closes, shows the progress in a window and opens again. Then it asks before it downloads the models (1.75 GB).'),
    h('button.go', { onclick: () => api('models/runtime', {}).then(() => on.bye(), e => toast(e.message)) }, 'Add search by meaning'))
    : dl.running ? h('div.setup', h('progress', { max: dl.total, value: dl.done }), h('p', `${bytes(dl.done)} of ${bytes(dl.total)}${dl.file ? `, ${dl.file}` : ''}`), h('button', { onclick: () => api('models/cancel', {}) }, 'Stop'))
    : need.length ? h('div.setup', h('p', 'Search by meaning, visual families and automatic tags use two open models that run on this PC. They are downloaded once; after that IRIS never needs the internet.'),
      h('table', md.list.filter(m => !m.optional).map(m => h('tr', h('td', h('b', m.title), h('span.dim', m.purpose)), h('td', m.source), h('td', m.license), h('td', m.installed ? 'Installed' : bytes(m.bytes))))),
      h('p.dim', `Saved to ${md.dest}`), dl.error && h('p.error', dl.error), h('button.go', { onclick: () => api('models/download', { names: need.map(m => m.id) }).then(on.refresh, e => toast(e.message)) }, `Download ${bytes(need.reduce((a, m) => a + m.bytes, 0))}`)) : null;
  const engine = { ready: `Awake${md.info.gpu ? ` on ${md.info.gpu}` : ' on the processor'}`, loading: 'Waking up', asleep: 'Asleep. No graphics memory in use.', failed: 'Could not start' }[md.state];

  const work = [];
  if (scanning) work.push(`looking for pictures (${num(Object.values(x.scanning).reduce((a, b) => a + b, 0))} found)`);
  if (x.meta_left) work.push(`${plural(x.meta_left, 'file')} to read`);
  if (x.pixels_left) work.push(`${plural(x.pixels_left, 'preview')} to make`);
  const think = md.available ? [u.prompts && `${plural(u.prompts, 'prompt')} to understand`, u.images && `${plural(u.images, 'picture')} to look at`].filter(Boolean) : [];
  const seg = (list, cur, set) => h('div.seg', list.map(([k, t]) => h(`button${cur === k ? '.on' : ''}`, { onclick: () => api('settings', set(k)).then(on.refresh) }, t)));

  page.replaceChildren(h('div.sheet-page.narrow',
    h('header.big', h('h1', 'Library')),
    h('section', libs, adder(on)),
    h('section', h('h2', 'Work in progress'),
      h('div.work', h('p', work.length ? cap(and(work)) + (x.paused ? '. Paused.' : '.') : `Everything is read. ${plural(x.total, 'picture')}. Those of one prompt and model share a place on the wall.`), h('button', { onclick: () => api('pause', { index: !x.paused }).then(on.refresh) }, x.paused ? 'Resume reading' : 'Pause reading')),
      md.runtime && need.length === 0 && h('div.work', h('p', think.length ? cap(and(think)) + (u.paused ? '. Paused.' : '. This runs in the background; the wall works meanwhile.') : 'Every picture and prompt is understood.'), h('button', { onclick: () => api('pause', { understand: !u.paused }).then(on.refresh) }, u.paused ? 'Resume understanding' : 'Pause understanding')),
      x.total > 0 && h('p.dim', `${Math.round(x.with_source / x.total * 100)}% of your files carry generation data (${num(x.with_source)} of ${num(x.total)}). ${num(x.with_prompt)} have a readable prompt, ${num(x.with_graph)} the full ComfyUI graph.`),
      x.damaged > 0 && h('details', { ontoggle: async (e) => { const d = e.currentTarget; if (d.open) d.lastChild.replaceChildren(...(await api('problems')).map(p => h('li', h('b', p.name), h('span.dim', ` ${p.error}`)))); } }, h('summary', `${plural(x.damaged, 'damaged file')} skipped`), h('ul.plainlist'))),
    h('section', { id: 'models' }, h('h2', 'Understanding'), setup,
      md.runtime && !need.length && [h('div.work', h('p', h('b', engine), md.info.note && h('span.dim', ` ${md.info.note}`), md.error && h('span.dim', ` ${md.error}`)), md.state === 'failed' && !dl.running && md.list.filter(m => m.optional && !m.installed).map(m => h('button', { title: `${m.source}, ${m.license}. Works in place of EmbeddingGemma 2, without idea tags.`, onclick: () => api('models/download', { names: [m.id] }).then(on.refresh, e => toast(e.message)) }, `Download ${m.title} instead, ${bytes(m.bytes)}`)), md.state === 'ready' && h('button', { onclick: () => api('models/release', {}).then(on.refresh) }, 'Free the graphics memory now')),
        h('div.work', h('p', 'Run on'), seg([['auto', 'Graphics card'], ['cpu', 'Processor'], ['off', 'Off']], md.mode, (engine) => ({ engine }))),
        h('div.work', h('p', 'Sleep when unused for'), seg([[60, '1 min'], [300, '5 min'], [1800, '30 min']], md.idle, (idle) => ({ idle })))]),
    h('section', h('h2', 'Comfort'),
      sw('strip', 'Filmstrip', 'Neighbours along the bottom of the viewer, gone when you rest'),
      sw('motion', 'Motion', 'Off makes every change instant. The Windows setting is always respected.'), sw('low', 'Low impact', 'No light between moving pictures, no reading ahead and no full-size pictures on the wall. For slow drives, or while you generate.')),
    h('section', h('h2', 'Kept for you'), h('p', 'Favorites, tags, corrections and collections are in one small file, apart from the index that can always be rebuilt:'), h('p.path', s.data + '\\annotations.db'), h('p.dim', 'To move IRIS to another PC, copy its whole folder. To upgrade, keep the data folder.'),
      h('div.acts', h('button', { onclick: () => on.page('tags') }, 'Manage tags'), h('button', { onclick: () => { on.pref({ recent: [] }); toast('Recent searches are forgotten.'); } }, 'Forget recent searches'), h('button', { onclick: async (e) => { const b = e.currentTarget, z = await api('usage'); b.replaceWith(h('p.dim', `Memory ${bytes(z.ram)}, model ${bytes(z.model_ram)}, graphics memory ${bytes(z.vram)}. On disk: previews ${bytes(z.thumbs)}, index ${bytes(z.index)}, your annotations ${bytes(z.annotations)}.`)); } }, 'Measure what IRIS uses'),
        h('button', { onclick: () => on.quit() }, 'Quit IRIS'))),
    h('p.dim.foot', `IRIS ${s.version}, built on Infinite Image Browsing by zanllp (MIT). The interface speaks MOIRAI. DM Sans typeface (OFL).`)));
}

// ---- sheets over the wall -----------------------------------------------------------------------------------------------------

const KEYS = [['Find', [['/', 'Search'], ['Esc', 'One step back'], ['M', 'Contents'], ['W', 'Dense or curated'], ['−  +', 'Smaller, larger (or Ctrl and wheel)'], ['S', 'Shuffle'], ['Arrows', 'Move between pictures'], ['Enter', 'Open'], ['Tab', 'Take the blue ending while typing']]],
  ['Any picture', [['F', 'Favorite'], ['E', 'Explore from here'], ['X', 'Pick as a reference (or Shift click)'], ['I', 'Details']]],
  ['Viewer', [['←  →', 'Previous, next'], ['1  0', 'Actual pixels, fit'], ['−  +', 'Zoom (or wheel)'], ['C', 'Compare A and B'], ['P', 'Slideshow'], ['T', 'Filmstrip'], ['H', 'Nothing but the picture'], ['G', 'Inside: the picture made of its relatives'], ['Shift  F', 'Fullscreen']]]];
const SYNTAX = [['model:klein lora:"film grain" cfg:4..6', 'Filters. Ranges work for cfg, steps, width, height and dates'], ['lora:"film grain"@0.6..0.9', 'A LoRA at a certain strength'], ['"rainy street" -tag:monochrome', 'Exact words, and something to leave out'], ['date:2026-11  before:2026-11-01  after:30d', 'When it was saved'],
  ['is:favorite  is:portrait  has:missing-prompt', 'Kinds of pictures'], ['seed:472918472', 'One generation'], ['color:teal  folder:Rain  negative:blurry', 'Measured colours, folders, negative prompts'], ['a quiet street at night, rain, warm windows', 'Or simply describe it, in most languages']];

function over(cls, title, ...kids) {
  document.querySelector('dialog.over')?.close();
  const d = h(`dialog.over.${cls}`, { 'aria-label': title, onclick: (e) => { if (e.target === d) d.close(); } }, ...kids, h('button.x', { title: 'Close (Esc)', onclick: () => d.close() }, 'Close'));
  d.tabIndex = -1; show(d); (d.querySelector('nav button') || d).focus(); for (const e of d.querySelectorAll('nav, h2')) three(e);
  return d;
}
export const shortcuts = () => over('keys', 'Keyboard', h('div.cols', KEYS.map(([t, l]) => h('div', h('h2', t), h('dl', l.map(([k, v]) => [h('dt', k.split('  ').map(x => h('kbd', x))), h('dd', v)]))))));
export const syntax = (run) => { const d = over('tips', 'Search tips', h('h2', 'Half a thought is enough'), h('div.tips-l', SYNTAX.map(([q, t]) => h('button', { onclick: () => { d.close(); run(q.split('  ')[0]); } }, h('code', q), h('span', t))))); return d; };
export function contents(s, on) {
  const go = (f) => () => { d.close(); f(); };
  const big = (t, n, f) => h('button', { onclick: go(f) }, h('span', t), n != null && h('i', num(n)));
  const d = over('contents', 'Contents', h('nav', big('All work', s?.index.total, on.all), big('Recently added', null, on.recent), big('Favorites', s?.favorites, on.favorites), big('Shuffle', null, on.shuffle), big('Rediscover', null, () => on.page('rediscover')), big('Collections', null, () => on.page('collections'))),
    h('div.minor', h('button', { onclick: go(() => on.page('library')) }, 'Library and settings'), h('button', { onclick: go(() => on.page('tags')) }, 'Tags'), h('button', { onclick: go(shortcuts) }, 'Keyboard'), h('button', { onclick: go(on.fullscreen) }, 'Fullscreen')));
  api('search', { sort: 'shuffle', seed: Math.floor(Math.random() * 1e6), limit: 1 }).then((r) => {          // one forgotten piece, on the way to somewhere else
    if (!d.isConnected || !r.ids.length) return;
    const id = r.ids[0], b = h('button.stray', { 'aria-label': 'Open this picture', onclick: go(() => on.stray(id, { id, w: r.w[0], h: r.h[0], c: r.c[0], v: r.v[id] })) }, h('img', { src: thumb(id, 'm', r.v[id]), alt: '', style: { 'aspect-ratio': r.w[0] / r.h[0] } }));
    d.append(b);
  }).catch(() => {});
  return d;
}
