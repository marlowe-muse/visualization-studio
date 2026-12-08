#!/usr/bin/env node
/* Ferro Sim v0.19.0 smoke (2026-11-28, task-1313): the real input paths on a phone-sized page. Run on the PC.
 *   node tools/fsim-pads-smoke.mjs [--gpu] [--chrome <path>]
 * Checks: the sim switches the pads to 9 · Ferro pull (and back), pad labels, the 16 dots, the speed chip; three
 * touch points held on the window at once (CDP touch events) = three pull points, lifting = none held; a touch
 * cancel lets go; on-screen pad (pointer), key A, a MIDI note-on / note-off (app.midi.receive) and the live link
 * (app.live.apply) each make a point that lets go; Ferro FX pads; Let go clears everything. Exit 1 on a failure. */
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
const flag = k => { const i = args.indexOf(k); if (i >= 0) { args.splice(i, 1); return true } return false }
const chrome = opt('--chrome', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'), gpu = flag('--gpu')
const sleep = ms => new Promise(r => setTimeout(r, ms))
let fails = 0
const check = (name, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra !== undefined ? ' · ' + JSON.stringify(extra) : '')); if (!ok) fails++ }
async function main() {
  const root = path.join(repo, 'www'), types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' }
  const server = await new Promise(resolve => { const s = createServer(async (req, res) => { let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html'; const file = path.join(root, p); if (!file.startsWith(root)) { res.writeHead(403).end(); return } let body; try { body = await readFile(file) } catch { res.writeHead(404).end(); return } res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }).end(body) }).listen(0, '127.0.0.1', () => resolve(s)) })
  const tmp = mkdtempSync(path.join(tmpdir(), 'fsimpads-')), dport = 9700 + Math.floor(Math.random() * 90)
  const gl = gpu ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  const proc = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + dport, '--no-first-run', '--hide-scrollbars', '--mute-audio', ...gl, '--user-data-dir=' + path.join(tmp, 'p'), 'about:blank'], { stdio: 'ignore' })
  let ws
  try {
    for (let i = 0; i < 80; i++) { try { await (await fetch('http://127.0.0.1:' + dport + '/json/version')).json(); break } catch { await sleep(250) } }
    const tab = await (await fetch('http://127.0.0.1:' + dport + '/json/new?about:blank', { method: 'PUT' })).json()
    ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r, { once: true }))
    let id = 0; const waiting = new Map(), errors = []
    ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); return } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text) })
    const send = (method, params) => new Promise(r => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
    const ev = async x => { const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result?.result?.value }
    await send('Runtime.enable'); await send('Page.enable')
    await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 2, mobile: true, screenOrientation: { type: 'portraitPrimary', angle: 0 } })
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'try { localStorage.clear(); localStorage.setItem("vizlab.legend.seen", "1") } catch (_) {}' })
    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?live=0' })
    for (let i = 0; i < 80 && !(await ev('!!(window.VizApp && VizApp.state)').catch(() => false)); i++) await sleep(250)
    const frames = n => sleep(n * 40)
    await ev(`(() => { const A = VizApp; A.toggleLegend?.(false); A.setBank(3, 'button'); if (!A.state.pads.visible) A.togglePads(); return true })()`)
    await ev(`VizApp.setFerroSim(true, 'button')`); await frames(10)
    const st = await ev(`(() => { const A = VizApp, pads = [...document.querySelectorAll('#pads .pad')]; return { bank: A.state.bank, chip: document.getElementById('bank-chip').textContent, labels: pads.map(p => p.querySelector('span').textContent), dots: !document.getElementById('fsim-dots').hidden && document.querySelectorAll('#fsim-dots i').length, speed: !document.getElementById('fsim-speed').hidden && document.getElementById('fsim-speed').textContent, speedV: A.state.fsim.speed } })()`)
    check('sim on → Bank 9 · Ferro pull', st.bank === 9 && /Ferro pull/.test(st.chip), st.chip)
    check('pads labelled by spot (top-left ↖ first, bottom-right ↘ last)', st.labels[0] === '↖' && st.labels[15] === '↘', st.labels.join(''))
    check('16 dots shown', st.dots === 16, st.dots)
    check('speed chip shows the default', st.speed && st.speedV === .4, st.speed)
    // 3 fingers on the window at once (above the pads), then a 4th, then lift all
    const win = await ev(`(() => { const r = document.getElementById('cloud').getBoundingClientRect(), w = VizApp.ferroInfo().window, R = w.r * r.height / 2; return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 - (w.cy || 0) * r.height / 2, R } })()`)
    const at = (x, y, i) => ({ x: win.cx + x * win.R, y: win.cy - y * win.R, id: i, radiusX: 4, radiusY: 4, force: 1 })
    const tp = [at(-.6, 0, 1), at(.6, 0, 2), at(0, .5, 3)]
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: tp }); await frames(6)
    let pts = await ev(`VizApp.fsimPoints().filter(p => p.kind === 'touch')`)
    check('three fingers = three held pull points', pts.length === 3 && pts.every(p => p.held), pts.map(p => [p.x, p.y]))
    check('each point where its finger is', pts.some(p => p.x < -.4) && pts.some(p => p.x > .4) && pts.some(p => p.y > .3))
    await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [at(-.8, -.2, 1), at(.6, 0, 2), at(0, .5, 3)] }); await frames(4)
    pts = await ev(`VizApp.fsimPoints().filter(p => p.kind === 'touch')`)
    check('a finger moving moves its point', pts.some(p => p.x < -.7 && p.y < -.1), pts.map(p => [p.x, p.y]))
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at(-.8, -.2, 1), at(.6, 0, 2), at(0, .5, 3), at(0, -.5, 4), at(.3, .3, 5)] }); await frames(4)
    check('five fingers = five points', (await ev(`VizApp.fsimPoints().filter(p => p.kind === 'touch' && p.held).length`)) === 5)
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await frames(4)
    check('lifting every finger: no held point', (await ev(`VizApp.fsimPoints().filter(p => p.held).length`)) === 0)
    await sleep(3500)
    check('… and the released points fade out', (await ev(`VizApp.fsimPoints().length`)) === 0, await ev(`VizApp.fsimPoints()`))
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at(.2, .2, 7)] }); await frames(3)
    await send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }); await frames(3)
    check('a touch cancel lets go', (await ev(`VizApp.fsimPoints().filter(p => p.held).length`)) === 0)
    // on-screen pad: pointer down on the top-left pad, then up
    const padXY = await ev(`(() => { const b = [...document.querySelectorAll('#pads .pad')][0].getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2] })()`)
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: padXY[0], y: padXY[1], id: 11 }] }); await frames(3)
    pts = await ev(`VizApp.fsimPoints().filter(p => p.kind === 'pad')`)
    check('on-screen top-left pad pulls the top-left spot while held', pts.length === 1 && pts[0].held && pts[0].x < 0 && pts[0].y > 0 && /fpull-12$/.test(pts[0].id), pts)
    check('its dot lights', await ev(`document.querySelector('#fsim-dots i[data-i="12"]').classList.contains('lit')`))
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await frames(3)
    check('pad up lets go (after the minimum hold)', (await ev(`VizApp.fsimPoints().filter(p => p.held).length`)) === 0)
    await sleep(3200)
    // keyboard: A = pad 1 (bottom-left)
    await send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyA', key: 'a', windowsVirtualKeyCode: 65 }); await frames(3)
    pts = await ev(`VizApp.fsimPoints().filter(p => p.held)`)
    check('key A pulls the bottom-left spot', pts.length === 1 && pts[0].held && pts[0].x < 0 && pts[0].y < 0, pts)
    await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyA', key: 'a', windowsVirtualKeyCode: 65 }); await frames(3)
    check('key up lets go', (await ev(`VizApp.fsimPoints().filter(p => p.held).length`)) === 0)
    // MIDI: a 30 ms drum-pad note on pad 16 (note 36 + 15): still pulling .3 s later (padHold), then fades
    await ev(`(() => { const n = VizApp.state.midi.baseNote + 15; VizApp.midi.receive([0x99, n, 110], 'Smoke pad'); setTimeout(() => VizApp.midi.receive([0x89, n, 0], 'Smoke pad'), 30); return true })()`)
    await sleep(300)
    pts = await ev(`VizApp.fsimPoints().filter(p => /fpull-15$/.test(p.id))`)
    check('a short MIDI drum note: a visible tug (still pulling after .3 s at the top-right)', pts.length === 1 && pts[0].s > .3 && pts[0].x > 0 && pts[0].y > 0 && !pts[0].held, pts)
    await sleep(3500)
    // live link: hold spot 6, release; a tug at x, y; the FX verbs
    await ev(`VizApp.live.apply('global', { 'fsim.spotHold': 6 })`); await frames(3)
    check('live link fsim.spotHold = held pull', (await ev(`VizApp.fsimPoints().filter(p => p.held).length`)) === 1)
    await ev(`VizApp.live.apply('global', { 'fsim.spotHold': 0 })`); await frames(3)
    check('live link fsim.spotHold 0 releases', (await ev(`VizApp.fsimPoints().filter(p => p.held).length`)) === 0)
    await ev(`VizApp.live.apply('global', { 'fsim.tugX': -.5, 'fsim.tugY': .5 })`); await frames(2)
    check('live link tug at x, y', (await ev(`VizApp.fsimPoints().some(p => p.x === -.5 && p.y === .5)`)))
    // Ferro FX bank: pads by label
    await ev(`VizApp.live.apply('global', { 'fsim.bank': 'fx' })`); await frames(3)
    const fxl = await ev(`[...document.querySelectorAll('#pads .pad span')].map(s => s.textContent)`)
    check('fsim.bank fx → Bank 10 · Ferro FX pads', (await ev('VizApp.state.bank')) === 10 && fxl.includes('Split ↔') && fxl.includes('Let go'), fxl)
    for (const [verb, test] of [['fsim.splitLR', 'VizApp.fsimPoints().filter(p => p.id.startsWith("sp")).length === 2'], ['fsim.spikesNow', 'VizApp.ferroInfo().fsim.spikeBurst > 0'], ['fsim.orbitCW', 'VizApp.fsimPoints().length >= 3'], ['fsim.push', 'VizApp.fsimPoints().some(p => p.sign < 0)']]) { await ev(`VizApp.live.apply('global', { '${verb}': true })`); await frames(3); check('live link ' + verb, await ev(test)) }
    await ev(`VizApp.live.apply('global', { 'fsim.letGo': true })`); await frames(2)
    check('Let go: no point, magnets 1 and 2 off', (await ev(`(() => { const f = VizApp.ferroInfo().fsim; return VizApp.fsimPoints().length === 0 && f.s1 === 0 && f.s2 === 0 })()`)))
    // speed chip tap
    await ev(`document.getElementById('fsim-speed').click()`); check('speed chip tap → .6', (await ev('VizApp.state.fsim.speed')) === .6)
    // sim off → the bank comes back (Bank 3)
    await ev(`VizApp.setBank(9, 'button')`); await ev(`VizApp.setFerroSim(false, 'button')`); await frames(3)
    check('sim off → back to Bank 3', (await ev('VizApp.state.bank')) === 3 && (await ev(`document.getElementById('fsim-dots').hidden`)))
    check('no page errors', !errors.length, errors)
  } finally { try { ws?.close() } catch (_) {} try { proc.kill() } catch (_) {} server.close(); await sleep(300); try { rmSync(tmp, { recursive: true, force: true }) } catch (_) {} }
}
main().then(() => process.exit(fails ? 1 : 0), e => { console.error('fsim-pads-smoke: ' + (e && e.stack || e)); process.exit(1) })
