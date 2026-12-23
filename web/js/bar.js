import { h, api, debounce, num } from './util.js';
import { light, place, three } from './light.js';

const MODES = [['all', 'All', 'Words, prompt meaning and the picture itself, printed over each other'], ['looks', 'Looks like', 'Only what the pictures show'], ['says', 'Prompt says', 'Only what the prompts ask for'], ['exact', 'Exact', 'Only pictures that contain every word']];
// the three witnesses are the three lights: what was written, what is there, what was meant
const SOURCES = [['words', 'words', 'red'], ['image', 'the picture', 'green'], ['prompt', 'prompt meaning', 'blue']];

/** The band: where the body lives, what is being asked, and how the wall is laid out. Words only. */
export class Bar {
  constructor(on) {
    this.on = on; this.sel = -1; this.seq = 0; this.list = [];
    this.input = h('input', { type: 'text', placeholder: 'Search your work', 'aria-label': 'Search your work', autocomplete: 'off', spellcheck: false, enterKeyHint: 'search',
      oninput: () => { this.sel = -1; this.#ghost(); this.on.type(this.input.value); this.suggest(); }, onfocus: () => this.open(), onkeydown: (e) => this.#key(e) });
    this.root = h('div.bar',
      this.panel = h('div.panel', { hidden: true }),
      h('div.band',
        this.chips = h('div.chiprow'),
        h('div.line',
          h('button.brand', { title: 'Contents (M)', 'aria-label': 'IRIS, contents', onclick: () => on.contents() }, h('span', 'IRIS')), this.home = h('i.home'),
          h('label.field', h('span.type', this.ghost = h('span.ghost', { 'aria-hidden': 'true' }), this.input), this.count = h('output')),
          this.clear = h('button', { title: 'Clear search', hidden: true, onclick: () => on.reset() }, 'Clear'),
          this.soon = h('span.soon', { role: 'status', hidden: true }),
          h('div.tools',
            this.bWall = h('button', { title: 'Dense wall (W)', onclick: () => on.layout('wall') }, 'Dense'),
            this.bCur = h('button', { title: 'Curated layout (W)', onclick: () => on.layout('curated') }, 'Curated'),
            this.size = h('input.size', { type: 'range', min: 0, max: 1, step: .001, title: 'Size (− and +, or Ctrl and wheel)', 'aria-label': 'Picture size', oninput: () => on.density(+this.size.value) }),
            h('button', { title: 'Shuffle (S)', onclick: () => on.shuffle() }, 'Shuffle')))));
    document.body.append(this.root);
    this.ask = debounce(async () => {
      const n = ++this.seq, q = this.input.value, l = await api('suggest?q=' + encodeURIComponent(q)).catch(() => []);
      if (n === this.seq && this.isOpen && q === this.input.value) { this.list = q ? l : []; this.#ghost(); this.#panel(); }
    }, 70);
    addEventListener('pointerdown', (e) => { if (this.isOpen && !this.root.contains(e.target) && !e.target.closest('.menu, dialog')) this.shut(); });
  }
  get isOpen() { return !this.panel.hidden; }
  open() { this.root.classList.add('active'); this.panel.hidden = false; this.#panel(); this.suggest(); if (!this.tags) api('tags').then(t => { this.tags = t; if (this.isOpen) this.#panel(); }, () => {}); }
  shut() { this.panel.hidden = true; this.root.classList.remove('active'); this.sel = -1; this.list = []; this.#ghost(); if (document.activeElement === this.input) this.input.blur(); }
  focus() { this.show(); this.input.focus(); this.input.select(); }
  suggest() { this.ask(); }
  show() { this.root.classList.remove('away'); }
  hide() { if (!this.isOpen) this.root.classList.add('away'); }

  /** Blue is what has not been said yet: the likeliest end of the word being typed. */
  #ghost() {
    const v = this.input.value, word = v.split(' ').at(-1).replace(/^-/, '').split(':').at(-1).replace('"', '').toLocaleLowerCase();
    const x = word.length > 1 && this.isOpen ? this.list.find(s => s.text.toLocaleLowerCase().startsWith(word) && s.text.length > word.length) : null;
    this.next = x || null;
    this.ghost.replaceChildren(...(x ? [h('i', v), h('em', x.text.slice(word.length))] : []));
  }
  #take(x) {
    this.input.value = x.q; this.sel = -1; this.input.focus(); this.input.setSelectionRange(x.q.length, x.q.length);
    if (x.kind === 'filter') { this.suggest(); this.on.type(x.q); } else { this.on.query(x.q); this.input.value = x.q; this.list = []; this.#panel(); }
    this.#ghost();
  }
  #key(e) {
    const items = [...this.panel.querySelectorAll('.sugg')], end = this.input.selectionStart === this.input.value.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!items.length) return;
      e.preventDefault();
      this.sel = e.key === 'ArrowUp' ? (this.sel <= 0 ? items.length : this.sel) - 1 : (this.sel + 1) % items.length;
      items.forEach((b, i) => b.classList.toggle('on', i === this.sel)); light.hold(); light.aim(place(items[this.sel]));
    } else if (e.key === 'Tab' && !e.shiftKey && this.sel < 0 && this.next && end) { e.preventDefault(); this.#take(this.next); }
    else if (e.key === 'Enter' || (e.key === 'Tab' && this.sel >= 0)) {
      e.preventDefault();
      if (this.sel >= 0) items[this.sel].click(); else { this.on.commit(this.input.value); this.shut(); this.on.toWall(); }
    } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.shut(); }
  }

  set(state, r) {
    this.state = state;
    if (document.activeElement !== this.input) this.input.value = state.q;
    this.input.placeholder = state.refs.length ? 'Steer it: warmer colours, in winter' : 'Search your work';
    this.clear.hidden = !(state.q || state.refs.length);
    this.result(r);
  }
  result(r) {
    this.r = r;
    const s = this.state, asked = s.q || s.refs.length, n = r && asked ? num(r.total) : '';
    if (this.count.textContent !== n) { this.count.textContent = n; if (n) three(this.count, { dx: 0, dy: 10 }); }
    const drop = (raw) => this.on.query(s.q.replace(raw, ' ').replace(/\s+/g, ' ').trim());
    const row = [];
    if (r) {
      for (const c of r.chips) row.push(h(`button.chip${c.neg ? '.neg' : ''}`, { title: 'Remove', 'aria-label': `Remove ${c.label}`, onclick: () => drop(c.raw) }, c.label));
      for (const w of r.warnings) row.push(h('span', w.message), w.fix && h('button', { onclick: () => this.on.query(s.q.replace(w.raw, w.fix)) }, `Use ${w.fix}`));
      for (const w of r.steer || []) row.push(h('span', { title: 'Measured from the colours of each picture' }, w));
      if (r.semantic === 'waking') row.push(h('span.wait', 'The local model is waking. Word matches come first.'));
      if (asked && r.found > r.total) row.push(h('span', { title: 'Pictures of one prompt and model share a place. Open one and choose Details to see them all.' }, `${num(r.found - r.total)} more behind these, as variations`));
      if (r.semantic === 'off' && r.free && (s.mode === 'all' || s.mode === 'exact')) row.push(h('span', 'Searching by words only.'), h('button', { onclick: () => this.on.models() }, 'Set up search by meaning'));
      if (r.semantic === 'failed') row.push(h('span', 'The local model did not answer, so these are word matches.'));
    }
    const was = this.chips.textContent; this.chips.replaceChildren(...row.filter(Boolean));
    if (row.length && this.chips.textContent !== was) three(this.chips);
    if (this.isOpen) this.#panel();
  }

  #panel() {
    const s = this.state, r = this.r, kids = [], asked = !!s.q || s.refs.length > 0;
    if (this.list.length && this.input.value) kids.push(h('div.suggs.next', { role: 'listbox' }, this.list.map((x, i) => h(`button.sugg${i === this.sel ? '.on' : ''}`, { role: 'option', tabIndex: -1, onclick: () => this.#take(x) }, h('span', x.text), h('em', x.n != null ? `${x.kind} ${num(x.n)}` : x.kind)))));
    else if (!this.input.value && !s.refs.length) {
      const recent = this.on.recent();
      if (recent.length) kids.push(h('div.suggs.past', recent.map(q => h('button.sugg', { tabIndex: -1, onclick: () => { this.on.query(q); this.shut(); } }, h('span', q)))));
      if (this.tags?.length) kids.push(h('div.cloud', this.tags.slice(0, 22).map(t => h('button', { tabIndex: -1, title: t.pinned ? 'Pinned' : null, onclick: () => { this.on.query(`tag:${/\s/.test(t.tag) ? `"${t.tag}"` : t.tag}`); this.shut(); } }, t.tag))));
    }
    const muted = s.sources, deaf = r?.semantic === 'off' && r.free;                      // no model: only the words can answer, and only they are lit
    kids.push(h('div.modes', { role: 'radiogroup', 'aria-label': 'What to search' },
      h('div.seg', MODES.map(([k, t, title]) => h(`button${s.mode === k ? '.on' : ''}`, { role: 'radio', 'aria-checked': String(s.mode === k), title, onclick: () => this.on.mode(k) }, t))),
      s.mode === 'all' && h('div.sources', h('span', 'Listening to'), SOURCES.map(([k, t, c]) => { if (deaf && k !== 'words') return h('button.deaf', { disabled: true, title: 'Needs the local model' }, t); const off = muted && !muted.includes(k); return h(`button.${c}${off ? '.off' : ''}`, { 'aria-pressed': String(!off), title: off ? 'Listen to this again' : 'Leave this out of the blend', onclick: () => this.on.source(k) }, t); })),
      h('span.grow'),
      asked && r && h('button', { onclick: () => this.on.save() }, 'Save collection'),
      h('button', { onclick: () => this.on.syntax() }, 'Tips')));
    this.panel.replaceChildren(...kids);
  }
  prefs(p, norm) {
    for (const [b, on] of [[this.bWall, p.layout === 'wall'], [this.bCur, p.layout === 'curated']]) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
    if (document.activeElement !== this.size) this.size.value = norm;
  }
  progress(text) { this.soon.hidden = !text; if (this.soon.textContent !== text) this.soon.textContent = text; }
}
