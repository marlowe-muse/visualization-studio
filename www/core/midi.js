(function (root) {
  'use strict'
  const C = typeof module !== 'undefined' ? require('./effects.js') : root.VizCore
  const curves = { linear: v => v, soft: v => Math.sqrt(v), hard: v => v * v }
  function parseMidi(data, curve = 'linear') {
    if (!data || data.length < 2) return null
    const status = data[0], a = data[1], b = data[2], type = status & 240
    if (!Number.isInteger(status) || status < 128 || status > 255 || !Number.isInteger(a) || a < 0 || a > 127 || !Number.isInteger(b) || b < 0 || b > 127) return null
    if ([128, 144, 160, 176].includes(type) && data.length < 3) return null
    const channel = (status & 15) + 1
    if (type === 144 || type === 128) return { type: type === 128 || b === 0 ? 'off' : 'on', channel, note: a, intensity: (curves[curve] || curves.linear)(b / 127) }
    if (type === 176) return { type: 'cc', channel, cc: a, value: b }
    if (type === 160) return { type: 'pressure', channel, note: a, intensity: (curves[curve] || curves.linear)(b / 127) }
    return null
  }
  // A USB-serial controller (the ESP32 drum glove) prints one MIDI message per line as hex,
  // "MIDI 99 24 5a"; every other line is a log line. Returns the bytes, or null.
  function parseSerialLine(line) {
    const m = /^MIDI((?: [0-9a-f]{2}){2,3})\s*$/i.exec(String(line))
    return m ? m[1].trim().split(' ').map(h => parseInt(h, 16)) : null
  }
  // Two's complement, as the Maschine Bridge sends CC 14: 1…63 = +n, 127…65 = −1…−63.
  const relativeDelta = value => value >= 1 && value <= 63 ? value : value >= 65 && value <= 127 ? value - 128 : 0
  function ccValue(binding, value, current, range) {
    return binding.relative ? Math.max(range[0], Math.min(range[1], current + relativeDelta(value) * (range[1] - range[0]) / 127)) : range[0] + value / 127 * (range[1] - range[0])
  }
  function noteEffect(note, midi, pads) {
    const learned = midi.notes[note]
    if (learned) return learned
    const i = note - midi.baseNote
    return i >= 0 && i < 16 ? pads[i] : C.effectIds[note % C.effectIds.length]
  }
  function presetAction(cc, value, enabled = true) {
    if (!enabled || value !== 127) return null
    return ({ 42: 'metronome', 40: 'tap', 28: 'previous', 29: 'next', 44: 'reset' })[cc] || null
  }
  class MidiLearn {
    constructor() { this.target = null }
    arm(kind, id) { this.target = { kind, id } }
    cancel() { this.target = null }
    consume(message, bindings) {
      const t = this.target
      if (!t || !message) return null
      if (t.kind === 'param' && message.type === 'cc') {
        // A parameter has one knob; the most recent learn also owns this CC.
        for (const cc of Object.keys(bindings.cc)) if (bindings.cc[cc].param === t.id) delete bindings.cc[cc]
        bindings.cc[message.cc] = { param: t.id, relative: false }
      } else if (t.kind === 'effect' && message.type === 'on') bindings.notes[message.note] = t.id
      else return null
      this.target = null
      return t
    }
  }
  // v0.2: the encoder (CC 14, push 59) and the strip (CC 16/17) drive the selected
  // kit pad instead of fixed bindings, and Shift (CC 45) is tracked as a modifier, so the
  // Mikro preset no longer binds them. A MIDI-learned CC still wins.
  // v0.3's stripControl moved to state.strip.mode in v0.4 (strip.js); Parameter mode = the old tick.
  function mikroDefaults() { return { preset: true, effectControl: true, baseNote: 36, curve: 'linear', cc: {}, notes: {} } }
  // The v0.1 preset bindings, kept so a v0.1 save can be recognised and migrated.
  function defaultCc(cc, enabled) { return enabled ? ({ 14: { param: 'globalIntensity', relative: true }, 16: { param: 'look.hue', relative: false } })[cc] : null }
  // perform = Perform (CC 32), unused until v0.4: next strip mode (Shift: previous).
  // fullscreen = Lock (CC 36), unused until v0.5: toggles full screen (performance mode).
  // 2026-11-03: Shift + Note Repeat (CC 37) = Gate ↔ Trigger mode, Shift + Fixed Vel (CC 46) =
  // gate quantize. Note Repeat's light shows gate mode.
  // 2026-11-03 favourites: Star (CC 21, the Mikro's own Favorites button), with or without Shift,
  // stars the last effect played; its light is on while that effect is a favourite.
  // 2026-11-09 AUTO VJ: Auto (CC 35, the button beside Lock, unused until now), with or without
  // Shift, switches it on / off; its light is bright while auto leads and dim while it follows the player.
  const effectControlCc = { encoder: 14, encoderPush: 59, encoderTouch: 60, strip: 16, stripTouch: 17, shift: 45, left: 28, right: 29, perform: 32, fullscreen: 36, solo: 57, mute: 58, noteRepeat: 37, fixedVel: 46, star: 21, auto: 35 }
  // v0.3 LED mirror for the Maschine Bridge "Maschine LEDs" input: the active parameter
  // button bright, the selected pad's other parameter buttons dim, Size dark on effects
  // without it, and the strip bar showing the value. changes() returns only what differs
  // from what was last sent, so the app never resends an unchanged light.
  const LED_BRIGHT = 127, LED_DIM = 16, LED_STRIP_CC = 16, clamp01 = v => Math.max(0, Math.min(1, v))
  class ButtonLeds {
    constructor(buttons) { this.buttons = buttons; this.sent = new Map() }
    reset() { this.sent.clear() }
    target(d) {
      const out = new Map()
      for (const b of this.buttons) out.set(b.cc, !d ? 0 : b.param === d.param ? LED_BRIGHT : d.keys.includes(b.param) ? LED_DIM : 0)
      // v0.4: in a performance strip mode the bar shows the gesture (dark at rest, it follows
      // the spring-back); in Parameter mode it shows the selected parameter's value, as in v0.3.
      out.set(LED_STRIP_CC, !d ? 0 : Number.isFinite(d.stripNorm) ? Math.round(clamp01(d.stripNorm) * 127) : Math.max(1, Math.round(d.norm * 127)))
      return out
    }
    changes(d, channel = 0) {
      const bytes = []
      for (const [cc, value] of this.target(d)) if (this.sent.get(cc) !== value) { this.sent.set(cc, value); bytes.push(176 | channel, cc, value) }
      return bytes
    }
  }
  const api = { parseMidi, parseSerialLine, relativeDelta, ccValue, noteEffect, presetAction, MidiLearn, mikroDefaults, defaultCc, effectControlCc, ButtonLeds, LED_BRIGHT, LED_DIM }
  if (typeof module !== 'undefined') module.exports = api
  if (root) Object.assign(root.VizCore, api)
})(typeof window !== 'undefined' ? window : null)
