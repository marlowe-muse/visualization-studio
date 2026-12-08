// 2026-11-30 (v0.21.0, task-1329) the player, 17:30, MSI laptop, Chrome, the web page:
//   1. "the visualizer lab in ferro mode is super duper slow in the web version" → quality levels + Auto + pixel budget
//   2. "the ferro effect of 'let go' only lasts for a little bit … make it last as long as I press the button" → held Let go
//   3. "the slider doesn't hold the final spot I set the slider to, can we add that as something I can turn on" → strip.hold
// The browser side (frame times on a GPU, WARP and SwiftShader; the switch in Settings) is tools/fsim-perf-probe.mjs and
// tools/v021-smoke.mjs, run on the PC.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const C = Object.assign({}, ...['effects', 'keymap', 'engine', 'midi', 'kit', 'strip', 'ferro', 'ferro-sim', 'presets', 'live'].map(n => require('../www/core/' + n + '.js')))

test('quality: Auto by default, saved and restored; an unknown value falls back to Auto', () => {
  assert.equal(C.fsimDefaults().quality, 'auto')
  assert.deepEqual(C.FSIM_QUALITY_IDS, ['auto', 'high', 'medium', 'low'])
  for (const q of C.FSIM_QUALITY_IDS) assert.equal(C.normalizeFsim({ quality: q }).quality, q)
  assert.equal(C.normalizeFsim({ quality: 'ultra' }).quality, 'auto')
  const s = C.defaults(); s.fsim.quality = 'medium'
  assert.equal(C.normalize(JSON.parse(C.serialize(s))).fsim.quality, 'medium')
})

test('quality: High keeps his settings; Medium and Low cap count, rate, display and substeps, never raise them', () => {
  const fs = C.fsimDefaults()
  const hi = C.fsimQualityCaps(fs, 'high')
  assert.deepEqual([hi.count, hi.rate, hi.display, hi.sub], [fs.count, fs.rate, fs.display, 0])
  const md = C.fsimQualityCaps(fs, 'medium'), lo = C.fsimQualityCaps(fs, 'low')
  assert.deepEqual([md.count, md.rate, md.display, md.sub], [16384, 240, 2, 2])
  assert.deepEqual([lo.count, lo.rate, lo.display, lo.sub], [8192, 120, 1, 1])
  assert.ok(lo.rate >= C.params['fsim.rate'][0], 'Low stays inside the rate slider\'s range')
  assert.ok(hi.budget > md.budget && md.budget > lo.budget)
  // a setting already below the cap stays (Low never raises a 4k sim to 8k)
  const small = Object.assign(C.fsimDefaults(), { count: 4096, rate: 120, display: 1 })
  const l2 = C.fsimQualityCaps(Object.assign(small, { rate: 120 }), 'low'); assert.deepEqual([l2.count, l2.rate, l2.display], [4096, 120, 1])
  const m2 = C.fsimQualityCaps(Object.assign(C.fsimDefaults(), { rate: 180, display: 1 }), 'medium'); assert.deepEqual([m2.rate, m2.display], [180, 1])
  assert.ok(C.FSIM_COUNTS.includes(md.count) && C.FSIM_COUNTS.includes(lo.count))
})

test('pixel budget: the phone and a 1080p laptop keep full sharpness at High; a big HiDPI desktop canvas is capped', () => {
  const hb = C.FSIM_QUALITY.high.budget
  // S24 Ultra (412 × 815 CSS px, DPR 2.625): the v0.5 rule min(DPR, 1.5) unchanged
  assert.equal(C.fsimCanvasScale(412, 815, 2.625, hb), 1.5)
  assert.equal(C.fsimCanvasScale(412, 860, 2.625, hb), 1.5)
  // his laptop page (1920 × 919, DPR 1): unchanged
  assert.equal(C.fsimCanvasScale(1920, 919, 1, hb), 1)
  // 2560 × 1349 at DPR 1.5 = 7.8 MP before; now within the budget
  const s = C.fsimCanvasScale(2560, 1349, 1.5, hb)
  assert.ok(s < 1.5 && Math.round(2560 * s) * Math.round(1349 * s) <= hb * 1.01, String(s))
  // never below .35 of a CSS pixel
  assert.equal(C.fsimCanvasScale(7680, 4320, 2, C.FSIM_QUALITY.low.budget), .35)
})

test('software GPU: WARP, SwiftShader and llvmpipe are recognised; real GPUs are not', () => {
  for (const g of ['ANGLE (Microsoft, Microsoft Basic Render Driver (0x0000008C) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)', 'llvmpipe (LLVM 15.0.7, 256 bits)'])
    assert.equal(C.fsimSoftwareGpu(g), true, g)
  for (const g of ['ANGLE (NVIDIA, NVIDIA GeForce GTX 980 (0x000013C0) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)', 'Adreno (TM) 750', 'Mali-G715', ''])
    assert.equal(C.fsimSoftwareGpu(g), false, g)
})

test('Auto: steps down one level after frames stay slow ~2.5 s, ignores a single hitch and tab switches, never steps up', () => {
  const q = new C.FsimQuality()
  assert.equal(q.level, 'high')
  // warm-up + fast frames: nothing
  for (let i = 0; i < 600; i++) assert.equal(q.update(16.7), null)
  // one long hitch and a hidden tab: nothing
  assert.equal(q.update(400), null); assert.equal(q.update(5000), null)
  for (let i = 0; i < 120; i++) assert.equal(q.update(16.7), null)
  assert.equal(q.level, 'high')
  // 40 ms frames: Medium after ~2.5 s of them
  let t = 0, got = null
  while (!got && t < 10000) { got = q.update(40); t += 40 }
  assert.equal(got, 'medium'); assert.ok(t >= 2400 && t < 4500, String(t)); assert.match(q.why, /40 ms/)
  // still slow: Low; then it stays at Low
  t = 0; got = null; while (!got && t < 10000) { got = q.update(40); t += 40 }
  assert.equal(got, 'low')
  for (let i = 0; i < 500; i++) assert.equal(q.update(60), null)
  for (let i = 0; i < 2000; i++) q.update(8)
  assert.equal(q.level, 'low')
  // a software GPU starts at Low; reset starts over
  q.reset('high'); assert.equal(q.level, 'high'); q.reset('low', 'software'); assert.equal(q.level, 'low')
  // 1.3 fps (0.20.1 on WARP): steps within a few frames once warm
  const w = new C.FsimQuality(); let s = null, n = 0; while (!s && n < 20) { s = w.update(780); n++ }
  assert.equal(s, 'medium'); assert.ok(n <= 7, String(n))
})

test('held Let go: everything stays dropped while it is held, new pulls included; release eases back over the relax time', () => {
  const f = C.fsimDefaults(), sim = new C.FerroSim()
  sim.press('pad:a', .3, .3, 1, { kind: 'pad', hold: true }); sim.pulse(1, { magnet1: true })
  for (let i = 0; i < 10; i++) sim.step(1 / 60, f, null, {})
  assert.ok(sim.activePoints().length === 1 && sim.s1 > .05)
  sim.letGo('pad:key:ffx-letgo')
  assert.equal(sim.letGoHeld(), true)
  // 5 s held: a new pad, a finger, beat pulses, a magnet-2 accent, spikes, swirls, a flip: all dropped every frame
  for (let i = 0; i < 300; i++) {
    if (i % 30 === 0) { sim.press('pad:b' + i, -.3, .2, 1, { kind: 'pad', hold: true }); sim.press('touch:' + i, .1, .1, 1, { kind: 'touch', hold: true }); sim.pulse(1); sim.pulse(1, { accent: true }); sim.spikes(1); sim.swirlKick(1, 1); sim.flipGravity() }
    sim.step(1 / 60, f, null, { hold: 1 })
    const u = sim.uniforms(f, {})
    assert.equal(sim.relax(), 1)
    assert.equal(sim.activePoints().length, 0); assert.equal(u[6], 0); assert.equal(u[12], 0); assert.equal(u[45], 1)
    assert.equal(sim.magnets(f).some(v => v !== 0), false)
    assert.equal(sim.flipTarget, 0)
  }
  // release: the relax runs from the release, the full relax time, then pulls work again
  sim.liftPrefix('pad:key:ffx-letgo')
  assert.equal(sim.letGoHeld(), false)
  sim.step(1 / 60, f, null, {}); const r0 = sim.relax(); assert.ok(r0 > .98 && r0 < 1, String(r0))
  for (let i = 0; i < 60; i++) sim.step(1 / 60, f, null, {})
  assert.ok(Math.abs(sim.relax() - (1 - (61 / 60) / C.FSIM_FX_TUNE.letGo.relax)) < .02)
  sim.press('pad:c', .3, .3, 1, { kind: 'pad', hold: true }); for (let i = 0; i < 6; i++) sim.step(1 / 60, f, null, {})
  assert.equal(sim.activePoints().length, 1)
})

test('Let go tapped (a one-shot or a quick press) behaves as before: one full relax time from the tap', () => {
  const f = C.fsimDefaults()
  for (const quick of [false, true]) {
    const sim = new C.FerroSim()
    sim.press('pad:a', .3, .3, 1, { kind: 'pad', hold: true }); for (let i = 0; i < 10; i++) sim.step(1 / 60, f, null, {})
    if (quick) { sim.letGo('k'); sim.step(1 / 60, f, null, {}); sim.letGoRelease('k') } else sim.letGo()
    assert.equal(sim.letGoHeld(), false); assert.equal(sim.activePoints().length, 0)
    const R = C.FSIM_FX_TUNE.letGo.relax
    for (let i = 0; i < Math.round(R * 60 / 2); i++) sim.step(1 / 60, f, null, {})
    assert.ok(sim.relax() > .4 && sim.relax() < .6, quick + ' ' + sim.relax())
    for (let i = 0; i < Math.round(R * 60); i++) sim.step(1 / 60, f, null, {})
    assert.equal(sim.relax(), 0)
  }
})

test('held Let go from two sources: it lasts until the LAST one is released; the release of an unknown key does nothing', () => {
  const f = C.fsimDefaults(), sim = new C.FerroSim()
  sim.letGo('pad:key:KeyA:ffx-letgo'); sim.letGo('pad:midi:x:ffx-letgo')
  assert.equal(sim.letGoRelease('nope'), false)
  sim.liftPrefix('pad:key:KeyA:ffx-letgo'); sim.step(.1, f, null, {}); sim.step(.1, f, null, {})
  assert.equal(sim.letGoHeld(), true); assert.equal(sim.relax(), 1)
  sim.liftPrefix('pad:midi:x:ffx-letgo'); assert.equal(sim.letGoHeld(), false)
  assert.equal(sim.letGoReleaseAll(), false)
  sim.letGo('eco:letgo'); assert.equal(sim.letGoReleaseAll(), true); assert.equal(sim.letGoHeld(), false)
  // reset (Fresh blob, sim off) clears a hold
  sim.letGo('k'); sim.reset(); assert.equal(sim.letGoHeld(), false)
})

test('the app wires held Let go to pads, keys, MIDI and the live route (fsim.letGoHold), and the quality to Settings and the live route', () => {
  const app = readFileSync(new URL('../www/app.js', import.meta.url), 'utf8'), live = readFileSync(new URL('../www/ui/live.js', import.meta.url), 'utf8'), panel = readFileSync(new URL('../www/ui/panel.js', import.meta.url), 'utf8')
  assert.match(app, /case 'letgo': case 'let-go': app\.fsimLetGo\(o\.hold && o\.key \? o\.key : null\)/)
  assert.match(app, /fsimPadRelease\(id, source\) \{[^\n]*fsimCtl\.liftPrefix\(key\)/)
  assert.match(live, /fsim\.letGoHold'\) \{ if \(op\.value\) app\.fsimLetGo\('eco:letgo'\); else app\.fsimLetGoRelease\('eco:letgo'\)/)
  assert.match(live, /fsim\.quality'\) \{ app\.setFsimQuality/)
  const g = C.liveGlobalSpecs(C.defaults())
  assert.ok(g.find(s => s.key === 'fsim.letGoHold' && s.type === 'bool'))
  assert.deepEqual(g.find(s => s.key === 'fsim.quality').options, ['auto', 'high', 'medium', 'low'])
  assert.match(panel, /row\(effects, 'Quality', select\(C\.FSIM_QUALITY_CHOICES/)
  // the fluid-health readback no longer runs every second in normal use
  assert.match(app, /t - healthAt >= 1 && diagOpen\(\)/)
})

test('strip hold ("Slider stays where I leave it"): off by default, saved, and it overrides every mode\'s spring-back', () => {
  const s = C.defaults()
  assert.ok(!(s.strip.hold >= .5))
  for (const m of ['morph', 'warp', 'camera', 'time']) assert.equal(C.stripSpringsBack(s.strip, m), true, m)
  assert.equal(C.stripSpringsBack(s.strip, 'parameter'), false); assert.equal(C.stripSpringsBack(s.strip, 'spot'), false)
  s.strip.spring.time = false; assert.equal(C.stripSpringsBack(s.strip, 'time'), false)
  s.strip.hold = 1
  for (const m of ['morph', 'warp', 'camera', 'time']) assert.equal(C.stripSpringsBack(s.strip, m), false, m)
  const back = C.normalize(JSON.parse(C.serialize(s)))
  assert.equal(back.strip.hold, 1); assert.equal(back.strip.spring.time, false)
  assert.equal(C.normalizeStrip({ hold: true }).hold, 1); assert.ok(!(C.normalizeStrip({ hold: 'yes' }).hold >= .5))
  assert.deepEqual(C.params['strip.hold'].slice(0, 3), [0, 1, 1])
  // the gesture itself: with no spring it keeps the amount after the lift
  const g = new C.StripGesture(); g.touch(); g.move(.7); for (let t = 0; t < 1000; t += 16) g.update(t)
  g.lift(1000, C.stripSpringsBack(s.strip, 'time')); for (let t = 1016; t < 2000; t += 16) g.update(t)
  assert.ok(Math.abs(g.amount - .7) < 1e-3, String(g.amount))
  // the app uses it on lift, and Settings shows it in both places
  const app = readFileSync(new URL('../www/app.js', import.meta.url), 'utf8'), panel = readFileSync(new URL('../www/ui/panel.js', import.meta.url), 'utf8')
  assert.match(app, /strip\.lift\(performance\.now\(\), C\.stripSpringsBack\(app\.state\.strip, mode\)\)/)
  assert.equal((panel.match(/Slider stays where I leave it/g) || []).length, 2)
})
