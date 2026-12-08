import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const C = Object.assign({}, require('../www/core/effects.js'), require('../www/core/gate.js'), require('../www/core/engine.js'), require('../www/core/keymap.js'), require('../www/core/kit.js'), require('../www/core/presets.js'), require('../www/core/live.js'), require('../www/core/midi.js'))

// 2026-11-03 gate mode: held keys / pads are synth keys with a linear attack / hold / release.
const gated = (attackMs = 15, releaseMs = 15) => { const e = new C.Engine(); e.setGate({ on: true, attackMs, releaseMs }); return e }
const val = (e, id) => e.amounts[id]

test('gate envelope maths: linear ramps, 0 ms jumps, only the time inside a phase counts', () => {
  assert.equal(C.gateStep(0, 1, .0075, .015, .015), .5)
  assert.equal(C.gateStep(0, 1, .02, .015, .015), 1)
  assert.equal(C.gateStep(1, 0, .0075, .015, .015), .5)
  assert.equal(C.gateStep(0, .8, .001, 0, 0), .8); assert.equal(C.gateStep(.8, 0, .001, 0, 0), 0)
  assert.equal(C.gateStep(.3, .3, 1, .015, .015), .3); assert.equal(C.gateStep(0, 1, 0, .015, .015), 0)
})

test('gate: press → fully out within one 60 fps frame at 15 ms, holds while held, back in within one frame of the release', () => {
  const e = gated(), id = 'spike-radial'
  e.step(10)
  e.trigger(id, 1, 10, 'key:KeyA', true)
  assert.equal(val(e, id), 0, 'nothing before a frame has passed')
  e.step(10 + 1 / 60)
  assert.equal(val(e, id), 1, 'fully out on the first frame (16.7 ms > 15 ms attack)')
  for (let f = 2; f < 60; f++) e.step(10 + f / 60)
  assert.equal(val(e, id), 1, 'sustains at full while held (no decay, no hold-level drop)')
  e.release(id, 11, 'key:KeyA')
  e.step(11 + 1 / 60)
  assert.equal(val(e, id), 0, 'back in on the first frame after the release')
})

test('gate at 120 BPM: a press and release inside one 500 ms beat is fully out and fully in again within the beat', () => {
  const e = gated(), id = 'spike-pulse', bpm = 120, beat = 60 / bpm
  let peak = 0, t = 0
  e.step(0); e.trigger(id, 1, 0, 'pad', true)
  for (; t <= .25; t += 1 / 60) { e.step(t); peak = Math.max(peak, val(e, id)) }
  e.release(id, .25, 'pad')
  for (; t < beat; t += 1 / 60) e.step(t)
  assert.equal(peak, 1); assert.equal(val(e, id), 0)
})

test('gate: the ramp is exact in time, whatever the frame boundaries (attack 15 ms, release 40 ms)', () => {
  {
    const e = gated(15, 40), id = 'flow-melt'
    e.step(0); e.trigger(id, 1, 0, 's', true)
    e.step(.0075); assert.ok(Math.abs(val(e, id) - .5) < 1e-6, 'half way at 7.5 ms')
    e.step(.015); assert.equal(val(e, id), 1)
    e.release(id, .5, 's'); e.step(.52); assert.ok(Math.abs(val(e, id) - .5) < 1e-6, 'half way back at 20 ms of a 40 ms release')
  }
})

test('gate: polyphonic — several keys (and several sources on one effect) hold independently', () => {
  const e = gated(0, 0)
  e.step(0)
  e.trigger('spike-radial', 1, 0, 'key:KeyA', true); e.trigger('glitch-rgb', .7, 0, 'key:KeyS', true)
  e.trigger('spike-radial', .5, 0, 'midi:pad1', true)
  e.step(.02)
  assert.equal(val(e, 'spike-radial'), 1); assert.ok(Math.abs(val(e, 'glitch-rgb') - .7) < 1e-6)
  e.release('spike-radial', .03, 'key:KeyA'); e.step(.04)
  assert.equal(val(e, 'spike-radial'), .5, 'the pad still holds it at its own velocity')
  assert.ok(Math.abs(val(e, 'glitch-rgb') - .7) < 1e-6, 'the other key is untouched')
  e.release('spike-radial', .05, 'midi:pad1'); e.release('glitch-rgb', .05, 'key:KeyS'); e.step(.06)
  assert.equal(val(e, 'spike-radial'), 0); assert.equal(val(e, 'glitch-rgb'), 0)
})

test('gate: pressure follows; non-held hits (metronome, sync, Test) keep the Trigger envelope', () => {
  const e = gated(0, 0)
  e.step(0); e.trigger('pulse', 1, 0, 'm', true); e.step(.01)
  e.pressure('pulse', .4, 'm'); e.step(.02); assert.ok(Math.abs(val(e, 'pulse') - .4) < 1e-6)
  e.trigger('shock', 1, .02, 'beat', false)
  e.step(.05); assert.ok(val(e, 'shock') > 0); assert.equal(e.byId.shock.gv, 0, 'the beat did not open a gate')
  for (let t = .05; t < 8; t += 1 / 60) e.step(t)
  assert.ok(val(e, 'shock') < .01, 'a one-shot decays on its own')
})

test('gate off restores Trigger mode, and turning it off while held closes every gate', () => {
  const e = gated(0, 0)
  e.step(0); e.trigger('spike-urchin', 1, 0, 'k', true); e.step(.02); assert.equal(val(e, 'spike-urchin'), 1)
  e.setGate({ on: false, attackMs: 0, releaseMs: 0 }); e.step(.04)
  assert.ok(e.byId['spike-urchin'].gv === 0)
  e.trigger('spike-urchin', 1, .1, 'k2', true); e.step(.2); assert.ok(e.byId['spike-urchin'].env > 0, 'held hit uses the Trigger envelope again')
  assert.equal(e.byId['spike-urchin'].gv, 0)
})

test('quantize: snaps the attack to the NEAREST 1/16 (waits if just before a line, fires now if just after)', () => {
  const sixteenth = 60 / 120 / 4 // 125 ms at 120 BPM
  assert.ok(Math.abs(C.quantizeDelay(1 - .1 / 4, 120) - .1 * sixteenth) < 1e-9, 'just before the next 1/16: wait for it')
  assert.equal(C.quantizeDelay(1 + .1 / 4, 120), 0, 'just after a line: now, never late')
  assert.equal(C.quantizeDelay(2, 120), 0)
  assert.ok(C.quantizeDelay(.4 / 4, 120) === 0 && C.quantizeDelay(.6 / 4, 120) > 0)
  // Engine: a delayed press stays in until its line, then snaps out; a tap released before it opens still shows.
  const e = gated(0, 0)
  e.step(0); e.trigger('glitch-strobe', 1, 0, 'k', true, { gateAt: .05 })
  e.step(.04); assert.equal(val(e, 'glitch-strobe'), 0)
  e.step(.06); assert.equal(val(e, 'glitch-strobe'), 1)
  const f = gated(0, 0)
  f.step(0); f.trigger('glitch-strobe', 1, 0, 'k', true, { gateAt: .05 }); f.release('glitch-strobe', .01, 'k')
  f.step(.06); assert.equal(val(f, 'glitch-strobe'), 1, 'shown for GATE_MIN_OPEN after the quantized start')
  f.step(.05 + C.GATE_MIN_OPEN + .01); assert.equal(val(f, 'glitch-strobe'), 0)
})

test('particle snap: on for ~70 ms after a gate edge, ~88 % per 60 fps frame, never in Trigger mode', () => {
  const s = C.snapAmount(1 / 60, 0)
  assert.ok(s > .85 && s < .9, String(s))
  assert.equal(C.snapAmount(1 / 60, .2), 0); assert.equal(C.snapAmount(1 / 60, 0, false), 0)
  const e = gated(); e.step(0); e.trigger('spike-radial', 1, 0, 'k', true); e.step(1 / 60)
  assert.equal(e.lastEdge, 1 / 60, 'the engine marks the edge')
})

test('gate settings: defaults, saved, clamped, older saves get Trigger mode', () => {
  const d = C.defaults()
  assert.deepEqual(d.gate, { on: false, attackMs: 15, releaseMs: 15, quantize: false })
  const s = C.defaults(); s.gate = { on: true, attackMs: 3, releaseMs: 250, quantize: true }
  assert.deepEqual(C.parsePreset(C.serialize(s)).gate, { on: true, attackMs: 3, releaseMs: 250, quantize: true })
  assert.equal(C.parsePreset(JSON.stringify({ schema: 4, gate: { on: true, attackMs: 9999, releaseMs: -4 } })).gate.attackMs, 200)
  assert.equal(C.parsePreset(JSON.stringify({ schema: 4, gate: { on: true, attackMs: 9999, releaseMs: -4 } })).gate.releaseMs, 0)
  assert.equal(C.parsePreset(JSON.stringify({ schema: 4, bank: 3 })).gate.on, false)
})

test('live link: gate.on / gate.attackMs / gate.releaseMs / gate.quantize are global params Eco can set', () => {
  const s = C.defaults(), cat = C.buildCatalogue(s, 'test')
  const keys = cat.global.map(g => g.key)
  for (const k of ['gate.on', 'gate.attackMs', 'gate.releaseMs', 'gate.quantize']) assert.ok(keys.includes(k), k)
  const a = cat.global.find(g => g.key === 'gate.attackMs'); assert.equal(a.min, 0); assert.equal(a.max, 200); assert.equal(a.value, 15)
  const plan = C.planSet(s, 'global', { 'gate.on': true, attack: 5, 'gate.releaseMs': 900, quantize: 'on' })
  assert.deepEqual(plan.errors, [])
  assert.deepEqual(plan.ops, [{ path: 'gate.on', value: true }, { path: 'gate.attackMs', value: 5 }, { path: 'gate.releaseMs', value: 500 }, { path: 'gate.quantize', value: true }])
})

test('Mikro: Shift + Note Repeat (37) and Shift + Fixed Vel (46) are the gate buttons, free of every other mapping', () => {
  assert.equal(C.effectControlCc.noteRepeat, 37); assert.equal(C.effectControlCc.fixedVel, 46)
  const used = Object.entries(C.effectControlCc).filter(([k]) => !['noteRepeat', 'fixedVel'].includes(k)).map(([, v]) => v)
  assert.ok(!used.includes(37) && !used.includes(46))
  assert.ok(!C.paramButtons.some(b => b.cc === 37 || b.cc === 46))
  for (const cc of [37, 46]) assert.equal(C.presetAction(cc, 127, true), null)
})

test('latency log: records press → fully out and release → fully in, with medians', () => {
  const L = new C.LatencyLog()
  L.press('a', 100, 1)
  assert.equal(L.frame('a', .5, 110, 112), null)
  assert.deepEqual(L.frame('a', 1, 116, 118), { id: 'a', kind: 'press', frameMs: 16, submitMs: 18 })
  L.lift('a', 200); assert.equal(L.frame('a', 0, 216, 219).submitMs, 19)
  assert.deepEqual(L.stats(), { press: { n: 1, median: 18, max: 18 }, release: { n: 1, median: 19, max: 19 } })
})
