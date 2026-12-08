(function (root) {
  'use strict'
  // 2026-11-04 LAN-XI input (). The LAN-XI DAQ app (com.sharky.lanxidaq ≥ 0.2.0) detects taps on each
  // channel of a B&K LAN-XI module and publishes them as a local Android virtual MIDI device,
  // "LAN-XI DAQ", the same way Maschine Bridge publishes the Mikro. Contract (lanxi-daq
  // core/VizHits.kt VizMidi):
  //   hit      Note On, MIDI channel 1, note 36 + (LAN-XI channel − 1), velocity 1–127
  //   release  Note Off, same note (the tap's vibration has died down)
  //   levels   SysEx F0 7D 4C 58 01 n  c1 l1 … cn ln  F7   (c = LAN-XI channel, l = level 0–127)
  //   hello    SysEx F0 7D 4C 58 02 n  c1 … cn  F7          (which channels exist)
  // Pure: parsing, the saved mapping, which effect a channel fires, level → modulation values,
  // and the latency log. input/lanxi.js does the firing.
  const C = typeof module !== 'undefined' ? Object.assign({}, require('./effects.js'), require('./keymap.js'), require('./sources.js')) : root.VizCore
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
  const LANXI_BASE_NOTE = 36, LANXI_MAX_CHANNELS = 16
  const isLanxiDevice = name => /lan[\s-]?xi/i.test(String(name || ''))
  const curves = { linear: v => v, soft: v => Math.sqrt(v), hard: v => v * v }

  // One MIDI message (bytes) → { type: 'hit', channel, velocity } | { type: 'release', channel }
  // | { type: 'levels', levels: [[channel, 0..1], …] } | { type: 'hello', channels: [...] } | null.
  function parseLanxi(data) {
    if (!data || data.length < 3) return null
    const b = Array.from(data, Number), status = b[0], type = status & 0xF0
    if (status === 0xF0) {
      if (b[1] !== 0x7D || b[2] !== 0x4C || b[3] !== 0x58) return null
      const kind = b[4], n = b[5]
      if (kind === 1) {
        const levels = []
        for (let i = 0; i < n && 7 + 2 * i < b.length; i++) { const ch = b[6 + 2 * i], l = b[7 + 2 * i]; if (ch >= 1 && ch <= 127 && l >= 0 && l <= 127) levels.push([ch, l / 127]) }
        return { type: 'levels', levels }
      }
      if (kind === 2) return { type: 'hello', channels: b.slice(6, 6 + n).filter(c => c >= 1 && c <= 127) }
      return null
    }
    const ch = b[1] - LANXI_BASE_NOTE + 1
    if (ch < 1 || ch > 127) return null
    if (type === 0x90 && b[2] > 0) return { type: 'hit', channel: ch, velocity: b[2] / 127 }
    if (type === 0x80 || (type === 0x90 && b[2] === 0)) return { type: 'release', channel: ch }
    return null
  }

  // What a channel's level can modulate: the touch-strip / tracker set (core/sources.js).
  const LANXI_LEVEL_PARAMS = ['off'].concat(C.modParamIds)
  function lanxiChannelDefaults() { return { effect: 'auto', level: 'off', depth: 1 } }
  function lanxiDefaults() {
    return { on: true, drums: false, velSize: true, curve: 'linear', channels: Array.from({ length: LANXI_MAX_CHANNELS }, lanxiChannelDefaults) }
  }
  function normalizeLanxi(src) {
    const s = lanxiDefaults(); if (!src || typeof src !== 'object') return s
    for (const k of ['on', 'drums', 'velSize']) if (typeof src[k] === 'boolean') s[k] = src[k]
    if (Object.prototype.hasOwnProperty.call(curves, src.curve)) s.curve = src.curve
    if (Array.isArray(src.channels)) src.channels.slice(0, LANXI_MAX_CHANNELS).forEach((c, i) => {
      if (!c || typeof c !== 'object') return
      const d = s.channels[i]
      if (c.effect === 'auto' || C.effectIds.includes(c.effect)) d.effect = c.effect
      if (LANXI_LEVEL_PARAMS.includes(c.level)) d.level = c.level
      if (Number.isFinite(c.depth)) d.depth = clamp(c.depth, 0, 1)
    })
    return s
  }
  // The effect channel `ch` (1-based) fires. 'auto' = channel N → pad N of the current bank:
  // bank 1 = kit pad N's effect (with that pad's settings), bank 2+ = the bank's N-th effect,
  // exactly what Mikro pad N plays. Channels past 16 wrap.
  function lanxiPad(ch) { return ((ch - 1) % 16 + 16) % 16 }
  function lanxiEffect(state, ch) {
    const map = state.lanxi?.channels?.[ch - 1]
    if (map && map.effect !== 'auto' && C.effectIds.includes(map.effect)) return { effect: map.effect, pad: null, auto: false }
    const i = lanxiPad(ch), bank = state.bank || 1
    if (bank !== 1) return { effect: C.bankOrder(bank)[i] || null, pad: null, auto: true }
    const pad = state.kit?.pads?.[i]
    return { effect: pad?.effect || null, pad: pad || null, auto: true, padIndex: i }
  }
  const lanxiVelocity = (velocity, curve = 'linear') => clamp((curves[curve] || curves.linear)(clamp(velocity, 0, 1)), 0, 1)
  // A harder tap also makes a sized effect bigger: 0.6× (softest) … 1.4× (hardest), on top of the pad.
  const lanxiSizeFactor = velocity => .6 + .8 * clamp(velocity, 0, 1)
  // A level (0 at rest … 1 loud) → the modulation value. Unlike a hand's height (middle = as
  // dialled), rest is neutral and louder only ever adds: effect params go from ×1 up to the
  // parameter's maximum, global gestures from 0 up, orbit from centre to one side.
  function lanxiLevelValue(param, level, depth = 1) {
    const d = C.modParams[param]; if (!d) return null
    level = clamp(Number.isFinite(level) ? level : 0, 0, 1)
    if (d.hue) return level <= .001 ? -1 : C.modValue(param, level, depth)
    if (d.global) return d.centred ? .5 + .5 * level * clamp(depth, 0, 1) : level * clamp(depth, 0, 1)
    return C.modValue(param, .5 + .5 * level, depth)
  }

  // Tap → effect latency, ms (rolling, for the status line and the smoke test).
  class LanxiLatency {
    constructor(max = 40) { this.max = max; this.list = [] }
    add(ms) { if (Number.isFinite(ms) && ms >= 0 && ms < 5000) { this.list.push(ms); if (this.list.length > this.max) this.list.shift() } }
    stats() {
      const s = this.list.slice().sort((a, b) => a - b); if (!s.length) return null
      const at = q => s[Math.min(s.length - 1, Math.floor(q * s.length))]
      return { n: s.length, median: at(.5), p95: at(.95), max: s[s.length - 1], min: s[0] }
    }
    reset() { this.list = [] }
  }

  const api = { LANXI_BASE_NOTE, LANXI_MAX_CHANNELS, LANXI_LEVEL_PARAMS, isLanxiDevice, parseLanxi, lanxiDefaults, normalizeLanxi, lanxiEffect, lanxiPad, lanxiVelocity, lanxiSizeFactor, lanxiLevelValue, LanxiLatency }
  if (typeof module !== 'undefined') module.exports = api
  if (root) Object.assign(root.VizCore, api)
})(typeof window !== 'undefined' ? window : null)
