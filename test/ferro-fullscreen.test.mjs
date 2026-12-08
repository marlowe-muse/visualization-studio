// 2026-11-30 (v0.20.1, task-1328) Ferro Sim in full screen. . The cause:
// the sim domain was the unit square with the container's LONGER side = 1 sim unit, so the tall full-screen box put
// ~2.2× more screen pixels on every sim length (grid cell, particle spacing, smoothing) than the normal view's box:
// a magnified fluid. Now 1 sim unit = the box's width and a tall box gets more grid rows (core fsimGrid).
// The GPU / real-touch side is tools/fsim-fullscreen-probe.mjs (run on the PC).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const C = Object.assign({}, require('../www/core/ferro.js'), require('../www/core/ferro-sim.js'))
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8')
// S24 Ultra in the app (412 CSS px wide): the normal view (pads up: free strip .103 … .52 of 815 px) and immersive
// full screen (412 × 860, nothing covering the canvas); a desktop landscape window.
const NORMAL = [412 / 815, .1031, .52], FULL = [412 / 860, 0, 1], DESK = [16 / 9, .06, 1]
// screen-height NDC units per sim unit (the camera puts sim .5 at r)
const scale = g => 2 * g.layout.r

test('full screen keeps the normal view\'s scale: px per sim unit (and per grid cell) within 10 %', () => {
  for (const c of ['big', 'obstacles']) {
    const n = C.fsimGeometry(c, 'pegs', ...NORMAL), f = C.fsimGeometry(c, 'pegs', ...FULL)
    // px per sim unit = scale × height / 2; the screens differ in height (815 vs 860 CSS px)
    const pn = scale(n) * 815 / 2, pf = scale(f) * 860 / 2
    assert.ok(pf / pn < 1.1 && pf / pn > .9, c + ': ' + pf.toFixed(1) + ' vs ' + pn.toFixed(1) + ' px per sim unit (0.20.0: 2.15×)')
  }
})

test('the tall box is re-laid out, not scaled: same proportions as the free screen, one uniform scale', () => {
  const [asp] = FULL, g = C.fsimGeometry('big', 'pegs', ...FULL)
  const wNdc = g.bx * 2 * g.layout.r, hNdc = g.by * 2 * g.layout.r      // half sizes on screen, both in screen-height units
  const m = .05 * asp
  assert.ok(Math.abs(wNdc - (asp - m)) < 1e-9 && Math.abs(hNdc - (1 - m)) < 1e-9, 'fills the screen less the margin')
  assert.ok(g.by > g.bx * 2, 'tall in portrait: ' + g.bx + ' × ' + g.by)
  const land = C.fsimGeometry('big', 'pegs', 1 / FULL[0], 0, 1); assert.ok(land.bx > land.by * 1.8, 'wide in landscape')
})

test('the grid: 256² for Round and any box no taller than wide (unchanged), more rows for the tall box, cells stay 1/256', () => {
  for (const g of [C.fsimGeometry('round'), C.fsimGeometry('big', 'pegs', ...NORMAL), C.fsimGeometry('obstacles', 'bars', ...DESK), null]) assert.deepEqual(C.fsimGrid(g), { dims: [256, 256], origin: [0, 0] })
  const g = C.fsimGeometry('big', 'pegs', ...FULL), gr = C.fsimGrid(g)
  assert.equal(gr.dims[0], 256); assert.ok(gr.dims[1] >= 2 * g.by * 256 && gr.dims[1] % 8 === 0 && gr.dims[1] <= C.FSIM_MAX_TALL * 256 + 8, 'rows ' + gr.dims[1])
  assert.ok(Math.abs(gr.origin[1] + gr.dims[1] / 512 - .5) < 1e-12, 'centred on .5')
  // a very tall screen hits the cap: the unit grows, the grid stays ≤ 640 rows
  const t = C.fsimGeometry('big', 'pegs', .2, 0, 1); assert.ok(2 * t.by <= C.FSIM_MAX_TALL + 1e-9 && C.fsimGrid(t).dims[1] <= 640)
})

test('the normal view and landscape are unchanged from 0.20.0 (unit = the longer side = the width there)', () => {
  for (const [asp, top, bot] of [NORMAL, DESK, [1, 0, 1]]) {
    const g = C.fsimGeometry('big', 'pegs', asp, top, bot), m = .05 * Math.min(1, asp), W = asp - m, H = (bot - top) - m
    assert.ok(W >= H); assert.ok(Math.abs(g.layout.r - Math.max(W, H)) < 1e-12 && Math.abs(g.bx - .5) < 1e-12 && Math.abs(g.fluidArea - g.area) < 1e-12)
  }
})

test('fluid amount: a share of the free area, at most one square sim unit, so the tall box keeps the particle density sensible', () => {
  const n = C.fsimGeometry('big', 'pegs', ...NORMAL), f = C.fsimGeometry('big', 'pegs', ...FULL)
  assert.equal(f.fluidArea, 1); assert.ok(f.area > 2)
  const rn = C.fsimRho0(32768, .12, n.fluidArea), rf = C.fsimRho0(32768, .12, f.fluidArea)
  assert.ok(rf / rn > .7, 'particles per cell ' + rf.toFixed(2) + ' vs ' + rn.toFixed(2) + ' (with the whole area it would be ' + C.fsimRho0(32768, .12, f.area).toFixed(2) + ')')
  // the fresh blob has that size and spawns in free space
  const xy = C.fsimSeedPositions(4096, .12, f); for (let i = 0; i < 4096; i++) assert.ok(C.fsimSdf(f, xy[i * 2], xy[i * 2 + 1]) <= -.004)
})

test('fingers reach the whole tall box: screen → lab → sim → screen is the identity, top to bottom', () => {
  const [asp] = FULL
  for (const c of ['big', 'obstacles']) {
    const g = C.fsimGeometry(c, 'pegs', ...FULL), lay = g.layout, plain = Object.assign({}, g, { obs: [] })
    for (const sy of [.5 - .95 * g.by, .5 - .6 * g.by, .5, .5 + .6 * g.by, .5 + .95 * g.by]) for (const sx of [.5 - .9 * g.bx, .5 + .3 * g.bx]) {
      const nx = (sx - .5) * 2 * lay.r / asp, ny = lay.cy + (sy - .5) * 2 * lay.r
      const m = C.magnetFromNdc(nx, ny, asp, lay.r, lay.cy, ...C.fsimExt(g)), q = C.fsimToSim(m.x, m.y, g)
      if (C.fsimSdf(plain, sx, sy) > -.01) continue
      assert.ok(Math.abs(q[0] - sx) < 1e-6 && Math.abs(q[1] - sy) < 1e-6, c + ' ' + sx.toFixed(3) + ',' + sy.toFixed(3) + ' → ' + q)
    }
    // the controller keeps a finger at the far end (0.20.0 clamped lab y to ±1 = half way up a tall box)
    const s = new C.FerroSim(); s.geo = g; s.press('t', 0, -.95 * g.ey, 1, { kind: 'touch', hold: true })
    assert.ok(Math.abs(s.pts.get('t').y + .95 * g.ey) < 1e-9); s.move('t', 0, .95 * g.ey); assert.ok(Math.abs(s.pts.get('t').y - .95 * g.ey) < 1e-9)
    // the 16 pull spots spread over the tall box and are in free space
    const sp = Array.from({ length: 16 }, (_, i) => C.fsimPadSpot(i, g)); assert.ok(sp[12].y > .7 * g.ey && sp[0].y < -.7 * g.ey)
    for (const p of sp) { const q = C.fsimToSim(p.x, p.y, g); assert.ok(C.fsimSdf(g, q[0], q[1]) <= -.02) }
  }
  // Round and the bead mode keep ±1
  assert.deepEqual(C.fsimExt(null), [1, 1]); assert.deepEqual(C.fsimExt(C.fsimGeometry('round')), [1, 1]); assert.deepEqual(C.magnetFromNdc(5, 5, 1, .5), { x: 1, y: 1 })
})

test('GPU: the grid is sized from the container, sampled through gu(), every int highp; the app passes the reach; pads measured at the first pad', () => {
  const gpu = read('../www/render/ferro-sim.js')
  for (const k of ['vec2 gu(vec2 q){return (q-uGo)*uGs;}', 'texture(uGrid,gu(x))', 'q.x>=uGd.x||q.y>=uGd.y', '(x-uGo)*256.', '/vec2(uGd)*2.-1.', 'sizeGrid(X && X.geo ? X.geo.grid : null)']) assert.ok(gpu.includes(k), k)
  assert.ok(!/texture\(uGrid,(?!gu\()/.test(gpu), 'every grid sample goes through gu()')
  for (const m of gpu.matchAll(/#version 300 es\s*\n?precision ([^;]+);precision ([^;]+);/g)) assert.ok(m[2] === 'highp int', 'highp int: ' + m[0])
  const app = read('../www/app.js'); assert.ok(app.includes('win.r, win.cy, ...winExt(win))') && app.includes('shown(pe.firstElementChild)'))
  const cloud = read('../www/render/cloud.js'); assert.ok(cloud.includes('root.VizCore.fsimFluidArea(ferroGeo)'))
})
