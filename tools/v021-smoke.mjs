#!/usr/bin/env node
/* v0.21.0 (2026-11-30, task-1329) browser smoke for the player’s three asks, in real Chrome on the PC (desktop window
 * 1920 × 919 like his laptop page, the local www/, ?live=0):
 *   node tools/v021-smoke.mjs [--angle d3d11|warp|swiftshader] [--chrome <path>]
 * 1. Quality: the Settings → Ferro Sim "Quality" select exists (Auto default); the level and canvas the app reports; on
 *    a software GPU (--angle warp) Auto starts at Low and the notice names the Chrome setting.
 * 2. Let go held: Bank 10 · Ferro FX, the Let go key held down with REAL key events (CDP Input.dispatchKeyEvent) for
 *    3 s while a Ferro pull pad is pressed and a finger touches: relax stays 1, no pull point is active; on key up it
 *    eases back (relax < 1, falling) and a new pull works. A quick tap = one relax time. The same through a MIDI-style
 *    source and through Gate mode (no double handling: one hold, one release).
 * 3. Slider: strip mode Time, "→" held then released: springs back with the switch off, stays at full with "Slider
 *    stays where I leave it" on (ticked through the real Settings checkbox), and the switch survives a reload. A
 *    Settings range (fsim.speed) moved with an input event keeps its value across a panel re-render and a reload.
 * Exits 1 on any failed check. */
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : d }
const chrome = opt('--chrome', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'), angle = opt('--angle', 'd3d11')
const ANGLE = { d3d11: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'], warp: ['--use-gl=angle', '--use-angle=d3d11-warp', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'], swiftshader: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }
const sleep = ms => new Promise(r => setTimeout(r, ms))
let fails = 0
const check = (name, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra !== undefined ? ' · ' + JSON.stringify(extra) : '')); if (!ok) fails++ }
async function main() {
  const root = path.join(repo, 'www'), types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' }
  const server = await new Promise(resolve => { const s = createServer(async (req, res) => { let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html'; const file = path.join(root, p); if (!file.startsWith(root)) { res.writeHead(403).end(); return } let body; try { body = await readFile(file) } catch { res.writeHead(404).end(); return } res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }).end(body) }).listen(0, '127.0.0.1', () => resolve(s)) })
  const tmp = mkdtempSync(path.join(tmpdir(), 'v21-')), dport = 9700 + Math.floor(Math.random() * 90)
  const proc = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + dport, '--no-first-run', '--hide-scrollbars', '--mute-audio', ...(ANGLE[angle] || ANGLE.d3d11), '--user-data-dir=' + path.join(tmp, 'p'), 'about:blank'], { stdio: 'ignore' })
  let ws
  try {
    for (let i = 0; i < 80; i++) { try { await (await fetch('http://127.0.0.1:' + dport + '/json/version')).json(); break } catch { await sleep(250) } }
    const tab = await (await fetch('http://127.0.0.1:' + dport + '/json/new?about:blank', { method: 'PUT' })).json()
    ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r, { once: true }))
    let id = 0; const waiting = new Map(), errors = []
    ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); return } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text) })
    const send = (method, params) => new Promise(r => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
    const ev = async x => { const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result?.result?.value }
    const key = async (type, code, k) => send('Input.dispatchKeyEvent', { type, code, key: k || code, windowsVirtualKeyCode: { ArrowRight: 39, ArrowLeft: 37 }[code] || (code.startsWith('Key') ? code.charCodeAt(3) : code.startsWith('Digit') ? code.charCodeAt(5) : 0) })
    await send('Runtime.enable'); await send('Page.enable')
    await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 919, deviceScaleFactor: 1, mobile: false })
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 10 })
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'try { if (!sessionStorage.getItem("v21")) { localStorage.clear(); sessionStorage.setItem("v21", "1") } localStorage.setItem("vizlab.legend.seen", "1") } catch (_) {}' })
    const load = async () => { await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?live=0' }); await sleep(500); for (let i = 0; i < 80 && !(await ev('!!(window.VizApp && VizApp.state)').catch(() => false)); i++) await sleep(250); await sleep(700) }
    await load()
    check('version 0.21.0', (await ev('window.VIZLAB_VERSION')) === '0.21.0')
    await ev(`(() => { const A = VizApp; A.toggleLegend?.(false); if (A.state.pads.visible) A.togglePads(); A.setFerroSim(true, 'button'); return true })()`)
    await sleep(2500)
    // ---- 1. quality
    const q = await ev('VizApp.fsimQuality()')
    console.log('quality: ' + JSON.stringify(q))
    check('quality defaults to Auto', q.setting === 'auto')
    if (angle === 'd3d11') check('a real GPU starts Auto at High (full canvas 1920 × 919)', q.level === 'high' && q.canvas[0] === 1920 && !q.software, q)
    else { check('a software GPU is recognised and Auto runs at Low', q.software && q.level === 'low', q); check('the notice names the Chrome setting', /graphics acceleration/.test(await ev('document.getElementById("notice").textContent'))) }
    await ev('VizApp.togglePanel(true); true'); await sleep(300)
    const sel = await ev(`(() => { const l = Array.from(document.querySelectorAll('#panel label')).find(l => l.textContent === 'Quality'); const s = l && document.getElementById(l.htmlFor); return s ? { value: s.value, options: Array.from(s.options).map(o => o.value) } : null })()`)
    check('Settings → Ferro Sim has a Quality select: Auto / High / Medium / Low', sel && sel.value === 'auto' && sel.options.join() === 'auto,high,medium,low', sel)
    await ev(`(() => { const l = Array.from(document.querySelectorAll('#panel label')).find(l => l.textContent === 'Quality'), s = document.getElementById(l.htmlFor); s.value = 'low'; s.dispatchEvent(new Event('change', { bubbles: true })); s.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
    await sleep(800)
    const ql = await ev('VizApp.fsimQuality()')
    check('choosing Low in Settings: level low, 8k particles, a smaller canvas', ql.setting === 'low' && ql.level === 'low' && ql.canvas[0] < 1920 && (await ev('VizApp.ferroInfo().fsim.particles')) === 8192, { canvas: ql.canvas })
    await ev(`VizApp.setFsimQuality('auto'); VizApp.togglePanel(false); true`); await sleep(1500)
    // ---- 2. held Let go (Bank 10 · Ferro FX, a real key)
    await ev('VizApp.setBank(10, "test"); true'); await sleep(200)
    const lgCode = await ev(`(() => { const m = VizCore.keymapFor(VizApp.state, 10); return Object.keys(m).find(c => m[c] && m[c].id === 'ffx-letgo') || null })()`)
    check('Let go has a key in Bank 10', !!lgCode, lgCode)
    const pullOn = `VizApp.fsimPad('fpull-5', 1, 'midi:test:1', true)`, st = `(() => { const s = VizApp.ferroInfo().fsim; return { held: VizApp.fsimLetGoHeld(), relax: s.relax, active: s.points.filter(p => p.s > .004).length, s1: s.s1 } })()`
    await key('keyDown', lgCode); await sleep(150)
    const during = []
    for (let i = 0; i < 6; i++) { if (i === 1) { await ev(pullOn); await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 900, y: 450, id: 1 }] }) } await sleep(500); during.push(await ev(st)) }
    check('Let go held 3 s: still held, no pull point active (a pad and a finger pressed meanwhile), magnet 1 off', during.every(d => d.held && d.active === 0 && d.s1 < .01), during)
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await ev(`VizApp.fsimPadRelease('fpull-5', 'midi:test:1')`)
    await key('keyUp', lgCode); await sleep(100)
    const after = await ev(st)
    check('key up: the hold ends and the relax eases back from 1', !after.held && after.relax > .8 && after.relax < 1, after)
    await ev(pullOn); await sleep(400); const pulls = await ev(st); await ev(`VizApp.fsimPadRelease('fpull-5', 'midi:test:1')`)
    check('after the release a pull works again', pulls.active >= 1, pulls)
    // MIDI-style source and gate mode: one hold, one release
    await ev('VizApp.setGate(true, "test"); true')
    await ev(`VizApp.fire('ffx-letgo', 1, 'midi:Maschine:9:52', true)`); await sleep(600)
    const g1 = await ev(st)
    await ev(`VizApp.release('ffx-letgo', 'midi:Maschine:9:52')`); await sleep(50)
    const g2 = await ev(st)
    check('Gate mode + a MIDI pad: held while down, released on note-off (no double handling)', g1.held && !g2.held, { g1, g2 })
    await ev('VizApp.setGate(false, "test"); true')
    // ---- 3. the slider
    await ev(`VizApp.setStripMode('time', false); true`)
    const strip = async () => { await key('keyDown', 'ArrowRight'); await sleep(500); const a = await ev('VizApp.stripInfo().amount'); await key('keyUp', 'ArrowRight'); await sleep(900); return [a, await ev('VizApp.stripInfo().amount')] }
    const off = await strip()
    check('switch off (default): the strip springs back on release', off[0] > .9 && off[1] < .01, off)
    await ev('VizApp.togglePanel(true); true'); await sleep(300)
    const ticked = await ev(`(() => { const l = Array.from(document.querySelectorAll('#panel label')).find(l => l.textContent.trim().startsWith('Slider stays where I leave it: the touch strip')); const c = l && (l.querySelector('input') || document.getElementById(l.htmlFor)); if (!c) return null; c.click(); return c.checked })()`)
    check('Settings → Ferro Sim: the "Slider stays where I leave it" switch ticks', ticked === true, ticked)
    if (ticked !== true) console.log('labels: ' + JSON.stringify(await ev(`[!document.getElementById('panel').hidden, Array.from(document.querySelectorAll('#panel label')).map(l => l.textContent).filter(t => /lider/.test(t))]`)))
    await ev('VizApp.togglePanel(false); true')
    const on = await strip()
    check('switch on: the strip stays where it was left', on[0] > .9 && on[1] > .9, on)
    // a Settings range keeps its value across a re-render and a reload
    await ev('VizApp.togglePanel(true); true'); await sleep(300)
    await ev(`(() => { const r = document.getElementById('param-fsim-speed'); r.value = '0.85'; r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })); VizApp.panel.render(); return true })()`)
    const rr = await ev(`[VizApp.state.fsim.speed, +document.getElementById('param-fsim-speed').value]`)
    check('a Settings range (fsim.speed) keeps its value after a panel re-render', rr[0] === .85 && rr[1] === .85, rr)
    await sleep(800)
    await load()
    const kept = await ev(`[VizApp.state.strip.hold, VizApp.state.fsim.speed, VizApp.state.fsim.quality]`)
    check('after a reload: the switch, the range and the quality are kept', kept[0] === 1 && kept[1] === .85 && kept[2] === 'auto', kept)
    check('no page errors', !errors.length, errors.slice(0, 3))
  } finally { try { ws?.close() } catch (_) {} try { proc.kill() } catch (_) {} server.close(); await sleep(300); try { rmSync(tmp, { recursive: true, force: true }) } catch (_) {} }
}
main().then(() => process.exit(fails ? 1 : 0), e => { console.error('v021-smoke: ' + (e && e.stack || e)); process.exit(1) })
