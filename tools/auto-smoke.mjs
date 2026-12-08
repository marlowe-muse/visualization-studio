#!/usr/bin/env node
/* Headless Chrome check of the AUTO VJ (run on the PC; SwiftShader, so the renderer really runs).
 *   node tools/auto-smoke.mjs [url] [--chrome path] [--shots dir]
 * With no url it serves this checkout's www/ itself (tools/serve.mjs on a free port) and opens it
 * with ?live=0 (never joins Eco's live link). Checks: the lab starts with auto off (even from a save
 * that says on), the chip / Alt+A / Ctrl+A / Auto on the Mikro (CC 35) / the live-link param all
 * toggle it, the chip shows AUTO · bar N, at 120 BPM the bars, the phrase and the hits land on the
 * grid in real time, a real key hit plays at once and puts auto in "with you" (bed kept, quieter, no
 * accents), it steps back up on a bar line after the quiet bars, Backspace and switching off behave,
 * the bank and the saved state are untouched, and nothing throws. */
import { spawn } from 'node:child_process'
import { writeFileSync, mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const args = process.argv.slice(2)
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : d }
const chrome = opt('--chrome', process.platform === 'win32' ? 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe' : 'google-chrome')
const shots = opt('--shots', null)
const sleep = ms => new Promise(r => setTimeout(r, ms))
let server = null, url = args[0]
if (!url) {
  const sport = 8950 + Math.floor(Math.random() * 40)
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
await send('Emulation.setDeviceMetricsOverride', { width: 915, height: 412, deviceScaleFactor: 1, mobile: true })
const load = async () => { await send('Page.navigate', { url }); let ready = false; for (let i = 0; i < 80 && !ready; i++) { await sleep(250); try { ready = await ev('!!(window.VizApp && document.readyState === "complete")') } catch {} } return ready }
let failed = 0
const check = (name, ok, detail = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  — ' + detail : '')); if (!ok) failed++ }
const frames = () => ev('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))')
const midi = bytes => ev(`VizApp.midi.receive(${JSON.stringify(bytes)}, 'Maschine Bridge'); true`)
const keyDown = (code, mods = {}) => ev(`window.dispatchEvent(new KeyboardEvent('keydown', Object.assign({ code: ${JSON.stringify(code)}, bubbles: true }, ${JSON.stringify(mods)}))); true`)
const keyUp = (code, mods = {}) => ev(`window.dispatchEvent(new KeyboardEvent('keyup', Object.assign({ code: ${JSON.stringify(code)}, bubbles: true }, ${JSON.stringify(mods)}))); true`)
const key = async (code, mods = {}) => { await keyDown(code, mods); await keyUp(code, mods) }
const alive = () => ev(`document.getElementById('error').hidden`)
const on = () => ev('VizApp.auto.vj.on && VizApp.state.auto.on')
const off = () => ev('!VizApp.auto.vj.on && !VizApp.state.auto.on')
const chip = () => ev(`document.getElementById('auto-chip').textContent`)
const info = () => ev('VizApp.auto.info()')
const log = (from = 0) => ev(`VizApp.auto.log.slice(${from})`)
const logLen = () => ev('VizApp.auto.log.length')
const beds = () => ev(`VizApp.engine.entries.filter(e => e.holds.concat(e.gholds).some(h => h.source === 'auto:bed')).map(e => ({ id: e.spec.id, level: Math.max(...e.holds.concat(e.gholds).filter(h => h.source === 'auto:bed').map(h => h.intensity)), value: e.value }))`)
const waitFor = async (expr, ms, step = 100) => { for (let t = 0; t < ms; t += step) { if (await ev(expr)) return true; await sleep(step) } return false }
const shot = async name => { if (!shots) return; const s = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(path.join(shots, name + '.png'), Buffer.from(s.result.data, 'base64')) }
const fresh = `localStorage.clear(); VizApp.setAuto(false, 'load'); VizApp.resetKit(); VizApp.toggleLegend(false); VizApp.applyState(VizCore.defaults(false)); VizApp.setParticles(16384); true`
let ready = await load()
check('app loaded', ready)
if (ready) {
  // A save that claims auto was on must not switch it on at start.
  await ev(`(() => { const s = JSON.parse(VizCore.serialize(VizCore.defaults(false))); s.state.auto.on = true; s.state.auto.energy = .4; localStorage.setItem('vizlab.current', JSON.stringify(s)); localStorage.setItem('vizlab.legend.seen', '1'); Storage.prototype.setItem = () => {}; return true })()`)   // (the page saves its own state as it unloads: keep ours)
  ready = await load(); await frames()
  check('a saved state with auto.on = true: the app still starts with auto OFF (and keeps the saved auto.energy)', ready && await off() && (await chip()) === 'Auto' && (await ev('VizApp.state.auto.energy')) === .4, 'chip "' + await chip() + '"')
  await ev(fresh); await frames()
  check('renderer alive, auto off by default, chip says Auto, nothing logged', await alive() && await off() && (await chip()) === 'Auto' && (await logLen()) === 0)
  check('defaults: energy .6, variety .5, favourites .6, returnBars 2, flash off', await ev(`JSON.stringify(VizApp.state.auto) === JSON.stringify({ on: false, energy: .6, variety: .5, favourites: .6, returnBars: 2, flash: false })`), await ev('JSON.stringify(VizApp.state.auto)'))
  await key('KeyA'); await frames()
  check('auto off: A on Bank 1 is still Pulse, and the scheduler stays silent', (await ev('VizApp.engine.amounts.pulse')) > .05 && (await logLen()) === 0)
  await ev(`VizApp.resetEffects(); true`)

  // ── every way to toggle ──
  await ev(`document.getElementById('auto-chip').click(); true`); await frames()
  check('the chip switches it on: AUTO · bar N, pressed, toast', await on() && /^AUTO · bar \d+$/.test(await chip()) && (await ev(`document.getElementById('auto-chip').getAttribute('aria-pressed')`)) === 'true' && (await ev(`document.getElementById('bank-toast').textContent`)) === 'AUTO on', 'chip "' + await chip() + '"')
  check('a bed is held at once (source auto:bed)', (await beds()).length >= 1, JSON.stringify(await beds()))
  await ev(`document.getElementById('auto-chip').click(); true`); await frames()
  check('the chip switches it off: Auto, beds released', await off() && (await chip()) === 'Auto' && (await beds()).length === 0)
  await key('KeyA', { altKey: true }); check('Alt+A switches it on', await on())
  await frames(); check('Alt+A did not play the A key (auto still leads, no key hold on Pulse)', (await ev('VizApp.auto.vj.state')) === 'lead' && (await ev(`VizApp.engine.byId.pulse.holds.length`)) === 0)
  await key('KeyA', { altKey: true }); check('Alt+A switches it off', await off())
  await key('KeyA', { ctrlKey: true }); check('Ctrl+A (the APK) switches it on', await on())
  await key('KeyA', { ctrlKey: true, shiftKey: true }); check('Ctrl+Shift+A switches it off', await off())
  await midi([176, 35, 127]); await midi([176, 35, 0]); check('Mikro Auto (CC 35) press switches it on; the release does nothing', await on())
  check('the Mikro Auto light is bright while it leads', (await ev('VizApp.autoLed()')) === 127)
  await midi([176, 45, 127]); await midi([176, 35, 127]); await midi([176, 35, 0]); await midi([176, 45, 0]); check('Shift + Auto switches it off', await off() && (await ev('VizApp.autoLed()')) === 0)
  await ev(`VizApp.live.apply('global', { 'auto.on': true }); true`); check('live link {"effect":"global","params":{"auto.on":true}} switches it on', await on())
  await ev(`VizApp.live.apply('global', { auto: 'off' }); true`); check('…and the alias "auto": "off" switches it off', await off())
  const plan = await ev(`(() => { const p = VizApp.live.apply('global', { 'auto.energy': .8, 'auto.variety': 2, 'auto.returnBars': 1, 'auto.nope': 1 }); return { applied: p.applied, errors: p.errors } })()`)
  check('live link sets auto.energy / auto.variety (clamped) / auto.returnBars and refuses an unknown auto.* param', plan.applied['auto.energy'] === .8 && plan.applied['auto.variety'] === 1 && plan.applied['auto.returnBars'] === 1 && plan.errors.join() === 'unknown parameter auto.nope' && (await ev('VizApp.state.auto.energy')) === .8 && (await ev('VizApp.state.auto.returnBars')) === 1, JSON.stringify(plan))
  check('the live catalogue lists auto.* in the global params, with ranges', await ev(`(() => { const g = VizCore.buildCatalogue(VizApp.state, 'x').global, f = k => g.find(p => p.key === k); return f('auto.on').type === 'bool' && f('auto.flash').type === 'bool' && f('auto.energy').min === 0 && f('auto.energy').max === 1 && f('auto.variety').max === 1 && f('auto.favourites').max === 1 && f('auto.returnBars').min === 1 && f('auto.returnBars').max === 16 })()`))
  await ev(`VizApp.toggleLegend(true); true`); await frames()
  check('the legend names Alt+A and the Mikro Auto button', await ev(`(() => { const t = document.getElementById('legend').textContent; return /Alt\\+A = AUTO VJ/.test(t) && /Auto = AUTO VJ on \\/ off/.test(t) })()`))
  await ev(`VizApp.toggleLegend(false); VizApp.menu.open(true); true`); await frames()
  check('☰ → Play has the Auto VJ row; its pill toggles it', await ev(`(() => { const row = document.querySelector('.mi-row[data-for="auto-pill"]'), pill = document.getElementById('auto-pill'); if (!row || row.closest('section').getAttribute('aria-label') !== 'Play' || !/Alt\\+A/.test(row.textContent) || pill.textContent !== 'Auto off') return false; pill.click(); const a = VizApp.auto.vj.on && /^AUTO · bar/.test(pill.textContent); pill.click(); return a && !VizApp.auto.vj.on })()`))
  await ev(`VizApp.menu.close(); true`)

  // ── it plays on the grid at 120 BPM ──
  await ev(fresh); await ev(`VizApp.setParam('metronome.bpm', 120); VizApp.setParam('auto.energy', .8); VizApp.setParam('auto.returnBars', 1); true`); await sleep(600); await frames()
  const bankBefore = await ev('VizApp.state.bank'), shapeBefore = await ev('VizApp.state.shape')
  const runMark = await logLen()
  await ev(`VizApp.setAuto(true, 'test'); true`)
  // Wait for the second phrase (4 or 8 bars = 8 or 16 s at 120 BPM).
  const gotPhrase = await waitFor(`VizApp.auto.log.slice(${runMark}).some(e => e.type === 'phrase' && e.index >= 1 && !e.retier)`, 20000, 250)
  await shot('01-auto-playing')
  const run = await log(runMark)
  const bars = run.filter(e => e.type === 'bar'), hits = run.filter(e => e.type === 'hit'), phrases = run.filter(e => e.type === 'phrase' && !e.retier), sec = run.find(e => e.type === 'section')
  check('it reached the next phrase: a section, phrases, bars and hits were emitted', gotPhrase && !!sec && phrases.length >= 2 && bars.length >= 4 && hits.length >= 4, bars.length + ' bars, ' + hits.length + ' hits, section bank ' + sec?.bank + ' ' + sec?.bars + ' bars in phrases of ' + sec?.phraseBars)
  check('bars are bar lines (every 4 beats), phrases start on a phrase boundary', bars.every(b => b.at % 4 === 0) && bars.every((b, i) => i === 0 || b.at - bars[i - 1].at === 4) && phrases.every(p => p.at % (4 * sec.phraseBars) === 0), phrases.map(p => p.at).join())
  check('every hit sits on the 16th grid; every bar has its "one"', hits.every(h => Number.isInteger(h.at * 4)) && bars.filter(b => b.at > 0).every(b => hits.some(h => h.at === b.at)), hits.slice(0, 12).map(h => h.id + '@' + h.at).join(' '))
  // Real time: bar lines 2.000 s apart at 120 BPM, each event within a few frames of its grid time.
  // lab = the lab's beat position at the moment it was played, beat = the grid position it belongs to (bar 1 is logged when it is switched on, mid-bar).
  const late = run.filter(e => (e.type === 'bar' && e.at > 0) || e.type === 'hit').map(e => (e.lab - e.beat) * .5)
  const gaps = bars.slice(2).map((b, i) => b.t - bars[i + 1].t), maxLate = Math.max(...late), minLate = Math.min(...late)
  check('at 120 BPM the bar lines are 2 s apart in real time', gaps.every(g => Math.abs(g - 2) < .25), gaps.map(g => g.toFixed(3)).join(' '))
  check('events fire on their grid position: never early, a frame or two late at most (under half a beat on SwiftShader)', minLate > -1e-6 && maxLate < .25, 'lateness ' + minLate.toFixed(3) + ' … ' + maxLate.toFixed(3) + ' s')
  check('no more than two hits on any 16th', Object.values(hits.reduce((m, h) => { m[h.at] = (m[h.at] || 0) + 1; return m }, {})).every(n => n <= 2))
  check('no strobe / flicker effect was played or held (auto.flash is off)', await ev(`VizApp.auto.log.slice(${runMark}).filter(e => e.type === 'hit' || e.type === 'hold').every(e => !['s', '-'].includes(VizCore.AUTO_ROLES[e.id].cls))`))
  await waitFor(`VizApp.engine.entries.filter(e => e.holds.concat(e.gholds).some(h => h.source === 'auto:bed')).every(e => e.value > .02)`, 1500, 50)   // (a bed taken on this very frame has no envelope yet)
  const held = await beds(), i1 = await info()
  check('the bed is held and visible in the engine; the chip counts bars', held.length >= 1 && held.every(b => b.value > .02) && i1.bar >= 4 && (await chip()) === 'AUTO · bar ' + i1.bar, JSON.stringify(held) + ' chip "' + await chip() + '"')
  check('auto did not touch the bank; lastPlayed is not auto\'s', (await ev('VizApp.state.bank')) === bankBefore && (await ev('VizApp.state.lastPlayed')) === null)
  check('while it runs, the saved state says auto off', await ev(`VizCore.parsePreset(VizCore.serialize(VizApp.state)).auto.on === false && JSON.parse(VizCore.serialize(VizApp.state)).state.auto.on === false`))
  check('renderer alive with auto playing', await alive(), await ev(`document.getElementById('error-message').textContent`))

  // ── hand-back: his hit plays at once, auto follows, then steps back up ──
  await waitFor(`VizApp.auto.vj.state === 'lead' && (VizApp.syncClock.pos % 4) > .6 && (VizApp.syncClock.pos % 4) < 1.6`, 4000, 30)
  const before = await beds()
  const played = await ev(`(() => { const mark = VizApp.auto.log.length; window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyS', bubbles: true })); return { mark, value: VizApp.engine.byId.shock.energy, last: VizApp.state.lastPlayed?.id } })()`), mark = played.mark
  await frames()
  const after = await beds(), st = await ev('VizApp.auto.vj.state')
  check('a key hit plays at once (S = Shockwave, full strength, it is the last played)', played.value > .5 && played.last === 'shock', 'energy ' + played.value.toFixed(2))
  check('auto steps back on the next frame: state "follow", chip "· with you", Mikro light dim', st === 'follow' && / · with you$/.test(await chip()) && (await ev('VizApp.autoLed()')) === 16 && (await ev(`document.getElementById('auto-chip').dataset.state`)) === 'follow', 'chip "' + await chip() + '"')
  check('the bed keeps going, quieter (× ' + await ev('VizCore.AUTO_FOLLOW') + ')', after.length === before.length && after.every(a => { const b = before.find(x => x.id === a.id); return b && a.level < b.level * .6 && a.level > 0 }), JSON.stringify(before.map(b => [b.id, +b.level.toFixed(2)])) + ' → ' + JSON.stringify(after.map(b => [b.id, +b.level.toFixed(2)])))
  await sleep(1200)   // still holding S
  check('while he holds the key auto plays no accents', (await log(mark)).filter(e => e.type === 'hit').length === 0)
  await keyUp('KeyS')
  const back = await waitFor(`VizApp.auto.vj.state === 'lead'`, 7000, 50)
  const ret = (await log(mark)).filter(e => e.type === 'state'), quietHits = (await log(mark)).filter(e => e.type === 'hit')
  const lead = ret.find(e => e.state === 'lead'), follow = ret.find(e => e.state === 'follow')
  check('after the quiet bars (auto.returnBars = 1) it steps back up, on a bar line', back && !!lead && lead.at % 4 === 0 && lead.at - follow.at >= 4, 'follow at beat ' + follow?.at.toFixed(2) + ', lead again at ' + lead?.at)
  check('no accent was played between his hit and the step up', quietHits.every(h => h.at >= lead.at), quietHits.slice(0, 4).map(h => h.id + '@' + h.at).join(' '))
  const resumed = await waitFor(`VizApp.auto.log.slice(${mark}).some(e => e.type === 'hit')`, 6000, 100)
  check('the accents come back, the chip is plain again, the light bright', resumed && /^AUTO · bar \d+$/.test(await chip()) && (await ev('VizApp.autoLed()')) === 127, 'chip "' + await chip() + '"')
  const lv = await beds()
  check('the bed is back at its level', lv.length >= 1 && lv.some(a => { const b = before.find(x => x.id === a.id); return !b || a.level > b.level * .8 }), JSON.stringify(lv.map(b => [b.id, +b.level.toFixed(2)])))
  // A Mikro pad hands back the same way.
  await midi([144, 36, 110]); await frames(); await midi([128, 36, 0])
  check('a Mikro pad hit plays (Pulse) and auto follows', (await ev('VizApp.engine.amounts.pulse')) > .05 && (await ev('VizApp.auto.vj.state')) === 'follow')
  // Backspace clears everything; the bed returns on a bar line.
  await key('Backspace'); await frames()
  check('Backspace (clear) while auto is on: nothing held for the moment', (await beds()).length === 0)
  check('…and the bed is put back on the next bar line', await waitFor(`VizApp.engine.entries.some(e => e.holds.concat(e.gholds).some(h => h.source === 'auto:bed'))`, 4000, 100))
  // Gate mode on top: auto keeps playing, his held key is a gate.
  await ev(`VizApp.setGate(true, 'load'); true`); await sleep(2600)
  check('gate mode with auto on: still playing, renderer alive', await on() && await alive() && (await beds()).length >= 1)
  await ev(`VizApp.setGate(false, 'load'); true`)

  // ── off stops everything ──
  await waitFor(`VizApp.auto.vj.state === 'lead'`, 8000, 100)
  const offMark = await logLen()
  await key('KeyA', { altKey: true }); await frames()
  const offEvents = await log(offMark)
  check('Alt+A off: every bed released, chip Auto, toast AUTO off', await off() && (await beds()).length === 0 && offEvents.some(e => e.type === 'release') && offEvents.at(-1).state === 'off' && (await chip()) === 'Auto' && (await ev(`document.getElementById('bank-toast').textContent`)) === 'AUTO off')
  const quietMark = await logLen(); await sleep(5000)
  check('nothing more is played after it is off (2 bars)', (await logLen()) === quietMark)
  check('the cloud has come to rest (no envelope left from auto)', (await ev(`Math.max(...VizApp.engine.values)`)) < .06, 'max envelope ' + (await ev(`Math.max(...VizApp.engine.values)`)).toFixed(3))
  check('bank unchanged; the keys play as before (A = Pulse)', (await ev('VizApp.state.bank')) === bankBefore && await (async () => { await key('KeyA'); await frames(); return (await ev('VizApp.engine.amounts.pulse')) > .05 })())
  check('no NaN anywhere in the engine', await ev(`[...VizApp.engine.values].every(Number.isFinite)`))
  void shapeBefore
  const errs = logs.filter(l => !/AudioContext was not allowed/.test(l) && !/^warning: [WI]\d{4} /.test(l))
  check('no exceptions or console errors', errs.length === 0, errs.join(' | '))
}
ws.close(); proc.kill(); server?.kill()
console.log(failed ? 'auto-smoke: ' + failed + ' FAILED' : 'auto-smoke: all passed')
process.exit(failed ? 1 : 0)
