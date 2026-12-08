// Hand Dance (gallery experiment, 2026-11-16, task-1077): the pure hand pose → visual parameter logic.
// Shapes come from test/fixtures/hand-dance-shapes.json (an adult hand in the MediaPipe 21-point and
// WebXR 25-joint layouts; see its _note).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const HD = require('../www/gallery/hand-dance/handdance.js')
const FX = JSON.parse(readFileSync(new URL('./fixtures/hand-dance-shapes.json', import.meta.url), 'utf8'))
const DIR = new URL('../www/gallery/hand-dance/', import.meta.url)

const PLANE = { width: 0.64, height: 0.48, depth: 0.6 }
const gapRatio = h => Math.hypot(h.thumb[0] - h.index[0], h.thumb[1] - h.index[1], h.thumb[2] - h.index[2]) / h.scale
// WebXR joint matrices (identity rotation) from 25 positions, moved by `off`
function xrMatrices(points, off = [0, 0, 0]) {
  const m = new Float32Array(25 * 16)
  points.forEach((p, i) => { m.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, p[0] + off[0], p[1] + off[1], p[2] + off[2], 1], i * 16) })
  return m
}
// a MediaPipe hand moved by (dx, dy) in the frame and scaled about its wrist by k (k < 1 = further away)
const mpMove = (lm, dx = 0, dy = 0, k = 1) => lm.map(p => ({ x: lm[0].x + (p.x - lm[0].x) * k + dx, y: lm[0].y + (p.y - lm[0].y) * k + dy, z: p.z * k }))
const mpHand = (lm, label = 'Left') => HD.fromMediaPipe(lm, label, PLANE)
const frameOf = (t, ...hands) => ({ t, source: 'test', hands })

test('adapters: both layouts give five tips, a hand scale and the same pinch reading', () => {
  const mo = mpHand(FX.mp_open_right), mp = mpHand(FX.mp_pinch_right)
  const xo = HD.fromXRJoints(xrMatrices(FX.xr_open_right, [0, 1.2, -0.4]), 'right', 1.6)
  const xp = HD.fromXRJoints(xrMatrices(FX.xr_pinch_right, [0, 1.2, -0.4]), 'right', 1.6)
  for (const h of [mo, mp, xo, xp]) { assert.equal(h.tips.length, 5); assert.ok(h.scale > 0); assert.ok(h.height >= 0 && h.height <= 1) }
  const D = HD.DEFAULTS
  for (const h of [mo, xo]) assert.ok(gapRatio(h) > D.pinchOff, 'open hand reads open: ' + gapRatio(h))
  for (const h of [mp, xp]) assert.ok(gapRatio(h) < D.pinchOn, 'pinch reads closed: ' + gapRatio(h))
  // the XR hand scale is in real metres (wrist → middle knuckle, ~7 cm on the fixture)
  assert.ok(xo.scale > 0.05 && xo.scale < 0.12)
})

test('adapters: camera handedness is flipped (raw frame) and the picture mirrored', () => {
  const h = mpHand(FX.mp_open_right, 'Left')
  assert.equal(h.side, 'right')
  assert.equal(mpHand(FX.mp_open_right, 'Right').side, 'left')
  // the hand sits in the raw frame's left half (x 0.38) → the right of the mirrored screen
  assert.ok(h.wrist[0] > 0)
  assert.ok(Math.abs(h.wrist[2] + PLANE.depth) < 1e-9, 'wrist on the virtual plane')
  // higher in the picture = higher height
  assert.ok(mpHand(mpMove(FX.mp_open_right, 0, -0.3)).height > h.height)
})

test('adapters: a lost or broken XR joint gives no hand instead of NaNs', () => {
  const m = xrMatrices(FX.xr_open_right); m[9 * 16 + 12] = NaN
  assert.equal(HD.fromXRJoints(m, 'left', 1.6), null)
  assert.equal(HD.fromXRJoints(new Float32Array(10), 'left'), null)
  assert.equal(HD.fromMediaPipe(FX.mp_open_right.slice(0, 10), 'Left', PLANE), null)
  // height follows the hand relative to the head: hand at eye height reads higher than at the waist
  const eye = HD.fromXRJoints(xrMatrices(FX.xr_open_right, [0, 1.55, -0.4]), 'left', 1.6)
  const waist = HD.fromXRJoints(xrMatrices(FX.xr_open_right, [0, 0.95, -0.4]), 'left', 1.6)
  assert.ok(eye.height > waist.height)
})

test('pinch: one burst per pinch, holding does not repeat, re-pinching does', () => {
  const m = HD.createMapper(), open = mpHand(FX.mp_open_right), pinch = mpHand(FX.mp_pinch_right)
  let t = 0, bursts = []
  const run = (h, n) => { for (let i = 0; i < n; i++) { t += 1 / 60; bursts = bursts.concat(m.step(frameOf(t, h), null, 1 / 60).bursts) } }
  run(open, 10); assert.equal(bursts.length, 0)
  run(pinch, 30); assert.equal(bursts.length, 1, 'held pinch = one burst')
  assert.equal(bursts[0].side, 'right')
  // the burst sits between thumb and index tips
  const b = bursts[0].pos, h = pinch
  assert.ok(Math.hypot(b[0] - (h.thumb[0] + h.index[0]) / 2, b[1] - (h.thumb[1] + h.index[1]) / 2) < 1e-9)
  run(open, 10); run(pinch, 5); assert.equal(bursts.length, 2)
})

test('pinch: hovering between the on and off thresholds never chatters', () => {
  const m = HD.createMapper(), open = FX.mp_open_right, pinch = FX.mp_pinch_right
  // blend thumb and index tips between the two shapes to land the gap ratio just inside the band
  const blend = k => open.map((p, i) => (i === 4 || i === 8 || i === 3 || i === 7) ? { x: p.x + (pinch[i].x - p.x) * k, y: p.y + (pinch[i].y - p.y) * k, z: p.z + (pinch[i].z - p.z) * k } : p)
  let lo = 0, hi = 1; for (let i = 0; i < 40; i++) { const k = (lo + hi) / 2; if (gapRatio(mpHand(blend(k))) > 0.4) lo = k; else hi = k }
  const mid = mpHand(blend(lo))
  const g = gapRatio(mid); assert.ok(g > HD.DEFAULTS.pinchOn && g < HD.DEFAULTS.pinchOff, 'in the band: ' + g)
  const near = mpHand(blend(lo + 0.02 > 1 ? 1 : lo + 0.02)), wobble = [mid, near]
  let n = 0, t = 0
  for (let i = 0; i < 120; i++) { t += 1 / 60; n += m.step(frameOf(t, wobble[i % 2]), null, 1 / 60).bursts.length }
  assert.equal(n, 0)
})

test('pinch: a snap bursts harder than a slow close', () => {
  const strength = steps => {
    const m = HD.createMapper(), open = FX.mp_open_right, pinch = FX.mp_pinch_right
    let t = 0, got = null
    for (let i = 0; i <= steps + 5; i++) {
      const k = Math.min(1, i / steps), lm = open.map((p, j) => ({ x: p.x + (pinch[j].x - p.x) * k, y: p.y + (pinch[j].y - p.y) * k, z: p.z + (pinch[j].z - p.z) * k }))
      t += 1 / 60; const r = m.step(frameOf(t, mpHand(lm)), null, 1 / 60); if (r.bursts.length && !got) got = r.bursts[0].strength
    }
    return got
  }
  const snap = strength(3), slow = strength(60)
  assert.ok(snap > slow, snap + ' > ' + slow)
  assert.ok(snap <= 1 && slow >= 0.3)
})

test('two hands: apart = bigger, together = smaller; one hand relaxes size back to 1', () => {
  const D = HD.DEFAULTS
  const sizeFor = dx => {
    const m = HD.createMapper(); let r = null
    const L = mpHand(mpMove(FX.mp_open_right, 0.5 - dx / 2 - 0.38), 'Right'), Rh = mpHand(mpMove(FX.mp_open_right, 0.5 + dx / 2 - 0.38), 'Left')
    for (let i = 0; i < 120; i++) r = m.step(frameOf(i / 60, L, Rh), null, 1 / 60)
    return r.params
  }
  const near = sizeFor(0.12), far = sizeFor(0.95)
  assert.ok(near.twoHands && far.twoHands)
  assert.ok(far.size > near.size)
  assert.ok(Math.abs(near.size - D.sizeMin) < 0.05, 'near ' + near.size)
  assert.ok(Math.abs(far.size - D.sizeMax) < 0.05, 'far ' + far.size)
  const m = HD.createMapper(); let r = null
  for (let i = 0; i < 600; i++) r = m.step(frameOf(i / 60, mpHand(FX.mp_open_right)), null, 1 / 60)
  assert.ok(!r.params.twoHands && Math.abs(r.params.size - 1) < 0.01)
})

test('energy: moving hands raise it, still hands let it fall; the same move reads the same near or far', () => {
  const energyFor = (k, amp) => {
    const m = HD.createMapper({ audioWeight: 0 }); let r = null
    for (let i = 0; i < 90; i++) r = m.step(frameOf(i / 60, mpHand(mpMove(FX.mp_open_right, Math.sin(i / 60 * 12) * amp * k, 0, k))), null, 1 / 60)
    return { r, m }
  }
  const near = energyFor(1, 0.08).r.params.energy, far = energyFor(0.5, 0.08).r.params.energy
  const still = energyFor(1, 0).r.params.energy
  assert.ok(near > 0.3, 'moving: ' + near)
  assert.ok(still < 0.02, 'still: ' + still)
  assert.ok(Math.abs(near - far) < 0.08, 'scale-invariant: ' + near + ' vs ' + far)
  // after the hands stop, energy falls but slowly (release slower than attack)
  const { m } = energyFor(1, 0.08); let r = null
  const e0 = m.step(frameOf(1.51, mpHand(FX.mp_open_right)), null, 1 / 60).params.energy
  for (let i = 0; i < 30; i++) r = m.step(frameOf(1.52 + i / 60, mpHand(FX.mp_open_right)), null, 1 / 60)
  assert.ok(r.params.energy < e0 && r.params.energy > e0 * 0.2)
})

test('audio: the room adds energy with no hands at all, a beat onset pulses', () => {
  const m = HD.createMapper(); let r = null
  for (let i = 0; i < 60; i++) r = m.step(frameOf(i / 60), { level: 0.9, bass: 0.9 }, 1 / 60)
  assert.ok(r.params.energy > 0.3)
  r = m.step(frameOf(1.1), { level: 0.9, bass: 0.9, onset: true, onsetStrength: 1 }, 1 / 60)
  assert.ok(r.params.pulse > 0.9)
  for (let i = 0; i < 60; i++) r = m.step(frameOf(1.2 + i / 60), { level: 0, bass: 0 }, 1 / 60)
  assert.ok(r.params.pulse < 0.01)
})

test('colour: hue stays on the wheel and hand height turns it', () => {
  const hueAt = dy => { const m = HD.createMapper({ audioWeight: 0 }); let r = null; for (let i = 0; i < 5; i++) r = m.step(frameOf(i / 60, mpHand(mpMove(FX.mp_open_right, 0, dy))), null, 1 / 60); return r.params.hue }
  const low = hueAt(0.25), high = hueAt(-0.35)
  for (const h of [low, high]) assert.ok(h >= 0 && h < 360)
  assert.ok(Math.abs(high - low) > 30)
  const rgb = HD.hsl(120, 1, 0.5); assert.deepEqual(rgb.map(v => Math.round(v * 100) / 100), [0, 1, 0])
})

test('synthetic hands: the no-camera dancers pinch on the beat through the same adapter', () => {
  const m = HD.createMapper(); let n = 0
  for (let i = 0; i < 4 * 60; i++) {
    const t = i / 60, beatPos = t * 2, beat = Math.floor(beatPos)       // 120 BPM, 4 s
    const hands = HD.synthLandmarks(t, beatPos - beat, beat).map(d => HD.fromMediaPipe(d.landmarks, d.label, PLANE))
    assert.equal(hands.length, 2)
    n += m.step(frameOf(t, ...hands), null, 1 / 60).bursts.length
  }
  assert.ok(n >= 8 && n <= 14, 'bursts in 8 beats: ' + n)
})

test('cover plane: the picture fills the screen in portrait and landscape', () => {
  const fov = 50 * Math.PI / 180, hh = Math.tan(fov / 2) * 0.6
  const land = HD.coverPlane(16 / 9, 4 / 3, fov, 0.6), port = HD.coverPlane(9 / 19.5, 4 / 3, fov, 0.6)
  assert.ok(land.width >= 2 * hh * 16 / 9 - 1e-9 && land.height >= 2 * hh - 1e-9)
  assert.ok(port.width >= 2 * hh * 9 / 19.5 - 1e-9 && Math.abs(port.height - 2 * hh) < 1e-9)
  assert.ok(Math.abs(land.width / land.height - 4 / 3) < 1e-9 && Math.abs(port.width / port.height - 4 / 3) < 1e-9)
})

test('page: entry files, gallery meta and the one hand-pose interface are wired', () => {
  for (const f of ['index.html', 'handdance.js', 'render.js', 'inputs.js', 'meta.json']) assert.ok(existsSync(new URL(f, DIR)), f)
  const meta = JSON.parse(readFileSync(new URL('meta.json', DIR), 'utf8'))
  for (const k of ['name', 'category', 'origin', 'license', 'sellable', 'try']) assert.ok(meta[k], 'meta.' + k)
  assert.ok(meta.tags.includes('camera') && meta.tags.includes('webxr'))
  const html = readFileSync(new URL('index.html', DIR), 'utf8'), inputs = readFileSync(new URL('inputs.js', DIR), 'utf8')
  for (const s of ['handdance.js', 'render.js', 'inputs.js', '../shared/viz-kit.js']) assert.ok(html.includes('src="' + s + '"'), s)
  assert.ok(inputs.includes("'hand-tracking'") && inputs.includes('HD.fromXRJoints') && inputs.includes('../../vendor/mediapipe/'))
  assert.ok(html.includes('HD.fromMediaPipe'))
  assert.ok(existsSync(new URL('../../vendor/mediapipe/hand_landmarker.glb', DIR)))
})
