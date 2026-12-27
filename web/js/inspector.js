import { light, three } from './light.js';
import { graph } from './source.js';
import { h, thumb, copy, date, bytes, num, api, toast, plural } from './util.js';

const quote = (s) => /[\s:"]/.test(s) ? `"${s.replaceAll('"', '')}"` : s;
const label = (s) => String(s).replace(/^.*[\\/]/, '').replace(/\.(safetensors|ckpt|pt|pth|bin|gguf|sft)$/i, '');
const FROM = { pixels: 'Seen in the picture', prompt: 'Asked for in the prompt', palette: 'Measured from its colours', you: 'Added by you' };

/** Everything known about one picture, in the order a person wonders about it. Every value leads somewhere. */
export function inspector(d, on) {
  const m = d.meta, sect = (title, ...kids) => h('section', title && h('h3', title), ...kids);
  const go = (q, text, title) => h('button.link', { onclick: () => on.filter(q), title: title || `Show everything with ${text}` }, text);
  const copyB = (text, what) => h('button.copy', { title: `Copy ${what}`, 'aria-label': `Copy ${what}`, onclick: () => copy(text, `Copied ${what}`) }, 'Copy');
  const w = on.why(d.id), out = [];

  if (w) out.push(sect('Why it is here', h('ul.whylist',
    w.exact && h('li', 'Its name or seed is exactly what you typed.'),
    w.words && h('li', w.words[1] === 'all' ? 'Every word you typed appears in its text.' : 'Some of your words appear in its text.'),
    w.prompt && h('li', `Its prompt is ${ordinal(w.prompt)} closest in meaning.`),
    w.image && h('li', `The picture itself is ${ordinal(w.image)} closest to ${on.anchored() ? 'your reference' : 'what you described'}.`))));

  if (d.prompt) out.push(sect(null, h('div.prompt', h('p.text', { tabIndex: 0 }, d.prompt), copyB(d.prompt, 'the prompt')),
    h('button', { onclick: () => on.says(d.id) }, 'More with a prompt like this')));
  else out.push(sect(null, h('p.none', d.source ? 'This file has generation data, but no prompt text in it.' : 'No generation data in this file. IRIS still knows what it looks like.')));
  if (d.negative) out.push(h('details', h('summary', 'Asked to avoid'), h('div.prompt', h('p.text.dim', d.negative), copyB(d.negative, 'the negative prompt'))));
  for (const n of m.notes || []) out.push(h('p.note', n));
  if (m.candidates) out.push(h('details', h('summary', `${m.candidates.length} possible branches`), ...m.candidates.map(c => h('div.cand', h('b', c.output), h('span', [c.model && label(c.model), c.seed && `seed ${c.seed}`].filter(Boolean).join(', ')), h('p', c.prompt)))));

  const stages = (m.stages || []).length > 1 ? m.stages : null, rows = [];
  const row = (k, ...v) => { if (v.flat().some(x => x != null && x !== false)) rows.push(h('dt', k), h('dd', ...v)); };
  if (!stages) row('Model', d.model && go(`model:${quote(label(d.model))}`, label(d.model), d.model));
  if (!stages && m.loras?.length) row('LoRAs', m.loras.map(l => h('span.pairv', go(`lora:${quote(label(l.name))}`, label(l.name), l.name), l.strength != null && h('i', +(+l.strength).toFixed(3)))));
  row('Seed', d.seed != null && [go(`seed:${d.seed}`, d.seed), copyB(d.seed, 'the seed')]);
  if (!stages) {
    row('Sampler', d.sampler && go(`sampler:${quote(d.sampler)}`, d.sampler), d.scheduler && go(`scheduler:${quote(d.scheduler)}`, d.scheduler));
    row('Steps', d.steps != null && go(`steps:${d.steps}`, String(d.steps)));
    row('CFG', d.cfg != null && go(`cfg:${d.cfg}`, String(d.cfg)));
    row('Denoise', m.denoise != null && m.denoise !== 1 && String(m.denoise));
  }
  row('VAE', (m.vae || []).map(v => go(`vae:${quote(label(v))}`, label(v), v)));
  row('Upscaler', (m.upscalers || []).map(v => go(`upscaler:${quote(label(v))}`, label(v), v)));
  for (const t of m.tools || []) row(t.name, h('span.set', Object.entries(t.settings).slice(0, 14).map(([k, v]) => `${k.replaceAll('_', ' ')} ${typeof v === 'number' ? +v.toFixed(4) : v}`).join(', ')));
  if (rows.length) out.push(sect('Made with', h('dl', rows)));
  if (stages) out.push(sect(null, h('ol.stages', stages.map(s => h('li', h('b', s.role), h('div', s.model && go(`model:${quote(label(s.model))}`, label(s.model), s.model),
    h('span', [s.steps != null && `${s.steps} steps`, s.cfg != null && `CFG ${s.cfg}`, s.sampler, s.scheduler, s.denoise != null && s.denoise !== 1 && `denoise ${s.denoise}`].filter(Boolean).join(', ')),
    s.loras.map(l => h('span.pairv', go(`lora:${quote(label(l.name))}`, label(l.name), l.name), l.strength != null && h('i', +(+l.strength).toFixed(3))))))))));
  if (m.evidence) out.push(sect('Mentioned in the workflow', h('p.dim', m.evidence.map(label).join(', '))));

  // what is seen, what was asked for and what you say are three different witnesses, so they are three lists
  const by = { pixels: [], prompt: [], you: [] };
  for (const t of d.tags) {
    if (t.sources.length === 1 && t.sources[0] === 'palette') continue;
    by[t.sources.includes('you') || (!t.sources.length) ? 'you' : t.sources.includes('pixels') ? 'pixels' : 'prompt'].push(t);
  }
  const chip = (t) => h(`span.tag${t.accepted ? '.sure' : ''}`, { title: t.sources.map(s => FROM[s]).join('. ') },
    h('button', { onclick: () => on.filter(`tag:${quote(t.tag)}`) }, t.tag, t.sources.includes('pixels') && t.sources.includes('prompt') && h('i', { title: 'In the picture and in the prompt' }, 'both')),
    h('button.more', { title: 'Keep, dismiss, rename…', 'aria-label': `Options for ${t.tag}`, onclick: (e) => tagMenu(e.currentTarget, t, d, on) }, '…'));
  const input = h('input', { type: 'text', placeholder: 'Add a tag', 'aria-label': 'Add a tag', list: 'known-tags', maxLength: 60, onkeydown: (e) => { if (e.key === 'Enter' && input.value.trim()) { on.tag(d.id, input.value, 'manual'); input.value = ''; } else if (e.key === 'Escape') { input.blur(); e.stopPropagation(); } } });
  out.push(h('section.tags',
    by.pixels.length > 0 && [h('h3', 'In the picture'), h('div.chips', by.pixels.map(chip))],
    by.prompt.length > 0 && [h('h3', 'From the prompt'), h('div.chips', by.prompt.map(chip))],
    h('h3', 'Yours'), h('div.chips', by.you.map(chip), input)));

  if (d.palette.length) out.push(sect('Colours', h('div.swatches', d.palette.map(([c, share]) => h('button', { style: { background: c, 'flex-grow': Math.max(.1, share) }, title: `${c}, ${Math.round(share * 100)}% of the picture. Click to copy.`, 'aria-label': `Copy ${c}`, onclick: () => copy(c, `Copied ${c}`) }))),
    h('div.chips.plain', d.tags.filter(t => t.sources.includes('palette')).map(t => go(`color:${quote(t.tag)}`, t.tag)))));

  if (d.stack.length > 1) {
    const kinds = new Set(Object.values(d.stack_why)), why = kinds.has('family') ? 'The same prompt and model, or nearly the same picture. Which came first is not known.' : kinds.has('near') ? 'Nearly the same picture.' : 'Exact copies.';
    out.push(sect(plural(d.stack.length, 'variation'), h('div.mates', d.stack.slice(0, 40).map(i => h(`button${i === d.id ? '.on' : ''}`, { onclick: () => on.openIn(i, d.stack), title: { copy: 'An exact copy', near: 'Nearly the same picture', family: 'Same prompt and model' }[d.stack_why[i]] }, h('img', { src: thumb(i, 's'), alt: '', loading: 'lazy' })))),
      h('p.dim', why), h('div.acts', h('button', { onclick: () => on.expand(d.id) }, 'Spread out'), h('button', { onclick: () => on.stack(d.id, 'cover') }, 'Use as cover'), h('button', { onclick: () => on.stack(d.id, 'ungroup') }, 'Take out of the stack'))));
  } else if (d.ungrouped) out.push(sect(null, h('button', { onclick: () => on.stack(d.id, 'regroup') }, 'Let this rejoin its variations')));

  const f = [];
  const fr = (k, v) => v && f.push(h('dt', k), h('dd', v));
  fr('Size', h('span', `${d.w} × ${d.h}, ${bytes(d.size)} ${d.format || ''}`));
  fr('Saved', h('button.link', { title: 'Everything from that day', onclick: () => on.filter(`date:${iso(d.mtime)}`) }, date(d.mtime, true)));
  fr('Folder', d.folder ? h('button.link', { onclick: () => on.filter(`folder:${quote(d.folder)}`) }, d.folder) : null);
  fr('Library', h('button.link', { onclick: () => on.filter(`library:${quote(d.library.name)}`) }, d.library.name + (d.library.online ? '' : ' (not connected)')));
  if (d.source) fr('Read from', `${{ comfyui: 'ComfyUI', a1111: 'A1111-style text', novelai: 'NovelAI', invokeai: 'InvokeAI', fooocus: 'Fooocus', swarmui: 'SwarmUI' }[d.source] || d.source} metadata${m.branch && !/^only/.test(m.branch) ? `, branch ${m.branch}` : ''}${m.output ? `, output ${m.output}` : ''}`);
  out.push(sect('File', h('p.fname', d.name), h('dl', f), h('div.acts',
    d.library.online && d.path && h('button', { onclick: () => api(`images/${d.id}/reveal`, {}).catch(e => toast(e.message)) }, 'Show in Explorer'),
    d.path && h('button', { onclick: () => copy(d.path, 'Copied the path') }, 'Copy path'),
    d.graph && h('button', { onclick: async () => copy(await graph(d.id), 'Copied the ComfyUI graph') }, 'Copy ComfyUI graph'),
    (d.prompt || d.seed) && h('button', { onclick: () => copy(settings(d), 'Copied all settings') }, 'Copy settings'))));
  return out;
}

function settings(d) {
  const m = d.meta, l = [d.prompt];
  if (d.negative) l.push(`Negative prompt: ${d.negative}`);
  l.push([d.model && `Model: ${d.model}`, d.seed != null && `Seed: ${d.seed}`, d.steps != null && `Steps: ${d.steps}`, d.cfg != null && `CFG: ${d.cfg}`, d.sampler && `Sampler: ${d.sampler}`, d.scheduler && `Scheduler: ${d.scheduler}`,
    ...(m.loras || []).map(x => `LoRA: ${x.name}${x.strength != null ? ` @ ${x.strength}` : ''}`), `Size: ${d.w}x${d.h}`].filter(Boolean).join(', '));
  return l.filter(Boolean).join('\n');
}
const iso = (t) => { const d = new Date(t * 1000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const ordinal = (n) => { const s = n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'; return n === 1 ? 'the' : `the ${num(n)}${s}`; };

function tagMenu(at, t, d, on) {
  const auto = t.sources.some(s => s !== 'you');
  menu(at, [
    auto && !t.accepted && ['Yes, that is right', () => on.tag(d.id, t.raw, 'accepted')],
    t.accepted && ['Take back my yes', () => on.tag(d.id, t.raw, null)],
    auto ? ['Not in this picture', () => on.tag(d.id, t.raw, 'dismissed')] : ['Remove', () => on.tag(d.id, t.raw, null)],
    [t.pinned ? 'Unpin' : 'Pin to the search panel', () => on.rule(t.tag, { pinned: !t.pinned })],
    ['Rename or merge everywhere…', () => ask('Call this tag', t.tag, (v) => on.rule(t.tag, { target: v }), 'Using the name of another tag merges the two. Nothing is lost: you can rename it back.')],
    auto && ['Never show this tag', () => on.rule(t.tag, { hidden: true })],
  ]);
}

/** A small menu beside a control. */
export function menu(at, items) {
  document.querySelector('.menu')?.remove();
  const r = at.getBoundingClientRect(), box = h('div.menu', { role: 'menu' }, items.filter(Boolean).map(([t, f, on]) => h(`button${on ? '.on' : ''}`, { role: 'menuitem', onclick: () => { close(); f(); } }, t)));
  const close = () => { box.remove(); removeEventListener('pointerdown', out, true); removeEventListener('keydown', key, true); at.isConnected && at.focus({ preventScroll: true }); light.release(); };
  const out = (e) => { if (!box.contains(e.target)) close(); };
  const key = (e) => {
    const all = [...box.children], i = all.indexOf(document.activeElement);
    if (e.key === 'Escape') close(); else if (e.key === 'ArrowDown') all[(i + 1) % all.length].focus(); else if (e.key === 'ArrowUp') all[(i - 1 + all.length) % all.length].focus(); else return;
    e.preventDefault(); e.stopPropagation();
  };
  document.body.append(box);
  box.style.left = Math.max(8, Math.min(r.left, innerWidth - box.offsetWidth - 8)) + 'px';
  box.style.top = (r.bottom + box.offsetHeight + 8 > innerHeight ? r.top - box.offsetHeight - 6 : r.bottom + 6) + 'px';
  addEventListener('pointerdown', out, true); addEventListener('keydown', key, true);
  box.firstChild.focus({ preventScroll: true });
}

/** Everything else is out of reach while a dialog is open. It is not in the browser's top layer, because the light could not lie over it there. */
export function show(d) {
  const rest = [...document.body.children].filter(e => e !== d && !e.inert && !e.matches('canvas, svg, .toasts, script')), back = document.activeElement;
  document.body.append(d); d.show(); for (const e of rest) e.inert = true;
  d.setAttribute('aria-modal', 'true');
  d.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); d.close(); } });
  d.addEventListener('close', () => { for (const e of rest) e.inert = false; d.remove(); if (back?.isConnected) back.focus({ preventScroll: true }); light.aim(null); });
}

/** One question, one line. */
export function ask(title, value, f, hint) {
  const i = h('input', { type: 'text', value, maxLength: 80, 'aria-label': title });
  const d = h('dialog.ask', h('form', { method: 'dialog', onsubmit: () => { if (i.value.trim()) f(i.value.trim()); } }, h('h2', title), i, hint && h('p', hint), h('div', h('button.go', 'Save'), h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'))));
  show(d); i.focus(); i.select(); three(d.querySelector('h2'));
}
export function confirm(title, hint, yes, f) {
  const b = h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), d = h('dialog.ask', h('form', { method: 'dialog' }, h('h2', title), h('p', hint), h('div', h('button.go', { onclick: f }, yes), b)));
  show(d); b.focus(); three(d.querySelector('h2'));
}
