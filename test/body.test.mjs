import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const C = Object.assign({}, ...['effects', 'keymap', 'engine', 'midi', 'kit', 'strip', 'sources', 'hands', 'body', 'presets'].map(n => require('../www/core/' + n + '.js')))

// A synthetic MediaPipe pose (33 landmarks, raw 4:3 frame, y down). Body units are torso
// lengths with the origin at the hip midpoint, y up; bx > 0 = the dancer's LEFT (the image's
// right, since he faces the camera). The floor stays put in the image unless he jumps.
//   T torso length (fraction of the frame height) · cx where he stands · crouch 0..1 · jump
//   (torso lengths up) · sway (hips to his right, torso lengths) · wristL / wristR [bx, by] ·
//   kneeL / kneeR lift 0..1 · footL / footR lift (torso lengths) · hide [indices]
function pose(o = {}) {
  const T = o.T ?? .2, A = 4 / 3, cx = o.cx ?? .5, floor = o.floor ?? .92, jump = o.jump ?? 0, ux = -(o.sway ?? 0)
  const leg = 1.75 * (1 - .45 * (o.crouch ?? 0)), hipY = floor - leg * T - jump * T
  const P = (bx, by) => ({ x: cx + bx * T / A, y: hipY - by * T, z: 0, visibility: 1 })
  const lm = Array.from({ length: 33 }, () => P(ux, 1.3))
  const sL = [ux + .2, 1], sR = [ux - .2, 1], wL = o.wristL || [ux + .28, 0], wR = o.wristR || [ux - .28, 0]
  lm[0] = P(ux, 1.35); lm[11] = P(...sL); lm[12] = P(...sR); lm[23] = P(ux + .12, 0); lm[24] = P(ux - .12, 0)
  lm[15] = P(...wL); lm[16] = P(...wR); lm[13] = P((sL[0] + wL[0]) / 2, (sL[1] + wL[1]) / 2); lm[14] = P((sR[0] + wR[0]) / 2, (sR[1] + wR[1]) / 2)
  const knee = k => -leg * .514 * (1 - k)
  lm[25] = P(.12, knee(o.kneeL ?? 0)); lm[26] = P(-.12, knee(o.kneeR ?? 0))
  const aL = -leg + (o.footL ?? 0), aR = -leg + (o.footR ?? 0)
  lm[27] = P(.12, aL); lm[28] = P(-.12, aR); lm[29] = P(.1, aL - .03); lm[30] = P(-.1, aR - .03); lm[31] = P(.2, aL - .05); lm[32] = P(-.2, aR - .05)
  for (const i of o.hide || []) lm[i] = Object.assign({}, lm[i], { visibility: .1 })
  return lm
}
const near = (a, b, eps = .02) => Math.abs(a - b) < eps
// Run a sequence of frames (33 ms apart) through a tracker; returns all events and the last output.
function run(tr, frames, t0 = 0, opts = {}) {
  const events = []; let out = null, t = t0
  for (const f of frames) { out = tr.update(f, Object.assign({ aspect: 4 / 3, smoothing: 0 }, opts), t); events.push(...out.events.map(e => Object.assign({ t }, e))); t += 33 }
  return { events, out, t }
}
const hold = (o, ms) => Array.from({ length: Math.ceil(ms / 33) }, () => pose(o))
// Linear move between two option sets over ms (numbers and [x, y] pairs interpolate).
function move(a, b, ms) {
  const n = Math.max(1, Math.round(ms / 33)), lerp = (x, y, k) => Array.isArray(x) ? x.map((v, i) => v + (y[i] - v) * k) : x + (y - x) * k
  return Array.from({ length: n }, (_, i) => { const k = (i + 1) / n, o = {}; for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) { const x = a[key] ?? b[key], y = b[key] ?? a[key]; o[key] = typeof x === 'number' || Array.isArray(x) ? lerp(x, y, k) : y } return pose(o) })
}
const downs = (ev, src) => ev.filter(e => e.source === src && e.type === 'down')

test('features: torso-normalised (same at 2 m and 4 m), arms down ≈ −1, legs ≈ 1.75, x as the dancer sees the room', () => {
  const near1 = C.poseFeatures(pose({ T: .25 })), far = C.poseFeatures(pose({ T: .1 }))
  for (const f of [near1, far]) {
    assert.ok(near(f.wristY[0], -1) && near(f.wristY[1], -1)); assert.ok(near(f.knee[0], -.9, .03)); assert.ok(near(f.leg, 1.75)); assert.ok(near(f.sway, 0)); assert.ok(f.full)
  }
  assert.ok(near(near1.spread, far.spread))
  assert.ok(C.poseFeatures(pose({ cx: .2 })).x > .7, 'standing on the image\'s left = the dancer\'s right')
  assert.ok(C.poseFeatures(pose({ sway: .2 })).sway > .15, 'hips to his right = positive sway')
  assert.equal(C.poseFeatures(pose({ hide: [11] })), null, 'no shoulders, no body')
  assert.equal(C.poseFeatures(pose({ hide: [27, 28] })).full, false)
})
test('values: default calibration maps arms down → 0 and arms up / out → 1; crouch and knees', () => {
  const v = o => C.bodyValues(C.poseFeatures(pose(o)), C.calibDefaults())
  const rest = v({})
  assert.ok(near(rest['body.wristL.y'], 0, .01)); assert.equal(rest['body.arms.spread'], 0); assert.ok(near(rest['body.crouch'], 0, .01)); assert.ok(near(rest['body.sway'], .5))
  const up = v({ wristL: [.2, 2.3], wristR: [-.2, 2.3] })
  assert.ok(near(up['body.wristL.y'], 1) && near(up['body.wristR.y'], 1))
  const wide = v({ wristL: [1.7, 1], wristR: [-1.7, 1] })
  assert.equal(wide['body.arms.spread'], 1); assert.ok(wide['body.wristR.reach'] > .8)
  assert.ok(v({ crouch: .8 })['body.crouch'] > .6); assert.ok(near(v({ kneeR: 1 })['body.kneeR.lift'], 1, .05)); assert.ok(near(v({ kneeR: 1 })['body.kneeL.lift'], 0, .01))
})
test('calibration: stand arms down, then reach up and wide → his own rest and top; waits for the whole body', () => {
  const cal = new C.BodyCalibrator(), short = { wristL: [.3, .15], wristR: [-.3, .15] }
  let st = cal.start(0), t = 0
  const feed = (o, ms) => { for (const f of hold(o, ms)) { const ft = C.poseFeatures(f); if (ft) ft.speed = .05; st = cal.feed(ft, t); t += 33 } }
  feed({ hide: [27, 28] }, 4000)
  assert.equal(st.phase, 'rest-wait', 'feet out of view: the countdown waits'); assert.match(st.text, /Step back/)
  feed(short, 3100); assert.equal(st.phase, 'rest')
  feed(short, 1300); assert.equal(st.phase, 'reach-wait')
  feed(short, 2100); feed({ wristL: [1.2, 2], wristR: [-1.2, 2] }, 1600)
  assert.ok(st.done, JSON.stringify(st))
  const c = st.result
  assert.ok(near(c.wristRest[0], -.85, .03), 'rest ' + c.wristRest[0]); assert.ok(near(c.wristTop[1], 1, .03), 'top ' + c.wristTop[1])
  assert.ok(c.spreadTop > 2 && c.energyFloor >= .05)
  // Values now fit HIS reach: his "up" is 1 even though it is lower than the default top.
  const v = C.bodyValues(C.poseFeatures(pose({ wristL: [1.2, 2], wristR: [-1.2, 2] })), c)
  assert.ok(v['body.wristL.y'] > .95)
  // A reach step that never reached keeps the default span instead of a zero-width one.
  const lazy = new C.BodyCalibrator(); let s2 = lazy.start(0), t2 = 0
  for (const f of hold({}, 8000)) { const ft = C.poseFeatures(f); ft.speed = 0; s2 = lazy.feed(ft, t2); t2 += 33 }
  assert.ok(s2.done); assert.ok(s2.result.wristTop[0] - s2.result.wristRest[0] > 2)
  assert.deepEqual(C.normalizeCalib({ wristRest: [0, 0], wristTop: [0, 0] }).wristTop, [2.3, 2.3])
})
test('stomp: a quick foot lift fires footR.up, landing hard fires one stomp; no jump', () => {
  const tr = new C.BodyTracker()
  const { events } = run(tr, [...hold({}, 400), ...move({ footR: 0 }, { footR: .35 }, 100), ...hold({ footR: .35 }, 100), ...move({ footR: .35 }, { footR: 0 }, 66), ...hold({}, 300)])
  assert.equal(downs(events, 'body.footR.up').length, 1); assert.ok(events.some(e => e.source === 'body.footR.up' && e.type === 'up'))
  const st = downs(events, 'body.stomp'); assert.equal(st.length, 1); assert.ok(st[0].velocity > .4, 'hard landing: ' + st[0].velocity)
  assert.ok(events.some(e => e.source === 'body.stomp' && e.type === 'up'), 'a one-shot: down and up together')
  assert.equal(downs(events, 'body.jump').length, 0); assert.equal(downs(events, 'body.footL.up').length, 0)
})
test('slow moves do not fire: a slow foot raise and a slow lowering only move the values', () => {
  const tr = new C.BodyTracker()
  const { events, out } = run(tr, [...hold({}, 400), ...move({ footR: 0 }, { footR: .35 }, 1200)])
  assert.equal(downs(events, 'body.footR.up').length, 0); assert.ok(out.values['body.footR.lift'] > .5)
  const { events: e2 } = run(tr, [...move({ footR: .35 }, { footR: 0 }, 1200), ...hold({}, 200)], 2000)
  assert.equal(downs(e2, 'body.stomp').length, 0)
})
test('clap: wrists together fast from apart fires once; a slow clap does not', () => {
  const apart = { wristL: [1, .9], wristR: [-1, .9] }, together = { wristL: [.04, .9], wristR: [-.04, .9] }
  const tr = new C.BodyTracker()
  const { events } = run(tr, [...hold(apart, 300), ...move(apart, together, 100), ...hold(together, 500)])
  const c = downs(events, 'body.clap'); assert.equal(c.length, 1); assert.ok(c[0].velocity > .5)
  const slow = new C.BodyTracker()
  assert.equal(downs(run(slow, [...hold(apart, 300), ...move(apart, together, 1500)]).events, 'body.clap').length, 0)
})
test('thrust: the right arm thrown out fast fires thrustR; it re-arms only after the arm comes back', () => {
  const out = { wristR: [-1.55, 1] }, tr = new C.BodyTracker()
  let r = run(tr, [...hold({}, 300), ...move({ wristR: [-.28, 0] }, out, 100), ...hold(out, 400)])
  assert.equal(downs(r.events, 'body.thrustR').length, 1); assert.equal(downs(r.events, 'body.thrustL').length, 0)
  r = run(tr, [...move(out, { wristR: [-1.2, 1.2] }, 66), ...move({ wristR: [-1.2, 1.2] }, out, 66)], r.t)
  assert.equal(downs(r.events, 'body.thrustR').length, 0, 'still out: no second thrust')
  r = run(tr, [...move(out, { wristR: [-.28, 0] }, 300), ...move({ wristR: [-.28, 0] }, out, 100)], r.t)
  assert.equal(downs(r.events, 'body.thrustR').length, 1, 'back in, out again: fires')
})
test('jump: both feet leave the floor → one jump, not two foot lifts', () => {
  const tr = new C.BodyTracker()
  const { events } = run(tr, [...hold({}, 400), ...move({ jump: 0 }, { jump: .4 }, 130), ...move({ jump: .4 }, { jump: 0 }, 130), ...hold({}, 300)])
  assert.equal(downs(events, 'body.jump').length, 1)
  assert.equal(downs(events, 'body.footL.up').length + downs(events, 'body.footR.up').length, 0)
})
test('crouch, sway, energy and losing the body', () => {
  const tr = new C.BodyTracker()
  let r = run(tr, hold({}, 600)); assert.ok(r.out.values['body.energy'] < .05, 'still: ' + r.out.values['body.energy']); assert.ok(r.out.values['body.crouch'] < .05)
  r = run(tr, move({ crouch: 0 }, { crouch: .8 }, 600), r.t); assert.ok(r.out.values['body.crouch'] > .55, 'crouch ' + r.out.values['body.crouch'])
  assert.equal(downs(r.events, 'body.jump').length + downs(r.events, 'body.stomp').length, 0, 'a crouch is not a jump or a stomp')
  r = run(tr, move({ sway: 0 }, { sway: .25 }, 300), r.t); assert.ok(r.out.values['body.sway'] > .8)
  const flail = []; for (let i = 0; i < 20; i++) flail.push(pose(i % 2 ? { wristL: [1.2, 1.5], wristR: [-1.2, 1.5] } : {}))
  r = run(tr, flail, r.t); assert.ok(r.out.values['body.energy'] > .3, 'moving hard: ' + r.out.values['body.energy'])
  const lost = new C.BodyTracker(); r = run(lost, [...hold({}, 400), ...move({ footL: 0 }, { footL: .4 }, 100)])
  assert.equal(downs(r.events, 'body.footL.up').length, 1)
  const gone = lost.update(null, {}, r.t)
  assert.ok(gone.events.some(e => e.source === 'body.footL.up' && e.type === 'up')); assert.ok(gone.events.some(e => e.source === 'body.present' && e.type === 'up'))
  assert.ok(Object.values(gone.values).every(v => v == null))
})
test('router: the default body preset — stomp fires pad 01, right wrist height = speed, arm spread = warp', () => {
  const maps = C.bodyDefaultMaps().map(C.normalizeMap)
  assert.ok(maps.every(Boolean)); assert.equal(maps.length, 11); assert.ok(maps.length <= C.MAX_BODY_MAPS)
  const r = new C.Router(), tr = new C.BodyTracker()
  const frames = [...hold({}, 400), ...move({ footR: 0 }, { footR: .35 }, 100), ...move({ footR: .35 }, { footR: 0 }, 66)]
  const acts = []; let t = 0; for (const f of frames) { acts.push(...r.route(maps, tr.update(f, { aspect: 4 / 3, smoothing: 0 }, t))); t += 33 }
  const trig = acts.filter(a => a.type === 'trigger'); assert.equal(trig.length, 1); assert.equal(trig[0].map.source, 'body.stomp'); assert.equal(trig[0].map.pad, 0)
  assert.ok(acts.some(a => a.type === 'release' && a.map?.source === 'body.stomp' || a.type === 'release'))
  // Raising the right arm fast is also a right-arm thrust (pad 02): the sounding effect changes.
  let mods = [], fired = []
  for (let i = 0; i < 8; i++) { const a = r.route(maps, tr.update(pose({ wristR: [-.2, 2.3], wristL: [1.7, 1] }), { aspect: 4 / 3, smoothing: 0 }, t += 33)); mods = a.filter(x => x.type === 'mod'); fired.push(...a.filter(x => x.type === 'trigger').map(x => x.map.source)) }
  assert.ok(fired.includes('body.thrustR'))
  const speed = mods.find(a => a.map.source === 'body.wristR.y'); assert.ok(speed.value > .9); assert.ok(C.modValue('speed', speed.value, speed.map.depth) > 2)
  const warp = mods.find(a => a.map.param === 'warp'); assert.ok(warp.value > .3)
})
test('global gestures: values, labels and what they do to the renderer\'s strip block', () => {
  assert.ok(C.isGlobalMod('warp') && !C.isGlobalMod('speed'))
  assert.equal(C.modNeutral('orbit'), .5); assert.equal(C.modNeutral('warp'), 0); assert.equal(C.modValue('warp', 1, .5), .5); assert.equal(C.modValue('orbit', 1, .5), .75)
  assert.equal(C.formatMod('orbit', .75), '+45°'); assert.equal(C.formatMod('time', .3), '30%')
  const out = C.stripNeutral()
  C.performApply(out, 'warp', .5); C.performApply(out, 'orbit', 1); C.performApply(out, 'zoom', .4); C.performApply(out, 'morph', .7, { morphTarget: -1 }, 2)
  assert.equal(out.warp, .5); assert.ok(near(out.yaw, Math.PI / 2, 1e-9)); assert.equal(out.zoom, .4); assert.equal(out.bend, .7); assert.equal(out.bendShape, 3)
  assert.equal(C.performApply(C.stripNeutral(), 'time', 1).timeScale, 0)
  assert.equal(C.performApply(C.stripNeutral(), 'orbit', .5).yaw, 0, 'centred = no turn')
  // A hand mapping may now drive a global gesture too.
  assert.equal(C.normalizeMap({ source: 'handB.y', action: 'mod', param: 'warp' }).param, 'warp')
})
test('presets: body config round-trips, older saves get the defaults, hand sources are refused in the body list', () => {
  const s = C.defaults(true)
  assert.equal(s.body.facing, 'environment'); assert.equal(s.body.maps.length, 11)
  s.body.maps = [{ source: 'body.clap', action: 'trigger', pad: 4 }, { source: 'handA.pinch', action: 'trigger', pad: 1 }, { source: 'nope' }]
  s.body.calib.wristRest = [-.8, -.9]; s.body.calib.at = '2026-11-01T12:00'; s.body.smoothing = .2
  const back = C.parsePreset(C.serialize(s), true)
  assert.equal(back.body.maps.length, 1); assert.equal(back.body.maps[0].pad, 4); assert.deepEqual(back.body.calib.wristRest, [-.8, -.9]); assert.equal(back.body.smoothing, .2)
  assert.equal(C.normalize({ schema: 4, shape: 1 }, true).body.maps.length, 11, 'a v0.6 save gets the default body preset')
  assert.equal(C.newMap('body.sway').lo, 0); assert.equal(C.newMap('body.sway').hi, 1)
})
