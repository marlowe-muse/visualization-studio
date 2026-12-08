import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const C = Object.assign({}, ...['effects', 'keymap', 'engine', 'midi', 'kit', 'strip', 'presets', 'search'].map(n => require('../www/core/' + n + '.js')))
const items = C.searchIndex(), names = (q, kind = 'effect') => C.searchItems(items, q).filter(r => r.kind === kind).map(r => r.name)

test('the index holds every effect, shape, strip mode, motion and the settings sections', () => {
  assert.equal(items.filter(i => i.kind === 'effect').length, C.effects.length)
  assert.equal(items.filter(i => i.kind === 'shape').length, C.shapes.length)
  assert.equal(items.filter(i => i.kind === 'strip').length, 5)
  assert.equal(items.filter(i => i.kind === 'motion').length, Object.keys(C.motions).length)
  assert.equal(items.filter(i => i.kind === 'setting' && i.section && i.id.startsWith('section:')).length, 14)
  assert.ok(C.searchItems(items, 'squishy').some(r => r.id === 'section:ball'))
  assert.ok(C.searchItems(items, 'stomp').some(i => i.id === 'section:body'), 'body tracking is findable')
  assert.ok(C.effects.length >= 26)
})
test('case-insensitive substring on the name, effects listed first', () => {
  assert.deepEqual(names('spin'), ['Spin kick', 'Spin up']) // Bank 7 'Spin up' added 2026-11-04
  assert.deepEqual(names('SUPER'), ['Supernova']); assert.deepEqual(names('rain'), ['Rain', 'Rain on the drop', 'Needle rain']) // prefix matches first; Bank 7 added 2026-11-04 // Bank 2 spike added 2026-11-02
  assert.deepEqual(names('plod'), ['Implode']) // substring, not only a prefix
  assert.deepEqual(names('squ'), ['Squash'])
  const kick = C.searchItems(items, 'kick'); assert.equal(kick[0].kind, 'effect')
  assert.deepEqual(names('kick').slice(0, 3), ['Spin kick', 'Camera kick', 'Morph kick'])
  assert.ok(names('kick').includes('Pulse')) // alias, ranked after the name matches
  const torus = C.searchItems(items, 'torus'); assert.ok(torus.every(r => r.kind === 'shape')); assert.deepEqual(torus.map(r => r.name), ['Torus', 'Torus knot'])
})
test('aliases and descriptions match too, after name matches; diacritics fold', () => {
  assert.ok(names('blast').includes('Supernova')); assert.ok(names('jelly').includes('Wobble'))
  assert.ok(names('bloom').includes('Bloom points')); assert.equal(names('bloom')[0], 'Bloom points')
  assert.ok(names('trails').includes('Supernova')) // description: "lingering trails"
  assert.deepEqual(names('mobius', 'shape'), ['Möbius band'])
  assert.deepEqual(C.searchItems(items, '   '), []); assert.deepEqual(C.searchItems(items, 'zzzz'), [])
})
test('settings and strip modes are searchable', () => {
  assert.ok(C.searchItems(items, 'warp').some(r => r.kind === 'strip' && r.id === 'warp'))
  const bpm = C.searchItems(items, 'bpm').filter(r => r.kind === 'setting'); assert.ok(bpm.some(r => r.path === 'metronome.bpm' && r.section === 'metronome'))
  assert.ok(C.searchItems(items, 'full screen').some(r => r.kind === 'setting' && r.section === 'look'))
  assert.ok(C.searchItems(items, 'midi').some(r => r.id === 'section:midi'))
  assert.ok(C.searchItems(items, 'accel').some(r => r.id === 'section:lanxi'), 'LAN-XI is findable'); assert.ok(C.searchItems(items, 'lan-xi').some(r => r.id === 'section:lanxi'))
  assert.ok(!C.searchItems(items, 'pad 1 speed').length) // per-pad copies are not listed (06 / Drum kit is)
})
test('which pads an effect is on', () => {
  const kit = C.defaultKit()
  assert.deepEqual(C.searchPadsFor(kit, 'spin'), [13]); assert.deepEqual(C.searchPadsFor(kit, 'explode'), [16]); assert.deepEqual(C.searchPadsFor(kit, 'split'), [])
  kit.pads[0].effect = 'spin'; assert.deepEqual(C.searchPadsFor(kit, 'spin'), [1, 13])
})
