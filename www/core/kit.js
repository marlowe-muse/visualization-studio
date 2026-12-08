(function (root) {
  'use strict'
  // v0.2 drum kit: each of the 16 Mikro pads plays a drum sound AND fires its own effect
  // with its own dialled-in settings. v0.3 (): six Mikro buttons pick the selected
  // pad's parameter, the encoder sets its value (relative, accelerated), Shift + encoder
  // changes the pad's effect, and the strip is an optional alternate value control with soft
  // takeover. Pure logic, shared by the app and the Node tests.
  const C = typeof module !== 'undefined' ? require('./effects.js') : root.VizCore
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
  // CC0 samples copied from Loop Studio (www/sounds/kit/README.md). choke = an open hat
  // stops when its closed hat plays, as on a real kit.
  const sounds = [
    ['kick', 'Kick 808'], ['snare', 'Snare 808'], ['clap', 'Clap 808'], ['rim', 'Rim 808'],
    ['hat', 'Hat 808', 'hh808'], ['openhat', 'Open hat 808', 'hh808'], ['tom', 'Tom 808'], ['perc', 'Perc 808'],
    ['kick-acoustic', 'Kick'], ['snare-acoustic', 'Snare'], ['hat-acoustic', 'Hat', 'hhac'], ['openhat-acoustic', 'Open hat', 'hhac'],
    ['tom-acoustic', 'Tom'], ['clap-acoustic', 'Clap'], ['rim-acoustic', 'Claves'], ['perc-acoustic', 'Cowbell'],
    ['conga', 'Conga'], ['bongo', 'Bongo'], ['shaker', 'Shaker'], ['tambourine', 'Tambourine'],
    ['agogo', 'Agogo'], ['woodblock', 'Woodblock'], ['zap', 'Zap'], ['sub-drop', 'Sub drop']
  ].map(r => ({ id: r[0], name: r[1], file: 'sounds/kit/' + r[0] + '.wav', choke: r[2] || null }))
  const soundIds = sounds.map(s => s.id)
  // Pad index 0 = note 36 = bottom-left on the Mikro.
  const defaultLayout = [
    ['kick', 'pulse'], ['snare', 'shock'], ['clap', 'flash'], ['rim', 'glitch'],
    ['hat', 'jitter'], ['openhat', 'strobe'], ['tom', 'ripple'], ['perc', 'twist'],
    ['kick-acoustic', 'implode'], ['snare-acoustic', 'scatter'], ['hat-acoustic', 'hue'], ['tom-acoustic', 'wobble'],
    ['conga', 'spin'], ['bongo', 'squash'], ['shaker', 'rain'], ['tambourine', 'explode']
  ]
  const PADS = 16, KEYS = Object.keys(C.effectParams)
  const spec = id => C.effects.find(e => e.id === id)
  function padDefaults(sound, effect) {
    const out = { sound, effect, param: 'speed' }
    for (const k of KEYS) out[k] = C.effectParams[k].def(spec(effect))
    return out
  }
  function defaultKit() { return { on: true, volume: .85, selected: 0, pads: defaultLayout.map(r => padDefaults(r[0], r[1])) } }
  // Register every pad parameter in the shared range table, so presets validate them,
  // panel sliders render them and any MIDI knob can MIDI-learn them.
  C.params['kit.volume'] = [0, 1, .01, 'Drum volume']
  for (let i = 0; i < PADS; i++) for (const k of KEYS) { const d = C.effectParams[k]; C.params['kit.pads.' + i + '.' + k] = [d.min, d.max, .01, 'Pad ' + (i + 1) + ' ' + d.name.toLowerCase()] }

  const paramKeys = pad => C.effectParamList(pad.effect)
  // The Mikro buttons that pick a parameter: the 2×4 block left of the pads (Scene … Select),
  // one fixed parameter per button so the same button always means the same thing.
  // CC = 20 + the button index (Maschine Bridge MIDI map).
  const paramButtons = [
    { cc: 51, button: 'Scene', param: 'speed' }, { cc: 52, button: 'Pattern', param: 'amount' },
    { cc: 53, button: 'Events', param: 'size' }, { cc: 54, button: 'Variation', param: 'colour' },
    { cc: 55, button: 'Duplicate', param: 'sustain' }, { cc: 56, button: 'Select', param: 'level' }
  ]
  const buttonForCc = cc => paramButtons.find(b => b.cc === cc) || null
  const buttonForParam = key => paramButtons.find(b => b.param === key) || null
  // Encoder: one detent = 1% of the parameter's travel; turning fast accelerates.
  const ENCODER_STEP = .01
  function encoderAccel(gapMs) {
    if (!(gapMs >= 0)) return 1
    return gapMs < 25 ? 6 : gapMs < 50 ? 3 : gapMs < 90 ? 1.5 : 1
  }
  function toNorm(key, value) {
    const d = C.effectParams[key]; value = clamp(value, d.min, d.max)
    if (d.log && d.mid) return value <= d.mid ? .5 * Math.log(value / d.min) / Math.log(d.mid / d.min) : .5 + .5 * Math.log(value / d.mid) / Math.log(d.max / d.mid)
    return d.log ? Math.log(value / d.min) / Math.log(d.max / d.min) : (value - d.min) / (d.max - d.min)
  }
  function fromNorm(key, norm) {
    const d = C.effectParams[key]; norm = clamp(norm, 0, 1)
    const v = d.log && d.mid ? (norm <= .5 ? d.min * Math.pow(d.mid / d.min, norm * 2) : d.mid * Math.pow(d.max / d.mid, norm * 2 - 1))
      : d.log ? d.min * Math.pow(d.max / d.min, norm) : d.min + norm * (d.max - d.min)
    return Math.round(v * 100) / 100
  }
  function format(key, value) {
    const d = C.effectParams[key]
    if (d.hue) return value <= 0 ? 'Off (palette)' : Math.round(value * 360) + '°'
    return d.unit ? value.toFixed(2) + d.unit : Math.round(value * 100) + '%'
  }
  // Options handed to Engine.trigger: how this pad's hit should behave.
  function triggerOptions(pad) {
    return { speed: pad.speed, gain: pad.amount, size: C.sizedEffects.includes(pad.effect) ? pad.size : 1, colour: pad.colour, sustain: pad.sustain }
  }
  // Soft takeover: after a pad or parameter switch the strip does not jump the value to
  // the finger; it picks up once the finger reaches (within tolerance) or crosses it.
  // lift() forgets the last finger position so a new touch elsewhere cannot fake a crossing.
  class Pickup {
    constructor(tolerance = .03) { this.tolerance = tolerance; this.reset() }
    reset() { this.picked = false; this.prev = null }
    lift() { this.prev = null }
    feed(finger, current) {
      if (!this.picked) {
        if (Math.abs(finger - current) <= this.tolerance) this.picked = true
        else if (this.prev != null && (this.prev - current) * (finger - current) <= 0) this.picked = true
      }
      this.prev = finger
      return this.picked
    }
  }
  // The selection / dialling state machine behind the Mikro gestures.
  class KitControl {
    constructor(getState) { this.getState = getState; this.pickup = new Pickup(); this.finger = null; this.lastTurn = -Infinity }
    get kit() { return this.getState().kit }
    pad(i = this.kit.selected) { return this.kit.pads[i] }
    param(pad = this.pad()) { return paramKeys(pad).includes(pad.param) ? pad.param : 'speed' }
    select(i) {
      if (!Number.isInteger(i) || i < 0 || i >= PADS) return null
      if (this.kit.selected !== i) { this.kit.selected = i; this.pickup.reset(); this.finger = null }
      return this.describe('select')
    }
    step(delta) {
      const pad = this.pad(), keys = paramKeys(pad), n = keys.length, at = keys.indexOf(this.param(pad))
      if (!delta) return this.describe('param')
      pad.param = keys[(((at + Math.sign(delta)) % n) + n) % n]
      this.pickup.reset(); this.finger = null
      return this.describe('param')
    }
    changeEffect(delta) {
      const pad = this.pad(), ids = C.effectIds, n = ids.length, at = Math.max(0, ids.indexOf(pad.effect))
      if (!delta) return this.describe('effect')
      pad.effect = ids[(((at + Math.sign(delta)) % n) + n) % n]
      if (!paramKeys(pad).includes(pad.param)) pad.param = 'speed'
      this.pickup.reset(); this.finger = null
      return this.describe('effect')
    }
    // A parameter button: select that parameter of the selected pad. Size on an effect
    // without a spatial scale is refused (missing: true) and the selection stays.
    pick(key) {
      const pad = this.pad()
      if (!C.effectParams[key]) return null
      if (!paramKeys(pad).includes(key)) return Object.assign(this.describe('param'), { missing: key, missingLabel: C.effectParams[key].name })
      if (pad.param !== key) { pad.param = key; this.pickup.reset(); this.finger = null }
      return this.describe('param')
    }
    // Encoder turn: delta detents (the bridge may sum several into one message), nowMs for
    // acceleration. Moves the selected parameter in strip-normalised space, so log params
    // (Speed, Size) feel even. No soft takeover: the encoder is relative.
    turn(delta, nowMs = 0) {
      const pad = this.pad(), key = this.param(pad)
      if (!delta) return this.describe('value')
      const accel = encoderAccel(nowMs - this.lastTurn); this.lastTurn = nowMs
      const before = pad[key], norm = clamp(toNorm(key, before) + delta * ENCODER_STEP * accel, 0, 1)
      let v = fromNorm(key, norm)
      // Rounding to 0.01 can swallow a slow detent on a log scale: always move at least one step.
      if (v === before && norm > 0 && norm < 1) v = Math.round(clamp(before + Math.sign(delta) * .01, C.effectParams[key].min, C.effectParams[key].max) * 100) / 100
      pad[key] = v; this.pickup.reset()
      return Object.assign(this.describe('value'), { changed: v !== before, accel })
    }
    // finger 0..1 along the strip (left → right). Returns the overlay description.
    strip(finger) {
      const pad = this.pad(), key = this.param(pad), current = toNorm(key, pad[key])
      this.finger = clamp(finger, 0, 1)
      const picked = this.pickup.feed(this.finger, current)
      let changed = false
      if (picked) { const v = fromNorm(key, this.finger); changed = v !== pad[key]; pad[key] = v }
      return Object.assign(this.describe('strip'), { changed })
    }
    lift() { this.pickup.lift(); this.finger = null }
    resetParam() {
      const pad = this.pad(), key = this.param(pad)
      pad[key] = C.effectParams[key].def(spec(pad.effect)); this.pickup.reset(); this.finger = null
      return this.describe('param')
    }
    setParam(key, value) {
      const pad = this.pad(), d = C.effectParams[key]
      if (!d || !Number.isFinite(value)) return null
      pad[key] = Math.round(clamp(value, d.min, d.max) * 100) / 100
      if (key === this.param(pad)) this.pickup.reset()
      return this.describe('param')
    }
    describe(kind) {
      const i = this.kit.selected, pad = this.pad(i), key = this.param(pad), s = spec(pad.effect)
      const sound = sounds.find(x => x.id === pad.sound)
      return {
        kind, pad: i, title: 'Pad ' + String(i + 1).padStart(2, '0') + ' · ' + (sound ? sound.name : pad.sound), effect: s.name,
        param: key, label: C.effectParams[key].name, value: pad[key], text: format(key, pad[key]), norm: toNorm(key, pad[key]),
        finger: this.finger, picked: this.pickup.picked, keys: paramKeys(pad),
        button: buttonForParam(key)?.button || null
      }
    }
  }
  const api = { sounds, soundIds, defaultKit, padDefaults, KIT_PADS: PADS, padParamKeys: paramKeys, paramToNorm: toNorm, paramFromNorm: fromNorm, formatParam: format, triggerOptions, Pickup, KitControl, paramButtons, buttonForCc, buttonForParam, encoderAccel, ENCODER_STEP }
  if (typeof module !== 'undefined') module.exports = api
  if (root) Object.assign(root.VizCore, api)
})(typeof window !== 'undefined' ? window : null)
