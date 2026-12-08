import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const L = require('../www/core/lanxi.js')
const C = Object.assign({}, ...['effects', 'keymap', 'kit', 'sources', 'presets', 'lanxi'].map(n => require('../www/core/' + n + '.js')))

test('the LAN-XI DAQ device is recognised by name', () => {
  for (const n of ['LAN-XI DAQ', 'lanxi daq', 'LAN XI', 'Sharky LAN-XI DAQ']) assert.ok(L.isLanxiDevice(n), n)
  for (const n of ['Maschine Bridge', 'MIDI 3', '', null]) assert.ok(!L.isLanxiDevice(n), String(n))
})

test('hits, releases, levels and hello parse from the LAN-XI DAQ contract', () => {
  assert.deepEqual(L.parseLanxi([0x90, 36, 127]), { type: 'hit', channel: 1, velocity: 1 })
  assert.deepEqual(L.parseLanxi([0x90, 41, 1]), { type: 'hit', channel: 6, velocity: 1 / 127 })
  assert.deepEqual(L.parseLanxi([0x80, 47, 0]), { type: 'release', channel: 12 })
  assert.deepEqual(L.parseLanxi([0x90, 37, 0]), { type: 'release', channel: 2 }) // note on, velocity 0
  assert.deepEqual(L.parseLanxi([0xF0, 0x7D, 0x4C, 0x58, 0x01, 2, 1, 0, 3, 127, 0xF7]), { type: 'levels', levels: [[1, 0], [3, 1]] })
  assert.deepEqual(L.parseLanxi([0xF0, 0x7D, 0x4C, 0x58, 0x02, 3, 1, 2, 4, 0xF7]), { type: 'hello', channels: [1, 2, 4] })
  assert.equal(L.parseLanxi([0xF0, 0x7D, 0x00, 0x00, 0x01, 0, 0xF7]), null) // another 7D sysex
  assert.equal(L.parseLanxi([0xB0, 14, 1]), null)
  assert.equal(L.parseLanxi([0x90, 20, 100]), null) // below note 36
  assert.equal(L.parseLanxi([]), null)
})

test('Auto = channel N → pad N of the current bank; an explicit effect wins; channels past 16 wrap', () => {
  const s = C.defaults()
  const a1 = L.lanxiEffect(s, 1)
  assert.equal(a1.effect, s.kit.pads[0].effect); assert.equal(a1.pad, s.kit.pads[0]); assert.ok(a1.auto)
  assert.equal(L.lanxiEffect(s, 2).effect, s.kit.pads[1].effect)
  assert.equal(L.lanxiEffect(s, 17).effect, s.kit.pads[0].effect)
  s.bank = 2
  assert.equal(L.lanxiEffect(s, 1).effect, C.bankOrder(2)[0]); assert.equal(L.lanxiEffect(s, 3).effect, C.bankOrder(2)[2]); assert.equal(L.lanxiEffect(s, 3).pad, null)
  s.lanxi.channels[2].effect = 'explode'
  assert.deepEqual(L.lanxiEffect(s, 3), { effect: 'explode', pad: null, auto: false })
  // Two channels, two different effects ().
  s.bank = 1; assert.notEqual(L.lanxiEffect(s, 1).effect, L.lanxiEffect(s, 2).effect)
})

test('velocity: curves, and a harder tap is a bigger size factor', () => {
  assert.equal(L.lanxiVelocity(.25), .25); assert.equal(L.lanxiVelocity(.25, 'soft'), .5); assert.equal(L.lanxiVelocity(.5, 'hard'), .25)
  assert.equal(L.lanxiVelocity(3), 1)
  assert.ok(L.lanxiSizeFactor(.1) < L.lanxiSizeFactor(.5) && L.lanxiSizeFactor(.5) < L.lanxiSizeFactor(1))
  assert.equal(L.lanxiSizeFactor(0), .6); assert.equal(L.lanxiSizeFactor(1), 1.4)
})

test('level → modulation: rest is neutral, louder only adds', () => {
  for (const p of ['speed', 'amount', 'size']) {
    assert.ok(Math.abs(L.lanxiLevelValue(p, 0, 1) - 1) < 1e-9, p + ' at rest = ×1')
    assert.ok(L.lanxiLevelValue(p, 1, 1) > L.lanxiLevelValue(p, .5, 1) && L.lanxiLevelValue(p, .5, 1) > 1, p + ' grows')
    assert.ok(Math.abs(L.lanxiLevelValue(p, 1, 0) - 1) < 1e-9, p + ' depth 0 = off')
  }
  assert.equal(L.lanxiLevelValue('colour', 0), -1)
  assert.ok(L.lanxiLevelValue('colour', .5) > 0)
  assert.equal(L.lanxiLevelValue('warp', 0), 0); assert.equal(L.lanxiLevelValue('warp', .8, .5), .4)
  assert.equal(L.lanxiLevelValue('orbit', 0), .5); assert.equal(L.lanxiLevelValue('orbit', 1), 1)
  assert.equal(L.lanxiLevelValue('nonsense', 1), null)
})

test('settings: defaults, normalize and the preset round trip', () => {
  const d = L.lanxiDefaults()
  assert.equal(d.channels.length, 16); assert.ok(d.on); assert.ok(d.velSize); assert.ok(!d.drums)
  const n = L.normalizeLanxi({ on: false, drums: true, curve: 'soft', channels: [{ effect: 'pulse', level: 'speed', depth: 3 }, { effect: 'nope', level: 'bad' }, null] })
  assert.equal(n.on, false); assert.equal(n.drums, true); assert.equal(n.curve, 'soft')
  assert.deepEqual(n.channels[0], { effect: 'pulse', level: 'speed', depth: 1 })
  assert.deepEqual(n.channels[1], { effect: 'auto', level: 'off', depth: 1 })
  const s = C.defaults(); s.lanxi.channels[4] = { effect: 'spike-radial', level: 'warp', depth: .5 }
  const back = C.parsePreset(C.serialize(s))
  assert.deepEqual(back.lanxi.channels[4], { effect: 'spike-radial', level: 'warp', depth: .5 })
  assert.deepEqual(C.normalize({}).lanxi, L.lanxiDefaults()) // an older save gets the defaults
})

test('latency log: median, p95, rejects nonsense', () => {
  const l = new L.LanxiLatency(10)
  for (const v of [5, 10, 15, 20, 25, -1, NaN, 99999]) l.add(v)
  const s = l.stats(); assert.equal(s.n, 5); assert.equal(s.median, 15); assert.equal(s.max, 25); assert.equal(s.min, 5)
  for (let i = 0; i < 20; i++) l.add(1); assert.equal(l.stats().n, 10)
})
