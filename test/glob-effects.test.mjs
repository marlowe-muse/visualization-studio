import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const C = Object.assign({}, ...['effects', 'ferro-sim', 'groove', 'ferro-globs', 'glob-effects'].map(name => require('../www/core/' + name + '.js')))

function run(ids, spot = false) {
  const g = new C.FerroGlobs().reset(38), e = new C.GlobEffects()
  const u = new Float32Array(48), v = new Float32Array(C.effects.length)
  if (spot) u.set([1, .5, .5, .12, .1], 32)
  const sizes = new Float32Array(v.length).fill(1), phases = new Float32Array(v.length)
  for (const id of ids) v[C.effectIds.indexOf(id)] = .86
  e.prepare(v, sizes, phases, null, true)
  const before = g.packA.slice(), vx = g.vx.slice()
  e.apply(g, null, u)
  const first = g.vx.slice()
  phases.fill(.25)
  e.prepare(v, sizes, phases, null, false)
  g._pack()
  e.apply(g, null, u)
  assert.deepEqual(g.vx, first, 'holding does not repeatedly kick')
  for (const value of [...g.packA, ...g.packB, ...g.vx, ...g.vy]) assert.ok(Number.isFinite(value))
  for (let i = 0; i < g.n; i++) {
    assert.equal(g.x[i], before[i * 4])
    assert.equal(g.y[i], before[i * 4 + 1])
    assert.ok(C.fsimSdf(null, g.packA[i*4], g.packA[i*4+1]) <= .001)
    if (spot && Math.hypot(g.x[i] - .5, g.y[i] - .5) >= .12) {
      assert.equal(g.packA[i*4], g.x[i])
      assert.equal(g.vx[i], vx[i])
    }
  }
  return { g, e, before, vx }
}

test('Liquid Globs motion banks give each gesture its own 3D pose', () => {
  for (const bank of [1, 3, 4, 7]) {
    const images = new Set()
    for (const id of C.banks[bank - 1].effects) {
      if (['flash','hue','invert','freeze','strobe','camera','drop-freeze','drop-glow'].includes(id)) continue
      const {g, before} = run([id])
      assert.notDeepEqual(g.packA, before, id)
      const key = g.packA.join()
      assert.ok(!images.has(key), id)
      images.add(key)
    }
  }
})

test('Globs spike chords keep each profile, strength and phase', () => {
  const {e} = run(C.banks[1].effects)
  for (let i=0; i<16; i++) {
    assert.ok(e.needles[4*i] > .8)
    assert.equal(e.needles[4*i+1], .25)
    assert.equal(e.needles[4*i+2], i)
  }
  assert.equal(run(['spike-crown']).e.needles[2], 15)
})

test('Globs respects the effect spot, freeze, and simultaneous hits', () => {
  const { g, vx } = run(['spin','pulse','swarm-flocks'], true)
  assert.notDeepEqual(g.vx, vx)
  const frozen = run(['drop-freeze','explode'])
  assert.equal(frozen.e.freeze, 1)
  assert.deepEqual(frozen.g.vx, frozen.vx)
  run(C.effectIds)
})
