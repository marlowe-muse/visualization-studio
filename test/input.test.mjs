import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
const require = createRequire(import.meta.url)
const C = Object.assign({}, ...['effects', 'keymap', 'engine', 'midi', 'kit', 'strip', 'sources', 'presets', 'fullscreen', 'favourites', 'lanxi'].map(name => require('../www/core/' + name + '.js')))

function harness(navigator = {}, native = null) {
  const events = {}, elements = {}, calls = [], docEvents = {}
  class Element {
    constructor() { this.children = []; this.classes = new Set(); this.classList = { add: c => this.classes.add(c), remove: c => this.classes.delete(c), contains: c => this.classes.has(c) }; this.textContent = ''; this.hidden = false }
    setAttribute(k, v) { this[k] = v }
    append(...nodes) { this.children.push(...nodes) }
    replaceChildren(...nodes) { this.children = nodes }
    setPointerCapture() {}
    getBoundingClientRect() { return { top: 100, height: 100 } }
  }
  const document = { hidden: false, activeElement: { blur() { calls.push(['blur']) } }, getElementById(id) { return elements[id] ||= new Element() }, createElement() { return new Element() }, addEventListener(name, fn) { (docEvents[name] ||= []).push(fn) } }
  const window = { VizCore: C, addEventListener(name, fn) { (events[name] ||= []).push(fn) }, Capacitor: native ? { Plugins: { VizNative: native } } : undefined }
  const state = C.defaults(), engine = new C.Engine(), control = new C.KitControl(() => state), strip = new C.StripGesture()
  const app = { state, engine, control, strip, shift: false, remapping: null,
    // v0.4 strip entry points (the app coalesces Parameter-mode positions per frame; here they apply at once).
    stripTouch() { calls.push(['stripTouch']); if (this.shift) { strip.touch(true); this.stripCycle(1); return } strip.touch() },
    stripMove(n) { calls.push(['stripMove', n]); if (state.strip.mode === 'parameter') { if (!strip.blocked) this.kitStrip(n); return } strip.move(n) },
    stripLift() { calls.push(['stripLift']); strip.lift(0, state.strip.spring[state.strip.mode] !== false); if (state.strip.mode === 'parameter') this.kitLift() },
    stripCycle(d) { calls.push(['stripCycle', d]); state.strip.mode = C.nextStripMode(state.strip.mode, d) },
    hitPad(i, intensity, source, hold) { calls.push(['hit', i, intensity]); control.select(i); const pad = state.kit.pads[i]; this.fire(pad.effect, intensity, source, hold); return pad.effect },
    kitSelect(i) { calls.push(['select', i]); control.select(i) }, kitStep(d) { calls.push(['step', d]); control.step(d) }, kitTurn(d) { calls.push(['turn', d]); control.turn(d, 1e6 + calls.length * 1000) }, kitPick(k) { calls.push(['pick', k]); control.pick(k) }, kitEffect(d) { calls.push(['effect', d]); control.changeEffect(d) },
    kitStrip(n) { calls.push(['strip', n]); control.strip(n) }, kitLift() { calls.push(['lift']); control.lift() }, kitResetParam() { calls.push(['resetParam']); control.resetParam() }, kitShow() { calls.push(['show']) }, kitNudge(n) { calls.push(['nudge', n]) }, panel: { render() {}, updateMidi() {} }, gesture() {}, notice() {}, changed() {}, refresh() {}, now: () => 0,
    fire(id, intensity, source, hold) { calls.push(['fire', id, intensity, source, hold]); return engine.trigger(id, intensity, 0, source, hold) },
    release(id, source) { calls.push(['release', id, source]); engine.release(id, 0, source) },
    setParam(path, value) { calls.push(['param', path, value]); C.setPath(state, path, value) },
    toggleMetro() { calls.push(['metro']) }, tap() { calls.push(['tap']) }, nextShape(n) { calls.push(['shape', n]) }, resetEffects() { calls.push(['reset']); engine.reset() },
    toggleFavourite(source) { calls.push(['favourite', source]) },
    togglePanel() { calls.push(['panel']) }, toggleLegend() { calls.push(['legend']) }, close() { calls.push(['close']) },
    // v0.5 full screen (the app's real logic is C.nextFullscreen; the DOM half is smoke-tested).
    fullscreen: false, toggleFullscreen(source) { calls.push(['fsToggle', source]); this.fullscreen = C.nextFullscreen(this.fullscreen, source) }, setFullscreen(on, source) { calls.push(['fsSet', on, source]); this.fullscreen = on }
  }
  const context = vm.createContext({ window, document, navigator, console, Array, Map, Set, setTimeout, clearTimeout, performance })
  function load(path) { vm.runInContext(readFileSync(new URL('../www/' + path, import.meta.url), 'utf8'), context) }
  function dispatch(name, overrides = {}) {
    const event = { code: 'KeyA', target: { tagName: 'BODY' }, repeat: false, prevented: false, preventDefault() { this.prevented = true }, ...overrides }
    for (const fn of events[name] || []) fn(event)
    return event
  }
  return { app, calls, load, window, document, dispatch, elements }
}

test('keyboard fires once, ignores repeat, releases original mapping, and respects typing', () => {
  const h = harness(); h.load('input/keyboard.js'); h.window.VizKeyboard.install(h.app)
  assert.ok(h.dispatch('keydown').prevented)
  h.dispatch('keydown', { repeat: true }); assert.equal(h.calls.filter(c => c[0] === 'fire').length, 1)
  h.app.state.keymap.KeyA.id = 'rain'; h.dispatch('keyup')
  assert.equal(h.calls.find(c => c[0] === 'release')[1], 'pulse')
  for (const target of [{ tagName: 'INPUT', type: 'text' }, { tagName: 'SELECT' }, { tagName: 'TEXTAREA' }]) assert.equal(h.dispatch('keydown', { target }).prevented, false)
  h.dispatch('keydown', { code: 'Escape', target: { tagName: 'TEXTAREA' } }); assert.ok(h.calls.some(c => c[0] === 'blur')); assert.ok(h.calls.some(c => c[0] === 'close'))
  h.dispatch('keydown', { target: { tagName: 'INPUT', type: 'range' } }); assert.equal(h.calls.filter(c => c[0] === 'fire').length, 2)
  h.dispatch('blur'); assert.equal(h.app.engine.byId.rain.holds.length, 0)
})
test('reserved keyboard controls prevent defaults and remaps cannot steal commands', () => {
  const h = harness(); h.load('input/keyboard.js'); h.window.VizKeyboard.install(h.app)
  for (const code of ['Space', 'Tab', 'Backquote', 'Slash', 'BracketLeft', 'BracketRight', 'Enter', 'Backspace', 'ArrowUp', 'ArrowDown', 'Minus', 'Equal']) assert.ok(h.dispatch('keydown', { code }).prevented)
  assert.equal(h.calls.filter(c => c[0] === 'fire').length, 0)
  h.app.remapping = 'KeyA'; h.dispatch('keydown', { code: 'Space' }); assert.equal(h.app.remapping, 'KeyA')
  h.dispatch('keydown', { code: 'KeyS' }); assert.equal(h.app.state.keymap.KeyS.id, 'pulse'); assert.equal(h.app.remapping, null)
})
test('native MIDI wires plugin events, velocity, aftertouch, learn override and transport', async () => {
  const handlers = {}, nativeCalls = [], native = {
    async addListener(name, fn) { handlers[name] = fn; return { remove() {} } },
    async midiStart() { nativeCalls.push('start') }, async midiScanBle(options) { nativeCalls.push(options.seconds) }
  }
  const h = harness({}, native); h.load('input/midi-io.js'); const io = h.window.VizMidiIO.create(h.app); await io.start(); await io.scan()
  assert.deepEqual(nativeCalls, ['start', 10]); assert.ok(handlers.midi && handlers.midiDevices && handlers.midiBle)
  handlers.midi({ data: [144, 36, 64], device: 'Maschine Bridge' })
  assert.equal(h.calls.find(c => c[0] === 'fire')[2], 64 / 127); assert.match(h.app.midiMonitor, /Maschine Bridge/)
  handlers.midi({ data: [160, 36, 32], device: 'Maschine Bridge' }); assert.equal(h.app.engine.byId.pulse.holds[0].intensity, 32 / 127)
  h.app.state.padMap[0] = 'rain'; handlers.midi({ data: [144, 36, 0], device: 'Maschine Bridge' }); assert.equal(h.app.engine.byId.pulse.holds.length, 0)
  handlers.midi({ data: [176, 42, 127] }); handlers.midi({ data: [176, 42, 0] }); assert.equal(h.calls.filter(c => c[0] === 'metro').length, 1)
  io.arm('param', 'look.bloom'); handlers.midi({ data: [176, 42, 127] }); handlers.midi({ data: [176, 42, 127] })
  assert.equal(h.calls.filter(c => c[0] === 'metro').length, 1); assert.equal(h.app.state.look.bloom, 3)
  handlers.midi({ data: [176, 14, 1] }); assert.ok(h.app.state.kit.pads[0].speed > 1); assert.equal(h.app.state.globalIntensity, .8) // v0.3: the encoder sets the selected pad's value
  // v0.4: the strip is a performance gesture (Morph by default) and never touches the pad's values.
  handlers.midi({ data: [176, 17, 127] }); assert.deepEqual(h.calls.at(-1), ['stripTouch'])
  handlers.midi({ data: [176, 17, 0] }); assert.deepEqual(h.calls.at(-1), ['stripLift']); assert.ok(!h.calls.some(c => c[0] === 'strip'))
  handlers.midiDevices({ devices: [{ name: 'Maschine Bridge' }] }); assert.equal(h.app.midiStatus, 'MIDI: 1 devices')
})
test('desktop MIDI listens to all inputs and releases notes on hot-unplug', async () => {
  const a = { id: 'a', name: 'Identical device name', state: 'connected' }, b = { id: 'b', name: 'Identical device name', state: 'connected' }, access = { inputs: new Map([['a', a], ['b', b]]) }
  const h = harness({ requestMIDIAccess: async () => access }); h.load('input/midi-io.js'); const io = h.window.VizMidiIO.create(h.app); await io.start()
  assert.equal(h.app.midiStatus, 'MIDI: 2 devices'); assert.equal(typeof a.onmidimessage, 'function'); assert.equal(typeof b.onmidimessage, 'function')
  a.onmidimessage({ data: [144, 36, 127] }); b.onmidimessage({ data: [144, 36, 64] }); assert.equal(h.app.engine.byId.pulse.holds.length, 2)
  a.state = 'disconnected'; access.onstatechange({ port: a }); assert.equal(h.app.engine.byId.pulse.holds.length, 1); assert.equal(h.app.midiStatus, 'MIDI: 1 devices')
})
test('pads keep independent pointers, use pressure or position, and number bottom-up', () => {
  const h = harness(); h.load('ui/pads.js'); const pads = h.window.VizPads.create(h.app), el = h.elements.pads
  assert.match(el.children[12]['aria-label'], /Pad 1: Kick 808, Pulse/)
  const pad = el.children[12], ev = (pointerId, pressure = .5, clientY = 150) => ({ pointerId, pressure, clientY, preventDefault() {} })
  pad.onpointerdown(ev(1)); pad.onpointerdown(ev(2, .25)); assert.equal(h.app.engine.byId.pulse.holds.length, 2)
  const fires = () => h.calls.filter(c => c[0] === 'fire')
  assert.equal(fires()[0][2], .8); assert.equal(fires()[1][2], .2); assert.ok(h.calls.some(c => c[0] === 'hit' && c[1] === 0))
  pad.onpointerup(ev(1)); assert.ok(pad.classList.contains('pressed')); assert.equal(h.app.engine.byId.pulse.holds.length, 1)
  pad.onpointercancel(ev(2)); assert.equal(h.app.engine.byId.pulse.holds.length, 0); assert.ok(!pad.classList.contains('pressed'))
  h.app.state.pads.position = true; pad.onpointerdown(ev(3, .5, 110)); assert.equal(h.calls.filter(c => c[0] === 'fire').at(-1)[2], .9 * .8)
  pads.clear(); assert.equal(h.app.engine.byId.pulse.holds.length, 0)
})
test('in the APK, VizNative is reached through capacitorExports.registerPlugin (Capacitor 8, like Loop Studio)', () => {
  const h = harness()
  const native = { async addListener() { return { remove() {} } }, async midiStart() {} }
  const asked = []
  h.window.Capacitor = { isNativePlatform: () => true, Plugins: {} }
  h.window.capacitorExports = { registerPlugin(name) { asked.push(name); return native } }
  h.load('input/midi-io.js')
  const io = h.window.VizMidiIO.create(h.app)
  assert.deepEqual(asked, ['VizNative'])
  assert.equal(io.availableNative, true)
})
test('Mikro kit gestures: pad hit = drum + effect + select, Shift+pad selects silently, encoder / Shift+encoder / strip / push', async () => {
  const handlers = {}, native = { async addListener(name, fn) { handlers[name] = fn; return { remove() {} } }, async midiStart() {} }
  const h = harness({}, native); h.load('input/midi-io.js'); const io = h.window.VizMidiIO.create(h.app); await io.start()
  handlers.midi({ data: [144, 41, 100] }) // pad 6 (open hat → strobe)
  assert.deepEqual(h.calls.find(c => c[0] === 'hit').slice(0, 2), ['hit', 5]); assert.equal(h.app.state.kit.selected, 5)
  assert.equal(h.calls.find(c => c[0] === 'fire')[1], 'strobe')
  handlers.midi({ data: [128, 41, 0] }); assert.equal(h.app.engine.byId.strobe.holds.length, 0)
  handlers.midi({ data: [176, 45, 127] }); assert.equal(h.app.shift, true)
  const hits = h.calls.filter(c => c[0] === 'hit').length
  handlers.midi({ data: [144, 36, 90] }); assert.equal(h.calls.filter(c => c[0] === 'hit').length, hits); assert.equal(h.app.state.kit.selected, 0)
  handlers.midi({ data: [176, 14, 1] }); assert.equal(h.app.state.kit.pads[0].effect, C.effectIds[1]) // Shift + encoder: next effect
  handlers.midi({ data: [176, 14, 127] }); assert.equal(h.app.state.kit.pads[0].effect, 'pulse')
  handlers.midi({ data: [176, 29, 127] }); assert.equal(h.app.state.kit.selected, 1) // Shift + ▶ = next pad, not shape
  assert.ok(!h.calls.some(c => c[0] === 'shape'))
  handlers.midi({ data: [176, 45, 0] }); assert.equal(h.app.shift, false)
  // v0.3: buttons pick the parameter, the encoder sets the value, the strip is off by default.
  handlers.midi({ data: [176, 52, 127] }); assert.equal(h.app.state.kit.pads[1].param, 'amount') // Pattern
  handlers.midi({ data: [176, 52, 0] }); assert.equal(h.app.state.kit.pads[1].param, 'amount') // release does nothing
  handlers.midi({ data: [176, 14, 1] }); assert.equal(h.app.state.kit.pads[1].amount, 1.02)
  handlers.midi({ data: [176, 14, 127] }); assert.equal(h.app.state.kit.pads[1].amount, 1)
  handlers.midi({ data: [176, 51, 127] }); assert.equal(h.app.state.kit.pads[1].param, 'speed') // Scene
  // v0.4 (design change from "strip off"): the default strip mode is Morph, a gesture that leaves the pad's values alone.
  handlers.midi({ data: [176, 17, 127] }); handlers.midi({ data: [176, 16, 127] }); handlers.midi({ data: [176, 16, 64] }); handlers.midi({ data: [176, 16, 100] })
  assert.equal(h.app.state.kit.pads[1].speed, 1); assert.ok(!h.calls.some(c => c[0] === 'strip')); assert.equal(h.app.strip.target, 100 / 127)
  handlers.midi({ data: [176, 17, 0] }); h.app.state.strip.mode = 'parameter'
  handlers.midi({ data: [176, 17, 127] }); handlers.midi({ data: [176, 16, 127] }); assert.equal(h.app.state.kit.pads[1].speed, 1) // soft takeover
  handlers.midi({ data: [176, 16, 64] }); handlers.midi({ data: [176, 16, 100] }); assert.ok(h.app.state.kit.pads[1].speed > 1)
  handlers.midi({ data: [176, 59, 127] }); assert.equal(h.app.state.kit.pads[1].speed, 1) // push = reset
  handlers.midi({ data: [176, 29, 127] }); assert.ok(h.calls.some(c => c[0] === 'shape')) // ◀/▶ without Shift = shape
  h.app.state.midi.cc[14] = { param: 'globalIntensity', relative: true }; handlers.midi({ data: [176, 14, 127] }); assert.ok(h.app.state.globalIntensity < .8) // learned wins
  h.app.state.midi.notes[37] = 'rain'; handlers.midi({ data: [144, 37, 100] }); assert.equal(h.calls.at(-1)[1], 'rain') // learned note = effect only
})
test('keyboard stand-ins for the encoder and strip', () => {
  const h = harness(); h.load('input/keyboard.js'); h.window.VizKeyboard.install(h.app)
  for (const code of ['Comma', 'Period', 'Semicolon', 'Quote']) assert.ok(h.dispatch('keydown', { code }).prevented)
  h.dispatch('keydown', { code: 'Period', shiftKey: true })
  assert.deepEqual(h.calls.filter(c => ['step', 'effect', 'nudge'].includes(c[0])), [['step', -1], ['step', 1], ['nudge', -.03], ['nudge', .03], ['effect', 1]])
})
test('v0.4 strip modes from the Mikro: Shift + touch and Perform cycle the mode; a cycling touch performs nothing', async () => {
  const handlers = {}, native = { async addListener(name, fn) { handlers[name] = fn; return { remove() {} } }, async midiStart() {} }
  const h = harness({}, native); h.load('input/midi-io.js'); const io = h.window.VizMidiIO.create(h.app); await io.start()
  assert.equal(h.app.state.strip.mode, 'morph')
  handlers.midi({ data: [176, 45, 127] }); handlers.midi({ data: [176, 17, 127] }); handlers.midi({ data: [176, 16, 120] })
  assert.equal(h.app.state.strip.mode, 'warp'); assert.equal(h.app.strip.target, 0) // the cycling touch does not perform
  handlers.midi({ data: [176, 17, 0] }); handlers.midi({ data: [176, 45, 0] })
  handlers.midi({ data: [176, 32, 127] }); handlers.midi({ data: [176, 32, 0] }); assert.equal(h.app.state.strip.mode, 'camera') // Perform = next
  handlers.midi({ data: [176, 45, 127] }); handlers.midi({ data: [176, 32, 127] }); handlers.midi({ data: [176, 45, 0] }); assert.equal(h.app.state.strip.mode, 'warp') // Shift + Perform = back
  handlers.midi({ data: [176, 17, 127] }); handlers.midi({ data: [176, 16, 127] }); assert.equal(h.app.strip.target, 1)
  handlers.midi({ data: [176, 17, 0] }); assert.equal(h.app.strip.springFrom != null || h.app.strip.amount === 0, true)
  h.app.state.midi.cc[32] = { param: 'look.bloom', relative: false }; handlers.midi({ data: [176, 32, 127] }); assert.equal(h.app.state.strip.mode, 'warp') // learned wins
})
test('v0.4 keyboard stand-ins: \\ cycles the strip mode, hold → / ← = strip full / half, release lifts', () => {
  const h = harness(); h.load('input/keyboard.js'); h.window.VizKeyboard.install(h.app)
  assert.ok(h.dispatch('keydown', { code: 'Backslash' }).prevented); assert.equal(h.app.state.strip.mode, 'warp')
  h.dispatch('keydown', { code: 'Backslash', shiftKey: true }); assert.equal(h.app.state.strip.mode, 'morph')
  h.dispatch('keydown', { code: 'ArrowRight' }); assert.equal(h.app.strip.target, 1); assert.equal(h.app.strip.touching, true)
  h.dispatch('keydown', { code: 'ArrowRight', repeat: true }); assert.equal(h.calls.filter(c => c[0] === 'stripTouch').length, 1)
  h.dispatch('keyup', { code: 'ArrowRight' }); assert.equal(h.app.strip.touching, false); assert.deepEqual(h.calls.at(-1), ['stripLift'])
  h.dispatch('keydown', { code: 'ArrowLeft' }); assert.equal(h.app.strip.target, .5); h.dispatch('blur'); assert.equal(h.app.strip.touching, false)
})
test('v0.5 full screen from the Mikro: Lock (CC 36) toggles it on press only; a learned CC still wins', async () => {
  const handlers = {}, native = { async addListener(name, fn) { handlers[name] = fn; return { remove() {} } }, async midiStart() {} }
  const h = harness({}, native); h.load('input/midi-io.js'); const io = h.window.VizMidiIO.create(h.app); await io.start()
  assert.equal(io.native, native) // the app reaches setImmersive / the "fullscreen" back event through it
  handlers.midi({ data: [176, 36, 127] }); assert.equal(h.app.fullscreen, true)
  handlers.midi({ data: [176, 36, 0] }); assert.equal(h.app.fullscreen, true) // release does nothing
  handlers.midi({ data: [176, 36, 127] }); assert.equal(h.app.fullscreen, false)
  assert.deepEqual(h.calls.filter(c => c[0] === 'fsToggle'), [['fsToggle', 'mikro'], ['fsToggle', 'mikro']])
  // Pads still play while it is on.
  handlers.midi({ data: [176, 36, 127] }); handlers.midi({ data: [144, 36, 100] }); assert.ok(h.calls.some(c => c[0] === 'hit' && c[1] === 0))
  h.app.state.midi.cc[36] = { param: 'look.bloom', relative: false }; handlers.midi({ data: [176, 36, 127] }); assert.equal(h.app.fullscreen, true)
})
test('v0.5 keyboard: F11 toggles full screen, Escape leaves it (and only closes panels when windowed), keys still fire', () => {
  const h = harness(); h.load('input/keyboard.js'); h.window.VizKeyboard.install(h.app)
  assert.ok(h.dispatch('keydown', { code: 'F11' }).prevented); assert.equal(h.app.fullscreen, true)
  h.dispatch('keydown', { code: 'F11', repeat: true }); assert.equal(h.app.fullscreen, true)
  h.dispatch('keydown', { code: 'KeyA' }); assert.ok(h.calls.some(c => c[0] === 'fire' && c[1] === 'pulse'))
  h.dispatch('keyup', { code: 'KeyA' })
  h.dispatch('keydown', { code: 'Escape' }); assert.equal(h.app.fullscreen, false); assert.ok(!h.calls.some(c => c[0] === 'close'))
  h.dispatch('keydown', { code: 'Escape' }); assert.ok(h.calls.some(c => c[0] === 'close'))
})

// 2026-11-03 favourites while playing.
test('keyboard: Alt+S, Ctrl+S and Numpad * star the last effect played; plain S still fires; not while typing', () => {
  const h = harness(); h.load('input/keyboard.js'); h.window.VizKeyboard.install(h.app)
  for (const o of [{ code: 'KeyS', altKey: true }, { code: 'KeyS', ctrlKey: true }, { code: 'NumpadMultiply' }]) assert.ok(h.dispatch('keydown', o).prevented, o.code)
  assert.equal(h.calls.filter(c => c[0] === 'favourite').length, 3); assert.ok(h.calls.every(c => c[0] !== 'favourite' || c[1] === 'key'))
  h.dispatch('keydown', { code: 'KeyS', altKey: true, repeat: true }); assert.equal(h.calls.filter(c => c[0] === 'favourite').length, 3)
  assert.equal(h.dispatch('keydown', { code: 'KeyS', altKey: true, target: { tagName: 'INPUT', type: 'text' } }).prevented, false)
  const fires = h.calls.filter(c => c[0] === 'fire').length
  h.dispatch('keydown', { code: 'KeyS' }); h.dispatch('keyup', { code: 'KeyS' })
  assert.equal(h.calls.filter(c => c[0] === 'fire').length, fires + 1); assert.equal(h.calls.filter(c => c[0] === 'favourite').length, 3)
})
test('Mikro: Star (CC 21) stars the last effect played, with or without Shift, on press only', async () => {
  const handlers = {}, native = { async addListener(name, fn) { handlers[name] = fn; return { remove() {} } }, async midiStart() {}, async midiSend() {} }
  const h = harness({}, native); h.load('input/midi-io.js'); const io = h.window.VizMidiIO.create(h.app); await io.start()
  handlers.midi({ data: [176, 21, 127] }); handlers.midi({ data: [176, 21, 0] })
  handlers.midi({ data: [176, 45, 127] }); handlers.midi({ data: [176, 21, 127] })
  assert.deepEqual(h.calls.filter(c => c[0] === 'favourite'), [['favourite', 'mikro'], ['favourite', 'mikro']])
})

test('LAN-XI DAQ taps: channel N fires pad N (no select, no drum), velocity, release, gate, banks, alongside the Mikro', async () => {
  const handlers = {}, native = { async addListener(name, fn) { handlers[name] = fn; return { remove() {} } }, async midiStart() { return { devices: [{ name: 'LAN-XI DAQ' }] } } }
  const h = harness({}, native); h.load('input/midi-io.js'); h.load('input/lanxi.js')
  h.app.drums = { play: (...a) => h.calls.push(['drum', ...a]) }
  h.app.lanxi = h.window.VizLanxi.create(h.app); const io = h.window.VizMidiIO.create(h.app); await io.start()
  assert.equal(h.app.lanxi.seen, true) // the device list alone shows the chip
  const lx = data => handlers.midi({ data, device: 'LAN-XI DAQ', tsUs: 1, rxUs: 2 })
  lx([0x90, 36, 127])
  let f = h.calls.filter(c => c[0] === 'fire').at(-1)
  assert.deepEqual(f, ['fire', 'pulse', 1, 'lanxi:1', true]); assert.ok(!h.calls.some(c => c[0] === 'hit' || c[0] === 'select' || c[0] === 'drum'))
  lx([0x90, 37, 32]); f = h.calls.filter(c => c[0] === 'fire').at(-1)
  assert.equal(f[1], h.app.state.kit.pads[1].effect); assert.ok(Math.abs(f[2] - 32 / 127) < 1e-9) // softer tap, other channel, other effect
  assert.notEqual(f[1], 'pulse')
  lx([0x80, 36, 0]); assert.deepEqual(h.calls.filter(c => c[0] === 'release').at(-1), ['release', 'pulse', 'lanxi:1'])
  // levels never fire and never hit the MIDI monitor
  const n = h.calls.length; lx([0xF0, 0x7D, 0x4C, 0x58, 0x01, 2, 1, 64, 2, 0, 0xF7]); assert.equal(h.calls.length, n); assert.equal(h.app.midiMonitor, undefined)
  assert.ok(Math.abs(h.app.lanxi.levelOf(1) - 64 / 127) < 1e-9); assert.deepEqual(Array.from(h.app.lanxi.channels), [1, 2])
  // gate mode holds while the accelerometer rings, releases on note-off
  h.app.engine.setGate({ on: true, attackMs: 15, releaseMs: 15 }); lx([0x90, 38, 100])
  const g = h.app.state.kit.pads[2].effect; assert.equal(h.app.engine.byId[g].gholds.length, 1)
  lx([0x80, 38, 0]); assert.equal(h.app.engine.byId[g].gholds.length, 0)
  // bank 2: channel 1 fires Bank 2's first effect
  h.app.state.bank = 2; lx([0x90, 36, 90]); assert.equal(h.calls.filter(c => c[0] === 'fire').at(-1)[1], C.bankOrder(2)[0]); h.app.state.bank = 1
  // an explicit per-channel effect, and the drum option
  h.app.state.lanxi.channels[3].effect = 'explode'; h.app.state.lanxi.drums = true; lx([0x90, 39, 127])
  assert.equal(h.calls.filter(c => c[0] === 'fire').at(-1)[1], 'explode'); assert.equal(h.calls.at(-2)[0], 'drum')
  // off = nothing fires
  h.app.state.lanxi.on = false; const fires = h.calls.filter(c => c[0] === 'fire').length; lx([0x90, 36, 127]); assert.equal(h.calls.filter(c => c[0] === 'fire').length, fires); h.app.state.lanxi.on = true
  // the Mikro still plays at the same time
  handlers.midi({ data: [144, 41, 100], device: 'Maschine Bridge' }); assert.deepEqual(h.calls.find(c => c[0] === 'hit').slice(0, 2), ['hit', 5])
  assert.ok(C.isPlayedSource('lanxi:1'), 'a LAN-XI tap counts as played (favourites)')
})
