import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { Engine, Metronome, EFFECT_CLAMP } = require('../www/core/engine.js')

const advance = (engine, start, end) => { for (let t = start; t <= end; t += .01) engine.step(t); return engine.step(end) }

test('impulses attack quickly then decay naturally to zero', () => {
  const e = new Engine()
  e.trigger('pulse', 1, 0, 'beat', false)
  assert.ok(advance(e, 0, .05).pulse > .7)
  assert.ok(advance(e, .06, 4).pulse < .001)
})
test('two hits stack with a bounded soft clamp', () => {
  const single = new Engine(), stacked = new Engine()
  single.trigger('scatter', .8, 0, 'beat', false)
  stacked.trigger('scatter', .8, 0, 'beat', false); stacked.trigger('scatter', .8, 0, 'beat', false)
  assert.ok(advance(stacked, 0, .04).scatter > advance(single, 0, .04).scatter)
  for (let i = 0; i < 1000; i++) stacked.trigger('scatter', 1, .04, 'beat', false)
  assert.ok(advance(stacked, .04, .1).scatter <= EFFECT_CLAMP)
})
test('hold sustains, independent input sources release independently, release decays', () => {
  const e = new Engine()
  e.trigger('pulse', 1, 0, 'keyboard'); e.trigger('pulse', .6, 0, 'pad')
  assert.ok(advance(e, 0, 4).pulse >= .65 - 1e-6)
  e.release('pulse', 4, 'keyboard')
  assert.ok(advance(e, 4, 8).pulse >= .39 - 1e-6)
  e.release('pulse', 8, 'pad')
  assert.ok(advance(e, 8, 12).pulse < .001)
})
test('aftertouch changes sustain and releaseAll ends all holds', () => {
  const e = new Engine()
  e.trigger('freeze', .8, 0, 'midi'); advance(e, 0, 3)
  e.pressure('freeze', .2, 'midi'); assert.ok(advance(e, 3, 8).freeze < .15)
  e.releaseAll(8); assert.ok(advance(e, 8, 16).freeze < .001)
  e.trigger('pulse', 1, 16); e.reset(); assert.equal(e.amounts.pulse, 0)
})
test('global decay scale lengthens decay; invalid input and backwards clocks are safe', () => {
  const a = new Engine(), b = new Engine(); b.decayScale = 3
  for (const e of [a, b]) e.trigger('pulse', 1, 0, 'beat', false)
  assert.ok(advance(b, 0, 1).pulse > advance(a, 0, 1).pulse * 2)
  assert.equal(a.trigger('nope', 1, 1), false)
  assert.equal(a.trigger('pulse', NaN, 1), false)
  a.step(.5); assert.equal(a.time, 1)
})
test('metronome is drift-free over 1000 beats, including a non-integer period', () => {
  const m = new Metronome(137); m.toggle(12.345, true)
  for (let n = 0; n < 1000; n++) {
    const expected = 12.345 + n * 60 / 137
    assert.ok(Math.abs(m.nextTime() - expected) < 1e-10)
    assert.ok(Math.abs(m.poll(expected + .000001) - expected) < 1e-10)
    assert.equal(m.poll(expected + .000002), -1)
  }
})
test('metronome skips suspended beats without a burst and uses four taps', () => {
  const m = new Metronome(); m.toggle(0, true)
  assert.equal(m.poll(100), 100); assert.equal(m.nextTime(), 100.5)
  const taps = new Metronome()
  for (const t of [10, 10.6, 11.2, 11.8]) taps.tap(t)
  assert.ok(Math.abs(taps.bpm - 100) < 1e-10)
  taps.tap(20); assert.equal(taps.taps.length, 1)
  m.setBpm(500, 100); assert.equal(m.bpm, 200)
})
