import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const C = Object.assign({}, ...['effects', 'keymap', 'engine', 'midi', 'kit', 'strip', 'presets'].map(n => require('../www/core/' + n + '.js')))

test('strip modes: Morph is the default; the cycle wraps both ways through all five', () => {
  assert.deepEqual(C.stripModeIds, ['morph', 'warp', 'camera', 'time', 'parameter'])
  assert.equal(C.defaults().strip.mode, 'morph')
  let m = 'morph'; const seen = []
  for (let i = 0; i < 5; i++) { m = C.nextStripMode(m, 1); seen.push(m) }
  assert.deepEqual(seen, ['warp', 'camera', 'time', 'parameter', 'morph'])
  assert.equal(C.nextStripMode('morph', -1), 'parameter'); assert.equal(C.nextStripMode('nope', 1), 'warp')
})
test('spring-back easing: eased out (fast start, soft landing), monotonic, exactly neutral at the end', () => {
  assert.equal(C.easeOutCubic(0), 0); assert.equal(C.easeOutCubic(1), 1); assert.ok(C.easeOutCubic(.5) > .5)
  assert.equal(C.springValue(.8, 0, 300), .8); assert.equal(C.springValue(.8, 300, 300), 0); assert.equal(C.springValue(.8, 999, 300), 0)
  let prev = 1
  for (let t = 0; t <= 300; t += 10) { const v = C.springValue(1, t, 300); assert.ok(v <= prev + 1e-12); prev = v }
  assert.ok(C.springValue(1, 150, 300) < .5) // past halfway in value by half the time (ease-out)
})
test('gesture: glides toward the finger (no jump), springs back on lift, holds when spring-back is off', () => {
  const g = new C.StripGesture()
  g.touch(); g.move(1); g.update(0)
  const first = g.update(16)
  assert.ok(first > 0 && first < .6, 'one frame after a touch at the far end is not a jump: ' + first)
  for (let t = 32; t <= 400; t += 16) g.update(t)
  assert.ok(g.amount > .99)
  g.lift(400, true); assert.equal(g.touching, false)
  const mid = g.update(550); assert.ok(mid > 0 && mid < 1)
  assert.equal(g.update(700), 0); assert.equal(g.update(716), 0)
  // Spring-back off: the amount stays where the finger left it.
  const h = new C.StripGesture(); h.touch(); h.move(.6)
  for (let t = 0; t <= 600; t += 16) h.update(t)
  h.lift(600, false); for (let t = 616; t <= 1200; t += 16) h.update(t)
  assert.ok(Math.abs(h.amount - .6) < 1e-3, String(h.amount))
  // A touch while springing back takes over smoothly from where it is.
  const k = new C.StripGesture(); k.touch(); k.move(1); for (let t = 0; t <= 400; t += 16) k.update(t)
  k.lift(400, true); const during = k.update(450); k.touch(); assert.equal(k.springFrom, null)
  assert.ok(Math.abs(k.update(466) - during) < .1)
  // A blocked (mode-cycling) touch ignores positions; a position with no touch counts as one.
  const b = new C.StripGesture(); b.touch(true); assert.equal(b.move(.9), false); assert.equal(b.target, 0)
  const n = new C.StripGesture(); assert.equal(n.move(.4), true); assert.equal(n.touching, true)
})
test('mode math: what each mode does to the renderer at an amount, neutral at 0', () => {
  const s = C.stripDefaults()
  assert.deepEqual(C.stripApply(C.stripNeutral(), 'morph', 0, s, 2), C.stripNeutral())
  const morph = C.stripApply(C.stripNeutral(), 'morph', .5, s, 2); assert.equal(morph.bend, .5); assert.equal(morph.bendShape, 3)
  assert.equal(C.stripApply(C.stripNeutral(), 'morph', 1, s, 10).bendShape, 0) // wraps to the first shape (shape 10 = Water droplet since 2026-11-04)
  assert.equal(C.stripApply(C.stripNeutral(), 'morph', 1, Object.assign({}, s, { morphTarget: 5 }), 2).bendShape, 5) // chosen target
  assert.equal(C.stripApply(C.stripNeutral(), 'morph', 1, Object.assign({}, s, { morphTarget: 2 }), 2).bendShape, 3) // target = current → next
  assert.equal(C.stripApply(C.stripNeutral(), 'warp', .7, s).warp, .7)
  const orbit = C.stripApply(C.stripNeutral(), 'camera', 1, s); assert.ok(Math.abs(orbit.yaw - Math.PI) < 1e-9); assert.equal(orbit.zoom, 0)
  const zoom = C.stripApply(C.stripNeutral(), 'camera', .5, Object.assign({}, s, { camera: 'zoom' })); assert.equal(zoom.yaw, 0); assert.equal(zoom.zoom, .5)
  const both = C.stripApply(C.stripNeutral(), 'camera', .5, Object.assign({}, s, { camera: 'both' })); assert.ok(both.yaw > 0 && both.zoom === .5)
  assert.equal(C.stripApply(C.stripNeutral(), 'time', 0, s).timeScale, 1)
  assert.equal(C.stripApply(C.stripNeutral(), 'time', 1, s).timeScale, 0) // full = frozen
  const half = C.stripApply(C.stripNeutral(), 'time', .5, s).timeScale; assert.ok(half > 0 && half < .5)
  let prev = 1; for (let a = 0; a <= 1; a += .05) { const t = C.stripApply(C.stripNeutral(), 'time', a, s).timeScale; assert.ok(t <= prev + 1e-12); prev = t }
  assert.deepEqual(C.stripApply(C.stripNeutral(), 'parameter', 1, s), C.stripNeutral()) // Parameter mode never moves the cloud
  // A previous mode still springing back combines with the new one.
  const mixed = C.stripApply(C.stripApply(C.stripNeutral(), 'warp', .4, s), 'time', .5, s); assert.equal(mixed.warp, .4); assert.ok(mixed.timeScale < 1)
})
test('persistence: strip mode and settings autosave, round-trip and validate', () => {
  const s = C.defaults(); Object.assign(s.strip, { mode: 'camera', camera: 'both', springMs: 450, morphTarget: 4 }); s.strip.spring.time = false
  const back = C.parsePreset(C.serialize(s))
  assert.deepEqual(back.strip, { mode: 'camera', springMs: 450, spring: { morph: true, warp: true, camera: true, time: false }, morphTarget: 4, camera: 'both' })
  assert.equal(JSON.parse(C.serialize(s)).schema, 4)
  const bad = C.normalize({ strip: { mode: 'disco', springMs: 99999, spring: { warp: 'yes', time: false }, morphTarget: 77, camera: 'fisheye' } })
  assert.deepEqual(bad.strip, { mode: 'morph', springMs: 800, spring: { morph: true, warp: true, camera: true, time: false }, morphTarget: -1, camera: 'orbit' })
  assert.ok(C.params['strip.springMs'], 'spring time is in the shared range table (slider + MIDI learn)')
})
test('migration: v0.3 "strip also sets the value" → Parameter mode; v0.3 without it, v0.2 and v0.1 → Morph', () => {
  const v03on = { app: 'Visualizer Lab', schema: 3, state: { schema: 3, midi: { preset: true, effectControl: true, stripControl: true, cc: {}, notes: {} } } }
  const v03off = { app: 'Visualizer Lab', schema: 3, state: { schema: 3, midi: { preset: true, effectControl: true, stripControl: false, cc: {}, notes: {} }, kit: { selected: 2 } } }
  assert.equal(C.parsePreset(JSON.stringify(v03on)).strip.mode, 'parameter')
  const off = C.parsePreset(JSON.stringify(v03off)); assert.equal(off.strip.mode, 'morph'); assert.equal(off.kit.selected, 2)
  assert.equal(C.parsePreset(JSON.stringify({ schema: 2, state: { schema: 2, midi: { cc: {}, notes: {} } } })).strip.mode, 'morph')
  assert.equal(C.parsePreset(JSON.stringify({ schema: 1, state: { padMap: ['rain'] } })).strip.mode, 'morph')
  assert.equal('stripControl' in off.midi, false) // the old flag is not carried forward
  // A v0.4 save's own strip block wins over a stray legacy flag.
  assert.equal(C.normalize({ strip: { mode: 'time' }, midi: { stripControl: true } }).strip.mode, 'time')
})
test('LED bar: in a performance mode it shows the gesture (dark at rest); Parameter mode shows the value', () => {
  const state = C.defaults(), c = new C.KitControl(() => state), leds = new C.ButtonLeds(C.paramButtons)
  const d = Object.assign(c.describe('leds'), { stripNorm: 0 })
  const sent = {}; const bytes = leds.changes(d); for (let i = 0; i < bytes.length; i += 3) sent[bytes[i + 1]] = bytes[i + 2]
  assert.equal(sent[16], 0)
  assert.deepEqual(leds.changes(Object.assign(c.describe('leds'), { stripNorm: 1 })), [176, 16, 127])
  assert.deepEqual(leds.changes(c.describe('leds')), [176, 16, 64]) // no stripNorm = the value, as in v0.3
})
