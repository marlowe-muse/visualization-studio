import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { parseMidi, parseSerialLine, relativeDelta, ccValue, MidiLearn, mikroDefaults, noteEffect, defaultCc, presetAction } = require('../www/core/midi.js')
const { padOrder } = require('../www/core/keymap.js')
const { effectIds, params } = require('../www/core/effects.js')

test('note velocities and curves, channels, note-off and poly aftertouch', () => {
  const v = 64 / 127
  assert.equal(parseMidi([0x90, 36, 64]).intensity, v)
  assert.equal(parseMidi([0x90, 36, 64], 'soft').intensity, Math.sqrt(v))
  assert.equal(parseMidi([0x90, 36, 64], 'hard').intensity, v * v)
  assert.equal(parseMidi([0x9f, 36, 127]).channel, 16)
  assert.equal(parseMidi([0x90, 36, 0]).type, 'off'); assert.equal(parseMidi([0x80, 36, 64]).type, 'off')
  assert.equal(parseMidi([0xa0, 36, 50]).type, 'pressure')
  assert.equal(parseMidi([0xf8]), null)
  for (const data of [[144, 36], [144, 36, NaN], [144, 36, -1], [144, 128, 1], [144, 36, undefined]]) assert.equal(parseMidi(data), null)
})
test('CC learn binds once, scales range endpoints and preserves unrelated messages', () => {
  const learn = new MidiLearn(), bindings = mikroDefaults()
  learn.arm('param', 'look.pointSize')
  assert.equal(learn.consume(parseMidi([0x90, 36, 127]), bindings), null)
  assert.ok(learn.consume(parseMidi([0xb0, 22, 127]), bindings))
  assert.equal(learn.target, null)
  assert.deepEqual(bindings.cc[22], { param: 'look.pointSize', relative: false })
  const range = params['look.pointSize']
  assert.equal(ccValue(bindings.cc[22], 0, 1, range), range[0]); assert.equal(ccValue(bindings.cc[22], 127, 1, range), range[1])
  learn.arm('effect', 'shock'); learn.consume(parseMidi([0x90, 60, 100]), bindings)
  assert.equal(noteEffect(60, bindings, padOrder), 'shock')
  learn.arm('effect', 'rain'); learn.cancel(); assert.equal(learn.target, null)
})
test('relative encoder interpretation and endpoint clamping', () => {
  for (const [value, delta] of [[0, 0], [1, 1], [63, 63], [64, 0], [65, -63], [127, -1]]) assert.equal(relativeDelta(value), delta)
  assert.equal(ccValue({ relative: true }, 1, .5, [0, 1]), .5 + 1 / 127)
  assert.equal(ccValue({ relative: true }, 65, .1, [0, 1]), 0); assert.equal(ccValue({ relative: true }, 127, .5, [0, 1]), .5 - 1 / 127)
  assert.equal(ccValue({ relative: true }, 63, .9, [0, 1]), 1)
})
test('Mikro preset, editable base note, learned overrides and press-only transport', () => {
  const m = mikroDefaults()
  for (let i = 0; i < 16; i++) assert.equal(noteEffect(36 + i, m, padOrder), padOrder[i])
  assert.equal(noteEffect(80, m, padOrder), effectIds[80 % effectIds.length])
  m.baseNote = 48; assert.equal(noteEffect(48, m, padOrder), padOrder[0])
  m.notes[48] = 'rain'; assert.equal(noteEffect(48, m, padOrder), 'rain')
  assert.deepEqual(defaultCc(14, true), { param: 'globalIntensity', relative: true })
  assert.equal(defaultCc(16, true).param, 'look.hue'); assert.equal(defaultCc(17, true), undefined)
  assert.equal(defaultCc(14, false), null)
  for (const [cc, action] of [[42, 'metronome'], [40, 'tap'], [28, 'previous'], [29, 'next'], [44, 'reset']]) {
    assert.equal(presetAction(cc, 127), action); assert.equal(presetAction(cc, 0), null); assert.equal(presetAction(cc, 126), null); assert.equal(presetAction(cc, 127, false), null)
  }
})

test('USB-serial MIDI lines from the drum glove', () => {
  assert.deepEqual(parseSerialLine('MIDI 99 24 5a'), [0x99, 36, 90])
  assert.deepEqual(parseSerialLine('MIDI 89 24 00 '), [0x89, 36, 0])
  assert.deepEqual(parseSerialLine('midi C0 05'), [0xc0, 5])
  assert.equal(parseMidi(parseSerialLine('MIDI 99 24 5a')).type, 'on')
  for (const line of ['TAP! #3 peak=900 vel=40', 'MIDI', 'MIDI 99', 'MIDI 99 24 5a 10', 'MIDI 9g 24 5a', 'xMIDI 99 24 5a']) assert.equal(parseSerialLine(line), null, line)
})
