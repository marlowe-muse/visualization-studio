// 2026-11-28 (v0.17.0, task-1306) Ferrofluid mode: the pure half (www/core/ferro.js), its saved state, the
// live-link globals, and the renderer / app hooks.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const C = Object.assign({}, require('../www/core/live.js'), require('../www/core/presets.js'), require('../www/core/ferro.js'))
const settle = (s, f, sec) => { for (let i = 0; i < sec * 60; i++) s.step(1 / 60, f) }

test('defaults: ferro is on by default, its params are registered and saves round-trip', () => {
  const s = C.defaults()
  assert.equal(s.ferro.on, true); assert.equal(s.ferro.preset, 'I'); assert.equal(s.ferro.trigger, 'beat'); assert.equal(s.ferro.source, 'touch')
  for (const k of C.FERRO_PARAM_KEYS) assert.ok(C.params['ferro.' + k], k)
  const back = C.parsePreset(C.serialize(Object.assign(s, { ferro: Object.assign(s.ferro, { on: false, preset: 'F', trigger: 'audio', source: 'hand', backlit: false, magnetX: .3, every: 8 }) })))
  assert.equal(back.ferro.on, false); assert.equal(back.ferro.preset, 'F'); assert.equal(back.ferro.trigger, 'audio'); assert.equal(back.ferro.source, 'hand'); assert.equal(back.ferro.backlit, false); assert.equal(back.ferro.magnetX, .3); assert.equal(back.ferro.every, 8)
  const bad = C.parsePreset(JSON.stringify({ schema: 4, ferro: { on: 'yes', trigger: 'nose', source: 'feet', magnetX: 9, pulse: -2, preset: 'Z' } }))
  assert.equal(bad.ferro.on, true); assert.equal(bad.ferro.trigger, 'beat'); assert.equal(bad.ferro.source, 'touch'); assert.equal(bad.ferro.magnetX, 1); assert.equal(bad.ferro.pulse, 0); assert.equal(bad.ferro.preset, 'I')
  const old = C.parsePreset(JSON.stringify({ schema: 4, bank: 2 })); assert.equal(old.ferro.on, true); assert.equal(old.bank, 2)
})

test('presets I and F exist, each names its source, and applying one keeps on / trigger / source', () => {
  for (const id of ['I', 'F', 'P1', 'P2']) { const p = C.FERRO_PRESETS[id]; assert.ok(p.name && p.from && p.settings && p.look, id); for (const k of Object.keys(p.settings)) assert.ok(C.params['ferro.' + k], id + ' ' + k) }
  assert.match(C.FERRO_PRESETS.I.from, /Fable/); assert.match(C.FERRO_PRESETS.F.from, /Argon/)
  const f = Object.assign(C.ferroDefaults(), { on: true, trigger: 'audio', source: 'strip' })
  assert.equal(C.applyFerroPreset(f, 'F').name, 'Ferro F'); assert.equal(f.preset, 'F'); assert.equal(f.on, true); assert.equal(f.trigger, 'audio'); assert.equal(f.source, 'strip'); assert.equal(f.cohesion, C.FERRO_PRESETS.F.settings.cohesion)
  assert.equal(C.applyFerroPreset(f, 'nope'), null)
})

test('envelopes: the field rises in 40 ms, holds, releases; spikes peak at the onset and smooth out', () => {
  assert.equal(C.ferroFieldEnv(-1, .5), 0); assert.equal(C.ferroFieldEnv(.02, .5), .5); assert.equal(C.ferroFieldEnv(.3, .5), 1)
  assert.ok(C.ferroFieldEnv(1, .5) < .2 && C.ferroFieldEnv(1, .5) > 0)
  assert.equal(C.ferroSpikeEnv(.03), 1); assert.ok(C.ferroSpikeEnv(.4) < .4); assert.ok(C.ferroSpikeEnv(2) < .01)
})

test('beat trigger: every N beats, plus an accent at a share of the cycle, each once', () => {
  assert.deepEqual(C.ferroBeatPulses(-.01, 12, 4, 0).map(p => p.beat), [0, 4, 8, 12])
  assert.deepEqual(C.ferroBeatPulses(0, 8, 4, .75).map(p => p.beat + (p.accent ? 'a' : '')), ['3a', '4', '7a', '8'])
  // split into frame-sized pieces: the same pulses, none twice
  const got = []; let b = -.01; for (let k = 0; k < 400; k++) { const nb = b + .03; got.push(...C.ferroBeatPulses(b, nb, 4, .75).map(p => p.beat)); b = nb }
  assert.deepEqual(got.map(x => +x.toFixed(6)), [0, 3, 4, 7, 8, 11])
  assert.deepEqual(C.ferroBeatPulses(5, 5, 4, 0), [])
})

test('magnet mapping: inside the window, the strip runs round the rim, a pointer maps by the window radius', () => {
  const [x, y] = C.magnetWorld(1, 1); assert.ok(Math.hypot(x, y) <= C.FERRO_WINDOW_R + 1e-9)
  assert.deepEqual(C.magnetWorld(0, 0), [0, 0])
  const a = C.magnetFromStrip(0), m = C.magnetFromStrip(.5), z = C.magnetFromStrip(1)
  assert.ok(a.x < 0 && a.y < 0); assert.ok(Math.abs(m.x) < 1e-3 && m.y > .9); assert.ok(z.x > 0 && z.y < 0)
  assert.deepEqual(C.magnetFromNdc(.45, .45, 1, .9), { x: .5, y: .5 })
  assert.deepEqual(C.magnetFromNdc(.45, 0, 2, .9), { x: 1, y: 0 })
})

test('the fluid: it rests low, a pulse yanks it to the magnet fast, and it hangs and sinks after', () => {
  for (const id of ['I', 'F', 'P1', 'P2']) {
    const f = C.ferroDefaults(); C.applyFerroPreset(f, id)
    const s = new C.Ferro(); settle(s, f, 2)
    const rest = s.centroid(); assert.ok(rest[1] < -.6, id + ' rests low ' + rest)
    s.pulse(1); settle(s, f, .4)
    const up = s.centroid(); assert.ok(up[1] > .5 && up[0] < -.4, id + ' yanked to the upper left ' + up)
    let hi = up[1]; settle(s, f, 2.5); const later = s.centroid()
    assert.ok(later[1] < hi - .4, id + ' sinks after the pulse ' + later)
    for (let i = 0; i < s.n; i++) assert.ok(Math.hypot(s.x[i], s.y[i]) <= C.FERRO_WINDOW_R, 'inside the window')
  }
})

test('the fluid is deterministic for a seed and stays finite under many pulses and a moving magnet', () => {
  const f = C.ferroDefaults(), a = new C.Ferro(5), b = new C.Ferro(5)
  for (let i = 0; i < 600; i++) { if (i % 90 === 0) { a.pulse(1.5); b.pulse(1.5) } const ctx = { mx: Math.sin(i / 50), my: Math.cos(i / 70) }; a.step(1 / 60, f, ctx); b.step(1 / 60, f, ctx) }
  assert.deepEqual(Array.from(a.x), Array.from(b.x)); for (const v of a.x) assert.ok(Number.isFinite(v))
  assert.ok(a.pieces() >= 1 && a.pieces() <= a.n)
})

test('uniform packing: beads, links as index + neck, the volume shares end at 1, the magnet and spikes', () => {
  const f = C.ferroDefaults(), s = new C.Ferro(); settle(s, f, 1); s.pulse(1); settle(s, f, .05)
  const u = s.uniforms()
  assert.equal(u.length, C.FERRO_UNIFORM_FLOATS)
  for (let i = 0; i < s.n; i++) { assert.ok(u[i * 4 + 3] > 0); const cnt = u[96 + i * 4 + 3]; assert.ok(cnt >= 0 && cnt <= 3); for (let k = 0; k < cnt; k++) { const e = u[96 + i * 4 + k], j = Math.floor(e + .0005); assert.ok(j >= 0 && j < s.n && j !== i); const nk = (e - j) / .99; assert.ok(nk > .1 && nk <= 1.0001, String(nk)) } }
  for (let i = 1; i < s.n; i++) assert.ok(u[192 + i] >= u[192 + i - 1])
  assert.ok(u[192 + s.n - 1] >= 1); assert.equal(u[192 + C.FERRO_BEADS - 1], 2)
  assert.equal(u[216], 1); assert.ok(u[219] > 0, 'spikes while it pulses')
})

test('live link: ferro.on / preset / trigger / source / backlit / fire are globals, the numbers are params', () => {
  const cat = C.liveCatalogue ? C.liveCatalogue(C.defaults()) : null
  const src = readFileSync(new URL('../www/core/live.js', import.meta.url), 'utf8')
  for (const k of ['ferro.on', 'ferro.preset', 'ferro.trigger', 'ferro.source', 'ferro.backlit', 'ferro.fire']) assert.ok(src.includes("key: '" + k + "'"), k)
  const ui = readFileSync(new URL('../www/ui/live.js', import.meta.url), 'utf8')
  for (const k of ['ferro.on', 'ferro.preset', 'ferro.fire']) assert.ok(ui.includes("'" + k + "'"), 'ui ' + k)
  if (cat) assert.ok(JSON.stringify(cat).includes('ferro.on'))
})

test('renderer and app: ferro uniforms in both GPU programs, a front camera, the backlit composite, render mode', () => {
  const cloud = readFileSync(new URL('../www/render/cloud.js', import.meta.url), 'utf8')
  assert.ok(cloud.includes('vec3 ferroTgt(uint id,out vec3 fn)'))
  assert.ok(cloud.includes('if(uFOn>0.){tgt=ferroTgt(uint(ij.y*uDim.x+ij.x),fN)'), 'the update pass takes the fluid as the target')
  assert.ok(cloud.includes('${FERRO}') && cloud.split('${FERRO}').length === 3, 'update and draw both include the ferro GLSL')
  assert.ok(cloud.includes('vec4 backlit(vec2 uv)') && cloud.includes('if(uBk.x>0.){o=backlit('))
  assert.ok(cloud.includes('eyeYaw = Math.PI / 2; eyePitch = 0'))
  const app = readFileSync(new URL('../www/app.js', import.meta.url), 'utf8')
  assert.ok(app.includes("const renderMode = /[?&]render=1(&|$)/.test(location.search)"))
  assert.ok(app.includes('if (!renderMode) request = requestAnimationFrame(frame)'))
  assert.ok(app.includes('ferro: app.state.ferro.on ? ferroFrame(t, dt, heard) : null'), 'nothing ferro runs while it is off')
  const html = readFileSync(new URL('../www/index.html', import.meta.url), 'utf8')
  assert.ok(html.indexOf('core/ferro.js') > html.indexOf('core/spot.js') && html.indexOf('core/ferro.js') < html.indexOf('core/presets.js'))
  for (const id of ['ferro-pill', 'ferro-badge', 'ferro-pulse']) assert.ok(html.includes('id="' + id + '"'), id)
  const kb = readFileSync(new URL('../www/input/keyboard.js', import.meta.url), 'utf8'); assert.ok(kb.includes("event.code === 'KeyM'") && kb.includes('toggleFerro'))
})
