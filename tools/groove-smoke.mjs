#!/usr/bin/env node
/* Headless Chrome check of Bank 8 · Groove (run on the PC; SwiftShader, so the shaders really compile).
 *   node tools/groove-smoke.mjs [url] [--chrome path] [--shots dir] [--emit]
 * With no url it serves this checkout's www/ itself (tools/serve.mjs on a free port) and opens it
 * with ?live=0 (never joins Eco's live link). Checks: the lab still starts and Bank 1 still plays,
 * Alt+8 / Ctrl+8 / the chip / Shift + Mute and Shift + Solo reach Bank 8, the legend and HUD chip,
 * every grv-* effect fires and reaches the pose with the renderer alive, gate mode, favourites,
 * the live catalogue, tap tempo / Shift+Enter, and that leaving Bank 8 leaves an all-zero pose. */
import { spawn } from 'node:child_process'
import { writeFileSync, mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const args = process.argv.slice(2)
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : d }
const chrome = opt('--chrome', process.platform === 'win32' ? 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe' : 'google-chrome')
const shots = opt('--shots', null)
const emit = args.includes('--emit') ? (args.splice(args.indexOf('--emit'), 1), true) : false // print each shot as a base64 JPEG line (to read them from another machine)
const sleep = ms => new Promise(r => setTimeout(r, ms))
let server = null, url = args[0]
if (!url) {
  const sport = 8800 + Math.floor(Math.random() * 150)
  server = spawn(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'serve.mjs'), String(sport), '300'], { stdio: 'ignore' })
  url = 'http://127.0.0.1:' + sport + '/?live=0'; await sleep(700)
}
if (shots) mkdirSync(shots, { recursive: true })
const port = 9300 + Math.floor(Math.random() * 500)
const proc = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + port, '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--user-data-dir=' + mkdtempSync(path.join(tmpdir(), 'vizlab-')), 'about:blank'], { stdio: 'ignore' })
let version
for (let i = 0; i < 60 && !version; i++) { try { version = await (await fetch('http://127.0.0.1:' + port + '/json/version')).json() } catch { await sleep(250) } }
const tab = await (await fetch('http://127.0.0.1:' + port + '/json/new?' + encodeURIComponent('about:blank'), { method: 'PUT' })).json()
const ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r, { once: true }))
let id = 0; const waiting = new Map(), logs = []
ws.addEventListener('message', ev => {
  const m = JSON.parse(ev.data)
  if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); return }
  if (m.method === 'Runtime.exceptionThrown') logs.push('EXCEPTION: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text))
  if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) logs.push(m.params.type + ': ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' '))
})
const send = (method, params) => new Promise(r => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result?.result?.value }
await send('Runtime.enable'); await send('Page.enable')
await send('Emulation.setDeviceMetricsOverride', { width: 915, height: 412, deviceScaleFactor: 2, mobile: true })
await send('Page.navigate', { url })
let ready = false
for (let i = 0; i < 80 && !ready; i++) { await sleep(250); try { ready = await ev('!!(window.VizApp && document.readyState === "complete")') } catch {} }
let failed = 0
const check = (name, ok, detail = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  — ' + detail : '')); if (!ok) failed++ }
const frames = () => ev('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))')
const midi = bytes => ev(`VizApp.midi.receive(${JSON.stringify(bytes)}, 'Maschine Bridge'); true`)
const keyDown = (code, mods = {}) => ev(`window.dispatchEvent(new KeyboardEvent('keydown', Object.assign({ code: ${JSON.stringify(code)}, bubbles: true }, ${JSON.stringify(mods)}))); true`)
const keyUp = (code, mods = {}) => ev(`window.dispatchEvent(new KeyboardEvent('keyup', Object.assign({ code: ${JSON.stringify(code)}, bubbles: true }, ${JSON.stringify(mods)}))); true`)
const key = async (code, mods = {}) => { await keyDown(code, mods); await keyUp(code, mods) }
const alive = () => ev(`document.getElementById('error').hidden`)
const err = () => ev(`document.getElementById('error-message').textContent`)
const chip = () => ev(`document.getElementById('bank-chip').textContent`)
const pose = () => ev(`Array.from(VizApp.groove.out)`)
const shift = async (cc) => { await midi([176, 45, 127]); await midi([176, cc, 127]); await midi([176, cc, 0]); await midi([176, 45, 0]) }
const shot = async name => { if (!shots && !emit) return; const s = await send('Page.captureScreenshot', emit ? { format: 'jpeg', quality: 55 } : { format: 'png' }); if (emit) console.log('SHOT ' + name + ' ' + s.result.data); else writeFileSync(path.join(shots, name + '.png'), Buffer.from(s.result.data, 'base64')) }
check('app loaded', ready)
if (ready) {
  await ev(`localStorage.clear(); VizApp.resetKit(); VizApp.toggleLegend(false); VizApp.applyState(VizCore.defaults(false)); true`); await frames()
  const GV = await ev('VizCore.GV'), ids = await ev('VizCore.GROOVE_SLOTS')
  check('renderer alive on Bank 1 (the shaders with the Groove pose compile)', await alive(), await err())
  check('starts on Bank 1 · Classic, 8 banks, 138 effects', (await chip()) === 'Bank 1 · Classic' && (await ev('VizCore.banks.length')) === 8 && (await ev('VizCore.effects.length')) === 138)
  check('on Bank 1 the Groove pose is all zero', (await pose()).every(v => v === 0))
  await key('KeyA'); await frames()
  check('A on Bank 1 is still Pulse', (await ev('VizApp.engine.amounts.pulse')) > .05)
  for (const b of [2, 3, 4, 5, 6, 7]) { await key('Digit' + b, { altKey: true }); await frames(); await ev(`VizApp.resetEffects(); true`); await keyDown('KeyA'); await frames(); const first = await ev(`VizCore.banks[${b - 1}].effects[0]`), v = await ev(`VizApp.engine.amounts[${JSON.stringify(first)}]`); await keyUp('KeyA'); check('Alt+' + b + ' → ' + (await chip()) + ', A fires ' + first, (await ev('VizApp.state.bank')) === b && v > .02 && await alive(), 'value ' + v) }
  await ev(`VizApp.applyState(VizCore.defaults(false)); true`); await frames()
  await key('Digit8', { altKey: true }); await frames()
  check('Alt+8 → Bank 8 · Groove (chip + toast)', (await ev('VizApp.state.bank')) === 8 && (await chip()) === 'Bank 8 · Groove' && (await ev(`document.getElementById('bank-toast').textContent`)) === 'Bank 8 · Groove' && (await ev(`document.getElementById('bank-chip').dataset.bank`)) === '8')
  await key('Digit1', { altKey: true }); await key('Digit8', { ctrlKey: true }); check('Ctrl+8 → Bank 8', (await ev('VizApp.state.bank')) === 8)
  await key('Digit1', { altKey: true }); await key('Numpad8', { altKey: true, shiftKey: true }); check('Alt+Shift+Numpad 8 → Bank 8', (await ev('VizApp.state.bank')) === 8)
  await ev(`VizApp.setBank(7); true`); await shift(58); check('Shift + Mute: 7 → 8', (await ev('VizApp.state.bank')) === 8)
  await shift(58); check('Shift + Mute: 8 → 1', (await ev('VizApp.state.bank')) === 1)
  await shift(57); check('Shift + Solo: 1 → 8', (await ev('VizApp.state.bank')) === 8)
  await shift(57); check('Shift + Solo: 8 → 7', (await ev('VizApp.state.bank')) === 7)
  const seen = []; await ev(`VizApp.setBank(1); true`); for (let i = 0; i < 8; i++) { await shift(58); seen.push(await ev('VizApp.state.bank')) }
  check('Shift + Mute cycles all eight banks', seen.join() === '2,3,4,5,6,7,8,1', seen.join())
  await ev(`VizApp.setBank(7); document.getElementById('bank-chip').click(); true`); check('HUD chooser keeps the current bank until selection', (await ev('VizApp.state.bank')) === 7)
  await ev(`document.querySelector('#bank-choices [data-bank="8"]').click(); true`); check('HUD chooser selects Groove', (await ev('VizApp.state.bank')) === 8)
  await ev(`VizApp.toggleLegend(true); true`); await frames()
  check('the legend shows Bank 8 and its keys', await ev(`(() => { const t = document.getElementById('legend').textContent; return /Bank 8 · Groove/.test(t) && /Bounce/.test(t) && /Drop on the one/.test(t) && /Shift\\+Enter/.test(t) })()`))
  // Bank 7 morphed to the Water droplet on the way; start Bank 8 from the lab defaults (sphere, Spectrum).
  await ev(`VizApp.toggleLegend(false); VizApp.applyState(VizCore.defaults(false)); VizApp.setParticles(32768); VizApp.setBank(8); true`); await sleep(3000); await frames()
  const idle = await pose()
  check('idle in Bank 8: the pose is on, with the bank colours and a 2-beat morph', idle[GV.on] === 1 && idle[GV.look] > .5 && idle[GV.morphBeats] === 2, 'look ' + idle[GV.look].toFixed(2))
  await shot('00-idle')
  // Every effect: a key-style hit (held 700 ms) must fire, reach the pose and keep the renderer alive.
  for (let i = 0; i < 16; i++) {
    await ev(`VizApp.resetEffects(); true`); await frames()
    await ev(`VizApp.fire(${JSON.stringify(ids[i])}, 1, 'key:smoke', true); true`)
    let peak = 0, any = false
    for (let k = 0; k < 7; k++) { await sleep(100); const o = await pose(); peak = Math.max(peak, await ev(`VizApp.engine.amounts[${JSON.stringify(ids[i])}]`)); if (o[GV.active] > 0 && o.slice(0, 37).some(v => Math.abs(v) > .01)) any = true; if (k === 3) await shot(String(i + 1).padStart(2, '0') + '-' + ids[i]) }
    check('Bank 8 ' + ids[i] + ' fires, reaches the pose, renderer alive', peak > .05 && any && await alive(), 'value ' + peak.toFixed(2) + (await alive() ? '' : ' — ' + await err()))
    await ev(`VizApp.release(${JSON.stringify(ids[i])}, 'key:smoke'); true`)
  }
  await ev(`VizApp.resetEffects(); true`); await frames()
  await keyDown('KeyD'); await frames()
  check('D in Bank 8 fires Beat pump', (await ev(`VizApp.engine.amounts['grv-pump']`)) > .05); await keyUp('KeyD')
  await ev(`VizApp.resetEffects(); true`); await midi([144, 37, 110]); await frames()
  check('Bank 8: Mikro pad 2 fires the 2nd effect (Two-step)', (await ev(`VizApp.engine.amounts['grv-step']`)) > .05); await midi([128, 37, 0])
  check('last played = the Bank 8 effect; the favourite key stars it', await ev(`(() => { const id = VizApp.state.lastPlayed.id; VizApp.toggleFavourite('key'); const on = VizApp.state.effects[id].favourite, log = VizApp.state.favouritesLog.at(-1); VizApp.toggleFavourite('key'); return id === 'grv-step' && on && log.id === id && log.bank === 8 })()`))
  // Gate mode: out while held, back in on release (no beat-line wait).
  await ev(`VizApp.resetEffects(); VizApp.setGate(true, 'load'); true`); await frames()
  await keyDown('KeyA'); await sleep(250); const held = await pose(); await keyUp('KeyA'); await sleep(200); await frames(); const let_go = await ev(`VizApp.groove.slots[0].w`)
  check('gate mode: Bounce holds while A is down and is gone after the release', held[GV.active] > 0 && let_go === 0, 'w after release ' + let_go)
  await ev(`VizApp.setGate(false, 'load'); VizApp.resetEffects(); true`)
  // The live link's view, and a set that lands in the state.
  check('live catalogue: 16 Bank 8 effects with size and sync, bank max 8, groove.* settings', await ev(`(() => { const c = VizCore.buildCatalogue(VizApp.state, 'x'), l = c.effects.filter(e => e.bank === 8); return l.length === 16 && l.every(e => e.params.some(p => p.key === 'size') && e.params.some(p => p.key === 'sync')) && c.global.find(g => g.key === 'bank').max === 8 && c.global.some(g => g.key === 'groove.ambient') && c.banks[7].name === 'Groove' })()`))
  check('a live-link style set on a Bank 8 effect plans cleanly', await ev(`(() => { const p = VizCore.planSet(VizApp.state, 'grv-bounce', { speed: 2, size: 1.5, sync: 1 }); return p.errors.length === 0 && p.ops.length === 3 })()`))
  await ev(`VizApp.setParam('effects.grv-pump.sync', 1); true`); await sleep(1300)
  check('tempo sync fires a Bank 8 effect on the beat', (await ev(`VizApp.groove.slots[2].on`)) === true); await ev(`VizApp.setParam('effects.grv-pump.sync', 0); VizApp.resetEffects(); true`)
  // Tap tempo: four taps at 120 BPM put the groove's bar on the taps; Shift+Enter = the one.
  await sleep(2200); for (let i = 0; i < 3; i++) { await key('Enter'); await sleep(500) }
  const gb = await ev(`(() => { window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', bubbles: true })); return VizApp.grooveBeat() })()`), bpm = await ev('VizApp.state.metronome.bpm')
  const bar = ((gb % 4) + 4) % 4
  check('tap tempo sets the BPM and anchors the bar (tap 1 2 3 4: the 4th tap is beat 4)', bpm > 80 && bpm < 140 && Math.abs(bar - 3) < .1, bpm + ' BPM, bar position ' + bar.toFixed(3))
  await key('Enter', { shiftKey: true }); const one = await ev('VizApp.grooveBeat()')
  check('Shift+Enter in Bank 8 = the bar starts now', (((one % 4) + 4) % 4 < .3 || ((one % 4) + 4) % 4 > 3.7) && (await ev('VizApp.state.metronome.bpm')) === bpm, 'groove beat ' + one.toFixed(2))
  await key('Space'); await sleep(700); check('the metronome runs with Bank 8 and the renderer stays alive', (await ev('VizApp.state.metronome.on')) === true && await alive()); await key('Space')
  await key('BracketRight'); await sleep(1300); check('a shape change in Bank 8 keeps the renderer alive', await alive(), await err())
  check('state saves Bank 8 and its settings', await ev(`(() => { const s = VizCore.parsePreset(VizCore.serialize(VizApp.state)); return s.bank === 8 && s.groove.ambient === .6 && s.bankKeymaps[8].KeyA.id === 'grv-bounce' })()`))
  // Leaving: nothing of the bank stays behind.
  await ev(`VizApp.resetEffects(); true`); await key('Digit1', { altKey: true })
  for (let i = 0; i < 60 && (await ev('VizApp.groove.presence')) > 0; i++) await sleep(250)   // the bank's look fades out in ~1 s of frames
  await frames()
  const left = await pose()
  check('back on Bank 1: no pose, no bank colours, the palette and morph time untouched', left[GV.on] === 0 && left[GV.look] === 0 && left[GV.morphBeats] === 0 && left[GV.flash] === 0 && (await ev('VizApp.state.look.palette')) === 'Spectrum' && (await ev('VizApp.state.morphTime')) === 2, 'on ' + left[GV.on] + ' active ' + left[GV.active] + ' look ' + left[GV.look] + ' morphBeats ' + left[GV.morphBeats] + ' flash ' + left[GV.flash] + ' bank ' + (await ev('VizApp.state.bank')) + ' ' + (await ev('VizApp.state.look.palette')) + ' morph ' + (await ev('VizApp.state.morphTime')) + ' slots ' + (await ev(`VizApp.groove.slots.map(s => +s.w.toFixed(2)).join()`)))
  await key('KeyA'); await frames(); check('A on Bank 1 is Pulse again, renderer alive', (await ev('VizApp.engine.amounts.pulse')) > .05 && await alive())
  check('no NaN anywhere in the engine or the pose', (await ev(`[...VizApp.engine.values].every(Number.isFinite) && [...VizApp.groove.out].every(Number.isFinite)`)))
  const errs = logs.filter(l => !/AudioContext was not allowed/.test(l) && !/^warning: [WI]\d{4} /.test(l))
  check('no exceptions or console errors', errs.length === 0, errs.join(' | '))
}
ws.close(); proc.kill(); server?.kill()
console.log(failed ? 'groove-smoke: ' + failed + ' FAILED' : 'groove-smoke: all passed')
process.exit(failed ? 1 : 0)
