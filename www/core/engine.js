(function (root) {
  'use strict'
  const C = typeof module !== 'undefined' ? Object.assign({}, require('./effects.js'), require('./gate.js')) : root.VizCore
  const CLAMP = 2
  // 2026-11-02 limits: per-pad speed up to 12×, decay × down to 0.05, and live mods on top
  // can multiply further. An envelope shorter than a frame would decay to nothing before it is
  // ever drawn, so the effective decay never goes below MIN_DECAY (≈ 2½ frames at 60 fps) and
  // the attack never below MIN_ATTACK; at the extremes a hit is a very short, still-visible blip.
  const MIN_DECAY = .04, MIN_ATTACK = .002, MAX_SPEED = 12
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
  class Engine {
    constructor() {
      this.decayScale = 1
      // 2026-11-09 Bank 8 · Groove: effects marked `tempo` have their decay in seconds at 120 BPM;
      // the app sets tempoScale = 120 / BPM so their ride lasts the same number of beats at any tempo.
      this.tempoScale = 1
      this.time = 0
      this.amounts = Object.create(null)
      this.values = new Float32Array(C.effects.length)
      // v0.2 per-hit settings, from the pad that last fired each effect: gain (intensity),
      // spatial size, colour tint (0 = none) and an oscillation phase that runs at the
      // pad's speed. Two pads on one effect share its envelope; the last hit's settings win.
      this.gains = new Float32Array(C.effects.length).fill(1)
      this.sizes = new Float32Array(C.effects.length).fill(1)
      this.colours = new Float32Array(C.effects.length)
      this.phases = new Float32Array(C.effects.length)
      // v0.6 live modulation (camera hand B): factors on top of the pad's settings, never
      // saved. gains / sizes / colours above are what the renderer reads = base × mod.
      const n = C.effects.length
      this.base = { gain: new Float32Array(n).fill(1), size: new Float32Array(n).fill(1), colour: new Float32Array(n) }
      this.mods = { speed: new Float32Array(n).fill(1), amount: new Float32Array(n).fill(1), size: new Float32Array(n).fill(1), colour: new Float32Array(n).fill(-1) }
      // 2026-11-03 gate mode (core/gate.js): held hits open a linear attack / hold / release gate
      // instead of the one-shot envelope. gv = the gate's value; value = max(envelope, gate).
      this.gate = { on: false, attack: .015, release: .015 }
      this.gateValues = new Float32Array(n)
      this.lastEdge = -1e9
      this.entries = C.effects.map(e => ({ spec: e, energy: 0, env: 0, value: 0, holds: [], speed: 1, hold: e.sustain, phase: 0, gholds: [], gv: 0, gstart: 0, grel: -1, glevel: 0 }))
      this.byId = Object.fromEntries(this.entries.map(e => [e.spec.id, e]))
      this.step(0)
    }
    trigger(id, intensity, t, source = id, hold = true, options = null) {
      const e = this.byId[id]
      if (!e || !Number.isFinite(intensity)) return false
      this.step(t)
      this.configure(e, options)
      intensity = clamp(intensity, 0, 1)
      if (this.gate.on && hold) return this.gatePress(e, intensity, t, source, options?.gateAt)
      e.energy = Math.min(CLAMP, e.energy + intensity * (1 - e.energy / CLAMP))
      if (hold) { const held = e.holds.find(h => h.source === source); if (held) held.intensity = intensity; else e.holds.push({ source, intensity }) }
      return true
    }
    // Gate mode: `at` = when the attack starts (quantize may push it to the next 1/16).
    setGate(g) {
      const on = !!g?.on
      if (!on && this.gate.on) this.closeGates(this.time)
      this.gate = { on, attack: Math.max(0, (Number(g?.attackMs) || 0) / 1000), release: Math.max(0, (Number(g?.releaseMs) || 0) / 1000) }
    }
    gatePress(e, intensity, t, source, at) {
      const held = e.gholds.find(h => h.source === source)
      if (held) held.intensity = intensity; else e.gholds.push({ source, intensity })
      const start = Number.isFinite(at) && at > t ? at : t
      if (e.gholds.length === 1 || e.grel >= 0) { e.gstart = e.gv > 0 ? Math.min(start, t) : start; e.grel = -1 }
      e.glevel = Math.max(...e.gholds.map(h => h.intensity))
      return true
    }
    gateLift(e, t) {
      if (e.gholds.length) { e.glevel = Math.max(...e.gholds.map(h => h.intensity)); return }
      // A quantized press released before its gate opened still shows briefly.
      e.grel = Math.max(t, e.gstart + C.GATE_MIN_OPEN)
    }
    closeGates(t) { for (const e of this.entries) if (e.gholds.length) { e.gholds.length = 0; this.gateLift(e, t) } }
    configure(e, o) {
      const i = e.spec.index, ok = (v, lo, hi, d) => Number.isFinite(v) ? clamp(v, lo, hi) : d
      e.speed = ok(o?.speed, .05, MAX_SPEED, 1); e.hold = ok(o?.sustain, 0, 1, e.spec.sustain)
      this.base.gain[i] = ok(o?.gain, 0, 2, 1); this.base.size[i] = ok(o?.size, .1, 10, 1); this.base.colour[i] = ok(o?.colour, 0, 1, 0)
      this.applyMods(i)
    }
    applyMods(i) {
      const m = this.mods
      this.gains[i] = Math.min(4, this.base.gain[i] * m.amount[i]); this.sizes[i] = clamp(this.base.size[i] * m.size[i], .05, 20)
      this.colours[i] = m.colour[i] >= 0 ? m.colour[i] : this.base.colour[i]
    }
    // key: speed | amount | size (factors, 1 = as dialled) or colour (hue 0..1, -1 = the pad's own).
    setMod(id, key, value) {
      const e = this.byId[id]; if (!e || !this.mods[key] || !Number.isFinite(value)) return false
      const i = e.spec.index
      this.mods[key][i] = key === 'colour' ? (value < 0 ? -1 : clamp(value, 0, 1)) : clamp(value, 0, 10)
      this.applyMods(i); return true
    }
    clearMods(id) {
      const list = id == null ? this.entries : [this.byId[id]].filter(Boolean)
      for (const e of list) { const i = e.spec.index; this.mods.speed[i] = this.mods.amount[i] = this.mods.size[i] = 1; this.mods.colour[i] = -1; this.applyMods(i) }
    }
    release(id, t, source = id) {
      this.step(t); const e = this.byId[id]; if (!e) return
      const i = e.holds.findIndex(h => h.source === source); if (i >= 0) e.holds.splice(i, 1)
      const g = e.gholds.findIndex(h => h.source === source); if (g >= 0) { e.gholds.splice(g, 1); this.gateLift(e, this.time) }
    }
    pressure(id, intensity, source = id) {
      const e = this.byId[id]; if (!e) return
      const h = e.holds.find(h => h.source === source); if (h) h.intensity = clamp(intensity, 0, 1)
      const g = e.gholds.find(h => h.source === source); if (g) { g.intensity = clamp(intensity, 0, 1); e.glevel = Math.max(...e.gholds.map(h => h.intensity)) }
    }
    clearGate(e) { e.gholds.length = 0; e.gv = 0; e.grel = -1; e.glevel = 0; this.gateValues[e.spec.index] = 0 }
    clear(id) { const e = this.byId[id]; if (e) { e.energy = e.env = e.value = 0; e.holds.length = 0; this.clearGate(e); this.values[e.spec.index] = this.amounts[id] = 0 } }
    releaseAll(t) { this.step(t); for (const e of this.entries) e.holds.length = 0; this.closeGates(this.time) }
    reset() { for (const e of this.entries) { e.energy = e.env = e.value = 0; e.holds.length = 0; this.clearGate(e) } this.values.fill(0); for (const e of this.entries) this.amounts[e.spec.id] = 0 }
    step(t) {
      if (!Number.isFinite(t)) t = this.time
      const dt = Math.max(0, t - this.time), t0 = this.time
      this.time = Math.max(t, this.time)
      const ga = this.gate.attack, gr = this.gate.release
      for (let i = 0; i < this.entries.length; i++) {
        const e = this.entries[i], speed = e.speed * this.mods.speed[i], hold = e.hold
        e.phase = (e.phase + dt * speed) % 1000; this.phases[i] = e.phase
        const decay = Math.max(MIN_DECAY, (e.spec.tempo ? e.spec.decay * this.tempoScale : e.spec.decay) * this.decayScale / speed)
        let sustain = 0
        for (let j = 0; j < e.holds.length; j++) sustain = Math.max(sustain, e.holds[j].intensity * hold)
        e.energy = Math.max(sustain, e.energy * Math.exp(-dt / decay))
        const tau = e.energy > e.env ? Math.max(MIN_ATTACK, e.spec.attack / speed) : decay
        e.env += (e.energy - e.env) * (1 - Math.exp(-dt / tau))
        if (e.env < .00001 && e.energy < .00001) e.env = e.energy = 0
        // Gate: open from gstart while held (or until grel), linear ramps, only the time inside
        // each phase counts, so a 15 ms attack is fully out 15 ms after the press.
        if (e.gholds.length || e.grel >= 0 || e.gv > 0) {
          const before = e.gv
          if (e.gholds.length || e.grel >= 0) {
            const open0 = Math.max(t0, e.gstart)
            if (this.time > open0) {
              const closeAt = e.grel >= 0 ? e.grel : Infinity
              if (open0 < closeAt) e.gv = C.gateStep(e.gv, e.glevel, Math.min(this.time, closeAt) - open0, ga, gr)
              if (this.time > closeAt) { e.gv = C.gateStep(e.gv, 0, this.time - Math.max(open0, closeAt), ga, gr); if (!e.gholds.length) { e.grel = -1 } }
            }
          } else e.gv = C.gateStep(e.gv, 0, dt, ga, gr)
          if (e.gv < 1e-5) e.gv = 0
          if (e.gv !== before) this.lastEdge = this.time
          this.gateValues[i] = e.gv
        }
        e.value = Math.max(e.env, e.gv)
        this.amounts[e.spec.id] = e.value
        this.values[e.spec.index] = e.value
      }
      return this.amounts
    }
  }
  class Metronome {
    constructor(bpm = 120) { this.bpm = bpm; this.on = false; this.start = 0; this.beat = 0; this.taps = [] }
    setBpm(bpm, t) { this.bpm = clamp(bpm, 40, 200); if (this.on) { this.start = t; this.beat = 0 } }
    toggle(t, on = !this.on) { this.on = on; this.start = t; this.beat = 0 }
    nextTime() { return this.start + this.beat * 60 / this.bpm }
    // Return the most recent due beat, skip missed beats after a suspended frame.
    poll(t) {
      if (!this.on || t < this.nextTime()) return -1
      const n = Math.floor((t - this.start) * this.bpm / 60 + 1e-9)
      const at = this.start + n * 60 / this.bpm
      this.beat = n + 1
      return at
    }
    tap(t) {
      if (this.taps.length && (t - this.taps[this.taps.length - 1] > 2 || t <= this.taps[this.taps.length - 1])) this.taps.length = 0
      this.taps.push(t)
      if (this.taps.length > 4) this.taps.shift()
      if (this.taps.length === 4) this.setBpm(180 / (this.taps[3] - this.taps[0]), t)
      return this.bpm
    }
  }
  const api = { Engine, Metronome, EFFECT_CLAMP: CLAMP, MIN_DECAY, MIN_ATTACK, MAX_SPEED, clamp }
  if (typeof module !== 'undefined') module.exports = api
  if (root) Object.assign(root.VizCore, api)
})(typeof window !== 'undefined' ? window : null)
