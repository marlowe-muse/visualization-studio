// 2026-11-28 (v0.20.0, task-1315) Ferro Sim: equal finger pulls and container shapes.
//  and "change the shape of the container …
// one that takes up most of the screen just a big rectangle … a different one with different shapes as obstacles".
// Physics checks use the CPU reference (FsimCpu: the same uniforms, magnet pack, finger profiles and φ wall as the
// GPU); the real-touch and GPU checks are tools/ferro-touch-probe.mjs and tools/fsim-container-probe.mjs.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const C = Object.assign({}, require('../www/core/live.js'), require('../www/core/keymap.js'), require('../www/core/presets.js'), require('../www/core/ferro.js'), require('../www/core/ferro-sim.js'))
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8')
const FE = { magnetX: -.5, magnetY: .8 }
// Phone (S24 Ultra 384 × 832 CSS): pads up = free strip 0.07 … 0.52 of the height; full screen; landscape desktop.
const SCREENS = { phonePads: [384 / 832, .07, .52], phoneFull: [384 / 832, 0, 1], desktop: [16 / 9, .06, 1] }
const CONTS = [['round', 'pegs'], ['big', 'pegs'], ['obstacles', 'pegs'], ['obstacles', 'bars'], ['obstacles', 'mixed']]

function scene(opts = {}) {
  const f = Object.assign(C.fsimDefaults(), { speed: 1 }, opts.f || {}), s = new C.FerroSim(), g = opts.geo || null
  s.geo = g
  const cpu = new C.FsimCpu(opts.n || 260, f.fluid, 7, opts.start || [.5, .3], g)
  const U = new Float32Array(48), M = new Float32Array(C.FSIM_MAG_FLOATS), K = new Float32Array(C.FSIM_MAX_POINTS)
  if (opts.setup) opts.setup(s)
  const frames = Math.round((opts.seconds || 1.5) * 60)
  for (let i = 0; i < frames; i++) { if (opts.each) opts.each(s, i / 60); s.step(1 / 60, f, FE, {}); s.uniforms(f, {}, U); s.magnets(f, M, K); cpu.step(s.simDt, U, M, K) }
  return { s, cpu, st: cpu.stats(), f, M, K }
}

test('finger profile: strongest near the finger and falling with distance, so the NEARER finger wins (0.19.0: the soft kernel rose to r = .3)', () => {
  const L = C.fsimDefaults().fingerReach, c = C.fsimDefaults().fingerCore, k = r => C.fsimFingerKernel(r, L, c)
  for (let r = c * 3; r < .9; r += .01) assert.ok(k(r) > k(r + .01), 'decreasing at ' + r.toFixed(2))
  // two fingers .5 Wh apart: every parcel between them (outside the grip core) goes toward its nearer finger
  const d = .5; for (let x = c * 2.5; x < d / 2 - .01; x += .01) assert.ok(k(x) > k(d - x), 'parcel ' + x.toFixed(2) + ' from A goes to A')
  // the 0.19.0 soft kernel did the opposite for most of that gap (the farther finger out-pulled the nearer one): the measured cause
  let wrong = 0, n = 0; for (let x = .03; x < d / 2 - .01; x += .01) { n++; if (C.fsimSoftKernel(x, .6) < C.fsimSoftKernel(d - x, .6)) wrong++ }
  assert.ok(wrong / n > .8, 'soft kernel: farther finger wins for ' + wrong + ' of ' + n)
  assert.ok(k(.8) > C.fsimSoftKernel(.8, .6), 'a far finger (r .8) still pulls harder than in 0.19.0')
})

test('equal fingers: same strength in the pack; beat kicks go to every finger; magnet 1 under finger 1 fades out', () => {
  const f = C.fsimDefaults(), s = new C.FerroSim()
  s.pulse(1); for (let i = 0; i < 30; i++) s.step(1 / 60, f, FE)
  assert.ok(s.s1 > .3, 'before the fingers: magnet 1 pulses as before (' + s.s1 + ')')
  s.press('touch:1', -.5, 0, 1, { hold: true, kind: 'touch' }); s.press('touch:2', .5, 0, 1, { hold: true, kind: 'touch' })
  for (let i = 0; i < 30; i++) { if (i % 10 === 0) s.pulse(1); s.step(1 / 60, f, FE) }
  assert.ok(s.s1 < .05, 'magnet 1 faded while fingers are down: ' + s.s1)
  assert.equal(s.m1.length, 1, 'kicks did not go to magnet 1')
  const M = new Float32Array(32), K = new Float32Array(8); s.magnets(f, M, K)
  const a = [M[2], M[6]]; assert.ok(a[0] > 0 && Math.abs(a[0] - a[1]) < 1e-6, 'both fingers equal ' + a)
  assert.ok(K[0] > 0 && K[1] > 0, 'fingers use the finger profile'); near(a[0], f.strength * f.fingerPull * s.pts.get('touch:1').s, 1e-3)
  assert.ok(s.pts.get('touch:1').s > f.touchHold + .05, 'the kick lifts every finger above the hold level')
  near(s.pts.get('touch:1').s, s.pts.get('touch:2').s, 1e-9, 'kicks are equal')
  s.lift('touch:1'); s.lift('touch:2'); for (let i = 0; i < 60; i++) s.step(1 / 60, f, FE)
  s.pulse(1); for (let i = 0; i < 6; i++) s.step(1 / 60, f, FE); assert.ok(s.s1 > .5, 'fingers up: magnet 1 pulses again')
  { const q = new C.FerroSim(); q.push(1); q.step(1 / 60, f, FE); const K2 = new Float32Array(8); q.magnets(f, new Float32Array(32), K2); assert.equal(K2[0], 0, 'Ferro FX points keep the soft kernel') }
})
function near(a, b, eps, msg) { assert.ok(Math.abs(a - b) <= eps, (msg || '') + ` ${a} ≈ ${b}`) }

test('CPU reference: two fingers pull the blob apart (each keeps a share); a lone finger gathers it', () => {
  const start = [.5, .35], L = [-.55, -.25], R = [.55, -.25]
  const touch = (s, id, p) => s.press(id, p[0], p[1], 1, { hold: true, kind: 'touch' })
  const two = scene({ start, seconds: 3, setup: s => { touch(s, 't1', L); touch(s, 't2', R) } })
  const aloneR = scene({ start, seconds: 3, setup: s => touch(s, 't2', R) })
  const st = two.st, sL = C.fsimToSim(...L), sR = C.fsimToSim(...R)
  let nl = 0, nr = 0; for (let i = 0; i < two.cpu.n; i++) { const x = two.cpu.p[i * 2], y = two.cpu.p[i * 2 + 1]; if (Math.hypot(x - sL[0], y - sL[1]) < .15) nl++; if (Math.hypot(x - sR[0], y - sR[1]) < .15) nr++ }
  // (0.20.0 retune: this stand-in has no density grid or surface tension; at fingerPull 1.0 one blob held between two
  // equal pulls breaks symmetry, 185 / 75 of 260 with this seed; it was 150 / 110 at 1.6 when this test was first
  // written with an "evenly ≥ .6" check. Evenness on the real fluid is the GPU probe's check (ferro-touch-probe:
  // .50 / .49). Here: it splits, each finger keeps ≥ 25 %, and it stays near the middle.)
  assert.ok(nl > .25 * two.cpu.n && nr > .25 * two.cpu.n, 'both fingers hold fluid: ' + nl + ' / ' + nr)
  assert.ok(Math.abs(st.centroid[0] - .5) < .12, 'near the middle: ' + st.centroid[0]); assert.ok(st.pieces >= 2, 'split: ' + st.pieces)
  assert.ok(aloneR.cpu.distFrom(sR[0], sR[1]) < .12, 'a lone finger gathers the fluid')
})

test('containers: Big fills the free screen (portrait with pads, full screen, desktop), Round is the 0.19.0 window', () => {
  for (const [name, [asp, top, bot]] of Object.entries(SCREENS)) {
    const r = C.fsimGeometry('round', 'pegs', asp, top, bot), w = C.ferroWindowLayout(asp, top, bot)
    assert.deepEqual([r.layout.cy, r.layout.r, r.bx, r.by], [w.cy, w.r, .5, .5], name + ': Round = the old window')
    const g = C.fsimGeometry('big', 'pegs', asp, top, bot)
    // the box on screen (screen-height NDC units) vs the free strip
    const halfW = g.bx * 2 * g.layout.r, halfH = g.by * 2 * g.layout.r, freeHalfH = (bot - top), freeHalfW = asp
    assert.ok(halfW / freeHalfW > .93 && halfW <= freeHalfW + 1e-9, name + ': width ' + (halfW / freeHalfW).toFixed(3) + ' of the screen')
    assert.ok(halfH / freeHalfH > .9 && halfH <= freeHalfH + 1e-9, name + ': height ' + (halfH / freeHalfH).toFixed(3) + ' of the free strip')
    near(g.layout.cy, 1 - top - bot, 1e-9, name + ': centred in the free strip')
    // (v0.20.1, task-1328: the grid grows with a tall box (core fsimGrid) instead of the box shrinking into the unit
    // square; the box must still lie inside the grid's domain)
    const gr = C.fsimGrid(g), x1 = gr.origin[0] + gr.dims[0] / C.FSIM_GRID, y1 = gr.origin[1] + gr.dims[1] / C.FSIM_GRID
    assert.ok(.5 - g.bx >= gr.origin[0] - 1e-9 && .5 + g.bx <= x1 + 1e-9 && .5 - g.by >= gr.origin[1] - 1e-9 && .5 + g.by <= y1 + 1e-9 && g.area > r.area * .5, name + ': inside the sim grid, sensible area')
  }
})

test('coordinates: a finger maps to the sim and back to the same pixel in every container and screen', () => {
  for (const [name, [asp, top, bot]] of Object.entries(SCREENS)) for (const [c, o] of CONTS) {
    const g = C.fsimGeometry(c, o, asp, top, bot), lay = g.layout
    for (let k = 0; k < 60; k++) {
      const sx = .5 + (k % 10 / 9 - .5) * 1.9 * g.bx, sy = .5 + (Math.floor(k / 10) / 5 - .5) * 1.9 * g.by
      if (C.fsimSdf(Object.assign({}, g, { obs: [] }), sx, sy) > -.01) continue   // (near the wall the point is clamped in)
      // sim → screen NDC (x across the width, y up) → the app's magAt (core magnetFromNdc) → toSim
      const nx = (sx - .5) * 2 * lay.r / asp, ny = lay.cy + (sy - .5) * 2 * lay.r
      const m = C.magnetFromNdc(nx, ny, asp, lay.r, lay.cy, ...C.fsimExt(g)), q = C.fsimToSim(m.x, m.y, g)   // (v0.20.1: the app passes the container's reach)
      near(q[0], sx, 1e-6, name + ' ' + c + ' x'); near(q[1], sy, 1e-6, name + ' ' + c + ' y')
    }
    // a touch outside the container lands on its wall, never outside
    const m = C.magnetFromNdc(.99, lay.cy + .99 * lay.r * 2 * Math.max(1, g.ey), asp, lay.r, lay.cy, ...C.fsimExt(g)), q = C.fsimToSim(m.x, m.y, g)
    assert.ok(C.fsimSdf(Object.assign({}, g, { obs: [] }), q[0], q[1]) <= 1e-6, name + ' ' + c + ': clamped into the container')
  }
})

test('pad spots and the fresh blob: every one of the 16 spots and every spawned particle is in free space', () => {
  for (const [name, [asp, top, bot]] of Object.entries(SCREENS)) for (const [c, o] of CONTS) {
    const g = C.fsimGeometry(c, o, asp, top, bot), sp = Array.from({ length: 16 }, (_, i) => C.fsimPadSpot(i, g))
    for (const p of sp) { const q = C.fsimToSim(p.x, p.y, g); assert.ok(C.fsimSdf(g, q[0], q[1]) <= -.02, name + ' ' + c + '/' + o + ' spot in free space ' + JSON.stringify(p)) }
    for (let i = 0; i < 16; i++) { if (i % 4) assert.ok(sp[i].x > sp[i - 1].x - .2, 'columns run left → right'); if (i >= 4 && c !== 'obstacles') assert.ok(sp[i].y > sp[i - 4].y, 'rows run bottom → top') }
    if (c === 'big') { assert.ok(sp[3].x > .7 * g.ex && sp[12].y > .7 * g.ey, name + ': Big spots reach out to the box (' + sp[3].x + ', ' + sp[12].y + ')') }
    const xy = C.fsimSeedPositions(4096, .12, g); let out = 0, cx = 0, cy = 0
    for (let i = 0; i < 4096; i++) { if (C.fsimSdf(g, xy[i * 2], xy[i * 2 + 1]) > -.004) out++; cx += xy[i * 2]; cy += xy[i * 2 + 1] }
    assert.equal(out, 0, name + ' ' + c + '/' + o + ': spawned in free space')
  }
  // Round: the spots and the blob are the 0.19.0 ones
  for (let i = 0; i < 16; i++) assert.deepEqual(C.fsimPadSpot(i, C.fsimGeometry('round')), C.fsimPadSpot(i))
  const r = C.fsimSeedPositions(2000, .12, null); let mx = 0, my = 0; for (let i = 0; i < 2000; i++) { mx += r[i * 2]; my += r[i * 2 + 1] } near(mx / 2000, .5, .01); near(my / 2000, .62, .01, 'Round blob centre (.5, .62) as before')
  near(C.fsimRho0(8192, .12), 8192 / (.12 * Math.PI * .25 * 65536), 1e-12, 'Round ρ0 unchanged')
})

test('containment (CPU reference, same φ wall): every Ferro FX at full strength, fingers in the corners, 100 % inside and finite', () => {
  for (const [c, o] of CONTS.slice(1)) for (const scr of ['phoneFull', 'desktop']) {
    const [asp, top, bot] = SCREENS[scr], g = C.fsimGeometry(c, o, asp, top, bot)
    const seq = [s => s.push(1.3), s => s.squeeze(1.3), s => s.split('lr', 1.3), s => s.split('ud', 1.3), s => s.orbit(1, 1.3, { bpm: 160 }), s => s.spikes(1.5), s => s.swirlKick(1, 1.5), s => s.stirKick(1.5), s => s.shake(1.5), s => s.flipGravity(), s => s.orbit(-1, 1.3, { bpm: 90 }), s => { for (let i = 0; i < 16; i++) { const p = C.fsimPadSpot(i, g); s.press('pad' + i, p.x, p.y, 1.3, { hold: false, minHold: .5, kind: 'pad' }) } }, s => { s.press('a', -1, 1, 1.3, { hold: false, minHold: .6, kind: 'touch' }); s.press('b', 1, -1, 1.3, { hold: false, minHold: .6, kind: 'touch' }) }, s => s.flipGravity()]
    const start = C.fsimSeedPositions(1, .12, g)
    const r = scene({ geo: g, n: 220, seconds: 6, f: { speed: 1.5 }, start: [start[0], start[1]], each: (s, t) => { const k = Math.round(t * 60); if (k % 24 === 0 && k / 24 < seq.length) seq[k / 24](s) } })
    assert.ok(r.st.finite, c + '/' + o + ' ' + scr + ' finite'); assert.equal(r.st.outside, 0, c + '/' + o + ' ' + scr + ': ' + r.st.outside + ' particles outside (worst φ ' + r.st.worst + ')')
  }
})

test('obstacles: the fluid falls onto the shapes and flows round them (it is stopped by them, not through them)', () => {
  const g = C.fsimGeometry('obstacles', 'bars', 384 / 832, 0, 1), top = g.obs[0]
  // drop the blob onto the upper shelf: it ends above / beside it, never inside
  const r = scene({ geo: g, n: 200, seconds: 2.5, start: [top.x, top.y + .12] })
  assert.equal(r.st.outside, 0); assert.ok(r.st.finite)
  const big = scene({ geo: C.fsimGeometry('big', 'pegs', 384 / 832, 0, 1), n: 200, seconds: 2.5, start: [top.x, top.y + .12] })
  assert.ok(r.st.centroid[1] > big.st.centroid[1] + .05, 'the shelf holds it up: ' + r.st.centroid[1] + ' vs ' + big.st.centroid[1] + ' in the empty box')
  // Big: the fluid reaches every wall when pulled there (a finger at each wall)
  const gb = C.fsimGeometry('big', 'pegs', 384 / 832, 0, 1)
  for (const [x, y, axis, sign] of [[-1, 0, 0, -1], [1, 0, 0, 1], [0, 1, 1, 1], [0, -1, 1, -1]]) {
    const w = scene({ geo: gb, n: 200, seconds: 3, start: [.5, .5], setup: s => s.press('t', x * gb.ex, y * gb.ey, 1, { hold: true, kind: 'touch' }) })
    let ext = 0; for (let i = 0; i < w.cpu.n; i++) ext = Math.max(ext, sign * (w.cpu.p[i * 2 + axis] - .5))
    assert.ok(ext > (axis ? gb.by : gb.bx) - .02, 'reaches the wall ' + [x, y] + ': ' + ext.toFixed(3)); assert.equal(w.st.outside, 0)
  }
})

test('saved, live link, panel, ☰ pill, render track; GPU and composite read one φ', () => {
  const s = C.defaults(); assert.equal(s.fsim.container, 'round'); assert.equal(s.fsim.obstacles, 'pegs'); assert.equal(s.fsim.rings, 1)
  const back = C.parsePreset(C.serialize(Object.assign(s, { fsim: Object.assign(s.fsim, { container: 'obstacles', obstacles: 'mixed', fingerPull: 2 }) })))
  assert.equal(back.fsim.container, 'obstacles'); assert.equal(back.fsim.obstacles, 'mixed'); assert.equal(back.fsim.fingerPull, 2)
  const bad = C.parsePreset(JSON.stringify({ schema: 4, fsim: { container: 'cube', obstacles: 7 } })); assert.equal(bad.fsim.container, 'round'); assert.equal(bad.fsim.obstacles, 'pegs')
  s.ferro.on = true; s.fsim.on = true
  const cat = C.buildCatalogue(s, 'x'); for (const k of ['fsim.container', 'fsim.obstacles', 'fsim.fingerPull', 'fsim.fingerReach', 'fsim.rings']) assert.ok(cat.global.some(g => g.key === k), 'catalogue ' + k)
  assert.deepEqual(C.planSet(s, 'global', { 'fsim.container': 'Big' }).ops, [{ path: 'fsim.container', value: 'big' }])
  assert.ok(C.planSet(s, 'global', { 'fsim.container': 'cube' }).errors.length)
  const ui = read('../www/ui/live.js'); assert.ok(ui.includes("op.path === 'fsim.container'") && ui.includes("op.path === 'fsim.obstacles'"))
  const app = read('../www/app.js'); for (const k of ["if (k === 'fsim.container') return app.setFsimContainer(v, null, 'load')", 'fsimContainerNext()', "touchStat.lost++", "window.addEventListener('pointermove'", 'fsimRingsFrame()', "'Touch: fingers down '"]) assert.ok(app.includes(k), k)
  const html = read('../www/index.html'); assert.ok(html.includes('id="fsim-container"') && html.includes('id="fsim-rings"'))
  const panel = read('../www/ui/panel.js'); assert.ok(panel.includes('C.FSIM_CONTAINERS') && panel.includes('C.FSIM_OBSTACLES') && panel.includes("'fsim.rings'"))
  const R = require('../www/core/render-track.js'); const tr = R.parseTrack({ state: { 'fsim.container': 'big' }, events: [{ t: 1, set: { 'fsim.container': 'obstacles', 'fsim.obstacles': 'bars' } }] }); assert.ok(tr)
  const gpu = read('../www/render/ferro-sim.js'); for (const k of ['float phi(vec2 p)', 'uniform vec4 uCt;uniform vec4 uOb[16];', 'uniform float uMk[8]', 'float fk(float r,float L)', 'for(int k=1;k<=3;k++)', 'root.VizFerroSimGL = { create, SDF }']) assert.ok(gpu.includes(k), k)
  assert.ok(!/precision mediump int/.test(gpu), 'every int highp')
  const cloud = read('../www/render/cloud.js'); assert.ok(cloud.includes('dw=1.+2.*phi(.5+q*.5/R)') && cloud.includes('root.VizCore.fsimGeometry(fs.container, fs.obstacles'))
  // the GPU pack has the obstacle list in the documented layout
  const g = C.fsimGeometry('obstacles', 'mixed', 1, 0, 1), P = C.fsimGeoPack(g); assert.equal(P.length, C.FSIM_GEO_FLOATS); assert.equal(P[0], 1)
  assert.deepEqual(Array.from(P.slice(4, 8)).map(v => +v.toFixed(5)), [0, g.obs[0].x, g.obs[0].y, g.obs[0].r].map(v => +v.toFixed(5))); assert.equal(P[4 + 8], 2); assert.equal(P[4 + 16], 1); assert.equal(P[4 + 24], -1)
})
