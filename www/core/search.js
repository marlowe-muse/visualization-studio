(function (root) {
  'use strict'
  // v0.5 Settings search (). Case-insensitive substring match on the name, then aliases, then the
  // description. Effects always list first; shapes, strip modes, motions and settings after.
  // Pure logic, shared by the panel and the Node tests.
  const C = typeof module !== 'undefined' ? Object.assign({}, require('./effects.js'), require('./strip.js')) : root.VizCore
  // Other words for each effect, so "blast" finds Supernova and "colour" finds Colour shift.
  const aliases = {
    pulse: ['beat', 'throb', 'expand', 'kick'], implode: ['collapse', 'suck', 'centre', 'center'], shock: ['wave', 'ring', 'boom', 'shockwave'],
    scatter: ['burst', 'spray', 'random'], twist: ['turn', 'spiral', 'screw'], spin: ['rotate', 'spin', 'turn'], flash: ['bright', 'light', 'bloom'],
    hue: ['color', 'colour', 'hue'], invert: ['inverse', 'opposite', 'color', 'colour'], jitter: ['shake', 'vibrate', 'buzz'],
    glitch: ['digital', 'slice', 'stutter'], ripple: ['wave', 'water', 'sine'], squash: ['flatten', 'disc', 'squish'], stretch: ['tall', 'elongate', 'long'],
    explode: ['explosion', 'blast', 'nova', 'boom'], freeze: ['stop', 'pause', 'still'], vortex: ['whirlpool', 'swirl', 'tornado', 'twister'],
    rain: ['fall', 'drop', 'drip'], wobble: ['jelly', 'wiggle', 'wobbly'], strobe: ['flicker', 'blink'], shrink: ['small', 'tiny'], grow: ['big', 'swell', 'bloom'],
    trail: ['streak', 'smear', 'echo'], split: ['halves', 'divide', 'apart'], camera: ['zoom', 'lens'], morph: ['next shape', 'change shape', 'shape']
  }
  // Words that find a whole bank (2026-11-02: banks 3–5).
  const bankAliases = { 2: ['spike', 'spikes', 'spiky', 'bank 2'], 3: ['flow', 'liquid', 'water', 'fluid', 'bank 3'], 4: ['swarm', 'flock', 'creatures', 'physics', 'bank 4'], 5: ['mirror', 'kaleidoscope', 'symmetry', 'copies', 'bank 5'], 6: ['glitch', 'digital', 'datamosh', 'broken', 'bank 6'], 8: ['groove', 'dance', 'beat', 'bar', 'bank 8'] }
  const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  const kindOrder = ['effect', 'shape', 'strip', 'motion', 'setting']
  // Settings the search can jump to: the panel sections plus every global slider label.
  const sections = [
    ['shape', '01 / Shape', 'shapes morph time point count particles'], ['motions', '02 / Motions', 'rotate breathe swirl'],
    ['look', '03 / Look', 'palette hue saturation brightness trails bloom fps full screen overlay'], ['effects', '04 / Effects', 'spot effect spot localize localise place position ring radius softness wobble region area auto vj autopilot break favourites favorites favourite star starred fav alt+s decay global intensity bank banks spikes classic flow swarm mirror glitch alt gate gated trigger attack release quantize adsr synth ferro sim quality slow performance fps auto high medium low let go slider stays globs liquid globs lava lamp droplets necks sim version breakup gloss'],
    ['metronome', '05 / Metronome', 'bpm tempo tap click beat'], ['kit', '06 / Drum kit', 'drums sounds pads volume reset kit'],
    ['pads', '07 / Pads', 'on-screen pads grid'], ['strip', '08 / Touch strip', 'spring back morph warp camera time parameter slider stays hold keep where i leave it springs'],
    ['camera', '09 / Camera hands', 'camera hands hand tracking pinch gesture mediapipe webcam controller modulate follow hands follow fluid pull push stir grab'],
    ['body', '10 / Body tracking', 'body pose skeleton whole body dance dancer stomp clap jump thrust arms legs crouch sway calibrate calibration mediapipe instrument'],
    ['ball', '11 / Squishy ball', 'ball squishy squeeze stress ball stretch band rubber tilt snap colour color blob track lever prop object'],
    ['lanxi', '12 / LAN-XI', 'lanxi lan-xi lan xi bruel kjaer b&k accel accelerometer accelerometers daq module desk tap taps channel channels hit pads velocity'],
    ['midi', '13 / MIDI', 'mikro maschine bluetooth learn cc encoder usb serial glove'], ['presets', '14 / Presets', 'save load export import json reset defaults']
  ]
  function index() {
    const items = []
    C.effects.forEach((e, i) => items.push({ kind: 'effect', id: e.id, name: e.name, text: e.description, aliases: (aliases[e.id] || []).concat(bankAliases[e.bank] || []), order: i }))
    C.shapes.forEach((name, i) => items.push({ kind: 'shape', id: i, name, text: 'Shape', aliases: [], order: i }))
    ;(C.stripModes || []).forEach((m, i) => items.push({ kind: 'strip', id: m.id, name: m.name, text: 'Touch-strip mode: ' + m.description, aliases: ['strip', 'slider'], order: i }))
    Object.keys(C.motions).forEach((id, i) => items.push({ kind: 'motion', id, name: C.motions[id], text: 'Constant motion', aliases: [], order: i }))
    sections.forEach(([id, name, words], i) => items.push({ kind: 'setting', id: 'section:' + id, section: id, name, text: 'Settings section', aliases: words.split(' ').concat([words]), order: i }))
    // Global sliders (not the per-pad / per-effect copies, which the sections already cover).
    Object.keys(C.params).filter(p => !/^(kit\.pads|effects\.|motions\.)/.test(p)).forEach((path, i) => {
      const section = path.startsWith('look.') ? 'look' : path.startsWith('metronome.') ? 'metronome' : path.startsWith('strip.') ? 'strip' : path.startsWith('follow.') ? 'camera' : path === 'kit.volume' ? 'kit' : path === 'morphTime' ? 'shape' : 'effects'
      items.push({ kind: 'setting', id: 'param:' + path, path, section, name: C.params[path][3], text: 'Setting', aliases: [], order: 100 + i })
    })
    return items
  }
  // Lower = better. null = no match.
  function score(item, q) {
    const name = fold(item.name)
    if (name.startsWith(q)) return 0
    if (name.split(/[\s/·-]+/).some(w => w.startsWith(q))) return 1
    if (name.includes(q)) return 2
    if (item.aliases.some(a => fold(a).includes(q))) return 3
    if (fold(item.text).includes(q)) return 4
    return null
  }
  function search(items, query, limit = 40) {
    const q = fold(query).trim()
    if (!q) return []
    const out = []
    for (const item of items) { const s = score(item, q); if (s != null) out.push(Object.assign({ score: s }, item)) }
    out.sort((a, b) => kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind) || a.score - b.score || a.order - b.order)
    return out.slice(0, limit)
  }
  // The kit pads (1-based numbers) that currently play an effect.
  const padsFor = (kit, id) => kit.pads.map((p, i) => p.effect === id ? i + 1 : 0).filter(Boolean)
  const api = { searchIndex: index, searchItems: search, searchPadsFor: padsFor, searchAliases: aliases, searchFold: fold }
  if (typeof module !== 'undefined') module.exports = api
  if (root) Object.assign(root.VizCore, api)
})(typeof window !== 'undefined' ? window : null)
