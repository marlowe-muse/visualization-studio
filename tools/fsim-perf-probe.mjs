#!/usr/bin/env node
/* Ferro Sim frame time in desktop Chrome (v0.21.0, 2026-11-30, task-1329). the player (17:30, MSI laptop, Chrome, the web
 * page): "the visualizer lab in ferro mode is super duper slow in the web version". Run on the PC:
 *   node tools/fsim-perf-probe.mjs [--angles d3d11,warp,swiftshader] [--sizes 1920x919@1,2560x1349@1.5,412x815@2.625m]
 *        [--containers round,big] [--quality -|auto,high,medium,low] [--secs 6] [--chrome <path>] [--json out.json]
 * For each renderer × window size × container × quality: a fresh page (the local www/, ?live=0), Ferro Sim on (pads
 * hidden on a desktop size, up on a phone size `m`), 3 s to settle (Auto quality gets 9 s, so it can step), then
 * `--secs` of real frames measured with the page's own requestAnimationFrame clock (mean, p50, p95, max, fps, frames
 * over 50 ms = hitches), then the renderer's GPU probe (readPixels-bracketed, smoothed). Renderers: d3d11 = the PC's
 * real GPU (GTX 980); warp = ANGLE on Direct3D WARP, the CPU rasteriser Chrome shows as "Microsoft Basic Render
 * Driver" when it cannot use the graphics card; swiftshader = Chrome's other software renderer.
 * Headless Chrome draws without a screen: the absolute numbers are the PC's, not his laptop's. */
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : d }
const chrome = opt('--chrome', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe')
const angles = opt('--angles', 'd3d11,warp').split(','), sizes = opt('--sizes', '1920x919@1,2560x1349@1.5').split(',')
const extraJs = opt('--js', ''), containers = opt('--containers', 'round,big').split(','), qualities = opt('--quality', '-').split(','), secs = +opt('--secs', '6'), jsonOut = opt('--json', null)
const ANGLE = { d3d11: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'], warp: ['--use-gl=angle', '--use-angle=d3d11-warp', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--enable-webgl', '--enable-unsafe-webgpu'], swiftshader: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }
const sleep = ms => new Promise(r => setTimeout(r, ms))
async function main() {
  const root = path.join(repo, 'www'), types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' }
  const server = await new Promise(resolve => { const s = createServer(async (req, res) => { let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html'; const file = path.join(root, p); if (!file.startsWith(root)) { res.writeHead(403).end(); return } let body; try { body = await readFile(file) } catch { res.writeHead(404).end(); return } res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }).end(body) }).listen(0, '127.0.0.1', () => resolve(s)) })
  const report = { runs: [] }
  for (const angle of angles) {
    const tmp = mkdtempSync(path.join(tmpdir(), 'fpp-')), dport = 9500 + Math.floor(Math.random() * 90)
    const proc = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + dport, '--no-first-run', '--hide-scrollbars', '--mute-audio', '--disable-gpu-vsync', '--disable-frame-rate-limit', ...(ANGLE[angle] || ANGLE.d3d11), '--user-data-dir=' + path.join(tmp, 'p'), 'about:blank'], { stdio: 'ignore' })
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
      await send('Page.addScriptToEvaluateOnNewDocument', { source: 'try { localStorage.clear(); localStorage.setItem("vizlab.legend.seen", "1") } catch (_) {}' })
      for (const size of sizes) {
        const m = /^(\d+)x(\d+)@([\d.]+)(m?)$/.exec(size); if (!m) throw new Error('bad size ' + size)
        const W = +m[1], H = +m[2], dpr = +m[3], mobile = !!m[4]
        await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: dpr, mobile, ...(mobile ? { screenOrientation: { type: 'portraitPrimary', angle: 0 } } : {}) })
        for (const cont of containers) for (const q of qualities) {
          await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?live=0' })
          await sleep(500)
          for (let i = 0; i < 80 && !(await ev('!!(window.VizApp && VizApp.state)').catch(() => false)); i++) await sleep(250)
          await sleep(600)
          // (--js: setup code run first, e.g. an experiment on VizCore.FSIM_QUALITY; a quality goes through setFsimQuality
          // when the app has it, so the canvas takes the level's pixel budget)
          const setQ = (extraJs ? extraJs + ';' : '') + (q === '-' ? '' : `if (A.setFsimQuality) A.setFsimQuality(${JSON.stringify(q)}, 'test'); else if ('quality' in A.state.fsim) A.state.fsim.quality = ${JSON.stringify(q)};`)
          await ev(`(() => { const A = VizApp; A.toggleLegend?.(false); if (A.state.pads.visible !== ${mobile}) A.togglePads(); A.setFerroSim(true, 'button'); A.state.fsim.container = ${JSON.stringify(cont)}; ${setQ} A.fsimResetFluid(); return true })()`)
          await sleep(q === 'auto' ? 9000 : 3000)
          const fr = await ev(`new Promise(res => { const t = []; let last = 0; const end = performance.now() + ${secs * 1000}; const f = ts => { if (last) t.push(ts - last); last = ts; if (performance.now() < end) requestAnimationFrame(f); else res(t) }; requestAnimationFrame(f) })`)
          const s = fr.slice().sort((a, b) => a - b), mean = fr.reduce((a, b) => a + b, 0) / Math.max(1, fr.length), pct = p => s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : null
          await ev('VizApp.gpuProbe(true)'); await sleep(2000); const st = await ev('VizApp.gpuStats()'); await ev('VizApp.gpuProbe(false)')
          const info = await ev(`(() => { const A = VizApp, d = A.diagnostics(), fi = A.ferroInfo().fsim || {}; return { gpu: d.gl && d.gl.gpu, canvas: d.canvas, css: d.css, count: fi.particles, drawn: fi.drawn, substeps: fi.substeps, grid: fi.grid, ppx: fi.pointsPerPixel, winPx: fi.winPx, quality: A.fsimQuality ? A.fsimQuality().level : null, health: A.ferroHealth ? A.ferroHealth() : null, sim: !!(A.ferroInfo().sim), error: document.getElementById('error').hidden ? null : document.getElementById('error-message').textContent.slice(0, 160) } })()`)
          const run = { angle, size, container: cont, quality: q, ...info, frames: fr.length, fps: +(1000 / mean).toFixed(1), meanMs: +mean.toFixed(1), p50Ms: +pct(.5).toFixed(1), p95Ms: +pct(.95).toFixed(1), maxMs: +s[s.length - 1].toFixed(1), hitches50: fr.filter(x => x > 50).length, gpuFrameMs: st && st.frame ? +st.frame.toFixed(2) : null }
          console.log(JSON.stringify(run)); report.runs.push(run)
        }
      }
      if (errors.length) { console.log('page errors: ' + JSON.stringify(errors.slice(0, 5))); report.errors = errors }
    } finally { try { ws?.close() } catch (_) {} try { proc.kill() } catch (_) {} await sleep(400); try { rmSync(tmp, { recursive: true, force: true }) } catch (_) {} }
  }
  server.close()
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 1))
}
main().then(() => process.exit(0), e => { console.error('fsim-perf-probe: ' + (e && e.stack || e)); process.exit(1) })
