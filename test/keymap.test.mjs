import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { defaultKeymap, keyOrder, remap, reserved, isEffectCode, padOrder } = require('../www/core/keymap.js')
const { effectIds } = require('../www/core/effects.js')

test('36 unique physical codes cover every effect with valid intensities', () => {
  const map = defaultKeymap()
  assert.equal(Object.keys(map).length, 36); assert.equal(new Set(keyOrder).size, 36)
  // 2026-11-02: the default map is Bank 1 (Classic); Bank 2 (Spikes) has its own map (banks.test.mjs).
  assert.equal(new Set(Object.values(map).map(b => b.id)).size, effectIds.filter(id => !/^(spike|flow|swarm|mirror|glitch|drop|grv)-/.test(id)).length) // banks 2–7 have their own maps
  for (const [code, b] of Object.entries(map)) { assert.ok(isEffectCode(code)); assert.ok(effectIds.includes(b.id)); assert.ok(b.intensity > 0 && b.intensity <= 1); assert.ok(!reserved.includes(code)) }
  assert.deepEqual(padOrder.slice(0, 16), keyOrder.slice(0, 16).map(code => map[code].id))
})
test('remapping swaps occupied codes and preserves every effect', () => {
  const map = defaultKeymap(), a = map.KeyA, s = map.KeyS
  assert.ok(remap(map, 'KeyA', 'KeyS')); assert.deepEqual(map.KeyS, a); assert.deepEqual(map.KeyA, s)
  assert.ok(remap(map, 'KeyA', 'KeyA')); assert.equal(Object.keys(map).length, 36)
  for (const key of reserved) assert.equal(remap(map, 'KeyA', key), false)
  assert.equal(remap(map, 'KeyA', '__proto__'), false)
  assert.equal(remap(map, 'Missing', 'KeyA'), false)
})
