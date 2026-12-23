// node --test tests/iris/layout.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { masonry, curated, visible, neighbour } from '../../web/js/layout.js';
let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
const ratios = Array.from({ length: 1500 }, () => [.56, .75, 1, 1.5, 1.78, .3 + rnd() * 3][Math.floor(rnd() * 6)]);
const overlaps = (l) => { let c = 0; for (let i = 0; i < l.y.length; i++) for (let j = i + 1; j < Math.min(l.y.length, i + 80); j++) if (Math.min(l.x[i] + l.w[i], l.x[j] + l.w[j]) - Math.max(l.x[i], l.x[j]) > 1 && Math.min(l.y[i] + l.h[i], l.y[j] + l.h[j]) - Math.max(l.y[i], l.y[j]) > 1) c++; return c; };
for (const width of [380, 1280, 1920, 3840]) for (const target of [90, 250, 700]) {
  for (const [name, f] of [['masonry', () => masonry(ratios, { width, target, gap: 6 })], ['anchors', () => masonry(ratios, { width, target, gap: 6, lead: 3 })], ['curated', () => curated(ratios, { width, vh: 1000, target, gap: 6 })]])
    test(`${name} ${width}/${target}: true proportions, inside, no overlap, stable`, () => {
      const l = f();
      for (let i = 0; i < ratios.length; i++) {
        assert.ok(Math.abs(l.w[i] / l.h[i] / ratios[i] - 1) < .002, 'ratio ' + i);
        assert.ok(l.x[i] >= -.5 && l.x[i] + l.w[i] <= width + .5, 'inside ' + i);
      }
      assert.equal(overlaps(l), 0);
      assert.deepEqual(l, f());
    });
}
test('only what is near the viewport is returned, and all of it', () => {
  const l = masonry(ratios, { width: 1920, target: 250, gap: 6 }), reach = Math.max(...l.h);
  for (const a of [0, 3000, 9000]) {
    const all = [...l.y.keys()].filter(i => l.y[i] < a + 1000 && l.y[i] + l.h[i] > a);
    assert.deepEqual(visible(l, a, a + 1000, reach), all);
  }
});
test('arrow keys always lead somewhere real', () => {
  const l = masonry(ratios, { width: 1920, target: 250, gap: 6 });
  for (let i = 0; i < 300; i++) for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const n = neighbour(l, i, x, y); assert.ok(n >= 0 && n < ratios.length); }
});
