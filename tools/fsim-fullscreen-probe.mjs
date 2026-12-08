#!/usr/bin/env node
/* Ferro Sim in full screen (v0.20.1, 2026-11-30, task-1328): is the container re-laid out or scaled, how many screen
 * pixels does one sim grid cell cover (the "magnification" of the fluid), do fingers and the 16 pull spots land where
 * they should, and what does a frame cost? Run on the PC (headless Chrome, phone emulation, the LIVE page):
 *   node tools/fsim-fullscreen-probe.mjs [--gpu] [--chrome <path>] [--containers big,round,pegs] [--shots <dir>]
 *        [--width 412 --height 815 --fs-height 860 --dpr 2.625] [--json out.json] [--check]
 * Defaults model the player’s S24 Ultra (1080 × 2340, DPR 2.625): the app area under the status and nav bars in the normal
 * view (412 × 815 CSS px) and in immersive full screen (412 × 860). For each container × {normal, full}: a fresh blob
 * settles 3 s, then it reports the window (cy, r), the container's half sizes (bx, by, sim units), the canvas
 * backing store, CSS px per sim unit and per grid cell, the container's box on screen (CSS px) and the GPU frame
 * time (renderer probe: a readPixels around the frame, smoothed, read after 2 s). Then one real CDP touch near the
 * bottom of the container (and one near the top): the held pull point is mapped back to the screen through the
 * renderer's window and must land within 4 CSS px of the finger. The pull-spot dots (bank 9, fsim.dots) must sit
 * inside the container's box. --check exits 1 on a miss, or when full screen's px per grid cell is more than
 * 1.25 × the normal view's (the fluid magnified). */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : d }
const flag = k => { const i = args.indexOf(k); if (i >= 0) { args.splice(i, 1); return true } return false }
const chrome = opt('--chrome', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'), gpu = flag('--gpu'), doCheck = flag('--check')
const width = +opt('--width', '412'), height = +opt('--height', '815'), fsHeight = +opt('--fs-height', '860'), dpr = +opt('--dpr', '2.625')
const list = opt('--containers', 'big,round,pegs').split(','), shotsDir = opt('--shots', null), jsonOut = opt('--json', null)
const CONT = { round: ['round', 'pegs'], big: ['big', 'pegs'], pegs: ['obstacles', 'pegs'], bars: ['obstacles', 'bars'], mixed: ['obstacles', 'mixed'] }
const sleep = ms => new Promise(r => setTimeout(r, ms))
let fails = 0
const check = (name, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra !== undefined ? ' · ' + JSON.stringify(extra) : '')); if (!ok) fails++ }
async function main() {
  const root = path.join(repo, 'www'), types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' }
  const server = await new Promise(resolve => { const s = createServer(async (req, res) => { let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html'; const file = path.join(root, p); if (!file.startsWith(root)) { res.writeHead(403).end(); return } let body; try { body = await readFile(file) } catch { res.writeHead(404).end(); return } res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }).end(body) }).listen(0, '127.0.0.1', () => resolve(s)) })
  const tmp = mkdtempSync(path.join(tmpdir(), 'ffs-')), dport = 9600 + Math.floor(Math.random() * 90)
  const gl = gpu ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  const proc = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + dport, '--no-first-run', '--hide-scrollbars', '--mute-audio', ...gl, '--user-data-dir=' + path.join(tmp, 'p'), 'about:blank'], { stdio: 'ignore' })
  let ws
  const report = { width, height, fsHeight, dpr, gpu, runs: [] }
  try {
    for (let i = 0; i < 80; i++) { try { await (await fetch('http://127.0.0.1:' + dport + '/json/version')).json(); break } catch { await sleep(250) } }
    const tab = await (await fetch('http://127.0.0.1:' + dport + '/json/new?about:blank', { method: 'PUT' })).json()
    ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r, { once: true }))
    let id = 0; const waiting = new Map(), errors = []
    ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); return } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text) })
    const send = (method, params) => new Promise(r => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
    const ev = async x => { const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result?.result?.value }
    const metrics = h => send('Emulation.setDeviceMetricsOverride', { width, height: h, deviceScaleFactor: dpr, mobile: true, screenOrientation: { type: 'portraitPrimary', angle: 0 } })
    await send('Runtime.enable'); await send('Page.enable')
    await metrics(height)
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 10 })
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'try { localStorage.clear(); localStorage.setItem("vizlab.legend.seen", "1") } catch (_) {}' })
    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?live=0' })
    for (let i = 0; i < 80 && !(await ev('!!window.VizApp').catch(() => false)); i++) await sleep(250)
    await sleep(800)
    // the Ferro Sim chip's switch (it also moves to bank 9, the Ferro pull pads), the pads up like on the phone
    await ev(`(() => { const A = VizApp; A.toggleLegend?.(false); if (!A.state.pads.visible) A.togglePads(); A.setFerroSim(true, 'button'); return { fsim: A.state.fsim.on, ferro: A.state.ferro.on, bank: A.state.bank } })()`)
    const info = () => ev(`(() => { const A = VizApp, fi = A.ferroInfo(), w = fi.window, c = document.querySelector('canvas'), r = c.getBoundingClientRect(), g = w && w.geo, d = A.diagnostics();
      const R = w ? w.r * r.height / 2 : 0, cx = r.left + r.width / 2, cy = r.top + r.height / 2 - (w ? w.cy : 0) * r.height / 2
      const bx = g ? g.bx : .5, by = g ? g.by : .5
      return { css: [innerWidth, innerHeight], canvas: [c.width, c.height], fullscreen: A.fullscreen, view: d.view, window: w && { r: +w.r.toFixed(4), cy: +w.cy.toFixed(4) }, bx: +bx.toFixed(4), by: +by.toFixed(4),
        box: [Math.round(cx - bx * 2 * R), Math.round(cy - by * 2 * R), Math.round(cx + bx * 2 * R), Math.round(cy + by * 2 * R)], cssPerSimUnit: +(2 * R).toFixed(1), cssPerCell: +(2 * R / 256).toFixed(3),
        sim: fi.fsim && { winPx: fi.fsim.winPx, ppx: fi.fsim.pointsPerPixel, particles: fi.fsim.particles, substeps: fi.fsim.substeps, grid: fi.fsim.grid || [256, 256] }, R, cx, cy } })()`)
    if (shotsDir) mkdirSync(shotsDir, { recursive: true })
    for (const name of list) {
      const [c, o] = CONT[name] || CONT.big
      for (const mode of ['normal', 'full']) {
        if (mode === 'full') { await ev('VizApp.setFullscreen(true, "button"); true'); await metrics(fsHeight) }
        else { await ev('VizApp.setFullscreen(false, "escape"); true'); await metrics(height) }
        await sleep(300)
        await ev(`VizApp.state.fsim.container = ${JSON.stringify(c)}; VizApp.state.fsim.obstacles = ${JSON.stringify(o)}; VizApp.state.fsim.dots = 1; VizApp.fsimResetFluid(); true`)
        await sleep(3000)
        await ev('VizApp.gpuProbe(true)'); await sleep(2500)
        const st = await ev('VizApp.gpuStats()'); await ev('VizApp.gpuProbe(false)')
        const I = await info()
        const run = { container: name, mode, ...I, gpuFrameMs: st ? +st.frame.toFixed(2) : null, frames: st ? st.frames : 0 }
        delete run.R; delete run.cx; delete run.cy
        // touches: near the bottom and the top of the container's box, on its centre line
        const touches = []
        for (const f of [.88, .12]) {
          const tx = Math.round(I.cx + I.R * .3), ty = Math.round(I.box[1] + (I.box[3] - I.box[1]) * f)
          await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: tx, y: ty, id: 1 }] }); await sleep(250)
          const p = await ev(`(() => { const A = VizApp, P = A.fsimPoints().find(p => p.kind === 'touch' && p.held); if (!P) return null; const w = A.ferroInfo().window, c = document.querySelector('canvas').getBoundingClientRect(), R = w.r * c.height / 2, cx = c.left + c.width / 2, cy = c.top + c.height / 2 - w.cy * c.height / 2; const q = VizCore.fsimToSim(P.x, P.y, w.geo && w.geo.kind !== 'round' ? w.geo : null); return { lab: [P.x, P.y], screen: [+(cx + (q[0] - .5) * 2 * R).toFixed(1), +(cy - (q[1] - .5) * 2 * R).toFixed(1)] } })()`)
          await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(250)
          const err = p ? Math.hypot(p.screen[0] - tx, p.screen[1] - ty) : null
          touches.push({ at: [tx, ty], ...p, errPx: err == null ? null : +err.toFixed(1) })
        }
        run.touches = touches
        // pull-spot dots: bank 9 shows them
        const dots = await ev(`(() => { const A = VizApp; A.fsimDots?.(); return new Promise(r => setTimeout(() => { const el = document.getElementById('fsim-dots'); r(el && !el.hidden ? Array.from(el.children).map(d => [parseFloat(d.style.left), parseFloat(d.style.top)]) : null) }, 300)) })()`)
        run.dots = dots ? { n: dots.length, minX: Math.min(...dots.map(d => d[0])), maxX: Math.max(...dots.map(d => d[0])), minY: Math.min(...dots.map(d => d[1])), maxY: Math.max(...dots.map(d => d[1])) } : null
        if (shotsDir) { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(path.join(shotsDir, 'fs-' + name + '-' + mode + '.png'), Buffer.from(r.result.data, 'base64')) }
        console.log(JSON.stringify(run)); report.runs.push(run)
        if (doCheck) {
          for (const t of touches) check(name + ' ' + mode + ': a finger at ' + t.at + ' pulls within 4 px of it', t.errPx != null && t.errPx <= 4, t)
          if (run.dots) check(name + ' ' + mode + ': the 16 pull-spot dots sit inside the container', run.dots.n === 16 && run.dots.minX >= run.box[0] && run.dots.maxX <= run.box[2] && run.dots.minY >= run.box[1] && run.dots.maxY <= run.box[3], run.dots)
        }
      }
      await ev('VizApp.setFullscreen(false, "escape"); true'); await metrics(height)
      if (doCheck) { const n = report.runs.find(r => r.container === name && r.mode === 'normal'), f = report.runs.find(r => r.container === name && r.mode === 'full'); check(name + ': full screen px per grid cell ≤ 1.25 × the normal view (not magnified)', n && f && f.cssPerCell <= 1.25 * n.cssPerCell, { normal: n?.cssPerCell, full: f?.cssPerCell }) }
    }
    check('no page errors', !errors.length, errors)
    if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 1))
  } finally { try { ws?.close() } catch (_) {} try { proc.kill() } catch (_) {} server.close(); await sleep(300); try { rmSync(tmp, { recursive: true, force: true }) } catch (_) {} }
}
main().then(() => process.exit(fails ? 1 : 0), e => { console.error('fsim-fullscreen-probe: ' + (e && e.stack || e)); process.exit(1) })
