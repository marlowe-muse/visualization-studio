(function (root) {
  'use strict'
  // 2026-11-03 Gate mode.  In gate mode every held key or pad is a synth key with a
  // linear attack–sustain–release envelope: fully out attackMs after the press (or on the next
  // 1/16 when quantize is on), held while the key is down, back in releaseMs after the release.
  // No decay, speed or morph smoothing on this path. Trigger mode (the old one-shot envelope)
  // stays for everything that is not held (metronome, tempo sync, ▶ Test).
  const GATE = { attackMs: [0, 200], releaseMs: [0, 500] }
  const GATE_DEFAULTS = { on: false, attackMs: 15, releaseMs: 15, quantize: false }
  // A gate that was quantized ahead and released before it opened still shows for this long.
  const GATE_MIN_OPEN = .03
  // How long after a gate edge the particles keep being snapped to their resting place (s), and
  // the time constant of that snap (s): ~88 % of the way per 60 fps frame.
  const SNAP_TAIL = .07, SNAP_TAU = .008
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
  function normalizeGate(src) {
    const g = Object.assign({}, GATE_DEFAULTS)
    if (src && typeof src === 'object') {
      if (typeof src.on === 'boolean') g.on = src.on
      if (typeof src.quantize === 'boolean') g.quantize = src.quantize
      for (const k of ['attackMs', 'releaseMs']) if (Number.isFinite(src[k])) g[k] = Math.round(clamp(src[k], GATE[k][0], GATE[k][1]))
    }
    return g
  }
  // One linear ramp step: value moves toward target at 1/attack per second going up and
  // 1/release per second going down (a 0 ms ramp jumps). `dt` is the time the ramp ran for.
  function gateStep(value, target, dt, attack, release) {
    if (!(dt > 0)) return value
    if (target > value) return attack > 0 ? Math.min(target, value + dt / attack) : target
    if (target < value) return release > 0 ? Math.max(target, value - dt / release) : target
    return value
  }
  // Quantize: the press snaps to the NEAREST 1/div of a beat. Just after a grid line it fires
  // now (never late); just before one it waits for it. Returns the delay in seconds.
  function quantizeDelay(beatPos, bpm, div = 4) {
    if (!(bpm > 0) || !Number.isFinite(beatPos)) return 0
    const x = beatPos * div, ahead = Math.round(x) - x
    return ahead > 1e-9 ? ahead * 60 / bpm / div : 0
  }
  // Per-frame particle snap (0..1) while a gate edge is fresh, so a reshaping effect (spikes,
  // flow, swarm) lands at once instead of riding the ~0.3 s particle spring.
  function snapAmount(dt, sinceEdge, on = true) {
    if (!on || !(sinceEdge >= 0) || sinceEdge > SNAP_TAIL || !(dt > 0)) return 0
    return 1 - Math.exp(-dt / SNAP_TAU)
  }
  // Rolling input → visual latency samples (ms) for the diagnostics and the smoke tool.
  class LatencyLog {
    constructor(size = 64) { this.size = size; this.pending = new Map(); this.samples = [] }
    press(id, ts, level) { this.pending.set(id, { ts, level, kind: 'press' }) }
    lift(id, ts) { this.pending.set(id, { ts, level: 0, kind: 'release' }) }
    // value = the effect's envelope this frame; frameTs = the frame's rAF time; doneTs = after the
    // frame was submitted. Records once the press is fully out / the release fully back in.
    frame(id, value, frameTs, doneTs) {
      const p = this.pending.get(id); if (!p) return null
      const ok = p.kind === 'press' ? value >= p.level * .99 - 1e-6 : value <= .001
      if (!ok) return null
      this.pending.delete(id)
      const s = { id, kind: p.kind, frameMs: Math.max(0, frameTs - p.ts), submitMs: Math.max(0, doneTs - p.ts) }
      this.samples.push(s); if (this.samples.length > this.size) this.samples.shift()
      return s
    }
    stats() {
      const out = {}
      for (const kind of ['press', 'release']) {
        const a = this.samples.filter(s => s.kind === kind).map(s => s.submitMs).sort((x, y) => x - y)
        if (a.length) out[kind] = { n: a.length, median: a[a.length >> 1], max: a[a.length - 1] }
      }
      return out
    }
  }
  const api = { GATE, GATE_DEFAULTS, GATE_MIN_OPEN, SNAP_TAIL, SNAP_TAU, normalizeGate, gateStep, quantizeDelay, snapAmount, LatencyLog }
  if (typeof module !== 'undefined') module.exports = api
  if (root) Object.assign(root.VizCore = root.VizCore || {}, api)
})(typeof window !== 'undefined' ? window : null)
