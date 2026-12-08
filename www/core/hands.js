(function (root) {
  'use strict'
  // v0.6 camera hands: pure gesture logic over MediaPipe Hand Landmarker output (21 points
  // per hand, x/y normalised to the RAW camera frame, y down). The camera/MediaPipe plumbing
  // lives in input/camera.js + input/hands.js; this file only turns landmarks into the
  // sources of core/sources.js:
  //   handA.pinch / handB.pinch (gate, velocity = how fast thumb and index closed)
  //   handA.present / handB.present (gate, fires when the hand comes in)
  //   handA.y / .x / .open, handB.y / .x / .open, hands.spread (values 0..1)
  // Hand A is the trigger hand, hand B the modulating hand (state.camera.hands decides which
  // real hand is A).
  const S = typeof module !== 'undefined' ? require('./sources.js') : root.VizCore
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
  const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]]
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
  // Pinch = thumb tip ↔ index tip over the palm length (wrist ↔ middle-finger knuckle), so it
  // does not change with the distance to the camera. ≈ .1–.25 pinched, ≈ .8–1.3 open.
  function pinchRatio(lm) { return dist(lm[4], lm[8]) / Math.max(1e-3, dist(lm[0], lm[9])) }
  // mirror = the view is mirrored (front camera), so x matches what the player sees.
  // y is flipped so 1 = top of the frame (hand up = more).
  function handFeatures(lm, mirror = true) {
    const cx = (lm[0].x + lm[5].x + lm[9].x + lm[17].x) / 4, cy = (lm[0].y + lm[5].y + lm[9].y + lm[17].y) / 4
    const pinch = pinchRatio(lm)
    return { x: clamp(mirror ? 1 - cx : cx, 0, 1), y: clamp(1 - cy, 0, 1), pinch, open: clamp((pinch - .15) / .85, 0, 1), palm: dist(lm[0], lm[9]) }
  }
  // Velocity from the closing speed (pinch ratio per second over the last ~150 ms):
  // a lazy close ≈ 1/s → .2, a snap ≈ 7/s and faster → 1.
  function pinchVelocity(speed) { return clamp(.2 + .8 * (speed - .8) / 6.2, .2, 1) }
  // Pinch with hysteresis: closes under `on`, opens over `off`, so a hovering pinch never
  // chatters. update(null) = the hand left: a held pinch releases.
  class PinchGate {
    constructor(on = .3, off = .45) { this.on = on; this.off = off; this.reset() }
    reset() { this.down = false; this.hist = [] }
    update(ratio, tMs) {
      if (!Number.isFinite(ratio)) { const was = this.down; this.reset(); return was ? { type: 'up', lost: true } : null }
      const h = this.hist; h.push([tMs, ratio]); while (h.length > 1 && tMs - h[0][0] > 150) h.shift()
      if (!this.down && ratio < this.on) {
        this.down = true
        let top = h[0]; for (const s of h) if (s[1] > top[1]) top = s
        const dt = Math.max(16, tMs - top[0]) / 1000, speed = Math.max(0, top[1] - ratio) / dt
        return { type: 'down', velocity: pinchVelocity(speed), speed }
      }
      if (this.down && ratio > this.off) { this.down = false; return { type: 'up' } }
      return null
    }
  }
  // One-euro filter (Casiez 2012): smooth when still, follows fast moves with little lag.
  class OneEuro {
    constructor(minCutoff = 1.5, beta = .02, dCutoff = 1) { this.minCutoff = minCutoff; this.beta = beta; this.dCutoff = dCutoff; this.reset() }
    reset() { this.x = null; this.dx = 0; this.t = 0 }
    static alpha(cutoff, dt) { const tau = 1 / (2 * Math.PI * cutoff); return 1 / (1 + tau / dt) }
    filter(v, tMs) {
      if (this.x == null || !Number.isFinite(this.x)) { this.x = v; this.t = tMs; this.dx = 0; return v }
      const dt = Math.max(1e-3, (tMs - this.t) / 1000); this.t = tMs
      const dx = (v - this.x) / dt; this.dx += OneEuro.alpha(this.dCutoff, dt) * (dx - this.dx)
      const cutoff = this.minCutoff + this.beta * Math.abs(this.dx)
      this.x += OneEuro.alpha(cutoff, dt) * (v - this.x)
      return this.x
    }
  }
  // smoothing 0..1 (Settings) → filter cutoff: 0 = barely filtered, 1 = very calm.
  const cutoffFor = smoothing => 8 - clamp(smoothing, 0, 1) * 7.3

  // Hand roles. MediaPipe labels handedness assuming a MIRRORED (selfie) image; we feed it the
  // raw camera frame, so its "Left" is the player's right hand (front camera, or the back camera
  // looking at the player). swap flips it for any other setup. The label is voted over frames
  // and a hand keeps its role while it stays in view, so roles never flicker.
  // mode: 'right' = the right hand triggers (A), 'left' = the left hand does, 'first' = the
  // first hand in view is A and the one that comes in second is B.
  class HandRoles {
    constructor() { this.tracks = []; this.next = 1 }
    reset() { this.tracks = [] }
    update(dets, cfg = {}, tMs = 0) {
      const mode = cfg.hands || 'right', swap = !!cfg.swap, prev = this.tracks, used = new Set(), tracks = []
      for (const d of dets || []) {
        const lm = d.landmarks; if (!lm || lm.length < 21) continue
        const pRight = d.label === (swap ? 'Right' : 'Left') ? (d.score ?? 1) : 1 - (d.score ?? 1)
        let best = null, bestD = .3
        for (const t of prev) { if (used.has(t)) continue; const dd = dist(t.lm[0], lm[0]); if (dd < bestD) { best = t; bestD = dd } }
        if (best) { used.add(best); best.lm = lm; best.right += (pRight - best.right) * .35; best.seen = tMs; tracks.push(best) }
        else tracks.push({ id: this.next++, lm, right: pRight, born: tMs, seen: tMs, role: null })
      }
      this.tracks = tracks
      let A = null, B = null
      if (mode === 'first') {
        const byAge = tracks.slice().sort((a, b) => a.born - b.born || a.id - b.id)
        A = byAge[0] || null; B = byAge[1] || null
      } else {
        const want = mode === 'right'
        const score = t => want ? t.right : 1 - t.right
        // Keep a track's role while its vote still roughly agrees (hysteresis), else re-decide.
        const keep = tracks.find(t => t.role === 'A' && score(t) >= .35)
        A = keep || tracks.filter(t => score(t) >= .5).sort((a, b) => score(b) - score(a))[0] || null
        if (A && tracks.length > 1) B = tracks.find(t => t !== A) || null
        else if (!A) B = tracks.sort((a, b) => score(a) - score(b))[0] || null
        // Two hands both voted the same side: the more confident one is A, the other B.
      }
      for (const t of tracks) t.role = t === A ? 'A' : t === B ? 'B' : null
      return { A, B, tracks }
    }
  }

  // Register the hand sources once (body sources will register beside them).
  for (const r of ['A', 'B']) {
    const who = r === 'A' ? 'Hand A (trigger hand)' : 'Hand B (other hand)'
    S.registerSource({ id: 'hand' + r + '.pinch', name: who + ': pinch', kind: 'gate', group: 'hands', description: 'Thumb and index touch. Velocity = how fast they closed. Holding the pinch holds the effect.' })
    S.registerSource({ id: 'hand' + r + '.present', name: who + ': comes in', kind: 'gate', group: 'hands', description: 'The hand comes into view; it releases when the hand leaves.' })
    S.registerSource({ id: 'hand' + r + '.y', name: who + ': height', kind: 'value', group: 'hands', description: 'Low in the frame = 0, high = 1.' })
    S.registerSource({ id: 'hand' + r + '.x', name: who + ': left ↔ right', kind: 'value', group: 'hands', description: 'Left of the view = 0, right = 1 (as you see it).' })
    S.registerSource({ id: 'hand' + r + '.open', name: who + ': pinch opening', kind: 'value', group: 'hands', description: 'Thumb–index distance: touching = 0, wide open = 1.' })
  }
  S.registerSource({ id: 'hands.spread', name: 'Both hands: distance apart', kind: 'value', group: 'hands', description: 'Hands together = 0, at the edges of the view = 1.' })

  // Per-frame: role tracks → the frame the Router reads. Keeps the pinch gates, presence and
  // filters per role, so a hand that changes role starts clean.
  class HandSources {
    constructor() { this.roles = new HandRoles(); this.gates = { A: new PinchGate(), B: new PinchGate() }; this.present = { A: false, B: false }; this.filters = {}; this.last = { A: null, B: null } }
    reset() { this.roles.reset(); for (const r of ['A', 'B']) { this.gates[r].reset(); this.present[r] = false; this.last[r] = null } this.filters = {} }
    filt(key, v, tMs, smoothing) {
      let f = this.filters[key]; if (!f) f = this.filters[key] = new OneEuro()
      f.minCutoff = cutoffFor(smoothing)
      return f.filter(v, tMs)
    }
    // dets: [{ landmarks, label, score }]. Returns { events, values, hands: { A, B } }.
    update(dets, cfg = {}, tMs = 0) {
      const { A, B } = this.roles.update(dets, cfg, tMs), mirror = cfg.mirror !== false, smoothing = cfg.smoothing ?? .5
      const events = [], values = {}, hands = {}
      for (const [r, t] of [['A', A], ['B', B]]) {
        const id = t ? t.id : null
        if (this.last[r] !== id) {
          // The role moved to another hand (or emptied): release what the old one held.
          const g = this.gates[r].update(null, tMs); if (g) events.push({ source: 'hand' + r + '.pinch', type: 'up' })
          if (this.present[r]) { this.present[r] = false; events.push({ source: 'hand' + r + '.present', type: 'up' }) }
          for (const k of ['y', 'x', 'open']) delete this.filters[r + k]
          this.last[r] = id
        }
        if (!t) { values['hand' + r + '.y'] = values['hand' + r + '.x'] = values['hand' + r + '.open'] = null; hands[r] = null; continue }
        const f = handFeatures(t.lm, mirror)
        if (!this.present[r]) { this.present[r] = true; events.push({ source: 'hand' + r + '.present', type: 'down', velocity: .8 }) }
        const g = this.gates[r].update(f.pinch, tMs)
        if (g) events.push({ source: 'hand' + r + '.pinch', type: g.type, velocity: g.velocity })
        f.y = this.filt(r + 'y', f.y, tMs, smoothing); f.x = this.filt(r + 'x', f.x, tMs, smoothing); f.open = this.filt(r + 'open', f.open, tMs, smoothing)
        values['hand' + r + '.y'] = f.y; values['hand' + r + '.x'] = f.x; values['hand' + r + '.open'] = f.open
        hands[r] = Object.assign(f, { id: t.id, lm: t.lm, pinched: this.gates[r].down, right: t.right })
      }
      values['hands.spread'] = hands.A && hands.B ? clamp(Math.hypot(hands.A.x - hands.B.x, hands.A.y - hands.B.y) / 1.1, 0, 1) : null
      return { events, values, hands }
    }
  }

  const api = { HAND_BONES: BONES, pinchRatio, handFeatures, pinchVelocity, PinchGate, OneEuro, cutoffFor, HandRoles, HandSources }
  if (typeof module !== 'undefined') module.exports = Object.assign({}, S, api)
  if (root) Object.assign(root.VizCore, api)
})(typeof window !== 'undefined' ? window : null)
