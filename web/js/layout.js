// Pure geometry. Takes aspect ratios, returns rectangles; never touches the page. Every picture keeps its own proportions.

/** Dense columns, shortest first. `lead` lets the first n pictures span several columns (the anchors of an exploration). */
export function masonry(ratio, { width, target, gap, top = 0, lead = 0 }) {
  const n = ratio.length, cols = Math.max(1, Math.round((width + gap) / (target + gap)));
  const cw = (width - gap * (cols - 1)) / cols;
  const x = new Float32Array(n), y = new Float64Array(n), w = new Float32Array(n), h = new Float32Array(n);
  const at = new Float64Array(cols).fill(top);
  for (let i = 0; i < n; i++) {
    let span = 1, c = 0;
    if (i < lead && cols > 3) {
      span = Math.min(Math.round(cols * (lead === 1 ? .38 : .28)) || 1, ratio[i] > 1.3 ? 4 : 3, cols - 1);
      span = Math.max(2, span);
      let best = Infinity;
      for (let k = 0; k + span <= cols; k++) {
        const t = Math.max(...at.subarray(k, k + span));
        if (t < best - .5) { best = t; c = k; }
      }
    } else for (let k = 1; k < cols; k++) if (at[k] < at[c] - .5) c = k;
    w[i] = cw * span + gap * (span - 1);
    h[i] = w[i] / ratio[i];
    x[i] = c * (cw + gap);
    y[i] = span > 1 ? Math.max(...at.subarray(c, c + span)) : at[c];
    at.fill(y[i] + h[i] + gap, c, c + span);
  }
  return { x, y, w, h, height: Math.max(...at) - gap, low: Math.min(...at) - gap, cols };
}

/** An editorial sequence: heroes, a large piece with companions, diptychs and quiet runs, with room to breathe.
 *  The order of pictures is kept within each movement of a few pieces, and the same input always gives the same composition. */
export function curated(ratio, { width: W, vh, target, gap, top = 0, weight = null }) {
  const n = ratio.length;
  const x = new Float32Array(n), y = new Float64Array(n), w = new Float32Array(n), h = new Float32Array(n);
  const wide = W > 760;
  const size = Math.min(1.25, Math.max(.45, target / 320));         // the density control
  const air = Math.round((wide ? 34 : 14) + 46 * size * (wide ? 1 : .4));
  const g = Math.max(gap, Math.round(8 + 10 * size));
  const m = wide ? Math.round(W * .045) : gap;
  const inner = W - 2 * m, tall = vh * Math.min(1, .58 + .36 * size);
  let i = 0, at = top, step = 0;
  const put = (k, X, Y, wd) => { x[k] = X; y[k] = Y; w[k] = wd; h[k] = wd / ratio[k]; };
  const row = (ids, left, room, max, align = .5) => {               // same height, justified to `room`, never taller than `max`
    const sum = ids.reduce((s, k) => s + ratio[k], 0), hh = Math.min(max, (room - g * (ids.length - 1)) / sum);
    let X = left + (room - hh * sum - g * (ids.length - 1)) * align;
    for (const k of ids) { put(k, X, at, hh * ratio[k]); X += hh * ratio[k] + g; }
    return hh;
  };
  const seq = (c) => Array.from({ length: Math.min(c, n - i) }, (_, k) => i + k);

  if (!wide) {                                                      // one column of attention: hero, pair, hero, three small
    while (i < n) {
      const c = [1, 2, 1, 3][step++ % 4], ids = seq(c);
      at += row(ids, m, inner, vh * .8) + (c === 1 ? air : air * .8);
      i += ids.length;
    }
    return { x, y, w, h, height: at - air, cols: 1 };
  }
  const rhythm = ['pair', 'run', 'hero', 'aside', 'run', 'pair', 'aside', 'hero', 'three', 'run'];
  while (i < n) {
    const left = n - i;
    let kind = rhythm[step % rhythm.length];
    const flip = (step >> 1) % 2 === 1;
    if (left < 3) kind = left === 1 ? 'hero' : 'pair';
    if (kind === 'hero') {
      const k = i, r = ratio[k];
      if (r < 1.25 && left >= 4) kind = 'aside';                    // an upright piece needs company beside it, not empty walls
      else {
        const hh = Math.min(tall, inner / r), wd = hh * r;
        put(k, m + (inner - wd) * (wd > inner * .9 ? .5 : flip ? .22 : .78), at, wd);
        at += hh + air; i += 1; step++; continue;
      }
    }
    if (kind === 'aside' && left >= 3) {                            // one large, two or three small stacked beside it
      const s = left >= 4 && ratio[i] < .9 && ratio[i + 1] > 1.05 ? 3 : 2;
      const big = i, small = seq(s + 1).slice(1), inv = small.reduce((a, k) => a + 1 / ratio[k], 0);
      const room = inner * (ratio[big] > 1.4 ? .96 : .84);
      let H = (room - 1.6 * g + g * (s - 1) / inv) / (ratio[big] + 1 / inv);
      H = Math.min(H, tall * 1.04);
      const bw = H * ratio[big], sw = (H - g * (s - 1)) / inv, total = bw + 1.6 * g + sw;
      const L = m + (inner - total) * (flip ? .3 : .7);
      put(big, flip ? L + sw + 1.6 * g : L, at, bw);
      let Y = at;
      for (const k of small) { put(k, flip ? L : L + bw + 1.6 * g, Y, sw); Y += h[k] + g; }
      at += H + air; i += s + 1; step++; continue;
    }
    if (kind === 'pair') {
      const ids = seq(2), sum = ids.reduce((s, k) => s + ratio[k], 0);
      at += row(ids, m, inner * (sum < 1.7 ? .74 : .92), tall * .96, flip ? .12 : .88) + air;
      i += ids.length; step++; continue;
    }
    if (kind === 'three' && left >= 3) {
      at += row(seq(3), m, inner, tall * .8) + air;
      i += 3; step++; continue;
    }
    // a quiet run: small, even, inset, so the next large piece has weight again
    const hh = Math.max(90, 128 + 90 * size), room = inner * (flip ? .86 : .78);
    let c = 0, sum = 0;
    while (i + c < n && c < 9 && (c < 2 || (sum + ratio[i + c]) * hh + g * c <= room)) sum += ratio[i + c++];
    row(seq(c), m + (inner - room) * (flip ? 0 : 1), room, hh, flip ? 0 : 1);
    at += h[i] + air; i += c; step++;
  }
  return { x, y, w, h, height: Math.max(top, at - air), cols: 0 };
}

/** Pictures that touch [a, b], from rectangles whose tops never run far ahead of each other. */
export function visible(l, a, b, reach) {
  const out = [], n = l.y.length;
  let lo = 0, hi = n;
  while (lo < hi) { const m = (lo + hi) >> 1; if (l.y[m] < a - reach) lo = m + 1; else hi = m; }
  // tops are nearly sorted; step back over the few that are not
  for (let i = Math.max(0, lo - 60); i < n; i++) {
    if (l.y[i] > b + reach) break;
    if (l.y[i] < b && l.y[i] + l.h[i] > a) out.push(i);
  }
  return out;
}

/** The picture an arrow key leads to. */
export function neighbour(l, from, dx, dy) {
  if (from < 0) return 0;
  const cx = l.x[from] + l.w[from] / 2, cy = l.y[from] + l.h[from] / 2;
  let best = -1, score = Infinity;
  const n = l.y.length, near = 160;
  for (let i = Math.max(0, from - near); i < Math.min(n, from + near); i++) {
    if (i === from) continue;
    const ex = l.x[i] + l.w[i] / 2 - cx, ey = l.y[i] + l.h[i] / 2 - cy;
    const along = dx ? ex * dx : ey * dy;
    if (along <= 4) continue;
    const overlap = dx ? Math.min(l.y[i] + l.h[i], l.y[from] + l.h[from]) - Math.max(l.y[i], l.y[from]) : Math.min(l.x[i] + l.w[i], l.x[from] + l.w[from]) - Math.max(l.x[i], l.x[from]);
    const s = along + Math.abs(dx ? ey : ex) * 1.6 + (overlap > 0 ? 0 : 400);
    if (s < score) { score = s; best = i; }
  }
  return best < 0 ? Math.max(0, Math.min(n - 1, from + (dx || dy))) : best;
}
