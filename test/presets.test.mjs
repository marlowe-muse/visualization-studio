import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { defaults, normalize, serialize, parsePreset } = require('../www/core/presets.js')

test('preset round-trip preserves shape, motions, look, favourites, maps, MIDI and metronome', () => {
  const state = defaults()
  state.shape = 8; state.motions.tumble.on = true; state.look.palette = 'Ice'; state.effects.pulse.favourite = true
  state.padMap[17] = 'rain'; state.kit.pads[2].effect = 'vortex'; state.kit.pads[2].param = 'size'; state.kit.pads[2].size = 2.5; state.kit.pads[2].colour = .4; state.kit.pads[2].sound = 'zap'; state.kit.selected = 2; state.kit.volume = .5; state.padMap[2] = 'vortex'; state.keymap.KeyA.id = 'rain'; state.midi.cc[22] = { param: 'look.bloom', relative: true }; state.midi.notes[60] = 'twist'
  state.metronome.on = true; state.metronome.fires = true
  assert.deepEqual(parsePreset(serialize(state)), state)
})
test('old or unknown fields tolerated, defaults filled, values validated', () => {
  const state = parsePreset(JSON.stringify({ unknown: 123, shape: 3, look: { hue: 4, palette: 'Bad' }, decayScale: -1, keymap: { Space: { id: 'pulse' }, KeyQ: { id: 'unknown' } }, midi: { cc: { 22: { param: '__proto__' } } } }))
  assert.equal(state.shape, 3); assert.equal(state.look.hue, 1); assert.equal(state.look.palette, 'Spectrum'); assert.equal(state.decayScale, .05) // min lowered .25 → .05 on 2026-11-02
  assert.equal(state.globalIntensity, .8); assert.equal(state.keymap.Space, undefined); assert.equal(state.keymap.KeyQ.id, 'ripple'); assert.equal(state.midi.cc[22], undefined)
  assert.equal(state.unknown, undefined); assert.equal(state.midi.preset, true)
  assert.equal(normalize({}).particles, 131072); assert.equal(normalize({}, true).particles, 65536)
  assert.deepEqual(normalize({ midi: { cc: {} } }).midi.cc, {})
  assert.equal(normalize({}).midi.cc[14], undefined); assert.equal(normalize({}).midi.effectControl, true)
  assert.throws(() => parsePreset('{')); assert.throws(() => parsePreset('null')); assert.throws(() => parsePreset('[]'))
})
test('defaults do not share mutable state and malformed nested values do not replace defaults', () => {
  const a = defaults(), b = defaults(); a.effects.pulse.enabled = false; a.midi.notes[36] = 'rain'
  assert.equal(b.effects.pulse.enabled, true); assert.equal(b.midi.notes[36], undefined)
  const state = normalize({ particles: 3, effects: null, motions: null, look: null, padMap: ['oops'], metronome: { bpm: NaN }, midi: { baseNote: 999, curve: 'x', notes: { 300: 'rain' } } })
  assert.equal(state.padMap[0], 'pulse'); assert.equal(state.midi.baseNote, 112); assert.equal(state.metronome.bpm, 120)
})
test('v0.1 saves migrate: preset CC 14/16 bindings dropped, kit defaults, padMap 1–16 follow the kit', () => {
  const v01 = { app: 'Visualizer Lab', schema: 1, state: { schema: 1, padMap: ['rain'], midi: { preset: true, cc: { 14: { param: 'globalIntensity', relative: true }, 16: { param: 'look.hue', relative: false }, 22: { param: 'look.bloom', relative: false } }, notes: {} } } }
  const s = parsePreset(JSON.stringify(v01))
  assert.equal(s.midi.cc[14], undefined); assert.equal(s.midi.cc[16], undefined); assert.equal(s.midi.cc[22].param, 'look.bloom')
  assert.equal(s.kit.pads[0].effect, 'pulse'); assert.equal(s.padMap[0], 'pulse'); assert.equal(s.kit.pads[0].param, 'speed')
  // A v0.2 save keeps a deliberately learned CC 14.
  const v02 = normalize({ schema: 2, midi: { cc: { 14: { param: 'globalIntensity', relative: true } } } })
  assert.equal(v02.midi.cc[14].param, 'globalIntensity')
})
test('kit values are validated: bad sound/effect/param ignored, numbers clamped', () => {
  const s = normalize({ kit: { on: false, selected: 99, volume: 7, pads: [{ sound: 'nope', effect: 'nope', speed: 99, param: 'size' }, { effect: 'ripple', param: 'size', size: .01 }, null] } })
  assert.equal(s.kit.on, false); assert.equal(s.kit.selected, 0); assert.equal(s.kit.volume, 1)
  assert.equal(s.kit.pads[0].sound, 'kick'); assert.equal(s.kit.pads[0].effect, 'pulse'); assert.equal(s.kit.pads[0].speed, 12); /* max 4 → 12, 2026-11-02 */ assert.equal(s.kit.pads[0].param, 'speed')
  assert.equal(s.kit.pads[1].effect, 'ripple'); assert.equal(s.kit.pads[1].param, 'size'); assert.equal(s.kit.pads[1].size, .3)
  assert.equal(s.kit.pads.length, 16)
})
test('v0.5: "Show overlay in full screen" defaults on and round-trips; full screen itself is never saved', () => {
  assert.equal(defaults().ui.fsOverlay, true)
  const s = defaults(); s.ui.fsOverlay = false
  assert.equal(parsePreset(serialize(s)).ui.fsOverlay, false)
  assert.equal(normalize({ ui: { fsOverlay: 'no' } }).ui.fsOverlay, true)
  assert.ok(!('fullscreen' in parsePreset(serialize(Object.assign(defaults(), { fullscreen: true })))))
  assert.equal(normalize({ schema: 4, ui: { favourites: true } }).ui.fsOverlay, true) // a v0.4 save gets the default
})
