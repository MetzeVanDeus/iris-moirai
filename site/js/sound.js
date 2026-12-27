// Sound, for those who ask for it. Three voices, one for each light. When the lights agree they sing one note; the further they part, the
// further the voices do. Going down is a tone that falls and never arrives. At rest there is silence, because nothing is happening.
const BASE = 73.42, DEEP = 7;                                       // D2, and how many octaves are stacked for the endless fall

export class Sound {
  constructor() { this.on = false; this.level = 0; this.pos = 0; this.last = 0; }
  #build() {
    const a = this.a = new AudioContext(), g = this.out = a.createGain(); g.gain.value = 0;
    const len = 3.2 * a.sampleRate | 0, ir = a.createBuffer(2, len, a.sampleRate); for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / len * 6.5); }
    const room = a.createConvolver(), wet = a.createGain(), soft = a.createBiquadFilter(); room.buffer = ir; wet.gain.value = .5; soft.type = 'lowpass'; soft.frequency.value = 1500; this.soft = soft;
    soft.connect(g); soft.connect(room); room.connect(wet); wet.connect(g); g.connect(a.destination);
    this.voices = [-.7, 0, .7].map((p) => { const pan = a.createStereoPanner(); pan.pan.value = p; pan.connect(soft); return Array.from({ length: DEEP }, (_, i) => { const o = a.createOscillator(), v = a.createGain(); o.type = i > 3 ? 'sine' : 'triangle'; v.gain.value = 0; o.connect(v); v.connect(pan); o.start(); return { o, v }; }); });
  }
  toggle() {
    if (!this.a) this.#build(); this.on = !this.on; this.a.resume();
    if (this.on) { this.level = .5; this.#set(0, [0, 0, 0]); this.settle(); } else this.out.gain.setTargetAtTime(0, this.a.currentTime, .15); return this.on;
  }
  duck(on) { this.ducked = on; if (this.a) this.out.gain.setTargetAtTime(0, this.a.currentTime, .2); }
  quiet(on) { this.duck(on); }
  settle() { clearTimeout(this.t); this.t = setTimeout(() => this.out.gain.setTargetAtTime(0, this.a.currentTime, .9), 160); }
  /** Called with every frame that is drawn: how deep, how fast, how far apart. */
  follow(view, dt) {
    if (!this.on || this.ducked) return; const v = Math.abs(view.vd[1]), want = Math.min(1, v * 1.5 + (view.part || 0) * 6);
    this.level += (want - this.level) * (1 - Math.exp(-dt * (want > this.level ? 9 : 3))); this.#set(view.d[1], view.d.map(d => d - view.d[1])); this.settle();
  }
  #set(depth, off) {
    const t = this.a.currentTime; this.out.gain.setTargetAtTime(.16 * this.level, t, .06); this.soft.frequency.setTargetAtTime(500 + 2400 * this.level, t, .1);
    this.voices.forEach((l, c) => l.forEach(({ o, v }, i) => { const p = ((i - depth * 1.5 + off[c] * 14) % DEEP + DEEP) % DEEP, x = p / DEEP; o.frequency.setTargetAtTime(BASE / 2 * 2 ** p, t, .03); v.gain.setTargetAtTime(Math.sin(Math.PI * x) ** 2 / (2.2 + p), t, x < .04 || x > .96 ? .005 : .05); }));
  }
}
