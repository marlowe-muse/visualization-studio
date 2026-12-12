// 2026-12-10 Ferro Sim Liquid Globs 3D engine (www/core/ferro-globs.js, www/render/ferro-globs.js):
// option persistence, physics stability, breakup into multiple droplets/globs under split/pull,
// coalescence back together when released, lava-lamp buoyancy, container/obstacle containment, and UI/live wiring.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const C = Object.assign(
  {},
  require('../www/core/live.js'),
  require('../www/core/presets.js'),
  require('../www/core/ferro.js'),
  require('../www/core/ferro-sim.js'),
  require('../www/core/ferro-globs.js')
)
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8')

test('fsim.engine option and globs sliders register cleanly and round-trip through presets', () => {
  const s = C.defaults()
  assert.equal(s.fsim.engine, 'classic')
  assert.deepEqual(C.FSIM_ENGINE_IDS, ['classic', 'globs'])
  for (const k of ['lavaLamp', 'globBreakup', 'globGloss']) {
    const r = C.params['fsim.' + k]
    assert.ok(r, 'param registered: fsim.' + k)
    assert.ok(s.fsim[k] >= r[0] && s.fsim[k] <= r[1], 'default in range: ' + k)
  }
  const saved = C.parsePreset(C.serialize(Object.assign(s, {
    fsim: Object.assign(s.fsim, { engine: 'globs', lavaLamp: 1.1, globBreakup: 0.8, globGloss: 1.3 })
  })))
  assert.equal(saved.fsim.engine, 'globs')
  assert.equal(saved.fsim.lavaLamp, 1.1)
  assert.equal(saved.fsim.globBreakup, 0.8)
  assert.equal(saved.fsim.globGloss, 1.3)
  const bad = C.parsePreset(JSON.stringify({ schema: 4, fsim: { engine: 'bogus', lavaLamp: 99, globBreakup: -2 } }))
  assert.equal(bad.fsim.engine, 'classic')
  assert.equal(bad.fsim.lavaLamp, 1.5)
  assert.equal(bad.fsim.globBreakup, 0)
})

test('Liquid Globs 3D: stays finite, forms multi-scale droplets, splits apart under opposed pulls, and recoalesces on Let go', () => {
  const f = Object.assign(C.fsimDefaults(), { engine: 'globs', lavaLamp: 0.2, globBreakup: 0.65 })
  const ctl = new C.FerroSim()
  const globs = new C.FerroGlobs(19)
  const fe = { magnetX: -0.5, magnetY: 0.8 }
  const M = new Float32Array(C.FSIM_MAG_FLOATS)
  const K = new Float32Array(C.FSIM_MAX_POINTS)

  // 1. Settle peacefully with no forces -> stays compact and finite inside Round window
  for (let i = 0; i < 60; i++) {
    ctl.step(1 / 60, f, fe)
    const U = ctl.uniforms(f)
    ctl.magnets(f, M, K)
    globs.step(ctl.simDt, U, M, K, { count: 38, fluid: f.fluid, lavaLamp: f.lavaLamp, breakup: f.globBreakup })
  }
  const calm = globs.stats()
  assert.equal(calm.finite, true)
  assert.equal(calm.outside, 0)
  assert.ok(calm.count === 38)

  // 2. Pull hard with two opposite fingers -> stretches and breaks apart into multiple globs/droplets
  ctl.press('f1', -0.78, 0.25, 1.3, { kind: 'touch', hold: true })
  ctl.press('f2', 0.78, -0.20, 1.3, { kind: 'touch', hold: true })
  for (let i = 0; i < 180; i++) {
    ctl.step(1 / 60, f, fe)
    const U = ctl.uniforms(f)
    ctl.magnets(f, M, K)
    globs.step(ctl.simDt, U, M, K, { count: 38, fluid: f.fluid, lavaLamp: f.lavaLamp, breakup: f.globBreakup })
  }
  const split = globs.stats()
  assert.equal(split.finite, true)
  assert.equal(split.outside, 0)
  assert.ok(split.pieces >= 2, 'opposed pulls split the fluid into multiple globs/droplets (got ' + split.pieces + ')')
  assert.ok(split.spread > calm.spread * 1.15, 'fluid spreads across the two poles')

  // 3. Let go -> forces drop and globs drift back together and coalesce
  ctl.letGo()
  for (let i = 0; i < 240; i++) {
    ctl.step(1 / 60, f, fe)
    const U = ctl.uniforms(f)
    ctl.magnets(f, M, K)
    globs.step(ctl.simDt, U, M, K, { count: 38, fluid: f.fluid, lavaLamp: 0, breakup: 0.35 })
  }
  const merged = globs.stats()
  assert.equal(merged.finite, true)
  assert.equal(merged.outside, 0)
  assert.ok(merged.spread < split.spread * 0.85, 'fluid pulls back together after Let go')
})

test('Liquid Globs 3D: slamming fluid into the wall squishes & spreads along the rim without collapsing to a rigid ball', () => {
  const f = Object.assign(C.fsimDefaults(), { engine: 'globs', lavaLamp: 0.1, globBreakup: 0.65, speed: 0.7 })
  const ctl = new C.FerroSim()
  const globs = new C.FerroGlobs(41)
  const fe = { magnetX: 0, magnetY: 0 }
  const M = new Float32Array(C.FSIM_MAG_FLOATS)
  const K = new Float32Array(C.FSIM_MAX_POINTS)

  // Gather at left wall first
  ctl.press('l', -0.78, 0, 1.0, { kind: 'touch', hold: true })
  for (let i = 0; i < 60; i++) {
    ctl.step(1 / 60, f, fe); const U = ctl.uniforms(f); ctl.magnets(f, M, K)
    globs.step(ctl.simDt, U, M, K, { count: 38, fluid: f.fluid, lavaLamp: f.lavaLamp, breakup: f.globBreakup })
  }
  // Fling across to slam into the right wall
  ctl.lift('l')
  ctl.press('r', 0.96, 0, 1.3, { kind: 'touch', hold: true })
  let maxImpact = 0, maxSpanY = 0
  for (let i = 0; i < 120; i++) {
    ctl.step(1 / 60, f, fe); const U = ctl.uniforms(f); ctl.magnets(f, M, K)
    globs.step(ctl.simDt, U, M, K, { count: 38, fluid: f.fluid, lavaLamp: f.lavaLamp, breakup: f.globBreakup })
    for (let j = 0; j < globs.n; j++) if (globs.impact[j] > maxImpact) maxImpact = globs.impact[j]
    const st = globs.stats()
    const spanY = st.box[3] - st.box[1]
    if (st.centroid[0] > 0.72 && spanY > maxSpanY) maxSpanY = spanY
  }
  const end = globs.stats()
  assert.equal(end.finite, true)
  assert.equal(end.outside, 0)
  assert.ok(maxImpact > 0.1, 'fast wall impact triggers splash breakup timer (' + maxImpact.toFixed(2) + ')')
  assert.ok(maxSpanY > 0.35, 'fluid squishes/spreads vertically along the right wall on impact (spanY=' + maxSpanY.toFixed(2) + ')')
})

test('Liquid Globs 3D: normal speed drives flattening and a lone drop keeps its direction along the glass', () => {
  function strike(vx, vy) {
    const drops = new C.FerroGlobs().reset(38)
    const i = drops.n - 1
    drops.x[i] = 1 - (drops.r[i] * .54 + .002) - .0005
    drops.y[i] = .5
    drops.z[i] = 0
    drops.vx[i] = vx
    drops.vy[i] = vy
    drops.vz[i] = 0
    const u = new Float32Array(C.FSIM_UNIFORM_FLOATS)
    let thinnest = 1
    for (let frame = 0; frame < 60; frame++) {
      drops.step(.005, u, null, null, { lavaLamp: 0, breakup: 1 })
      const speed = Math.hypot(drops.vx[i], drops.vy[i], drops.vz[i])
      assert.ok(speed <= Math.hypot(vx, vy) + 1e-4, 'no energy gain at the wall')
      if (!frame) assert.ok(drops.impact[i] > 0)
      const scale = drops.packB[4 * i + 3]
      if (scale < thinnest) {
        thinnest = scale
        const [nx, ny] = C.fsimSdfGrad(null, drops.x[i], drops.y[i])
        assert.ok(nx * drops.packB[4 * i] + ny * drops.packB[4 * i + 1] > .999)
      }
    }
    return { thinnest, recovered: drops.st[i], y: drops.y[i] }
  }
  const direct = strike(1, 0)
  assert.ok(direct.thinnest < .65 && direct.recovered > .9, 'compresses and rounds back out')
  assert.ok(Math.abs(direct.y - .5) < .001, 'no arbitrary left/right kick on a symmetric hit')
  assert.ok(strike(.15, 0).thinnest > .8, 'a gentle press barely flattens')
  const skim = strike(.15, 1)
  assert.ok(skim.thinnest > .8 && skim.y > .65, 'fast tangential motion slides without splatting')
  assert.ok(strike(1, -.45).y < .42, 'a diagonal hit continues down the wall')
})

test('Liquid Globs 3D: finger velocity follows the touch through magnet reordering and clears on release', () => {
  const f = Object.assign(C.fsimDefaults(), { engine: 'globs' })
  const ctl = new C.FerroSim(), K = new Float32Array(C.FSIM_MAX_POINTS)
  function step() {
    ctl.step(1 / 60, f)
    ctl.magnets(f, null, K)
  }
  ctl.press('finger', -.5, 0, 1, { kind: 'touch' })
  step()
  ctl.move('finger', -.35, 0)
  step()
  assert.ok(K.motion[0].vx > 1)
  ctl.press('pad', 0, .8, 1.5, { kind: 'pad', gain: 3 })
  ctl.move('finger', -.2, 0)
  step()
  assert.ok(!K.motion[0] && K.motion[1].vx > 1)
  ctl.lift('finger')
  step()
  assert.ok(K.motion.every(v => !v))
  f.engine = 'classic'
  step()
  assert.equal(K.motion.length, 0)
})

test('Liquid Globs 3D: a released flick compresses the whole lobe into a sheet, then it thickens', () => {
  for (const [fps, count] of [[30, 20], [60, 38], [120, 28]]) {
    const f = Object.assign(C.fsimDefaults(), { engine: 'globs' })
    const ctl = new C.FerroSim(), g = new C.FerroGlobs()
    const M = new Float32Array(C.FSIM_MAG_FLOATS), K = new Float32Array(C.FSIM_MAX_POINTS)
    const opts = { count, fluid: f.fluid, lavaLamp: f.lavaLamp, breakup: f.globBreakup }
    const dt = 1 / fps
    function advance() {
      ctl.step(dt, f)
      ctl.magnets(f, M, K)
      g.step(ctl.simDt, ctl.uniforms(f), M, K, opts)
    }
    // Use the mass distribution so one stray droplet cannot pass the spread test.
    function width(axis) {
      let a = 0, b = 0, mass = 0
      for (let i = 0; i < count; i++) {
        mass += g.mass[i]
        a += g.mass[i] * axis[i]
        b += g.mass[i] * axis[i] ** 2
      }
      return Math.sqrt(b / mass - (a / mass) ** 2)
    }
    ctl.press('finger', -.35, .04, 1, { kind: 'touch' })
    for (let i = 0; i < fps; i++) advance()
    for (let i = 1; i * dt < .18; i++) {
      const u = i * dt / .18
      ctl.move('finger', -.35 + .76 * u, .04 + .05 * u)
      advance()
    }
    ctl.lift('finger')
    let aspect = 0, minWidth = 1
    for (let i = 0; i < fps * 2.5; i++) {
      advance()
      if (g.stats().centroid[0] < .85) continue
      const thickness = width(g.x)
      aspect = Math.max(aspect, width(g.y) / thickness)
      minWidth = Math.min(minWidth, thickness)
    }
    assert.ok(aspect > 2.5, 'sheet forms at ' + fps + ' fps, aspect ' + aspect)
    assert.ok(width(g.x) > 1.2 * minWidth, 'recovers thickness at ' + fps + ' fps')
    assert.equal(g.stats().outside, 0)
  }
})

test('Liquid Globs 3D: default convection reheats settled fluid and cools it on the way back down', () => {
  const f = C.fsimDefaults()
  const ctl = new C.FerroSim()
  const drops = new C.FerroGlobs()
  const opts = { count: C.fsimGlobsCount('high'), lavaLamp: f.lavaLamp, breakup: f.globBreakup, fluid: f.fluid }
  let phase = 0
  for (let frame = 0; frame < 30 * 60; frame++) {
    ctl.step(1 / 60, f)
    drops.step(ctl.simDt, ctl.uniforms(f), null, null, opts)
    if (frame % 30) continue
    const s = drops.stats()
    assert.ok(s.finite && s.outside === 0)
    const y = s.centroid[1]
    if (phase === 0 && y < .32) phase = 1
    if (phase === 1 && y > .5) phase = 2
    if (phase === 2 && y < .4) phase = 3
  }
  assert.equal(phase, 3, 'settles, rises past centre, then descends without a magnet')
})


test('Liquid Globs 3D: lava-lamp thermal buoyancy lifts warmed fluid compared to pure heavy ferrofluid', () => {
  const fe = { magnetX: 0, magnetY: 0 }
  const run = lavaLamp => {
    const f = Object.assign(C.fsimDefaults(), { engine: 'globs', lavaLamp, speed: 0.8 })
    const ctl = new C.FerroSim()
    const globs = new C.FerroGlobs(23)
    const M = new Float32Array(C.FSIM_MAG_FLOATS)
    const K = new Float32Array(C.FSIM_MAX_POINTS)
    for (let i = 0; i < 240; i++) {
      ctl.step(1 / 60, f, fe)
      const U = ctl.uniforms(f)
      ctl.magnets(f, M, K)
      globs.step(ctl.simDt, U, M, K, { count: 40, fluid: f.fluid, lavaLamp, breakup: 0.55 })
    }
    return globs.stats()
  }
  const heavy = run(0)
  const lava = run(1.1)
  assert.equal(heavy.finite, true)
  assert.equal(lava.finite, true)
  assert.ok(lava.centroid[1] > heavy.centroid[1] + 0.05, 'lava-lamp buoyancy lifts fluid higher (' + lava.centroid[1].toFixed(3) + ' vs ' + heavy.centroid[1].toFixed(3) + ')')
})

test('Liquid Globs 3D: respects Big and Obstacles (Pegs / Bars / Mixed) SDF boundaries', () => {
  const f = Object.assign(C.fsimDefaults(), { engine: 'globs', speed: 0.6 })
  const fe = { magnetX: 0.3, magnetY: 0.5 }
  for (const [container, obstacles] of [['big', 'pegs'], ['obstacles', 'pegs'], ['obstacles', 'bars'], ['obstacles', 'mixed']]) {
    const geo = C.fsimGeometry(container, obstacles, 1.6, 0.08, 0.96)
    const ctl = new C.FerroSim()
    ctl.geo = geo
    ctl.shake(1.2)
    ctl.orbit(1, 1.1)
    const globs = new C.FerroGlobs(31)
    const M = new Float32Array(C.FSIM_MAG_FLOATS)
    const K = new Float32Array(C.FSIM_MAX_POINTS)
    for (let i = 0; i < 120; i++) {
      ctl.step(1 / 60, f, fe)
      const U = ctl.uniforms(f)
      ctl.magnets(f, M, K)
      globs.step(ctl.simDt, U, M, K, { geo, count: 40, fluid: f.fluid, lavaLamp: 0.5, breakup: 0.6 })
    }
    const st = globs.stats(geo)
    assert.equal(st.finite, true, container + '/' + obstacles + ' finite')
    assert.equal(st.outside, 0, container + '/' + obstacles + ' zero blobs outside container or inside obstacles')
  }
})

test('Liquid Globs 3D: UI, menu, shader precision, and live-link hooks are wired', () => {
  const html = read('../www/index.html')
  assert.ok(html.includes('core/ferro-globs.js'))
  assert.ok(html.includes('render/ferro-globs.js'))
  assert.ok(html.includes('id="fsim-engine"'))
  const panel = read('../www/ui/panel.js')
  assert.ok(panel.includes('FSIM_ENGINES') && panel.includes('setFsimEngine'))
  const live = read('../www/core/live.js')
  const liveUi = read('../www/ui/live.js')
  assert.ok(live.includes("key: 'fsim.engine'") && liveUi.includes("'fsim.engine'"))
  const glsl = read('../www/render/ferro-globs.js')
  assert.ok(glsl.includes('precision highp float;') && glsl.includes('precision highp int;'))
})
