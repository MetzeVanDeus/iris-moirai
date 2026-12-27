// Sound, for those who ask for it: the score of the film, taken apart. Every place has its chord. Arriving plays the three lights as three notes, blue
// first and right, red last and left. A fall is a cloud of small glass, never a sliding tone. Every picture has a note of its own, always in the chord
// that is sounding. When nothing happens the chord thins out and leaves, and the audio device is let go.
const PADS = ['D', 'Em', 'A', 'Bm', 'G', 'Bb', 'D5'], GLASS = [57, 62, 67, 72, 77, 82, 87], FELT = [57, 64, 71, 78, 85];      // the table of tools/voices.py
const L = { pad: 10, glass: 3, felt: 1.4, low: 2, room: 3.5 }, GAP = .1, FADE = 2;
const D = [62, 64, 66, 69, 71], FAR = [62, 65, 67, 69, 72];                                                                      // five notes that never quarrel
const PLACES = [                                                                                                                 // depth, chord, notes of red, green, blue
  [0, 'D', [62, 69, 76], D], [1, 'Em', [71, 76, 79], [64, 66, 67, 71, 74]], [1.45, 'A', [69, 71, 76], [64, 66, 69, 71, 74]], [2, 'Bm', [66, 71, 74], D], [3, 'G', [67, 74, 81], [62, 66, 67, 69, 71]], [3.5, 'Bb', [65, 72, 76], FAR], [4, 'D5', [57, 62, 66], D],
];
const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), PAN = [-.62, 0, .62];
const nearest = (d) => PLACES.reduce((a, p) => Math.abs(p[0] - d) < Math.abs(a[0] - d) ? p : a);

export class Sound {
  constructor(ctx) { this.a = ctx || new AudioContext({ latencyHint: 'interactive' }); this.offline = !!ctx; this.on = false; this.muted = new Set(); this.last = {}; this.place = PLACES[0]; this.fast = 0; this.here = null; }

  async load(url = 'voices.mp3') {
    const r = await fetch(url); if (!r.ok) throw new Error(r.status); const b = await this.a.decodeAudioData(await r.arrayBuffer()), a = this.a, rate = b.sampleRate;
    const x = b.getChannelData(0); let top = 0, late = 0; for (let i = 0; i < .25 * rate; i++) if (Math.abs(x[i]) > top) { top = Math.abs(x[i]); late = i; }
    let at = .3 - .05 + late / rate; const cut = (s, ch = 2, gain = 1) => { const n = s * rate | 0, o = a.createBuffer(ch, n, rate), from = Math.round(at * rate); for (let c = 0; c < ch; c++) { const d = o.getChannelData(c), y = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (y[from + i] || 0) * gain; } at += s + GAP; return o; };
    this.pads = Object.fromEntries(PADS.map((n) => [n, this.#loop(cut(L.pad))])); this.glass = GLASS.map((m) => [m, cut(L.glass, 1)]); this.felt = FELT.map((m) => [m, cut(L.felt, 1)]); this.low = cut(L.low, 1);
    const g = (this.grain = a.createBuffer(1, .4 * rate | 0, rate)).getChannelData(0); for (let i = 0; i < g.length; i++) g[i] = Math.sin(2 * Math.PI * 440 * i / rate) * Math.sin(Math.PI * i / g.length) ** 2;
    // the desk: a dry path, the room, a bed that opens with movement, one gentle limiter
    const node = (k, set = {}) => { const n = a['create' + k](); for (const p in set) n[p].value !== undefined ? n[p].value = set[p] : n[p] = set[p]; return n; };
    this.out = node('Gain', { gain: 0 }); const limit = node('DynamicsCompressor', { threshold: -9, knee: 9, ratio: 5, attack: .004, release: .25 }); this.out.connect(limit).connect(a.destination);
    this.room = node('Convolver'); this.room.buffer = cut(L.room); this.wet = node('Gain', { gain: .9 }); this.room.connect(this.wet).connect(this.out);
    this.open = node('BiquadFilter', { type: 'lowpass', frequency: 900, Q: .3 }); this.life = node('Gain', { gain: 0 }); this.open.connect(this.life).connect(this.out);
  }
  #loop(b) {                                                                                                                      // the end is laid over the beginning
    const n = FADE * b.sampleRate | 0, m = b.length - n, o = this.a.createBuffer(2, m, b.sampleRate);
    for (let c = 0; c < 2; c++) { const x = b.getChannelData(c), y = o.getChannelData(c); y.set(x.subarray(0, m)); for (let i = 0; i < n; i++) { const u = i / n * Math.PI / 2; y[i] = x[i] * Math.sin(u) + x[m + i] * Math.cos(u); } } return o;
  }

  get #live() { return this.on && !this.muted.size && this.out; }
  #once(key, s) { const t = this.a.currentTime; if (t - (this.last[key] ?? -99) < s) return false; this.last[key] = t; return true; }
  #level() { const live = this.#live; this.out?.gain.setTargetAtTime(live ? .8 : 0, this.a.currentTime, live ? .35 : .25); }
  /** Something happened: the chord comes up, stays a while, thins out, leaves. */
  #stir() {
    if (!this.offline) { if (this.a.state === 'suspended') this.a.resume(); clearTimeout(this.sleep); this.sleep = setTimeout(() => this.a.suspend(), 26000); }
    if (!this.#once('stir', .3)) return; const t = this.a.currentTime, g = this.life.gain; g.cancelScheduledValues(t); g.setTargetAtTime(1, t, .9); g.setTargetAtTime(.45, t + 4, 1.5); g.setTargetAtTime(0, t + 9, 2.5);
  }
  #chord(name) {
    if (name === this.playing) return; this.playing = name; const a = this.a, t = a.currentTime, s = a.createBufferSource(), g = a.createGain(); s.buffer = this.pads[name]; s.loop = true; g.gain.value = 0; g.gain.setTargetAtTime(.42, t, .8);
    s.connect(g).connect(this.open); s.start(t, Math.random() * 6); if (this.bed) { this.bed.g.gain.cancelScheduledValues(t); this.bed.g.gain.setTargetAtTime(0, t, .9); this.bed.s.stop(t + 7); } this.bed = { s, g };
  }
  #play(buffer, rate, { t = 0, g = .1, pan = 0, wet = .5, hold = 0 } = {}) {
    const a = this.a, at = a.currentTime + t, s = a.createBufferSource(), v = a.createGain(), p = a.createStereoPanner(), w = a.createGain(); s.buffer = buffer; s.playbackRate.value = rate; v.gain.setValueAtTime(g, at); if (hold) v.gain.setTargetAtTime(0, at + hold, hold);
    p.pan.value = clamp(pan, -1, 1); w.gain.value = wet; s.connect(v).connect(p).connect(this.out); p.connect(w).connect(this.room); s.start(at); if (hold) s.stop(at + hold * 7);
  }
  #hit(set, m, o) { const [root, b] = set.reduce((x, y) => Math.abs(y[0] - m) < Math.abs(x[0] - m) ? y : x); this.#play(b, 2 ** ((m - root) / 12), o); }
  #three(notes, spread, g, t = 0) { for (let c = 0; c < 3; c++) this.#hit(this.glass, notes[c], { t: t + (2 - c) * spread, g: g * [.9, 1, .72][c], pan: PAN[c], wet: .8 }); }

  async toggle() {
    this.on = !this.on; if (!this.on) { this.#level(); clearTimeout(this.sleep); this.sleep = setTimeout(() => this.a.suspend(), 2500); return; }
    this.a.resume(); if (!this.out) await (this.loading ||= this.load().finally(() => this.loading = null)); this.begin();
  }
  begin() { this.#level(); if (!this.#live) return; this.#stir(); this.#chord(this.place[1]); this.#three(this.place[2], .1, .1, .15); this.here = this.place[0]; }
  /** Someone else is speaking (the film), or the page is not to be heard. */
  quiet(why, on) { if (on === this.muted.has(why)) return; on ? this.muted.add(why) : this.muted.delete(why); if (why === 'app' && on) this.out?.gain.setTargetAtTime(0, this.a.currentTime + 1.4, .8); else { this.out?.gain.cancelScheduledValues(this.a.currentTime); this.#level(); } if (this.#live) this.#stir(); }

  /** Called with every frame that is drawn: how deep, how fast. */
  follow(d, v, dt) {
    const p = nearest(d); if (!this.#live) { this.place = p; return; } const s = Math.abs(v), t = this.a.currentTime; this.fast = Math.max(s, this.fast * Math.exp(-dt * 1.2));
    if (s > .02) this.#stir(); if (this.#once('open', .05)) this.open.frequency.setTargetAtTime(900 + 2600 * clamp(s * 1.2, 0, 1), t, .25);
    if (s < 1.2 && p !== this.place) { this.place = p; } if (this.place[1] !== this.playing && this.#once('chord', .7)) this.#chord(this.place[1]);
    const off = Math.abs(d - p[0]); if (this.here != null && Math.abs(d - this.here) > .2) this.here = null;
    if (this.here == null && off < .05 && s < .3) { this.here = p[0]; this.place = p; this.#stir(); this.#chord(p[1]); const wide = p[0] === 2 ? .42 : .05 + .13 * clamp(this.fast, 0, 1); this.#three(p[2], wide, .17); if (p[0] % 1 === 0) this.#play(this.low, 1, { t: 2 * wide, g: .2, wet: .15 }); this.fast = 0; }
    // the fall: small glass, high where a mosaic begins and lower the further you are in it
    const u = d - Math.floor(d), many = s < .04 ? 0 : (3 + 34 * clamp(s, 0, 1.2)) * (.35 + .65 * Math.sin(Math.PI * u)); let n = many * Math.min(dt, .05); n = Math.floor(n) + (Math.random() < n % 1);
    while (n--) { const k = clamp(.95 - .7 * u + (Math.random() - .5) * .45, 0, 1) * 14 | 0, m = this.place[3][k % 5] + 12 * (k / 5 | 0) + (Math.random() < .2 ? 12 : 0); this.#play(this.grain, 2 ** ((m - 69) / 12) * 1, { t: Math.random() * .03, g: .03 * (.4 + .6 * Math.random()) * (1.25 - .05 * k), pan: (k / 14 - .5) * 1.5 + (Math.random() - .5) * .5, wet: .8 }); }
  }
  /** Every picture has a note; a quick sweep is a strum, not a rattle. Its colour chooses which, its brightness how high and how long; x is where it hangs, -1 to 1. */
  note(colour, x = 0, loud = false) {
    if (!this.#live) return; const t = this.a.currentTime, since = t - (this.last.note ?? -9); if (!loud && since < .15) return; const [r, g, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16) / 255), hi = Math.max(r, g, b), lo = Math.min(r, g, b), c = hi - lo, hue = !c ? 0 : (hi === r ? (g - b) / c + 6 : hi === g ? (b - r) / c + 2 : (r - g) / c + 4) % 6 / 6, light = .3 * r + .59 * g + .11 * b;
    const m = this.place[3][Math.min(4, hue * 5 | 0)] + 12 * Math.round(light * 1.6); if (!loud && m === this.same && since < .6) return; this.same = m; this.last.note = t; this.#stir(); this.#hit(loud ? this.glass : this.felt, m, { g: loud ? .13 : .085 * clamp(since / .45, .4, 1), pan: x * .8, wet: loud ? .8 : .45, hold: loud ? 0 : .22 + .5 * (1 - light) }); if (loud) this.#hit(this.glass, m + 12, { t: .05, g: .04, pan: x * .8, wet: .9 });
  }
  key() { if (!this.#live || !this.#once('key', .09)) return; this.#stir(); const s = this.place[3]; this.#hit(this.felt, s[Math.random() * 5 | 0] + 12 * (Math.random() < .4), { g: .035, pan: Math.random() * .6 - .3, wet: .2, hold: .1 }); }
  /** Answers light up one after another; the first is the clearest, and each witness that knew it adds its light. */
  found(who, n) {
    if (!this.#live || !n) return; this.#stir(); const [, , three, s] = this.place; ['words', 'image', 'prompt'].forEach((k, c) => { if (who[k] || !Object.keys(who).length && c === 1) this.#hit(this.glass, three[c], { t: (2 - c) * .05, g: .15, pan: PAN[c], wet: .7 }); });
    for (let i = 1; i < n; i++) this.#hit(this.glass, s[(i * 2) % 5] + 12, { t: .1 + i * .085, g: .05 * .86 ** i, pan: -.7 + 1.4 * i / n, wet: .85 });
  }
  /** Three lights become one. */
  merge() { if (!this.#live || !this.#once('merge', 4)) return; this.#stir(); this.#three([62, 69, 74], 0, .15); this.#play(this.low, 1, { g: .16, wet: .15 }); }
  /** Through the wall into IRIS: a run of glass, while the pictures fly to their places. IRIS itself is silent. */
  enter() { if (!this.#live) return; for (let i = 0; i < 10; i++) this.#hit(this.glass, this.place[3][i * 2 % 5] + 12 * (i * 2 / 5 | 0) - (i > 7 ? 12 : 0), { t: i * .055, g: .055, pan: -.8 + i * .17, wet: .8 }); }
}
