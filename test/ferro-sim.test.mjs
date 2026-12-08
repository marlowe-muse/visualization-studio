// 2026-11-28 (v0.18.0, task-1308) Ferro Sim: the pure half (www/core/ferro-sim.js: parameters, magnet envelopes,
// kernels, triggers, the uniform pack), its saved state, the live link, and the GPU / app hooks.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const C = Object.assign({}, require('../www/core/live.js'), require('../www/core/keymap.js'), require('../www/core/presets.js'), require('../www/core/ferro.js'), require('../www/core/ferro-sim.js'))
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, (msg || '') + ` ${a} ≈ ${b}`)
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8')

test('defaults: Ferro Sim is on by default, 32k particles (the design\'s start), its params are registered and saves round-trip', () => {
  const s = C.defaults()
  assert.equal(s.fsim.on, true); assert.equal(s.fsim.count, 32768)
  for (const k of C.FSIM_PARAM_KEYS) { assert.ok(C.params['fsim.' + k], k); assert.ok(Number.isFinite(s.fsim[k]), 'default for ' + k) }
  for (const k of C.FSIM_PARAM_KEYS) { const r = C.params['fsim.' + k]; assert.ok(s.fsim[k] >= r[0] && s.fsim[k] <= r[1], k + ' default inside its range') }
  const back = C.parsePreset(C.serialize(Object.assign(s, { fsim: Object.assign(s.fsim, { on: false, count: 16384, density: 4, swirl: -10 }) })))
  assert.equal(back.fsim.on, false); assert.equal(back.fsim.count, 16384); assert.equal(back.fsim.density, 4); assert.equal(back.fsim.swirl, -10)
  const bad = C.parsePreset(JSON.stringify({ schema: 4, fsim: { on: 'yes', count: 1000, density: 99, strength: -5 } }))
  assert.equal(bad.fsim.on, true); assert.equal(bad.fsim.count, 32768); assert.equal(bad.fsim.density, 8); assert.equal(bad.fsim.strength, 0)
  const old = C.parsePreset(JSON.stringify({ schema: 4, bank: 3 })); assert.equal(old.fsim.on, true); assert.equal(old.bank, 3)
  for (const n of C.FSIM_COUNTS) { const d = C.FSIM_DIMS[n]; assert.equal(d[0] * d[1], n) }
})

test('design numbers: terminal sink speed g′/k_d ≈ .35 Wh/s (the clip measured .33)', () => {
  const f = C.fsimDefaults()
  near(f.density / f.drag, .35, .01)
})

test('pulse envelope: attack to the peak, a fast relax to the hold level, hold T_h, then decay τ_r', () => {
  const f = Object.assign(C.fsimDefaults(), { attack: .03, holdLevel: .4, holdTime: 1.5, decay: .5 })
  assert.equal(C.fsimPulseEnv(-.1, 1, f), 0)
  near(C.fsimPulseEnv(.015, 1, f), .5, 1e-9, 'half way up the attack')
  near(C.fsimPulseEnv(.03, 1, f), 1, 1e-9, 'the peak')
  near(C.fsimPulseEnv(1, 1, f), .4, .01, 'the hold level')
  const end = C.fsimPulseEnv(.03 + 1.5, 1, f)
  near(C.fsimPulseEnv(.03 + 1.5 + .5, 1, f), end / Math.E, 1e-6, 'decays by e in τ_r')
  near(C.fsimPulseEnv(.03 + .2 + .5, 1, f, .2), C.fsimPulseEnv(.03 + .2, 1, f, .2) / Math.E, 1e-6, 'a per-pulse hold overrides T_h')
  near(C.fsimPulseEnv(.03, .5, f), .5, 1e-9, 'the peak scales with the hit')
})

test('magnet kernels: the soft one peaks at r = d/2, the physical one has the same peak and falls much faster', () => {
  for (const d of [.2, .35, .6]) {
    let best = 0, at = 0
    for (let r = .001; r < 2; r += .0005) { const v = C.fsimSoftKernel(r, d); if (v > best) { best = v; at = r } }
    near(at, d / 2, .002, 'soft peak place'); near(best, C.FSIM_SOFT_PEAK, 1e-4, 'soft peak value')
    let pb = 0, pat = 0
    for (let r = .001; r < 2; r += .0005) { const v = C.fsimPhysKernel(r, d); if (v > pb) { pb = v; pat = r } }
    near(pat, d / Math.sqrt(7), .002, 'physical peak place'); near(pb, C.FSIM_SOFT_PEAK, 1e-4, 'physical peak = soft peak')
    assert.ok(C.fsimPhysKernel(3 * d, d) < C.fsimSoftKernel(3 * d, d) / 2, 'physical falls faster far away')
  }
  // physical force goes with the current squared
  near(C.fsimMagnetAccel(.1, 100, .5, .35, 1) / C.fsimMagnetAccel(.1, 100, 1, .35, 1), .25, 1e-9)
  near(C.fsimMagnetAccel(.1, 100, .5, .35, 0) / C.fsimMagnetAccel(.1, 100, 1, .35, 0), .5, 1e-9)
})

test('coordinates and rest density: lab -1..1 → the window circle (.5, .5) r .5; ρ0 from count and fluid share', () => {
  assert.deepEqual(C.fsimToSim(0, 0), [.5, .5]); assert.deepEqual(C.fsimToSim(1, 0), [1, .5])
  const p = C.fsimToSim(1, 1); near(Math.hypot(p[0] - .5, p[1] - .5), .5, 1e-9, 'clamped inside the window')
  near(C.fsimRho0(8192, .12), 8192 / (.12 * Math.PI * .25 * 65536), 1e-12)
})

test('controller: M1 pulses, accents fire M2, a held finger holds the magnet, bass drives it, shake and flip', () => {
  const f = C.fsimDefaults(), fe = { magnetX: -.5, magnetY: .8 }
  const s = new C.FerroSim()
  s.step(1 / 60, f, fe); assert.equal(s.s1, 0); assert.equal(s.s2, 0)
  s.pulse(1); for (let i = 0; i < 3; i++) s.step(1 / 60, f, fe)
  assert.ok(s.s1 > .5 && s.s2 === 0, 'M1 up, M2 quiet')
  s.pulse(.8, { accent: true }); for (let i = 0; i < 3; i++) s.step(1 / 60, f, fe)
  assert.ok(s.s2 > .4, 'the accent fires M2')
  assert.deepEqual(s.mag2, C.fsimToSim(f.m2X, f.m2Y), 'M2 stays at its own place without place: true')
  s.pulse(1, { accent: true, x: .5, y: .5 }); s.step(1 / 60, f, fe); assert.deepEqual(s.mag2, C.fsimToSim(f.m2X, f.m2Y), 'the bead model accent place is ignored')
  s.pulse(1, { accent: true, x: .5, y: .5, place: true }); s.step(1 / 60, f, fe); assert.deepEqual(s.mag2, C.fsimToSim(.5, .5), 'a placed pulse moves M2')
  const h = new C.FerroSim(); for (let i = 0; i < 30; i++) h.step(1 / 60, f, fe, { hold: 1 })
  near(h.s1, f.touchHold, .01, 'a held finger holds the magnet at touchHold')
  const b = new C.FerroSim(), fb = Object.assign({}, f, { bassDrive: 1 }); for (let i = 0; i < 30; i++) b.step(1 / 60, fb, fe, { audio: { bass: .8 } })
  near(b.s1, .8, .02, 'the magnet follows the bass')
  const k = new C.FerroSim(); k.shake(1); k.step(.02, f, fe); const u = k.uniforms(f); assert.ok(Math.hypot(u[18], u[19]) > 0, 'a shake jolts'); for (let i = 0; i < 90; i++) k.step(1 / 60, f, fe); const u2 = k.uniforms(f); assert.equal(u2[18], 0); assert.equal(u2[19], 0)
  const fl = new C.FerroSim(); fl.flipGravity(); for (let i = 0; i < 120; i++) fl.step(1 / 60, f, fe); assert.ok(fl.flip > .98); const uf = fl.uniforms(f); assert.ok(uf[17] > .99, 'gravity points up after a flip')
})

test('uniform pack: 48 floats in the GPU layout; effects become forces; polarity; reset once', () => {
  const f = C.fsimDefaults(), s = new C.FerroSim()
  s.step(1 / 60, f, { magnetX: -.5, magnetY: .8 })
  const u = s.uniforms(f, { fx: { swirl: 1, stir: .5, wave: 1, pull: 1, down: 1 } })
  assert.equal(u.length, C.FSIM_UNIFORM_FLOATS); assert.equal(u.length, 48)
  assert.deepEqual([u[1], u[2], u[3]], [f.drag, f.stiffness, Math.fround(f.tension)])
  near(u[16], 0, 1e-6); near(u[17], -1, 1e-6, 'gravity down by default')
  assert.ok(u[0] > f.density, 'Rain / Squash make it heavier')
  near(u[20], f.swirl + 30, 1e-5, 'Spin kick → swirl'); near(u[21], f.stir + .15, 1e-6); assert.ok(u[22] > 20); near(u[26], f.pushPull + 25, 1e-5)
  near(u[39], 1, 0, 'first pack carries the reset'); assert.equal(s.uniforms(f)[39], 0, 'then not')
  s.pulse(1, { accent: true }); for (let i = 0; i < 3; i++) s.step(1 / 60, f, { magnetX: 0, magnetY: 0 })
  assert.ok(s.uniforms(Object.assign({}, f, { m2Polarity: -1 }))[12] < 0, 'a repelling second pole')
  const ids = require('../www/core/effects.js').effectIds
  for (const id of Object.keys(C.FSIM_EFFECT_FORCES)) assert.ok(ids.includes(id), id + ' is a lab effect')
})

test('live link, panel, keys: fsim.on / count / pulse2 / shakeNow / flip; Alt+Shift+M; the menu pill', () => {
  const src = read('../www/core/live.js'), ui = read('../www/ui/live.js')
  for (const k of ['fsim.on', 'fsim.count', 'fsim.pulse2', 'fsim.shakeNow', 'fsim.flip']) { assert.ok(src.includes("key: '" + k + "'"), k); assert.ok(ui.includes("'" + k + "'"), 'ui ' + k) }
  const kb = read('../www/input/keyboard.js'); assert.ok(kb.includes("event.shiftKey && event.code === 'KeyM'") && kb.includes('toggleFerroSim'))
  const html = read('../www/index.html'); assert.ok(html.includes('id="fsim-pill"')); assert.ok(html.indexOf('core/ferro-sim.js') > html.indexOf('core/ferro.js')); assert.ok(html.indexOf('render/ferro-sim.js') < html.indexOf('render/cloud.js'))
  const panel = read('../www/ui/panel.js'); assert.ok(panel.includes("startsWith('fsim.')") && panel.includes('setFerroSim'))
})

test('GPU and app hooks: splat + blur + update passes, the draw pass reads the sim, the app routes pulses', () => {
  const gpu = read('../www/render/ferro-sim.js')
  for (const k of ['SPLAT_VS', 'BLUR_FS', 'UPDATE_FS', 'layout(location=2) out vec4 oAux', 'gl.drawArrays(gl.POINTS, 0, n * 8)', 'gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT']) assert.ok(gpu.includes(k), k)
  const cloud = read('../www/render/cloud.js')
  assert.ok(cloud.includes('uniform sampler2D uSA;uniform vec4 uSim,uSimB;') && cloud.includes('if(uSim.x>0.){int M=max(1,int(uSim.y+.5));sk=vid%M;vid/=M;}'))
  assert.ok(cloud.includes('fsim = root.VizFerroSimGL.create(gl, G)') && cloud.includes('if (!fs) {'), 'the cloud update pass rests while the sim runs')
  const app = read('../www/app.js')
  for (const k of ['setFerroSim(on, source', 'const fz = () => simOn() ? fsimCtl : ferro', 'extras.fsim = fsimFrame(dt, heard)', "if (k === 'fsim.holdNow')"]) assert.ok(app.includes(k), k)
})

// ---- v0.19.0 (2026-11-28, task-1313): slower, several pull points, Ferro pull + Ferro FX pad banks ----------------
// the player (voice 21:48 / 21:52): slow it down; pull it apart with several fingers; pads = pull spots; Push, Spikes,
// Split, Orbit, Let go. Physics checks use the CPU reference of the forces (FsimCpu: the same 48 uniforms + magnet
// pack the GPU reads); the GPU look is measured by tools/fsim-probe.mjs and the render tool.
const FE = { magnetX: -.5, magnetY: .8 }
// Run the controller + CPU reference for `seconds` of real time at 60 fps. setup(sim) once; each(sim, t) per frame.
function scene(opts = {}) {
  const f = Object.assign(C.fsimDefaults(), opts.f || {}), s = new C.FerroSim(), cpu = new C.FsimCpu(opts.n || 260, f.fluid, 7, opts.start || [.5, .3])
  const U = new Float32Array(48), M = new Float32Array(C.FSIM_MAG_FLOATS)
  if (opts.setup) opts.setup(s)
  const frames = Math.round((opts.seconds || 1.5) * 60), track = []
  for (let i = 0; i < frames; i++) {
    if (opts.each) opts.each(s, i / 60)
    s.step(1 / 60, f, FE, {}); s.uniforms(f, {}, U); s.magnets(f, M); cpu.step(s.simDt, U, M)
    if (opts.track) track.push(cpu.stats().centroid)
  }
  return { s, cpu, st: cpu.stats(), f, U, M, track }
}
const finiteInside = (st, msg) => { assert.ok(st.finite, (msg || '') + ' finite'); assert.ok(st.far <= .4961, (msg || '') + ' inside the window (' + st.far + ')') }

test('speed: fsim.speed scales simulated time (same scene at .5 covers half the simulated time); default is slower than v0.18', () => {
  const run = sp => { const s = new C.FerroSim(), f = Object.assign(C.fsimDefaults(), { speed: sp }); for (let i = 0; i < 120; i++) s.step(1 / 60, f, FE); return s }
  const a = run(1), b = run(.5)
  near(a.time, 2, 1e-9); near(b.time, 2, 1e-9, 'real time is the same')
  near(b.simTime, a.simTime / 2, 1e-9, 'half the simulated time'); near(b.simDt, a.simDt / 2, 1e-12)
  near(b.uniforms(C.fsimDefaults())[23], b.simTime, 1e-5, 'the shader clock is simulated time')
  assert.ok(C.fsimDefaults().speed <= .6 && C.fsimDefaults().speed >= .2, 'default speed is clearly slower than 1')
  assert.equal(C.fsimDefaults().speed, C.FSIM_SPEED_DEFAULT)
  const r = C.params['fsim.speed']; assert.deepEqual([r[0], r[1], r[2]], [.1, 1.5, .05])
  // the GPU substep never grows: at a lower speed the same frame takes fewer substeps of at most 1/rate s
  const gpu = read('../www/render/ferro-sim.js'); assert.ok(gpu.includes('h = Math.min(dt, kmax / hz) / k'))
  const app = read('../www/app.js'); assert.ok(app.includes('simDt: fsimCtl.simDt') && read('../www/render/cloud.js').includes('fs.simDt'))
  // and the fluid really covers less ground: a held pull moves the CPU blob less far in the same real time
  const far = sp => scene({ f: { speed: sp }, seconds: .3, setup: s => s.press('a', 0, .7, 1, { hold: true }) }).st.centroid[1]
  assert.ok(far(.4) < far(1) - .02, 'slower speed = less travel in the same real time')
})

test('several pull points: two opposed held magnets spread / split the blob more than one; at most 8 go to the GPU', () => {
  const one = scene({ seconds: 2.5, f: { speed: 1 }, setup: s => s.press('a', .8, 0, 1, { hold: true, kind: 'touch' }) }).st
  const two = scene({ seconds: 2.5, f: { speed: 1 }, setup: s => { s.press('a', .8, 0, 1, { hold: true, kind: 'touch' }); s.press('b', -.8, 0, 1, { hold: true, kind: 'touch' }) } }).st
  finiteInside(one, 'one'); finiteInside(two, 'two')
  assert.ok(two.spreadX > one.spreadX * 2, 'spread along the pull axis ' + two.spreadX + ' vs ' + one.spreadX)
  assert.ok(two.pieces >= one.pieces, 'pieces ' + two.pieces + ' vs ' + one.pieces)
  const s = new C.FerroSim(), f = C.fsimDefaults()
  for (let i = 0; i < 10; i++) s.press('t' + i, Math.cos(i) * .5, Math.sin(i) * .5, 1, { hold: true, kind: 'touch' })
  s.step(1 / 60, f, FE); const M = s.magnets(f)
  assert.equal(M.length, 32); assert.equal(C.FSIM_MAX_POINTS, 8)
  let used = 0; for (let k = 0; k < 8; k++) if (M[k * 4 + 3] > 0) used++
  assert.equal(used, 8, '8 slots filled from 10 points (≥ 5 fingers at once)')
  for (let k = 0; k < 8; k++) assert.ok(Math.hypot(M[k * 4] - .5, M[k * 4 + 1] - .5) <= .5 + 1e-6, 'inside the window')
  const gpu = read('../www/render/ferro-sim.js'); assert.ok(gpu.includes('uniform vec4 uMg[8]') && gpu.includes('for(int i=0;i<8;i++){vec4 m=uMg[i]'))
})

test('pointer release: a lifted finger leaves no active magnet; move follows; lift is idempotent; liftAll', () => {
  const s = new C.FerroSim(), f = C.fsimDefaults()
  s.press('touch:1', .2, .2, 1, { hold: true, kind: 'touch' }); s.press('touch:2', -.4, .1, 1, { hold: true, kind: 'touch' })
  for (let i = 0; i < 30; i++) s.step(1 / 60, f, FE)
  assert.equal(s.activePoints().length, 2); near(s.pts.get('touch:1').s, f.touchHold, .02, 'a held finger pulls at touchHold')
  assert.ok(s.move('touch:1', .5, -.3)); assert.deepEqual([s.pts.get('touch:1').x, s.pts.get('touch:1').y], [.5, -.3])
  assert.ok(s.lift('touch:1')); assert.equal(s.lift('touch:1'), false, 'a second lift does nothing')
  for (let i = 0; i < 6 * 60; i++) s.step(1 / 60, f, FE)
  assert.equal(s.pts.has('touch:1'), false, 'the lifted point is gone'); assert.equal(s.activePoints().length, 1)
  assert.equal(s.liftAll('touch'), 1); for (let i = 0; i < 6 * 60; i++) s.step(1 / 60, f, FE)
  assert.equal(s.activePoints().length, 0); assert.equal(s.pts.size, 0)
  let any = 0; const M = s.magnets(f); for (let k = 0; k < 8; k++) any += M[k * 4 + 3]; assert.equal(any, 0, 'no magnet left in the pack')
  // the app lets go on up, cancel, lost capture, a hidden page, and a point whose pointer vanished
  const app = read('../www/app.js')
  for (const k of ["['pointerup', 'pointercancel', 'lostpointercapture']", "window.addEventListener('blur', touchLiftAll)", "if (p.kind === 'touch' && p.held && !p.id.startsWith('render:') && !Array.from(fsimTouch.values()).includes(p.id)) fsimCtl.lift(p.id)"]) assert.ok(app.includes(k), k)
})

test('Ferro pull spots: pad i → a spot laid out like the pad grid, inside the window; labels by place', () => {
  const sp = Array.from({ length: 16 }, (_, i) => C.fsimPadSpot(i))
  for (const p of sp) { assert.ok(Math.hypot(p.x, p.y) < .85, 'reachable inside the window'); const q = C.fsimToSim(p.x, p.y); assert.ok(Math.hypot(q[0] - .5, q[1] - .5) < .43) }
  assert.ok(sp[0].x < 0 && sp[0].y < 0, 'pad 1 (MIDI 36, bottom-left) pulls bottom-left'); assert.ok(sp[15].x > 0 && sp[15].y > 0, 'pad 16 top-right')
  assert.ok(sp[12].x < 0 && sp[12].y > 0, 'pad 13 top-left'); assert.ok(sp[3].x > 0 && sp[3].y < 0, 'pad 4 bottom-right')
  for (let i = 0; i < 16; i++) { if (i % 4) assert.ok(sp[i].x > sp[i - 1].x); if (i >= 4) assert.ok(sp[i].y > sp[i - 4].y) }
  assert.equal(new Set(sp.map(p => p.x + ',' + p.y)).size, 16)
  assert.equal(C.fsimPadSpotLabel(12).short, '↖'); assert.equal(C.fsimPadSpotLabel(15).short, '↗'); assert.equal(C.fsimPadSpotLabel(0).short, '↙'); assert.equal(C.fsimPadSpotLabel(12).name, 'top left')
  // the banks: 9 · Ferro pull, 10 · Ferro FX, beside the effect banks (which stay 1–8)
  assert.deepEqual(C.allBankIds(), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]); assert.deepEqual(C.bankIds(), [1, 2, 3, 4, 5, 6, 7, 8])
  assert.equal(C.bankName(9), 'Ferro pull'); assert.equal(C.bankName(10), 'Ferro FX')
  assert.deepEqual(C.bankOrder(9), Array.from({ length: 16 }, (_, i) => 'fpull-' + i)); assert.equal(C.bankOrder(10).length, 16)
  for (const id of C.bankOrder(9).concat(C.bankOrder(10))) { assert.ok(C.isFerroPadId(id), id); const fi = C.fsimFxInfo(id); assert.ok(fi && fi.short && fi.name, id + ' has a label') }
  assert.equal(C.isFerroPadId('pulse'), false)
  for (const fx of ['ffx-push', 'ffx-spikes', 'ffx-spikes-soft', 'ffx-split-lr', 'ffx-split-ud', 'ffx-orbit-cw', 'ffx-orbit-ccw', 'ffx-letgo', 'ffx-pulse1', 'ffx-pulse2', 'ffx-shake', 'ffx-flip', 'ffx-swirl', 'ffx-stir', 'ffx-fresh']) assert.ok(C.bankOrder(10).includes(fx), fx)
  const km = C.defaultKeymap(9); assert.equal(km.KeyA.id, 'fpull-0'); assert.equal(C.defaultKeymap(10).KeyA.id, 'ffx-pulse1', 'A still pulses magnet 1 on Ferro FX')
  // a saved Ferro bank opens on bank 1 like any unknown bank (banks.test.mjs); the sim brings Ferro pull back from fsim.bankBefore
  const sv = C.defaults(); sv.bank = 9; sv.fsim.on = true; sv.fsim.bankBefore = 3; const back = C.parsePreset(C.serialize(sv))
  assert.equal(back.bank, 1); assert.equal(back.fsim.bankBefore, 3); assert.equal(back.fsim.on, true)
  assert.ok(read('../www/app.js').includes("if (simOn() && app.state.fsim.bankBefore > 0 && !C.isFerroBank(app.state.bank || 1)) app.setBank(9, 'load')"), 'restored on load')
  // every pad path reaches it: pads / MIDI / LAN-XI via hitPad → padEffect → fire; keys via the bank key map → fire
  const app = read('../www/app.js'); assert.ok(app.includes("if (C.isFerroPadId(id)) return app.fsimPad(id, intensity, source, hold)") && app.includes("if (C.isFerroPadId(id)) return app.fsimPadRelease(id, source)"))
  assert.ok(app.includes("if (!C.isFerroBank(b)) { fs.bankBefore = b; app.setBank(9, 'sim') }"), 'sim on → Ferro pull')
})

test('pad minimum hold: a short drum-pad note still pulls for fsim.padHold, then fades; a held pad keeps pulling', () => {
  const f = Object.assign(C.fsimDefaults(), { padHold: .5 }), s = new C.FerroSim()
  s.press('midi:36', -.5, -.5, 1, { hold: true, minHold: f.padHold, kind: 'pad' }); s.step(.02, f, FE); s.lift('midi:36')   // a 20 ms note
  for (let i = 0; i < 20; i++) s.step(1 / 60, f, FE)   // t ≈ .35
  assert.ok(s.pts.get('midi:36').s > .3, 'still pulling at .35 s: ' + s.pts.get('midi:36').s)
  for (let i = 0; i < 12; i++) s.step(1 / 60, f, FE)   // t ≈ .55: decay started
  const at55 = s.pts.get('midi:36').s
  for (let i = 0; i < 30; i++) s.step(1 / 60, f, FE)
  assert.ok(s.pts.get('midi:36').s < at55 * .5, 'then it fades (fsim.decay)')
  const h = new C.FerroSim(); h.press('pad:1', 0, .5, 1, { hold: true, minHold: .5, kind: 'pad' }); for (let i = 0; i < 180; i++) h.step(1 / 60, f, FE)
  near(h.pts.get('pad:1').s, f.touchHold, .02, 'held for 3 s: still pulling')
  const tap = new C.FerroSim(); tap.press('tap', 0, 0, 1, { hold: false, minHold: .5 }); for (let i = 0; i < 24; i++) tap.step(1 / 60, f, FE); assert.ok(tap.pts.get('tap').s > .3, 'a tap (hold false) also pulls for padHold')
  const vel = new C.FerroSim(); vel.press('v', 0, 0, .4, { hold: true }); for (let i = 0; i < 30; i++) vel.step(1 / 60, f, FE); near(vel.pts.get('v').s, .4 * f.touchHold, .02, 'velocity scales the pull')
  assert.equal(C.params['fsim.padHold'][0], 0); near(C.fsimDefaults().padHold, .5, 1e-9)
})

test('Ferro FX: Push, Spikes, Split, Orbit and Let go each move the expected measure and stay finite', () => {
  const f1 = { speed: 1 }
  // PUSH from the blob's own middle → the fluid moves away from that point
  const pushAt = [0, -.6], q = C.fsimToSim(pushAt[0], pushAt[1])
  const base = scene({ f: f1, seconds: 1, start: [q[0], q[1]] }), push = scene({ f: f1, seconds: 1, start: [q[0], q[1]], setup: s => s.push(1, { x: pushAt[0], y: pushAt[1] }) })
  finiteInside(push.st, 'push'); assert.ok(push.cpu.distFrom(q[0], q[1]) > base.cpu.distFrom(q[0], q[1]) * 1.3, 'push: farther from the push point')
  { const s = new C.FerroSim(); s.push(1); s.step(1 / 60, C.fsimDefaults(), FE); const M = s.magnets(C.fsimDefaults()); assert.ok(M[2] < 0, 'push = a negative-strength point'); near(M[0], .5, 1e-6); near(M[1], .5, 1e-6, 'at the centre with no finger') }
  { const s = new C.FerroSim(); s.press('touch:9', .4, .3, 1, { hold: true, kind: 'touch' }); const p = s.push(1); assert.deepEqual([p.x, p.y], [.4, .3], 'pushes from the finger') }
  // SPIKES: the spike gain and the field floor rise for the hit (the GPU's spike measure), then decay; the blob barely moves
  { const f = C.fsimDefaults(), s = new C.FerroSim(); s.step(1 / 60, f, FE); const u0 = s.uniforms(f).slice()
    s.spikes(1); for (let i = 0; i < 6; i++) s.step(1 / 60, f, FE); const u1 = s.uniforms(f).slice()
    assert.ok(u1[13] > u0[13] * 2.5, 'spike strength up ' + u1[13] + ' vs ' + u0[13]); assert.ok(u1[44] > .5 && u0[44] === 0, 'gating opened everywhere')
    for (let i = 0; i < 9 * 60; i++) s.step(1 / 60, f, FE); const u2 = s.uniforms(f); near(u2[13], u0[13], .02, 'back after (decay ' + C.FSIM_FX_TUNE.spikes.decay + ' s)'); assert.ok(u2[44] < .02)
    const soft = new C.FerroSim(); soft.spikes(.45); for (let i = 0; i < 6; i++) soft.step(1 / 60, f, FE); assert.ok(soft.uniforms(f)[13] < u1[13], 'soft spikes are softer')
    const still = scene({ f: f1, seconds: 1, setup: s2 => s2.spikes(1) }), calm = scene({ f: f1, seconds: 1 }); finiteInside(still.st, 'spikes')
    assert.ok(Math.hypot(still.st.centroid[0] - calm.st.centroid[0], still.st.centroid[1] - calm.st.centroid[1]) < .02, 'spikes do not move the blob') }
  assert.ok(read('../www/render/ferro-sim.js').includes('si=max(si,uS[11].x);'), 'the shader reads the spike floor')
  // SPLIT: spread along its axis rises (left/right → x, up/down → y)
  const mid = [.5, .5], none = scene({ f: f1, seconds: 1.6, start: mid })
  const lr = scene({ f: f1, seconds: 1.6, start: mid, setup: s => s.split('lr', 1) }), ud = scene({ f: f1, seconds: 1.6, start: mid, setup: s => s.split('ud', 1) })
  finiteInside(lr.st, 'split lr'); finiteInside(ud.st, 'split ud')
  assert.ok(lr.st.spreadX > none.st.spreadX * 1.8 && lr.st.spreadX > lr.st.spreadY, 'split ↔ spreads along x ' + lr.st.spreadX)
  assert.ok(ud.st.spreadY > none.st.spreadY * 1.5 && ud.st.spreadY > ud.st.spreadX * .8, 'split ↕ spreads along y ' + ud.st.spreadY)
  // ORBIT: the centroid goes round the window centre (clockwise = negative angle), the point travels one bar
  const sweep = tr => { let a = 0; for (let i = 1; i < tr.length; i++) { const a0 = Math.atan2(tr[i - 1][1] - .5, tr[i - 1][0] - .5), a1 = Math.atan2(tr[i][1] - .5, tr[i][0] - .5); let d = a1 - a0; if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; a += d } return a }
  const cw = scene({ f: f1, seconds: 2.4, track: true, setup: s => s.orbit(1, 1, { bpm: 120 }) }), ccw = scene({ f: f1, seconds: 2.4, track: true, setup: s => s.orbit(-1, 1, { bpm: 120 }) })
  finiteInside(cw.st, 'orbit'); assert.ok(sweep(cw.track) < -Math.PI / 2, 'clockwise sweep ' + sweep(cw.track)); assert.ok(sweep(ccw.track) > Math.PI / 2, 'counter-clockwise sweep ' + sweep(ccw.track))
  { const s = new C.FerroSim(), f = C.fsimDefaults(); const p = s.orbit(1, 1, { bpm: 120 }); const at = []; for (let i = 0; i <= 120; i++) { if (i % 30 === 0) at.push([p.x, p.y]); s.step(1 / 60, f, FE) }
    near(at[0][0], at[4][0], 1e-6); near(at[0][1], at[4][1], 1e-6, 'one full turn in one bar (2 s at 120 BPM)'); assert.ok(Math.hypot(at[2][0] - at[0][0], at[2][1] - at[0][1]) > 1, 'half way = the other side') }
  // LET GO: every magnet strength is zero at once, and the fluid recovers to one piece
  const lg = scene({ f: f1, seconds: 4, setup: s => { s.press('a', .8, 0, 1, { hold: true, kind: 'touch' }); s.press('b', -.8, 0, 1, { hold: true }); s.pulse(1); s.pulse(1, { accent: true }); s.flipGravity() },
    each: (s, t) => { if (Math.abs(t - 1.5) < 1e-9) { s.letGo(); const f = C.fsimDefaults(); s.step(0, f, FE); const u = s.uniforms(f); assert.equal(u[6], 0, 'magnet 1 zero'); assert.equal(u[12], 0, 'magnet 2 zero'); const M = s.magnets(f); for (let k = 0; k < 8; k++) assert.equal(M[k * 4 + 2], 0, 'point ' + k + ' zero'); assert.equal(s.flipTarget, 0) } } })
  finiteInside(lg.st, 'let go'); assert.equal(lg.s.pts.size, 0); assert.ok(lg.st.pieces <= 2, 'back toward one blob: ' + lg.st.pieces + ' pieces')
  { const s = new C.FerroSim(), f = C.fsimDefaults(); s.letGo(); for (let i = 0; i < 10; i++) s.step(1 / 60, f, FE, { hold: 1 }); assert.equal(s.s1, 0, 'a hand still closed stays let go'); for (let i = 0; i < 3; i++) s.step(1 / 60, f, FE, { hold: 0 }); for (let i = 0; i < 30; i++) s.step(1 / 60, f, FE, { hold: 1 }); assert.ok(s.s1 > .2, 'until it opens and closes again') }
})

test('stability: every Ferro FX and pull, at the default (slow) speed and at 1.5×, stays finite and inside the window', () => {
  for (const sp of [C.FSIM_SPEED_DEFAULT, 1.5]) {
    const fx = { push: s => s.push(1.3), squeeze: s => s.squeeze(1.3), spikes: s => s.spikes(1.5), splitLR: s => s.split('lr', 1.3), splitUD: s => s.split('ud', 1.3), orbitCW: s => s.orbit(1, 1.3, { bpm: 90 }), orbitCCW: s => s.orbit(-1, 1.3, { bpm: 160 }), letGo: s => { s.press('x', 0, .8, 1.3, { hold: true }); s.letGo() }, swirl: s => s.swirlKick(1, 1.5), stir: s => s.stirKick(1.5), pulls: s => { for (let i = 0; i < 16; i += 3) s.press('pad' + i, C.fsimPadSpot(i).x, C.fsimPadSpot(i).y, 1.3, { hold: true }) } }
    for (const [name, fn] of Object.entries(fx)) { const r = scene({ f: { speed: sp }, seconds: 1.2, n: 160, setup: fn }); finiteInside(r.st, name + ' @' + sp); for (const v of r.U) assert.ok(Number.isFinite(v), name + ' uniforms finite'); for (const v of r.M) assert.ok(Number.isFinite(v), name + ' magnets finite') }
  }
})

test('v0.19.0 surfaces: panel speed + Ferro FX buttons, speed chip, dots, live-link verbs, render-track pull / ferro events', () => {
  const panel = read('../www/ui/panel.js'); for (const k of ["range(effects, 'fsim.speed'); range(effects, 'fsim.padHold')", "app.fsimFx(name, 1)", "'fsim.dots'"]) assert.ok(panel.includes(k), k)
  const html = read('../www/index.html'); assert.ok(html.includes('id="fsim-speed"') && html.includes('id="fsim-dots"'))
  const ui = read('../www/ui/live.js'); for (const k of ['fsim.spot', 'fsim.spotHold', 'fsim.spotRelease', 'fsim.tugX', 'fsim.push', 'fsim.spikesNow', 'fsim.splitLR', 'fsim.splitUD', 'fsim.orbitCW', 'fsim.orbitCCW', 'fsim.letGo', 'fsim.bank']) assert.ok(ui.includes("'" + k + "'"), 'ui ' + k)
  const s = C.defaults(); s.ferro.on = true; s.fsim.on = true
  const cat = C.buildCatalogue(s, 'x'); for (const k of ['fsim.speed', 'fsim.padHold', 'fsim.spot', 'fsim.spotHold', 'fsim.tugX', 'fsim.tugY', 'fsim.push', 'fsim.letGo', 'fsim.bank']) assert.ok(cat.global.some(g => g.key === k), 'catalogue ' + k)
  assert.deepEqual(C.planSet(s, 'global', { 'fsim.speed': .3 }).ops, [{ path: 'fsim.speed', value: .3 }])
  assert.deepEqual(C.planSet(s, 'global', { 'fsim.spot': 13 }).ops, [{ path: 'fsim.spot', value: 13 }])
  assert.deepEqual(C.planSet(s, 'global', { 'fsim.bank': 'fx' }).ops, [{ path: 'fsim.bank', value: 'fx' }])
  const R = require('../www/core/render-track.js')
  const tr = R.parseTrack({ events: [{ t: 1, pull: 13, hold: .5 }, { t: 2, pull: [-.5, .2], id: 'a', hold: 1 }, { t: 3, ferro: 'split-lr', intensity: 1 }, { t: 4, ferro: 'push', hold: .4 }] })
  assert.deepEqual(tr.events.map(e => e.kind), ['pull', 'unpull', 'pull', 'unpull', 'ffx', 'ffx', 'unffx'])   // (t 1, 1.5, 2, 3, 3, 4, 4.4; same-time events keep their order)
  assert.equal(tr.events[0].index, 12); assert.equal(tr.events[2].x, -.5)
  assert.throws(() => R.parseTrack({ events: [{ t: 0, pull: 17 }] })); assert.throws(() => R.parseTrack({ events: [{ t: 0, ferro: 'nope' }] }), /ferro must be one of/)
  const app = read('../www/app.js'); for (const k of ["if (ev.kind === 'pull')", "if (ev.kind === 'ffx')", "if (k === 'fsim.speed')"]) assert.ok(app.includes(k), k)
})
