(function (root) {
  'use strict'
  // v0.6 control sources + mapping registry (). Any tracker (the camera hands today, whole-body pose next) registers its
  // sources here and reports them each camera frame as gate events + continuous values; the
  // Router turns them into kit actions through state.camera.maps. Pure logic, shared by the
  // app and the Node tests; nothing here knows about MediaPipe or the camera.
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
  const St = typeof module !== 'undefined' ? require('./strip.js') : root.VizCore
  // kind 'gate' = on/off with a velocity (fires a pad); 'value' = 0..1 (modulates).
  const sources = []
  function registerSource(s) {
    if (!s || !s.id || !['gate', 'value'].includes(s.kind)) return null
    const i = sources.findIndex(x => x.id === s.id), entry = { id: s.id, name: s.name || s.id, kind: s.kind, group: s.group || 'other', description: s.description || '' }
    // v0.7 (body): optional default calibration window for a new mapping, and the limbs /
    // joints the overlay highlights.
    for (const k of ['lo', 'hi']) if (Number.isFinite(s[k])) entry[k] = clamp(s[k], 0, 1)
    if (Array.isArray(s.limbs)) entry.limbs = s.limbs.slice()
    if (Array.isArray(s.joints)) entry.joints = s.joints.slice()
    if (i >= 0) sources[i] = entry; else sources.push(entry)
    return entry
  }
  const source = id => sources.find(s => s.id === id) || null
  const sourcesOf = kind => sources.filter(s => s.kind === kind)
  // What a value source can modulate on the sounding effect: a live factor on top of the
  // pad's own setting (never saved into the pad). Speed and Size are log-scaled, so the
  // middle of the range is "as dialled" (×1) and depth 1 reaches the parameter's extremes.
  const modParams = {
    speed: { name: 'Speed', unit: '×', log: true, span: 4 },
    amount: { name: 'Intensity', unit: '×', span: 1 },
    size: { name: 'Size', unit: '×', log: true, span: 3 },
    colour: { name: 'Colour', hue: true },
    // v0.7 global performance gestures (the touch strip's, driven by a body or a hand): they
    // bend the whole cloud, not one effect, and add to whatever the strip is doing.
    morph: { name: 'Morph (shape blend)', global: true },
    warp: { name: 'Warp (whole cloud)', global: true },
    orbit: { name: 'Camera orbit', global: true, centred: true },
    zoom: { name: 'Camera zoom', global: true },
    time: { name: 'Slow time', global: true }
  }
  const modParamIds = Object.keys(modParams)
  // norm 0..1 (already inverted / calibrated) → the factor (or hue for Colour).
  function modValue(param, norm, depth = 1) {
    const d = modParams[param]; if (!d) return 1
    norm = clamp(Number.isFinite(norm) ? norm : .5, 0, 1); depth = clamp(Number.isFinite(depth) ? depth : 1, 0, 1)
    if (d.hue) return .02 + norm * .98
    if (d.global) return d.centred ? .5 + (norm - .5) * depth : norm * depth
    const b = (norm * 2 - 1) * depth
    return d.log ? Math.pow(d.span, b) : Math.max(0, 1 + b * d.span)
  }
  const modNeutral = param => modParams[param]?.hue ? -1 : modParams[param]?.global ? (modParams[param].centred ? .5 : 0) : 1
  const isGlobalMod = param => !!modParams[param]?.global
  function formatMod(param, v) {
    const d = modParams[param]; if (!d) return ''
    if (d.hue) return v < 0 ? 'off' : Math.round(v * 360) + '°'
    if (d.centred) { const deg = Math.round((v - .5) * 180); return (deg > 0 ? '+' : '') + deg + '°' }
    if (d.global) return Math.round(v * 100) + '%'
    return v.toFixed(2) + '×'
  }
  // Raw source value → 0..1 through the map's calibration window (lo..hi) and invert.
  function calibrate(v, lo = 0, hi = 1, invert = false) {
    if (!Number.isFinite(v)) return null
    const span = hi - lo, n = Math.abs(span) < 1e-6 ? .5 : clamp((v - lo) / span, 0, 1)
    return invert ? 1 - n : n
  }

  // A mapping: { source, action: 'trigger', pad (-1 = the selected pad), velocity (true =
  // from the gesture, false = fixed level), level, hold } or { source, action: 'mod', param,
  // target ('sounding' = the effect a camera trigger last fired, else the selected pad's),
  // depth, lo, hi, invert }.
  const MAX_MAPS = 6
  function defaultMaps() {
    return [
      { source: 'handA.pinch', action: 'trigger', pad: -1, velocity: true, level: .8, hold: true },
      { source: 'handB.y', action: 'mod', param: 'speed', target: 'sounding', depth: 1, lo: .15, hi: .85, invert: false }
    ]
  }
  function normalizeMap(m) {
    if (!m || typeof m !== 'object') return null
    const src = source(m.source); if (!src) return null
    const num = (v, lo, hi, d) => Number.isFinite(v) ? clamp(v, lo, hi) : d
    if (src.kind === 'gate') return { source: src.id, action: 'trigger', pad: Number.isInteger(m.pad) && m.pad >= -1 && m.pad < 16 ? m.pad : -1, velocity: m.velocity !== false, level: num(m.level, .05, 1, .8), hold: m.hold !== false }
    return { source: src.id, action: 'mod', param: modParamIds.includes(m.param) ? m.param : 'speed', target: m.target === 'selected' ? 'selected' : 'sounding', depth: num(m.depth, 0, 1, 1), lo: num(m.lo, 0, 1, src.lo ?? .15), hi: num(m.hi, 0, 1, src.hi ?? .85), invert: m.invert === true }
  }
  // A new mapping for a source, with the defaults of its kind.
  const newMap = id => normalizeMap({ source: id })
  function cameraDefaults() {
    return { facing: 'user', mirror: true, preview: true, overlay: true, hands: 'right', swap: false, smoothing: .5, velocityCurve: 1, maps: defaultMaps() }
  }
  // The camera itself is never saved as "on": it always starts off (permission prompt, battery).
  function normalizeCamera(src) {
    const c = cameraDefaults(); if (!src || typeof src !== 'object') return c
    if (['user', 'environment'].includes(src.facing)) c.facing = src.facing
    for (const k of ['mirror', 'preview', 'overlay', 'swap']) if (typeof src[k] === 'boolean') c[k] = src[k]
    if (['right', 'left', 'first'].includes(src.hands)) c.hands = src.hands
    if (Number.isFinite(src.smoothing)) c.smoothing = clamp(src.smoothing, 0, 1)
    if (Number.isFinite(src.velocityCurve)) c.velocityCurve = clamp(src.velocityCurve, .3, 3)
    if (Array.isArray(src.maps)) c.maps = src.maps.map(normalizeMap).filter(Boolean).slice(0, MAX_MAPS)
    return c
  }

  // Router: one camera frame's sources in, kit actions out.
  //   frame = { events: [{ source, type: 'down' | 'up', velocity }], values: { [source]: number | null } }
  //   → [{ type: 'trigger', map, index, velocity } | { type: 'release', map, index } | { type: 'mod', map, index, value (0..1, null = gone) }]
  // A held trigger is remembered per mapping, so a mapping removed or re-pointed mid-hold
  // still gets its release (releaseAll), and a 'down' while already down is ignored.
  class Router {
    constructor() { this.held = new Map() }
    route(maps, frame, curve = 1) {
      const out = [], events = frame?.events || [], values = frame?.values || {}
      maps.forEach((map, index) => {
        if (map.action === 'trigger') {
          for (const e of events) {
            if (e.source !== map.source) continue
            if (e.type === 'down' && !this.held.has(index)) {
              const v = map.velocity ? Math.pow(clamp(e.velocity ?? map.level, 0, 1), curve) : map.level
              if (map.hold) this.held.set(index, map.source)
              out.push({ type: 'trigger', map, index, velocity: clamp(v, .05, 1) })
            } else if (e.type === 'up' && this.held.get(index) === map.source) { this.held.delete(index); out.push({ type: 'release', map, index }) }
          }
          if (this.held.has(index) && this.held.get(index) !== map.source) { this.held.delete(index); out.push({ type: 'release', map, index }) }
        } else if (map.action === 'mod') {
          const raw = values[map.source]
          out.push({ type: 'mod', map, index, value: raw == null ? null : calibrate(raw, map.lo, map.hi, map.invert) })
        }
      })
      return out
    }
    releaseAll() { const out = [...this.held.keys()].map(index => ({ type: 'release', index })); this.held.clear(); return out }
  }

  // A global modulation's current value (0..1, orbit centred on .5) → the renderer's strip
  // block (core/strip.js stripNeutral shape). Adds to the touch strip's own gesture.
  function performApply(out, param, v, settings = {}, shape = 0) {
    if (!Number.isFinite(v)) return out
    v = clamp(v, 0, 1)
    if (param === 'morph' && v > .001) { out.bend = Math.max(out.bend, v); if (!(out.bendShape >= 0)) out.bendShape = St.stripBendShape(shape, settings.morphTarget) }
    else if (param === 'warp') out.warp = Math.min(2, out.warp + v)
    else if (param === 'orbit') out.yaw += (v - .5) * Math.PI
    else if (param === 'zoom') out.zoom = Math.min(1, out.zoom + v)
    else if (param === 'time') out.timeScale *= v >= .999 ? 0 : Math.pow(1 - v, 1.6)
    return out
  }

  // Glide a modulation toward its target (smoothing 0 = instant, 1 = ~250 ms), and back to
  // neutral when the controlling hand leaves.
  function glide(current, target, dtMs, smoothing) {
    const tau = 10 + smoothing * 240
    return current + (target - current) * (1 - Math.exp(-Math.max(0, dtMs) / tau))
  }

  const api = { registerSource, controlSources: sources, controlSource: source, sourcesOf, modParams, modParamIds, modValue, modNeutral, isGlobalMod, performApply, formatMod, calibrate, defaultMaps, normalizeMap, newMap, cameraDefaults, normalizeCamera, Router, glide, MAX_MAPS }
  if (typeof module !== 'undefined') module.exports = api
  if (root) Object.assign(root.VizCore = root.VizCore || {}, api)
})(typeof window !== 'undefined' ? window : null)
