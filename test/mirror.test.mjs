import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const M = require('../www/core/mirror.js')
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, a + ' ≈ ' + b)

// 2026-11-02 Bank 5 · Mirror: the maths the MIRROR shader runs per pixel.
test('kaleidoscope: every point lands in the first half-wedge, radius kept, mirror-symmetric', () => {
  for (const n of [3, 4, 6, 8]) {
    const half = Math.PI / n
    for (let i = 0; i < 200; i++) {
      const q = [Math.sin(i * 1.3) * .7, Math.cos(i * 2.1) * .4], k = M.kaleido(q, n)
      const a = Math.atan2(k[1], k[0])
      assert.ok(a >= -1e-9 && a <= half + 1e-9, n + ' segments: angle ' + a)
      near(Math.hypot(...k), Math.hypot(...q))
      // A point and its reflection across any segment edge show the same pixel.
      const edge = (i % n) * 2 * half, r = Math.hypot(...q), b = Math.atan2(q[1], q[0]), mirror = [Math.cos(2 * edge - b) * r, Math.sin(2 * edge - b) * r]
      const k2 = M.kaleido(mirror, n); near(k2[0], k[0], 1e-9); near(k2[1], k[1], 1e-9)
    }
  }
})
test('rotating mirror: points on the far side reflect across the plane, near side unchanged', () => {
  assert.deepEqual(M.foldPlane([.3, .1], 0), [.3, .1])
  const f = M.foldPlane([-.3, .1], 0); near(f[0], .3); near(f[1], .1)
  const g = M.foldPlane([0, -.2], Math.PI / 2); near(g[0], 0); near(g[1], .2)
})
test('tiles: size sets the count, every tile shows the whole picture scaled down', () => {
  assert.equal(M.tileCount(1), 3); assert.equal(M.tileCount(.3), 1); assert.equal(M.tileCount(3), 6)
  const A = 16 / 9, t = M.tile([0, 0], 1, A); near(t[0], 0); near(t[1], 0)
  // The centre of the right-hand tile maps to the centre of the picture.
  const c = M.tile([A / 3, 0], 1, A); near(c[0], 0, 1e-9); near(c[1], 0)
  for (const q of [[.7, .4], [-.8, -.45], [.1, -.2]]) { const r = M.tile(q, 1, A); assert.ok(Math.abs(r[0]) <= A / 2 + 1e-9 && Math.abs(r[1]) <= .5 + 1e-9) }
})
test('strobe clones step 1 → 4 then start again; echo weight fades out after release', () => {
  let n = 0; const seen = []; for (let i = 0; i < 6; i++) { n = M.nextStrobe(n); seen.push(n) }
  assert.deepEqual(seen, [1, 2, 3, 4, 1, 2])
  assert.equal(M.echoWeight(0, 1, 1 / 60), 1); near(M.echoWeight(0, .25, 1 / 60), .4)
  let w = 1; for (let i = 0; i < 60; i++) w = M.echoWeight(w, 0, 1 / 60)
  assert.ok(w < .01, 'faded after a second: ' + w)
  assert.equal(M.foldWeight(0), 0); assert.equal(M.foldWeight(1), 1); near(M.foldWeight(.3125), .5)
})
