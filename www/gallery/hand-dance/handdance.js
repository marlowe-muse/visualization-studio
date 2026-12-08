/* Hand Dance — pure logic (Eco, 2026-11-16, MIT). Experiment, not a commitment (task-1077).
 *
 * ONE hand-pose interface for both inputs, so the visuals never know where the hands came from:
 *
 *   HandFrame = { t: seconds, source: 'xr' | 'camera' | 'synthetic', hands: [Hand, …≤2] }
 *   Hand      = { side: 'left' | 'right', wrist: [x,y,z], palm: [x,y,z], thumb: [x,y,z], index: [x,y,z],
 *                 tips: [[x,y,z] × 5 (thumb, index, middle, ring, pinky)],
 *                 scale: wrist → middle knuckle length (same units), height: 0 low … 1 high }
 *   Units are metres, y up, the viewer looking down -z. WebXR joints are real metres; the camera
 *   path places the picture on a virtual plane `depth` metres in front of a virtual viewer.
 *
 * Adapters: fromXRJoints (25 WebXR joint matrices) and fromMediaPipe (21 Hand Landmarker points).
 * Mapper:   createMapper().step(frame, audio, dt) → { params, bursts, hands } (no DOM, Node-testable).
 * Synthetic: synthLandmarks(t, phase, beat) → two MediaPipe-shaped hands for no-camera / headless runs. */
(function (root) {
  'use strict'
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
  const len = v => Math.hypot(v[0], v[1], v[2])
  const dist = (a, b) => len(sub(a, b))
  const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]

  // WebXR joint order: wrist, thumb-metacarpal … thumb-tip (1–4), then index, middle, ring, pinky
  // as metacarpal, proximal, intermediate, distal, tip (5–9, 10–14, 15–19, 20–24).
  const XR_TIPS = [4, 9, 14, 19, 24], XR_MIDDLE_KNUCKLE = 11, XR_COUNT = 25
  // MediaPipe: wrist 0, thumb 1–4, index 5–8, middle 9–12, ring 13–16, pinky 17–20.
  const MP_TIPS = [4, 8, 12, 16, 20], MP_MIDDLE_KNUCKLE = 9

  function handFrom(points, tipIdx, knuckle, side, height) {
    const wrist = points[0], k = points[knuckle]
    return {
      side, wrist, palm: mix(wrist, k, 0.55), thumb: points[tipIdx[0]], index: points[tipIdx[1]],
      tips: tipIdx.map(i => points[i]), scale: Math.max(1e-4, dist(wrist, k)), height: clamp(height, 0, 1),
    }
  }

  /* m: Float32Array(25 × 16) column-major joint matrices (frame.fillPoses / getJointPose().transform.matrix).
   * headY: the viewer's head height in the same space (height 0.5 = hand 30 cm below the eyes). */
  function fromXRJoints(m, side, headY) {
    if (!m || m.length < XR_COUNT * 16) return null
    const pts = []
    for (let i = 0; i < XR_COUNT; i++) {
      const x = m[i * 16 + 12], y = m[i * 16 + 13], z = m[i * 16 + 14]
      if (!isFinite(x) || !isFinite(y) || !isFinite(z)) return null
      pts.push([x, y, z])
    }
    const hy = headY == null ? 1.5 : headY
    return handFrom(pts, XR_TIPS, XR_MIDDLE_KNUCKLE, side === 'left' ? 'left' : 'right', (pts[0][1] - (hy - 0.9)) / 1.2)
  }

  /* lm: 21 {x, y, z} normalised to the RAW (unmirrored) camera frame, y down, as the Hand Landmarker
   * returns them. label: MediaPipe's handedness, which assumes a mirrored picture, so on a raw
   * front-camera frame its "Left" is the player's right hand. view: { width, height, depth } of the
   * picture on the virtual plane in metres (cover-fit to the screen, see coverPlane). The picture is
   * mirrored here so the player's right hand moves to the screen's right, like a mirror. */
  function fromMediaPipe(lm, label, view) {
    if (!lm || lm.length < 21) return null
    const W = view && view.width || 0.64, H = view && view.height || 0.48, D = view && view.depth || 0.6
    const pts = lm.map(p => [(0.5 - p.x) * W, (0.5 - p.y) * H, -D - (p.z || 0) * W])
    const side = label === 'Left' ? 'right' : label === 'Right' ? 'left' : (lm[0].x < 0.5 ? 'right' : 'left')
    return handFrom(pts, MP_TIPS, MP_MIDDLE_KNUCKLE, side, 1 - lm[0].y)
  }

  /* The camera picture cover-fitted to a screen of aspect `screenAspect` (w/h), for a vertical field
   * of view `fovY` (radians), on a plane `depth` metres away. videoAspect = camera w/h (4:3 default). */
  function coverPlane(screenAspect, videoAspect, fovY, depth) {
    const hh = Math.tan((fovY || 0.873) / 2) * (depth || 0.6), hw = hh * (screenAspect || 1), va = videoAspect || 4 / 3
    return hw / hh > va ? { width: 2 * hw, height: 2 * hw / va, depth: depth || 0.6 } : { width: 2 * hh * va, height: 2 * hh, depth: depth || 0.6 }
  }

  const DEFAULTS = {
    pinchOn: 0.32,       // thumb–index gap / hand scale below which a pinch closes …
    pinchOff: 0.5,       // … and above which it opens again (hysteresis: no chatter at the edge)
    refire: 0.12,        // s, the shortest time between two bursts from one hand
    closeRef: 6,         // closing speed (hand scales per second) that gives a full-strength burst
    speedRef: 9,         // palm speed (hand scales per second) that counts as full energy
    nearHands: 2,        // palm-to-palm distance (hand scales) that gives the smallest size …
    farHands: 9,         // … and the biggest
    sizeMin: 0.55, sizeMax: 2.2,
    attack: 10, release: 1.6,  // energy follows rises fast and falls slowly (per second)
    audioWeight: 0.45,   // how much the room's loudness adds to energy
  }

  function createMapper(opts) {
    const o = Object.assign({}, DEFAULTS, opts || {})
    const st = { left: null, right: null }, out = { size: 1, hue: 200, energy: 0, pulse: 0, sat: 0.85, distance: 0, twoHands: false }
    let hueDrift = 0, lastT = null
    function sideState(side) { return st[side] || (st[side] = { pinched: false, gap: null, palm: null, speed: 0, lastBurst: -1e9, seen: 0 }) }
    function step(frame, audio, dtIn) {
      const t = frame && frame.t != null ? frame.t : 0
      const dt = clamp(dtIn != null ? dtIn : (lastT == null ? 1 / 60 : t - lastT), 1e-3, 0.1); lastT = t
      const hands = (frame && frame.hands || []).filter(Boolean).slice(0, 2)
      const bursts = [], seenSides = {}
      let motion = 0
      for (const h of hands) {
        const s = sideState(h.side); seenSides[h.side] = true
        const gap = dist(h.thumb, h.index) / h.scale
        // palm speed in hand scales per second: the same for a hand near or far from the camera
        const sp = s.palm ? dist(h.palm, s.palm) / h.scale / dt : 0
        s.speed += (Math.min(sp, o.speedRef * 3) - s.speed) * (1 - Math.exp(-dt * 12))
        const closing = s.gap == null ? 0 : (s.gap - gap) / dt
        if (!s.pinched && gap < o.pinchOn && s.gap != null) {
          s.pinched = true
          if (t - s.lastBurst >= o.refire) {
            s.lastBurst = t
            bursts.push({ side: h.side, pos: mix(h.thumb, h.index, 0.5), strength: clamp(0.3 + 0.7 * closing / o.closeRef, 0.3, 1) })
          }
        } else if (s.pinched && gap > o.pinchOff) s.pinched = false
        s.gap = gap; s.palm = h.palm; s.seen = t
        motion += s.speed / o.speedRef
      }
      for (const side of ['left', 'right']) if (st[side] && !seenSides[side]) { st[side].palm = null; st[side].gap = null; st[side].pinched = false; st[side].speed *= Math.exp(-dt * 4) }
      const lvl = audio ? clamp(audio.level || 0, 0, 1) : 0, bass = audio ? clamp(audio.bass || 0, 0, 1) : 0
      const target = clamp(motion * 0.75 + (lvl * 0.6 + bass * 0.4) * o.audioWeight, 0, 1)
      out.energy += (target - out.energy) * (1 - Math.exp(-dt * (target > out.energy ? o.attack : o.release)))
      out.twoHands = hands.length === 2
      if (out.twoHands) {
        const d = dist(hands[0].palm, hands[1].palm) / ((hands[0].scale + hands[1].scale) / 2)
        out.distance = d
        const k = clamp((d - o.nearHands) / (o.farHands - o.nearHands), 0, 1)
        out.size += (o.sizeMin + (o.sizeMax - o.sizeMin) * k - out.size) * (1 - Math.exp(-dt * 8))
      } else { out.distance = 0; out.size += (1 - out.size) * (1 - Math.exp(-dt * 1.5)) }
      // colour: drifts on its own, faster with energy; hand height and spread push it round the wheel
      hueDrift += dt * (6 + out.energy * 40)
      const hgt = hands.length ? hands.reduce((a, h) => a + h.height, 0) / hands.length : 0.5
      out.hue = ((hueDrift + hgt * 160 + (out.twoHands ? (out.distance - o.nearHands) * 12 : 0)) % 360 + 360) % 360
      out.sat = 0.7 + 0.3 * out.energy
      if (audio && audio.onset) out.pulse = Math.max(out.pulse, clamp(0.5 + (audio.onsetStrength || 0.5) * 0.5, 0, 1))
      out.pulse *= Math.exp(-dt * 5)
      for (const b of bursts) out.pulse = Math.max(out.pulse, b.strength)
      return { params: Object.assign({}, out), bursts, hands }
    }
    return { step, opts: o, state: st }
  }

  /* Two MediaPipe-shaped hands (raw-frame coordinates, y down) for no-camera, headless and embed runs:
   * they wander, the right hand pinches on every beat, the left on every other one, and they swing
   * slowly apart and together so size moves too. Returns [{ landmarks, label }]. */
  function synthLandmarks(t, phase, beat) {
    const out = []
    for (let k = 0; k < 2; k++) {
      const sg = k ? -1 : 1                 // k 0 = player's right hand → raw frame's left half
      const spread = 0.1 + 0.14 * (0.5 + 0.5 * Math.sin(t * 0.6))
      const wx = 0.5 - sg * spread + Math.sin(t * 1.3 + k * 2) * 0.05
      const wy = 0.62 + Math.sin(t * 1.7 + k) * 0.12
      const pinchNow = (k === 0 || (beat || 0) % 2 === 0) ? Math.max(0, Math.sin(clamp(phase || 0, 0, 1) * Math.PI)) : 0
      const th = -Math.PI / 2 + sg * 0.25 + Math.sin(t * 2.1 + k) * 0.3, L = 0.17
      const P = [{ x: wx, y: wy, z: 0 }]
      for (let f = 0; f < 5; f++) {
        const ang = th + (f - 1.8) * 0.33 * -sg * (f === 0 ? 1.5 : 1), fl = L * (f === 0 ? 0.75 : f === 2 ? 1.08 : f === 4 ? 0.8 : 1)
        for (let j = 1; j <= 4; j++) { const r = fl * [0, 0.38, 0.6, 0.8, 0.98][j]; P.push({ x: wx + Math.cos(ang) * r * 0.75, y: wy + Math.sin(ang) * r, z: -0.02 * j }) }
      }
      const mx = (P[4].x + P[8].x) / 2, my = (P[4].y + P[8].y) / 2
      for (const i of [3, 4, 7, 8]) { const w = pinchNow * (i === 4 || i === 8 ? 0.97 : 0.5); P[i] = { x: P[i].x + (mx - P[i].x) * w, y: P[i].y + (my - P[i].y) * w, z: P[i].z } }
      out.push({ landmarks: P, label: k === 0 ? 'Left' : 'Right' })
    }
    return out
  }

  // HSL (h degrees, s and l 0..1) → [r, g, b] 0..1
  function hsl(h, s, l) {
    h = ((h % 360) + 360) % 360 / 360
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q
    const f = t => { t = (t % 1 + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p }
    return [f(h + 1 / 3), f(h), f(h - 1 / 3)]
  }

  const api = { fromXRJoints, fromMediaPipe, coverPlane, createMapper, synthLandmarks, hsl, DEFAULTS, XR_TIPS, MP_TIPS }
  if (typeof module !== 'undefined' && module.exports) module.exports = api
  if (root) root.HandDance = api
})(typeof window !== 'undefined' ? window : null)
