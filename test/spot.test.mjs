// 2026-11-28 (v0.16.0, task-1297) Effect spot + Follow hands: the pure half (core/spot.js), the saved
// state, the live-link globals, and that the renderer weights every effect path through the spot.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const C = Object.assign({}, require('../www/core/live.js'), require('../www/core/presets.js'), require('../www/core/spot.js'), require('../www/core/strip.js'), require('../www/core/keymap.js'))

test('spot weight: full inside, smooth falloff, nothing outside; round on a wide screen', () => {
  assert.equal(C.spotWeight(0, 0, 1, .3, .5), 1)
  assert.equal(C.spotWeight(.29, 0, 1, .3, .5), 1)                 // d = .145 < inner .15
  const mid = C.spotWeight(.45, 0, 1, .3, .5); assert.ok(mid > 0 && mid < 1, String(mid))
  assert.equal(C.spotWeight(.61, 0, 1, .3, .5), 0)                 // d = .305 > radius
  // softness 0 = a hard edge; 1 = a falloff from the centre
  assert.equal(C.spotWeight(.59, 0, 1, .3, 0), 1); assert.equal(C.spotWeight(.61, 0, 1, .3, 0), 0)
  assert.ok(C.spotWeight(.3, 0, 1, .3, 1) < 1 && C.spotWeight(.3, 0, 1, .3, 1) > 0)
  // aspect: on a 2:1 screen, x distances count double (screen-height units), so the spot stays round
  assert.ok(Math.abs(C.spotWeight(.2, 0, 2, .3, .5) - C.spotWeight(0, .4, 2, .3, .5)) < 1e-9)
  // monotonic
  let prev = 1; for (let x = 0; x <= .7; x += .01) { const w = C.spotWeight(x, 0, 1, .3, .5); assert.ok(w <= prev + 1e-12); prev = w }
})

test('spot uniform is (0, …) while off, so the shaders take the old path', () => {
  const u = C.spotUniform(C.spotDefaults(), 1.6)
  assert.equal(u[0], 0); assert.equal(+u[5].toFixed(3), 1.6)
  const on = C.spotUniform(Object.assign(C.spotDefaults(), { on: true, x: -.5, y: .25, radius: .2, softness: .4 }), 1.6)
  assert.deepEqual(Array.from(on.slice(0, 6)).map(v => +v.toFixed(3)), [1, -.5, .25, .2, .4, 1.6])
})

test('pointer, hand and strip positions map to the spot (y up, mirrored hand x as he sees it)', () => {
  const rect = { left: 10, top: 20, width: 200, height: 100 }
  assert.deepEqual(C.spotFromPointer(110, 70, rect), { x: 0, y: 0 })
  assert.deepEqual(C.spotFromPointer(10, 20, rect), { x: -1, y: 1 })
  assert.deepEqual(C.spotFromPointer(500, 500, rect), { x: 1, y: -1 })   // clamped
  assert.deepEqual(C.spotFromHand({ x: .75, y: .25 }), { x: .5, y: -.5 })
  assert.equal(C.spotFromHand(null), null); assert.equal(C.spotFromHand({ x: NaN, y: 1 }), null)
  assert.equal(C.radiusFromOpen(0), .06); assert.equal(C.radiusFromOpen(1), .7); assert.equal(C.radiusFromOpen(undefined), null)
  assert.equal(C.spotStripX(0), -1); assert.equal(C.spotStripX(.5), 0); assert.equal(C.spotStripX(1), 1)
  const g = C.spotRing({ x: 0, y: 0, radius: .25, softness: .5 }, 800, 400)
  assert.deepEqual(g, { cx: 400, cy: 200, r: 100, inner: 50 })
})

test('defaults: Spot and Follow are off; saves round-trip; bad values fall back', () => {
  const s = C.defaults()
  assert.equal(s.spot.on, false); assert.equal(s.follow.on, false); assert.equal(s.spot.source, 'touch')
  const back = C.parsePreset(C.serialize(Object.assign(s, { spot: Object.assign(s.spot, { on: true, x: .4, y: -.2, radius: .5, softness: .1, source: 'hand', ringFs: true }), follow: { on: true, force: -.5, radius: .4, stir: 1 } })))
  assert.equal(back.spot.on, true); assert.equal(back.spot.x, .4); assert.equal(back.spot.y, -.2); assert.equal(back.spot.radius, .5); assert.equal(back.spot.source, 'hand'); assert.equal(back.spot.ringFs, true)
  assert.deepEqual(back.follow, { on: true, force: -.5, radius: .4, stir: 1 })
  const bad = C.parsePreset(JSON.stringify({ schema: 4, spot: { on: 'yes', x: 9, radius: -1, source: 'nose' }, follow: { force: 7 } }))
  assert.equal(bad.spot.on, false); assert.equal(bad.spot.x, 1); assert.equal(bad.spot.radius, .03); assert.equal(bad.spot.source, 'touch'); assert.equal(bad.follow.force, 1)
  // An older save (no spot block) opens with the spot off and everything else as before.
  const old = C.parsePreset(JSON.stringify({ schema: 4, bank: 3 })); assert.equal(old.spot.on, false); assert.equal(old.bank, 3)
})

test('the touch strip gets a Spot mode only while the spot is on; the five-mode cycle is unchanged', () => {
  assert.deepEqual(C.stripModesWithSpot(false).map(m => m.id), C.stripModeIds)
  assert.deepEqual(C.stripModesWithSpot(true).map(m => m.id), C.stripModeIds.concat(['spot']))
  assert.equal(C.nextStripModeSpot('parameter', 1, true), 'spot'); assert.equal(C.nextStripModeSpot('spot', 1, true), 'morph')
  assert.equal(C.nextStripModeSpot('parameter', 1, false), 'morph'); assert.equal(C.nextStripModeSpot('morph', -1, true), 'spot')
  // saved Spot strip mode is kept only with the spot on
  assert.equal(C.parsePreset(JSON.stringify({ schema: 4, spot: { on: true }, strip: { mode: 'spot' } })).strip.mode, 'spot')
  assert.equal(C.parsePreset(JSON.stringify({ schema: 4, spot: { on: false }, strip: { mode: 'spot' } })).strip.mode, 'morph')
})

test('keys: Alt+P = Spot, Alt+O = Follow hands; plain P / O stay effect keys', () => {
  assert.ok(C.spotForKey({ code: 'KeyP', altKey: true })); assert.ok(C.spotForKey({ code: 'KeyP', ctrlKey: true }))
  assert.ok(!C.spotForKey({ code: 'KeyP' })); assert.ok(!C.spotForKey({ code: 'KeyP', altKey: true, shiftKey: true }))
  assert.ok(C.followForKey({ code: 'KeyO', altKey: true })); assert.ok(!C.followForKey({ code: 'KeyO' }))
  assert.ok(C.isEffectCode('KeyP') && C.isEffectCode('KeyO'))
})

test('live link: spot.* and follow.* are global params Eco can set', () => {
  const s = C.defaults(), cat = C.buildCatalogue(s, 'test'), keys = cat.global.map(g => g.key)
  for (const k of ['spot.on', 'spot.x', 'spot.y', 'spot.radius', 'spot.softness', 'spot.source', 'spot.ring', 'spot.ringFs', 'follow.on', 'follow.force', 'follow.radius', 'follow.stir']) assert.ok(keys.includes(k), k)
  assert.deepEqual(cat.global.find(g => g.key === 'spot.source').options, ['touch', 'hand', 'strip'])
  const plan = C.planSet(s, 'global', { spot: 'on', 'spot x': -.4, 'spot size': .5, 'spot.source': 'hand', follow: true, pull: -2 })
  assert.deepEqual(plan.errors, [])
  assert.deepEqual(plan.ops, [{ path: 'spot.on', value: true }, { path: 'spot.x', value: -.4 }, { path: 'spot.radius', value: .5 }, { path: 'spot.source', value: 'hand' }, { path: 'follow.on', value: true }, { path: 'follow.force', value: -1 }])
  assert.ok(C.planSet(s, 'global', { 'spot.source': 'foot' }).errors.length)
})

test('renderer: every effect path is weighted by the spot, and the old path is taken while it is off', () => {
  const src = readFileSync(new URL('../www/render/cloud.js', import.meta.url), 'utf8')
  // particle targets and forces
  assert.match(src, /if\(uSpot\.x>0\.\)tgt=mix\(tgtB,tgt,sw\);/)
  assert.match(src, /acc=mix\(a0,acc,sw\);/)
  // the draw pass reads the weight the update pass wrote
  assert.match(src, /oVel=vec4\(vel,uSpot\.x>0\.\?sw:length\(tgt-p\)\)/)
  assert.match(src, /float sw=uSpot\.x>0\.\?clamp\(V\.w,0\.,1\.\):1\./)
  // screen-space passes: fade (trails), mirror, glitch, composite (bloom + echo)
  assert.equal((src.match(/\$\{SPOT_S\}/g) || []).length, 4)
  assert.equal((src.match(/setSpotS\(/g) || []).length, 5)   // the helper + fade, mirror, glitch, composite
  // Follow hands acts in the update pass
  assert.match(src, /if\(uFollowOn>0\.\)/)
})
