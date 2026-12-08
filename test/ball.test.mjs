import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const C = Object.assign({}, ...['effects', 'keymap', 'engine', 'midi', 'kit', 'strip', 'sources', 'hands', 'body', 'ball', 'presets'].map(n => require('../www/core/' + n + '.js')))

// A W×H RGBA frame: dark grey background, a filled ellipse in `rgb`, optional extra blobs.
function frame(W, H, ellipses) {
  const d = new Uint8ClampedArray(W * H * 4)
  for (let i = 0; i < W * H; i++) { d[i * 4] = 30; d[i * 4 + 1] = 32; d[i * 4 + 2] = 36; d[i * 4 + 3] = 255 }
  for (const e of ellipses) {
    const ca = Math.cos(e.angle || 0), sa = Math.sin(e.angle || 0)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const dx = x + .5 - e.cx, dy = y + .5 - e.cy, u = dx * ca + dy * sa, v = -dx * sa + dy * ca
      if ((u / e.a) ** 2 + (v / e.b) ** 2 <= 1) { const o = (y * W + x) * 4; d[o] = e.rgb[0]; d[o + 1] = e.rgb[1]; d[o + 2] = e.rgb[2] }
    }
  }
  return d
}
const ORANGE = [235, 120, 30], BLUE = [40, 80, 220]

test('HSV and hue distance wrap at red', () => {
  const p = C.rgbToHsv(235, 120, 30)
  assert.ok(Math.abs(p.h - 26) < 2 && p.s > .8 && p.v > .9)
  assert.equal(C.hueDist(350, 10), 20); assert.equal(C.hueDist(10, 350), 20); assert.equal(C.hueDist(90, 270), 180)
})

test('findBlob: a round ball, a stretched tilted ball, the largest blob wins, nothing found', () => {
  const W = 160, H = 120, colour = C.colourDefaults()
  const round = C.findBlob(frame(W, H, [{ cx: 80, cy: 60, a: 15, b: 15, rgb: ORANGE }]), W, H, colour)
  assert.ok(round && Math.abs(round.cx - .5) < .02 && Math.abs(round.cy - .5) < .02)
  assert.ok(Math.abs(round.aspect - 1) < .1, 'round aspect ' + round.aspect)
  assert.ok(Math.abs(round.length - 30 / H) < .03, 'length ' + round.length)
  const tilt = Math.PI / 6
  const long = C.findBlob(frame(W, H, [{ cx: 70, cy: 55, a: 36, b: 12, angle: tilt, rgb: ORANGE }]), W, H, colour)
  assert.ok(Math.abs(long.aspect - 3) < .3, 'stretched aspect ' + long.aspect)
  assert.ok(Math.abs(long.angle - tilt) < .05, 'angle ' + long.angle)
  // A small orange speck elsewhere and a big blue blob are ignored.
  const view = new Uint8Array(W * H)
  const busy = C.findBlob(frame(W, H, [{ cx: 120, cy: 30, a: 22, b: 22, rgb: BLUE }, { cx: 20, cy: 100, a: 3, b: 3, rgb: ORANGE }, { cx: 60, cy: 60, a: 14, b: 10, rgb: ORANGE }]), W, H, colour, 12, view)
  assert.ok(Math.abs(busy.cx - 60 / W) < .02)
  assert.ok(view.includes(2) && view.includes(1), 'view marks the blob (2) and the other ball-coloured pixels (1)')
  assert.equal(C.findBlob(frame(W, H, [{ cx: 80, cy: 60, a: 20, b: 20, rgb: BLUE }]), W, H, colour), null)
  assert.equal(C.findBlob(frame(W, H, [{ cx: 80, cy: 60, a: 1.5, b: 1.5, rgb: ORANGE }]), W, H, colour), null, 'too small')
})

test('pickColour reads the ball held in the middle; null on a grey frame', () => {
  const W = 160, H = 120
  const c = C.pickColour(frame(W, H, [{ cx: 80, cy: 60, a: 18, b: 18, rgb: BLUE }]), W, H)
  assert.ok(c && C.hueDist(c.h, C.rgbToHsv(...BLUE).h) < 3 && c.picked)
  assert.ok(C.findBlob(frame(W, H, [{ cx: 50, cy: 60, a: 15, b: 15, rgb: BLUE }]), W, H, c))
  assert.equal(C.pickColour(frame(W, H, []), W, H), null)
})

test('BallTracker: stretch 0..1 from the calibration, tilt, mirror, gates, lost', () => {
  const tr = new C.BallTracker(), calib = C.ballCalibDefaults(), opts = { calib, smoothing: 0 }
  const blob = (aspect, extra = {}) => Object.assign({ cx: .3, cy: .25, length: .2 * aspect, width: .2, aspect, angle: 0, size: .2 }, extra)
  let out = tr.update(blob(1.1), opts, 0)
  assert.equal(out.values['ball.stretch'], 0)
  assert.deepEqual(out.events.map(e => e.source + ':' + e.type), ['ball.in:down'])
  assert.ok(Math.abs(out.values['ball.x'] - .3) < 1e-9 && Math.abs(out.values['ball.y'] - .75) < 1e-9 && Math.abs(out.values['ball.size'] - .5) < 1e-9)
  assert.ok(Math.abs(tr.update(blob(1.775), opts, 16).values['ball.stretch'] - .5) < 1e-6)
  // Pull past two thirds fast → stretchHit down; tilt right end up (negative image angle) → above the middle.
  out = tr.update(blob(2.4, { angle: -Math.PI / 4 }), opts, 32)
  assert.ok(out.events.some(e => e.source === 'ball.stretchHit' && e.type === 'down' && e.velocity > .5))
  assert.ok(Math.abs(out.values['ball.tilt'] - .75) < 1e-6)
  assert.ok(Math.abs(tr.update(blob(2.4, { angle: -Math.PI / 4 }), Object.assign({ mirror: true }, opts), 48).values['ball.tilt'] - .25) < 1e-6, 'mirrored')
  assert.ok(Math.abs(tr.update(blob(2.4), Object.assign({ mirror: true }, opts), 50).values['ball.x'] - .7) < 1e-9)
  // Let go fast → snap fires (down + up) and stretchHit releases; tilt holds while round.
  out = tr.update(blob(1.1), opts, 110)
  const ev = out.events.map(e => e.source + ':' + e.type)
  assert.ok(ev.includes('ball.snap:down') && ev.includes('ball.snap:up') && ev.includes('ball.stretchHit:up'), ev.join(' '))
  assert.equal(out.values['ball.tilt'], .5)
  // With smoothing, a snap to round (where the measured angle is noise) must not swing the tilt.
  const sm = new C.BallTracker(), so = { calib, smoothing: .6 }
  for (let t = 0; t <= 300; t += 33) sm.update(blob(2.4, { angle: -Math.PI / 4 }), so, t)
  const held = sm.update(blob(2.4, { angle: -Math.PI / 4 }), so, 333).values['ball.tilt']
  let worst = 0
  for (let t = 366; t <= 700; t += 33) worst = Math.max(worst, Math.abs(sm.update(blob(1.05, { angle: Math.PI / 3 }), so, t).values['ball.tilt'] - held))
  assert.ok(worst < .02, 'tilt moved ' + worst + ' on the snap')
  // A slow release does not snap.
  const slow = new C.BallTracker(); slow.update(blob(2.4), opts, 0)
  let snapped = false
  for (let t = 50, a = 2.4; a >= 1.1; t += 50, a -= .05) snapped = snapped || slow.update(blob(a), opts, t).events.some(e => e.source === 'ball.snap')
  assert.equal(snapped, false)
  // Out of view: values stay for a blink, then go null with the gates released.
  assert.notEqual(tr.update(null, opts, 200).values['ball.stretch'], null)
  out = tr.update(null, opts, 400)
  assert.equal(out.values['ball.stretch'], null); assert.equal(out.ball, null)
  assert.ok(out.events.some(e => e.source === 'ball.in' && e.type === 'up'))
})

test('ball sources route through the shared mapping list; defaults and normalisation', () => {
  for (const id of ['ball.stretch', 'ball.tilt', 'ball.x', 'ball.y', 'ball.size']) assert.equal(C.controlSource(id).kind, 'value')
  for (const id of ['ball.stretchHit', 'ball.snap', 'ball.in']) assert.equal(C.controlSource(id).kind, 'gate')
  const d = C.ballDefaults()
  assert.deepEqual(d.maps.map(m => m.source + '→' + (m.param || 'pad' + m.pad)), ['ball.stretch→warp', 'ball.tilt→orbit', 'ball.snap→pad1'])
  const r = new C.Router(), acts = r.route(d.maps, { events: [{ source: 'ball.snap', type: 'down', velocity: .9 }], values: { 'ball.stretch': .5, 'ball.tilt': .5 } })
  assert.ok(acts.some(a => a.type === 'mod' && a.map.param === 'warp' && Math.abs(a.value - .5) < 1e-9))
  assert.ok(acts.some(a => a.type === 'trigger' && a.map.pad === 1))
  const n = C.normalizeBall({ facing: 'environment', mask: false, colour: { h: 400, tol: 99 }, calib: { aspectRest: 1.5, aspectFull: 1.5 }, maps: [{ source: 'ball.y', param: 'speed' }, { source: 'body.stomp' }, { source: 'nope' }] })
  assert.equal(n.facing, 'environment'); assert.equal(n.mask, false)
  assert.equal(n.colour.h, 40); assert.equal(n.colour.tol, 60)
  assert.ok(Math.abs(n.calib.aspectFull - 1.65) < 1e-9)
  assert.deepEqual(n.maps.map(m => m.source), ['ball.y'])
  // Saved presets carry the ball config; older saves get the defaults.
  const s = C.normalize({ ball: { colour: { h: 120, picked: true } } })
  assert.equal(s.ball.colour.h, 120); assert.equal(C.normalize({}).ball.maps.length, 3)
})
