import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const C = Object.assign({}, ...['effects', 'keymap', 'engine', 'midi', 'kit', 'strip', 'sources', 'hands', 'presets'].map(n => require('../www/core/' + n + '.js')))

// A synthetic hand: wrist at (x, y) in the raw camera frame, palm length .1, thumb and index
// tips `gap` palm-lengths apart.
function hand(x, y, gap = 1) {
  const lm = Array.from({ length: 21 }, () => ({ x, y: y - .05, z: 0 }))
  lm[0] = { x, y, z: 0 }; lm[5] = { x: x - .03, y: y - .09, z: 0 }; lm[9] = { x, y: y - .1, z: 0 }; lm[17] = { x: x + .03, y: y - .08, z: 0 }
  lm[4] = { x: x - gap * .05, y: y - .13, z: 0 }; lm[8] = { x: x + gap * .05, y: y - .13, z: 0 }
  return lm
}
// MediaPipe labels a raw (unmirrored) frame's right hand "Left".
const det = (x, y, gap, realHand = 'right') => ({ landmarks: hand(x, y, gap), label: realHand === 'right' ? 'Left' : 'Right', score: .95 })

test('features: pinch ratio is distance-independent; height and mirrored x as the player sees them', () => {
  assert.ok(Math.abs(C.pinchRatio(hand(.5, .5, .2)) - .2) < 1e-9)
  const f = C.handFeatures(hand(.2, .8, 1), true)
  assert.ok(f.x > .7, 'mirrored: left of the raw frame = right of the view'); assert.ok(f.y < .4, 'low in the frame = low height')
  assert.ok(C.handFeatures(hand(.2, .8, 1), false).x < .3)
  assert.equal(C.handFeatures(hand(.5, .5, .15)).open, 0); assert.ok(C.handFeatures(hand(.5, .5, 1)).open > .9)
})
test('pinch gate: hysteresis, one down per pinch, velocity from closing speed, release when the hand is lost', () => {
  const g = new C.PinchGate()
  assert.equal(g.update(1, 0), null)
  const fast = g.update(.1, 50) // 0.9 of a palm in 50 ms = 18/s
  assert.equal(fast.type, 'down'); assert.equal(fast.velocity, 1)
  assert.equal(g.update(.35, 80), null, 'between the thresholds: still held, no chatter')
  assert.equal(g.update(.25, 100), null, 'no second down while held')
  assert.equal(g.update(.6, 130).type, 'up')
  const s = new C.PinchGate(); s.update(.5, 0); s.update(.42, 140)
  const slow = s.update(.28, 280) // ~1.4/s over the window
  assert.ok(slow.velocity < .4, 'a lazy pinch is soft: ' + slow.velocity)
  assert.deepEqual(s.update(null, 300), { type: 'up', lost: true }); assert.equal(s.update(null, 320), null)
  assert.equal(C.pinchVelocity(0), .2); assert.equal(C.pinchVelocity(20), 1)
})
test('one-euro filter: calm when still, follows a big move', () => {
  const f = new C.OneEuro(1.5, .02)
  let v = f.filter(.5, 0); for (let t = 33; t < 1000; t += 33) v = f.filter(.5 + (t % 66 ? .01 : -.01), t)
  assert.ok(Math.abs(v - .5) < .01)
  for (let t = 1000; t < 1500; t += 33) v = f.filter(.9, t)
  assert.ok(v > .85, 'catches up: ' + v)
})
test('roles: right hand = A by default (MediaPipe labels inverted on raw frames), left only = B, swap and first-in modes', () => {
  const r = new C.HandRoles()
  let o = r.update([det(.3, .6, 1, 'right'), det(.7, .6, 1, 'left')], { hands: 'right' }, 0)
  assert.equal(o.A.lm[0].x, .3); assert.equal(o.B.lm[0].x, .7)
  o = r.update([det(.71, .6, 1, 'left')], { hands: 'right' }, 33)
  assert.equal(o.A, null); assert.equal(o.B.lm[0].x, .71, 'a lone left hand modulates, it never fires')
  o = new C.HandRoles().update([det(.3, .6, 1, 'right'), det(.7, .6, 1, 'left')], { hands: 'left' }, 0); assert.equal(o.A.lm[0].x, .7)
  o = new C.HandRoles().update([det(.3, .6, 1, 'right'), det(.7, .6, 1, 'left')], { hands: 'right', swap: true }, 0); assert.equal(o.A.lm[0].x, .7)
  const f = new C.HandRoles()
  f.update([det(.7, .6, 1, 'left')], { hands: 'first' }, 0)
  o = f.update([det(.3, .6, 1, 'right'), det(.7, .6, 1, 'left')], { hands: 'first' }, 33)
  assert.equal(o.A.lm[0].x, .7, 'the first hand in view keeps A'); assert.equal(o.B.lm[0].x, .3)
  // One flickered label does not steal the role.
  const k = new C.HandRoles(); k.update([det(.3, .6, 1, 'right')], { hands: 'right' }, 0)
  o = k.update([Object.assign(det(.31, .6, 1, 'right'), { label: 'Right' })], { hands: 'right' }, 33)
  assert.equal(o.A?.lm[0].x, .31)
})
test('hand sources: A pinch → down/up events, B present + height value, everything released when a hand leaves', () => {
  const s = new C.HandSources(), cfg = { hands: 'right', mirror: true, smoothing: 0 }
  let o = s.update([det(.3, .6, 1, 'right'), det(.7, .3, 1, 'left')], cfg, 0)
  assert.deepEqual(o.events.map(e => e.source + ':' + e.type), ['handA.present:down', 'handB.present:down'])
  assert.ok(o.values['handB.y'] > .6, 'B high in the frame'); assert.ok(o.values['hands.spread'] > 0)
  o = s.update([det(.3, .6, .1, 'right'), det(.7, .3, 1, 'left')], cfg, 40)
  const down = o.events.find(e => e.source === 'handA.pinch'); assert.equal(down.type, 'down'); assert.ok(down.velocity > .9)
  assert.equal(o.hands.A.pinched, true)
  o = s.update([det(.7, .3, 1, 'left')], cfg, 80)
  assert.deepEqual(o.events.map(e => e.source + ':' + e.type).sort(), ['handA.pinch:up', 'handA.present:up'])
  assert.equal(o.values['handA.y'], null); assert.equal(o.values['hands.spread'], null)
  o = s.update([], cfg, 120); assert.deepEqual(o.events.map(e => e.source + ':' + e.type), ['handB.present:up']); assert.equal(o.values['handB.y'], null)
})
test('registry: hand sources registered; a body tracker can plug in beside them; maps validate against it', () => {
  for (const id of ['handA.pinch', 'handA.present', 'handB.y', 'handB.x', 'handB.open', 'hands.spread']) assert.ok(C.controlSource(id), id)
  assert.equal(C.controlSource('handA.pinch').kind, 'gate'); assert.equal(C.controlSource('handB.y').kind, 'value')
  assert.equal(C.normalizeMap({ source: 'body.hips.y' }), null, 'an unknown source is dropped')
  C.registerSource({ id: 'body.hips.y', name: 'Hips height', kind: 'value', group: 'body' })
  assert.deepEqual(C.normalizeMap({ source: 'body.hips.y', param: 'size' }), { source: 'body.hips.y', action: 'mod', param: 'size', target: 'sounding', depth: 1, lo: .15, hi: .85, invert: false })
  assert.equal(C.registerSource({ id: 'x', kind: 'knob' }), null)
})
test('router: gate → trigger with velocity (curve), hold → release, value → mod through calibration; releaseAll', () => {
  const r = new C.Router(), maps = C.defaultMaps()
  let a = r.route(maps, { events: [{ source: 'handA.pinch', type: 'down', velocity: .5 }], values: { 'handB.y': .85 } }, 2)
  assert.equal(a[0].type, 'trigger'); assert.equal(a[0].velocity, .25); assert.equal(a[1].type, 'mod'); assert.equal(a[1].value, 1)
  a = r.route(maps, { events: [{ source: 'handA.pinch', type: 'down', velocity: 1 }], values: {} })
  assert.ok(!a.some(x => x.type === 'trigger'), 'no retrigger while held'); assert.equal(a.find(x => x.type === 'mod').value, null)
  a = r.route(maps, { events: [{ source: 'handA.pinch', type: 'up' }], values: { 'handB.y': .5 } })
  assert.equal(a[0].type, 'release'); assert.equal(a[1].value, .5)
  r.route(maps, { events: [{ source: 'handA.pinch', type: 'down', velocity: 1 }] })
  assert.deepEqual(r.releaseAll(), [{ type: 'release', index: 0 }]); assert.deepEqual(r.releaseAll(), [])
  const fixed = [C.normalizeMap({ source: 'handA.pinch', velocity: false, level: .6, hold: false })]
  a = r.route(fixed, { events: [{ source: 'handA.pinch', type: 'down', velocity: 1 }] }); assert.equal(a[0].velocity, .6)
  assert.deepEqual(r.route(fixed, { events: [{ source: 'handA.pinch', type: 'up' }] }), [], 'no hold, no release')
  // Re-pointing a held mapping releases it.
  const m = C.defaultMaps(); r.route(m, { events: [{ source: 'handA.pinch', type: 'down', velocity: 1 }] }); m[0] = C.newMap('handB.pinch')
  assert.equal(r.route(m, { events: [] })[0].type, 'release')
})
test('modulation maths: middle = ×1, depth scales, log for speed/size, hue for colour, calibration and invert', () => {
  assert.equal(C.modValue('speed', .5), 1); assert.equal(C.modValue('speed', 1), 4); assert.equal(C.modValue('speed', 0), .25)
  assert.equal(C.modValue('speed', 1, .5), 2); assert.equal(C.modValue('speed', 1, 0), 1)
  assert.equal(C.modValue('amount', 1), 2); assert.equal(C.modValue('amount', 0), 0)
  assert.ok(Math.abs(C.modValue('size', 1) - 3) < 1e-9)
  assert.ok(C.modValue('colour', 0) > 0 && Math.abs(C.modValue('colour', 1) - 1) < 1e-9)
  assert.equal(C.modNeutral('colour'), -1); assert.equal(C.modNeutral('speed'), 1)
  assert.equal(C.calibrate(.15, .15, .85), 0); assert.equal(C.calibrate(.5, .15, .85), .5); assert.equal(C.calibrate(.9, .15, .85, true), 0)
  assert.equal(C.calibrate(null), null)
  let v = 1; for (let i = 0; i < 30; i++) v = C.glide(v, 4, 33, .5); assert.ok(v > 3.9)
  assert.equal(C.glide(1, 4, 33, 0) > 3.8, true, 'smoothing 0 is near-instant')
})
test('engine: a live mod scales the sounding effect (speed, gain, size, colour) without touching the pad', () => {
  const e = new C.Engine(), i = C.effects.find(x => x.id === 'shock').index
  e.trigger('shock', 1, 0, 'a', true, { speed: 1, gain: .8, size: 1.5, colour: .3, sustain: .6 })
  assert.ok(Math.abs(e.gains[i] - .8) < 1e-6); assert.ok(Math.abs(e.sizes[i] - 1.5) < 1e-6)
  e.setMod('shock', 'amount', 2); e.setMod('shock', 'size', 2); e.setMod('shock', 'colour', .7)
  assert.ok(Math.abs(e.gains[i] - 1.6) < 1e-6); assert.ok(Math.abs(e.sizes[i] - 3) < 1e-6); assert.ok(Math.abs(e.colours[i] - .7) < 1e-6)
  e.trigger('shock', 1, .1, 'a', true, { speed: 1, gain: .5, size: 1, colour: 0, sustain: .6 })
  assert.ok(Math.abs(e.gains[i] - 1) < 1e-6, 'a new hit keeps the live mod on top of its own settings')
  // Speed: phase runs 4× faster with the mod.
  const a = new C.Engine(), b = new C.Engine()
  a.trigger('pulse', 1, 0); b.trigger('pulse', 1, 0); b.setMod('pulse', 'speed', 4); a.step(1); b.step(1)
  const p = C.effects.find(x => x.id === 'pulse').index
  assert.ok(Math.abs(b.phases[p] - 4 * a.phases[p]) < 1e-3)
  e.clearMods(); assert.ok(Math.abs(e.gains[i] - .5) < 1e-6); assert.equal(e.colours[i], 0); assert.equal(e.setMod('nope', 'speed', 2), false)
})
test('presets: camera settings default, validate and round-trip; never saved as running', () => {
  const d = C.defaults()
  assert.deepEqual(d.camera.maps.map(m => m.source + '→' + m.action), ['handA.pinch→trigger', 'handB.y→mod'])
  assert.equal(C.normalize({ schema: 4 }).camera.hands, 'right', 'an older save gets the defaults')
  const s = C.normalize({ camera: { facing: 'environment', hands: 'first', swap: true, smoothing: 7, maps: [{ source: 'handB.x', param: 'colour', invert: true }, { source: 'bogus' }, { source: 'handA.present', pad: 3 }] } })
  assert.equal(s.camera.facing, 'environment'); assert.equal(s.camera.hands, 'first'); assert.equal(s.camera.swap, true); assert.equal(s.camera.smoothing, 1)
  assert.deepEqual(s.camera.maps.map(m => m.source), ['handB.x', 'handA.present']); assert.equal(s.camera.maps[0].param, 'colour'); assert.equal(s.camera.maps[1].pad, 3)
  assert.deepEqual(C.parsePreset(C.serialize(s)).camera, s.camera)
  assert.equal('on' in s.camera, false)
})
test('the MediaPipe runtime and model are bundled (offline in the APK)', () => {
  for (const f of ['vision_bundle.js', 'wasm/vision_wasm_internal.js', 'wasm/vision_wasm_internal.wasm', 'hand_landmarker.glb']) {
    const u = new URL('../www/vendor/mediapipe/' + f, import.meta.url); assert.ok(existsSync(u), f); assert.ok(statSync(u).size > 1000, f)
  }
})
