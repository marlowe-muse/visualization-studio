#!/usr/bin/env node
/* Ferro Sim UI smoke (v0.18.0, 2026-11-28, task-1308), headless Chrome on the PC, live mode (not render mode).
 *   node tools/fsim-smoke.mjs [--gpu] [--chrome path]
 * At a phone in portrait (384 × 800), the same in landscape (800 × 384) and a desktop window: ☰ → the 💧 Ferro Sim
 * row is on screen and its pill is hit-testable and toggles the sim; Alt+Shift+M toggles it; a pointer held on the
 * window moves magnet 1 there and holds it on (the field rises while held, falls after); the Settings → Ferro Sim
 * section renders its sliders; a reload keeps the sim and its numbers. Exit 1 on a failed check. */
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
const gpu = args.includes('--gpu'), chrome = opt('--chrome', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe')
const sleep = ms => new Promise(r => setTimeout(r, ms))
let fails = 0
const check = (ok, what) => { console.log((ok ? 'PASS ' : 'FAIL ') + what); if (!ok) fails++ }
async function main() {
  const root = path.join(repo, 'www'), types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' }
  const server = await new Promise(resolve => { const s = createServer(async (req, res) => { let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html'; const file = path.join(root, p); if (!file.startsWith(root)) { res.writeHead(403).end(); return } let body; try { body = await readFile(file) } catch { res.writeHead(404).end(); return } res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }).end(body) }).listen(0, '127.0.0.1', () => resolve(s)) })
  const tmp = mkdtempSync(path.join(tmpdir(), 'fsimsmoke-')), dport = 9800 + Math.floor(Math.random() * 90)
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
    await send('Runtime.enable'); await send('Page.enable'); await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
    const url = 'http://127.0.0.1:' + server.address().port + '/?live=0'
    const open = async (w, h, clear) => {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 700 })
      if (clear) await send('Page.addScriptToEvaluateOnNewDocument', { source: 'if (!sessionStorage.getItem("smoke")) { sessionStorage.setItem("smoke", "1"); try { localStorage.clear(); localStorage.setItem("vizlab.legend.seen", "1") } catch (_) {} }' })
      await send('Page.navigate', { url }); await sleep(400)
      for (let i = 0; i < 80 && !(await ev('!!window.VizApp').catch(() => false)); i++) await sleep(250)
      await ev('VizApp.toggleLegend(false), true')
    }
    const key = async (code, k, mods) => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, code, key: k, modifiers: mods, windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0) }) }
    const tap = async (x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }) }
    await open(384, 800, true)
    for (const [w, h, name] of [[384, 800, 'phone portrait'], [800, 384, 'phone landscape'], [1280, 720, 'desktop']]) {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 700 }); await sleep(300)
      await ev(`(() => { if (document.getElementById('menu').hidden) document.getElementById('menu-toggle').click(); return true })()`); await sleep(250)
      const r = await ev(`(() => { const p = document.getElementById('fsim-pill'); if (!p) return null; p.scrollIntoView({ block: 'nearest' }); const b = p.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2, hit = document.elementFromPoint(x, y); return { x, y, w: b.width, h: b.height, inside: b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight, hit: hit === p || p.contains(hit), text: p.textContent } })()`)
      check(r && r.inside && r.hit && r.h >= 20, name + ': ☰ → Ferro Sim pill on screen and hit-testable ' + JSON.stringify(r && { w: Math.round(r.w), h: Math.round(r.h), text: r.text }))
      if (r) { await tap(r.x, r.y); await sleep(250); const on = await ev('VizApp.ferroInfo().sim'); check(on === true, name + ': tapping the pill turns Ferro Sim on'); await tap(r.x, r.y); await sleep(250); check((await ev('VizApp.ferroInfo().sim')) === false, name + ': tapping again turns it off') }
      await ev('VizApp.menu?.close?.(), true'); await sleep(150)
    }
    await send('Emulation.setDeviceMetricsOverride', { width: 384, height: 800, deviceScaleFactor: 1, mobile: true }); await sleep(300)
    await key('KeyM', 'M', 1 | 8); await sleep(300)
    check((await ev('VizApp.ferroInfo().sim')) === true, 'Alt+Shift+M turns Ferro Sim on')
    check((await ev('VizApp.state.ferro.on')) === true, '… and Ferrofluid mode with it')
    await ev("VizApp.setFerroOption('trigger', 'hits'), true")   // no beat pulses: only the finger drives magnet 1 here
    await sleep(800)
    // Hold a finger on the window's lower right: magnet 1 goes there and is held on.
    const pt = await ev(`(() => { const c = document.querySelector('canvas'), b = c.getBoundingClientRect(); return { x: b.left + b.width * .68, y: b.top + b.height * .62 } })()`)
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pt.x, y: pt.y, id: 1 }] }); await sleep(700)
    // (0.19.0: a held finger is its own pull point; 0.20.0 / task-1315: magnet 1 under finger 1 fades out while fingers
    // are down, so every finger pulls the same)
    const held = await ev('VizApp.ferroInfo().fsim'), hp = (held?.points || []).filter(p => p.kind === 'touch' && p.held)
    check(hp.length === 1 && hp[0].s > .3, 'a held finger is one pull point, pulling (' + JSON.stringify(hp) + ')')
    check(hp.length === 1 && hp[0].x > 0 && hp[0].y < 0, 'the pull point is under the finger (lower right) ' + JSON.stringify(hp[0]))
    // (it fades with τ .15 s of the app's own clock; a slow headless frame rate stretches that, so poll up to 8 s)
    let s1 = held && held.s1; for (let i = 0; i < 40 && !(s1 < .1); i++) { await sleep(200); s1 = (await ev('VizApp.ferroInfo().fsim'))?.s1 }
    check(s1 < .1, 'magnet 1 adds nothing while the finger is down (field ' + s1 + ')')
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(900)
    const after = await ev('VizApp.ferroInfo().fsim'); check(after && !(after.points || []).some(p => p.kind === 'touch' && p.held), 'lifting the finger lets it go (' + JSON.stringify(after && after.points) + ')')
    // Settings → Ferro Sim renders its sliders; a slider change and the sim survive a reload.
    const n = await ev(`(() => { VizApp.togglePanel(true); const t = document.getElementById('panel').textContent; VizApp.setParam('fsim.density', 4.2); VizApp.setFsimCount(16384); VizApp.togglePanel(false); return { head: t.includes('Ferro Sim (on)'), sliders: (t.match(/Ferro Sim:/g) || []).length } })()`)
    check(n.head && n.sliders >= 20, 'Settings shows the Ferro Sim section with its sliders ' + JSON.stringify(n))
    await sleep(800)
    await send('Page.reload', {}); await sleep(600); for (let i = 0; i < 240 && !(await ev('!!window.VizApp').catch(() => false)); i++) await sleep(250)
    const kept = await ev('({ sim: VizApp.ferroInfo().sim, density: VizApp.state.fsim.density, count: VizApp.state.fsim.count })')
    check(kept.sim === true && kept.density === 4.2 && kept.count === 16384, 'a reload keeps Ferro Sim and its numbers ' + JSON.stringify(kept))
    check(!errors.length, 'no page errors ' + errors.join(' | '))
  } finally { try { ws?.close() } catch (_) {} try { proc.kill() } catch (_) {} server.close(); await sleep(300); try { rmSync(tmp, { recursive: true, force: true }) } catch (_) {} }
  console.log(fails ? 'FAILED ' + fails : 'ALL PASS'); process.exit(fails ? 1 : 0)
}
main().catch(e => { console.error('fsim-smoke: ' + (e && e.stack || e)); process.exit(1) })
