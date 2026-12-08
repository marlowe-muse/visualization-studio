import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const C = Object.assign({}, ...['effects', 'keymap', 'engine', 'midi', 'kit', 'strip', 'presets'].map(n => require('../www/core/' + n + '.js')))

test('default kit: 16 drum pads, each with its own sound and effect, Speed selected', () => {
  const k = C.defaultKit()
  assert.equal(k.pads.length, 16); assert.equal(new Set(k.pads.map(p => p.sound)).size, 16); assert.equal(new Set(k.pads.map(p => p.effect)).size, 16)
  for (const p of k.pads) { assert.ok(C.soundIds.includes(p.sound)); assert.ok(C.effectIds.includes(p.effect)); assert.equal(p.param, 'speed'); assert.equal(p.speed, 1); assert.equal(p.colour, 0) }
  assert.equal(k.pads[0].sound, 'kick'); assert.equal(k.pads[1].sound, 'snare')
  assert.deepEqual(C.defaults().padMap.slice(0, 16), k.pads.map(p => p.effect))
})
test('encoder steps the selected pad\'s parameters; Size only on spatial effects; each pad remembers its own', () => {
  const state = C.defaults(), c = new C.KitControl(() => state)
  assert.equal(c.describe().label, 'Speed')
  assert.deepEqual(['amount', 'colour', 'sustain', 'level', 'speed'].map(() => c.step(1).param), ['amount', 'colour', 'sustain', 'level', 'speed'])
  assert.equal(c.step(-1).param, 'level')
  c.select(6) // tom → ripple (sized)
  assert.deepEqual(c.describe().keys, ['speed', 'amount', 'size', 'colour', 'sustain', 'level'])
  c.step(1); c.step(1); assert.equal(c.describe().label, 'Size')
  c.select(0); assert.equal(c.describe().param, 'level'); c.select(6); assert.equal(c.describe().param, 'size')
})
test('Shift + encoder changes the pad\'s effect, and a param the new effect lacks falls back to Speed', () => {
  const state = C.defaults(), c = new C.KitControl(() => state)
  c.select(6); c.step(1); c.step(1) // ripple, Size
  const before = state.kit.pads[6].effect, d = c.changeEffect(1)
  assert.notEqual(state.kit.pads[6].effect, before); assert.equal(d.kind, 'effect')
  assert.equal(state.kit.pads[6].effect, C.effectIds[(C.effectIds.indexOf('ripple') + 1) % C.effectIds.length])
  assert.equal(state.kit.pads[6].param, 'speed') // squash has no Size
  for (let i = 0; i < C.effectIds.length; i++) c.changeEffect(-1)
  assert.equal(state.kit.pads[6].effect, C.effectIds[(C.effectIds.indexOf('ripple') + 1) % C.effectIds.length])
})
test('soft takeover: the strip picks up only when the finger reaches or crosses the value', () => {
  const state = C.defaults(), c = new C.KitControl(() => state), pad = state.kit.pads[0]
  assert.ok(Math.abs(C.paramToNorm('speed', 1) - .5) < 1e-9)
  let d = c.strip(.1); assert.equal(pad.speed, 1); assert.equal(d.picked, false); assert.equal(d.finger, .1)
  d = c.strip(.3); assert.equal(pad.speed, 1)
  d = c.strip(.7); assert.equal(d.picked, true); assert.equal(pad.speed, C.paramFromNorm('speed', .7)); assert.ok(pad.speed > 1)
  c.lift(); c.strip(.95); assert.equal(pad.speed, C.paramFromNorm('speed', .95)) // stays picked up after lifting
  c.select(1); d = c.strip(.95); assert.equal(state.kit.pads[1].speed, 1); assert.equal(d.picked, false) // new pad: no jump
  c.lift(); c.strip(.2); c.lift(); c.strip(.8); assert.equal(state.kit.pads[1].speed, 1) // a jump between touches is not a crossing
  c.strip(.5); assert.equal(state.kit.pads[1].speed, C.paramFromNorm('speed', .5)) // touching the value picks up
  c.step(1); assert.equal(c.describe().picked, false) // parameter switch resets too
  assert.equal(C.paramFromNorm('speed', 0), .25); assert.equal(C.paramFromNorm('speed', 1), 12) /* max 4 → 12, 2026-11-02; 1× stays mid */
  assert.equal(C.formatParam('colour', 0), 'Off (palette)'); assert.equal(C.formatParam('speed', 1.5), '1.50×'); assert.equal(C.formatParam('amount', 1), '100%')
})
test('per-pad memory survives a save and restart (serialize → parse)', () => {
  const state = C.defaults(), c = new C.KitControl(() => state)
  c.select(4); c.step(1); c.strip(.5); c.strip(1); c.changeEffect(1); state.kit.pads[4].colour = .7
  const back = C.parsePreset(C.serialize(state))
  assert.deepEqual(back.kit, state.kit); assert.equal(back.kit.selected, 4); assert.equal(back.padMap[4], state.kit.pads[4].effect)
})
test('engine: a pad\'s speed shortens its envelope; gain, size and colour are kept per effect', () => {
  const slow = new C.Engine(), fast = new C.Engine()
  slow.trigger('pulse', 1, 0, 'a', false, { speed: 1 }); fast.trigger('pulse', 1, 0, 'a', false, { speed: 3, gain: 1.5, size: 2, colour: .4 })
  for (let t = 0; t <= .6; t += .01) { slow.step(t); fast.step(t) }
  assert.ok(fast.amounts.pulse < slow.amounts.pulse * .5)
  const i = C.effectIds.indexOf('pulse')
  assert.equal(fast.gains[i], 1.5); assert.equal(fast.sizes[i], 2); assert.ok(Math.abs(fast.colours[i] - .4) < 1e-6); assert.ok(fast.phases[i] > slow.phases[i] * 2.5)
  fast.trigger('pulse', 1, 1, 'a', false); assert.equal(fast.gains[i], 1) // the last hit's settings win
  const opts = C.triggerOptions(C.defaultKit().pads[6]); assert.equal(opts.size, 1); assert.equal(opts.gain, 1)
})

test('v0.3 buttons pick the parameter: six fixed Mikro buttons, Size refused where the effect has none', () => {
  const state = C.defaults(), c = new C.KitControl(() => state)
  assert.deepEqual(C.paramButtons.map(b => [b.cc, b.button, b.param]), [[51, 'Scene', 'speed'], [52, 'Pattern', 'amount'], [53, 'Events', 'size'], [54, 'Variation', 'colour'], [55, 'Duplicate', 'sustain'], [56, 'Select', 'level']])
  assert.equal(C.buttonForCc(52).param, 'amount'); assert.equal(C.buttonForCc(45), null)
  assert.equal(c.pick('amount').param, 'amount'); assert.equal(state.kit.pads[0].param, 'amount'); assert.equal(c.describe().button, 'Pattern')
  const d = c.pick('size'); assert.equal(d.missing, 'size'); assert.equal(d.param, 'amount') // pulse has no Size
  c.select(6); assert.equal(c.pick('size').param, 'size') // ripple has
  assert.equal(c.pick('nope'), null)
  c.select(0); assert.equal(c.describe().param, 'amount') // per-pad memory
})
test('v0.3 encoder sets the value: fine detents, acceleration when turned fast, clamped, no soft takeover', () => {
  const state = C.defaults(), c = new C.KitControl(() => state), pad = state.kit.pads[0]
  c.pick('amount')
  let d = c.turn(1, 0); assert.equal(pad.amount, 1.02); assert.equal(d.changed, true); assert.equal(d.kind, 'value')
  c.turn(1, 500); assert.equal(pad.amount, 1.04) // slow: 1% of the travel per detent
  c.turn(1, 510); assert.ok(pad.amount > 1.1) // 10 ms later: accelerated
  c.turn(-1, 2000); assert.ok(pad.amount < 1.16)
  for (let i = 0; i < 200; i++) c.turn(5, 3000 + i * 10); assert.equal(pad.amount, 2) // clamps at max
  for (let i = 0; i < 400; i++) c.turn(-3, 9000 + i * 10); assert.equal(pad.amount, 0)
  // Speed is logarithmic; a slow detent always moves it.
  c.pick('speed'); const before = pad.speed; c.turn(1, 20000); assert.ok(pad.speed > before)
  c.turn(-1, 21000); c.turn(-1, 22000); assert.ok(pad.speed < before)
  assert.equal(C.encoderAccel(1000), 1); assert.equal(C.encoderAccel(10), 6); assert.equal(C.encoderAccel(40), 3)
  // The encoder resets the strip pickup, so the strip never jumps after an encoder change.
  c.strip(.9); assert.equal(c.describe().picked, false)
})
test('v0.3 LED mirror: active button bright, others dim, missing dark, strip bar; only changes are resent', () => {
  const state = C.defaults(), c = new C.KitControl(() => state), leds = new C.ButtonLeds(C.paramButtons)
  let bytes = leds.changes(c.describe('leds'))
  const sent = {}; for (let i = 0; i < bytes.length; i += 3) { assert.equal(bytes[i], 176); sent[bytes[i + 1]] = bytes[i + 2] }
  assert.deepEqual(sent, { 51: 127, 52: 16, 53: 0, 54: 16, 55: 16, 56: 16, 16: 64 })
  assert.deepEqual(leds.changes(c.describe('leds')), []) // nothing changed, nothing sent
  c.pick('colour'); bytes = leds.changes(c.describe('leds'))
  assert.deepEqual(bytes, [176, 51, 16, 176, 54, 127, 176, 16, 1]) // colour Off = strip bar minimal
  leds.reset(); assert.equal(leds.changes(c.describe('leds')).length, 7 * 3)
})
// v0.4 changed this test with the design: the strip's on/off tick (midi.stripControl) became
// state.strip.mode, so a v0.2 save now gets the new default strip mode (Morph) instead of "off".
test('v0.3 migration: a v0.2 save keeps its kit and per-pad parameter, gets the default strip mode and Drum level 1', () => {
  const v02 = { app: 'Visualizer Lab', schema: 2, state: { schema: 2, midi: { preset: true, effectControl: true, cc: {}, notes: {} }, kit: { selected: 3, pads: [{ sound: 'kick', effect: 'pulse', param: 'sustain', speed: 2 }] } } }
  const s = C.parsePreset(JSON.stringify(v02))
  assert.equal(s.strip.mode, 'morph'); assert.equal(s.kit.selected, 3); assert.equal(s.kit.pads[0].param, 'sustain'); assert.equal(s.kit.pads[0].speed, 2); assert.equal(s.kit.pads[0].level, 1)
  assert.equal(JSON.parse(C.serialize(s)).schema, 4)
})
