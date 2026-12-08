#!/usr/bin/env node
/* Ferrofluid on a phone screen (v0.18.1, 2026-11-28, task-1311): is the fluid where the user can see it?
 *   node tools/ferro-view-probe.mjs [--gpu] [--chrome <path>] [--width 360 --height 780 --dpr 3]
 *        [--scenario all|rest|…|sim] [--seconds 6] [--shot-b64] [--mediump-int16]
 * Opens the lab like the phone does (portrait, DPR 3, touch, the same 65 536-particle phone count), with the
 * state from the player’s report (shape Water droplet, Bank 2 · Spikes, Pads view on, Eco's live overrides: every
 * effect speed 8, decayScale .125, morphTime .25, fast motions), switches Ferrofluid on (preset I, or Ferro Sim),
 * plays Supernova once, lets it settle, then screenshots the page and counts the fluid's ink pixels (dark
 * pixels inside the round window): all of them, the ones a user can see (between the top bar and the pads)
 * and the ones hidden behind the pad grid. Prints one JSON line per scenario. Run on the PC (pc-run.sh).
 * --mediump-int16 models a phone GPU that stores mediump ints in 16 bits (GLSL ES 3.00 makes int / uint mediump
 * by default in FRAGMENT shaders): in every fragment shader that does not declare `precision highp int`, the
 * integer hash fh / fr keeps only 16 bits. A desktop GPU runs mediump as 32-bit, so without this the PC cannot
 * show the phone's path. */
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
const FS = createRequire(import.meta.url)('../www/core/ferro-sim.js')
const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : d }
const flag = k => { const i = args.indexOf(k); if (i >= 0) { args.splice(i, 1); return true } return false }
const chrome = opt('--chrome', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe')
const width = +opt('--width', '360'), height = +opt('--height', '780'), dpr = +opt('--dpr', '3'), seconds = +opt('--seconds', '6')
const which = opt('--scenario', 'all'), gpu = flag('--gpu'), shotB64 = flag('--shot-b64'), int16 = flag('--mediump-int16')
// The 16-bit model: injected before the page loads; it rewrites the hash in fragment shaders without highp int.
// v0.19.0 (task-1313): it also lists every fragment shader that uses an int (loops over the Ferro Sim magnet
// points, texelFetch, ivec2) without declaring precision highp int (window.__int16Missing; must stay empty).
const INT16 = `(() => { const P = WebGL2RenderingContext.prototype, src = P.shaderSource, cmp = P.compileShader, held = new WeakMap()
  P.shaderSource = function (sh, s) { held.set(sh, s); return src.call(this, sh, s) }
  P.compileShader = function (sh) { let s = held.get(sh)
    if (s && this.getShaderParameter(sh, this.SHADER_TYPE) === this.FRAGMENT_SHADER) { window.__int16Frag = (window.__int16Frag || 0) + 1; if (/\\b(int|ivec[234]|uint|uvec[234])\\b/.test(s) && !/precision\\s+highp\\s+int/.test(s)) (window.__int16Missing = window.__int16Missing || []).push(s.slice(0, 120)) }
    if (s && this.getShaderParameter(sh, this.SHADER_TYPE) === this.FRAGMENT_SHADER && !/precision\\s+highp\\s+int/.test(s) && s.includes('float fh(uint x)')) {
      s = s.replace(/float fh\\(uint x\\)\\{[^}]*\\}/, 'float fh(uint x){x&=0xFFFFu;x^=x>>16;x=(x*0x7feb352du)&0xFFFFu;x^=x>>15;x=(x*0x846ca68bu)&0xFFFFu;x^=x>>16;return float(x)*(1./4294967296.);}')
        .replace(/float fr\\(uint id,uint s\\)\\{return fh\\(([^;]*)\\);\\}/, 'float fr(uint id,uint s){return fh(($1)&0xFFFFu);}')
      window.__int16 = (window.__int16 || 0) + 1; src.call(this, sh, s) }
    return cmp.call(this, sh) } })()`
const sleep = ms => new Promise(r => setTimeout(r, ms))
const SCENARIOS = [
  { id: 'rest', pads: true, sim: false, preset: 'I' },
  { id: 'rest-F', pads: true, sim: false, preset: 'F' },
  { id: 'rest-P1', pads: true, sim: false, preset: 'P1' },
  { id: 'rest-P2', pads: true, sim: false, preset: 'P2' },
  { id: 'pads-off', pads: false, sim: false, preset: 'I' },
  { id: 'hits', pads: true, sim: false, preset: 'I', trigger: 'hits' },
  { id: 'sim', pads: true, sim: true, preset: 'I' },
  // v0.19.0: the sim with three held pull points, a Ferro pull pad tap and the Ferro FX (Split, Spikes, Orbit, Push)
  { id: 'sim-multi', pads: true, sim: true, preset: 'I', multi: true },
  // v0.20.0 (task-1315): the containers, pads up: the whole container and the fluid above the pads
  { id: 'sim-big', pads: true, sim: true, preset: 'I', container: 'big' },
  { id: 'sim-pegs', pads: true, sim: true, preset: 'I', container: 'obstacles', obstacles: 'pegs' },
  { id: 'sim-bars', pads: true, sim: true, preset: 'I', container: 'obstacles', obstacles: 'bars' },
  { id: 'sim-mixed', pads: true, sim: true, preset: 'I', container: 'obstacles', obstacles: 'mixed', multi: true }
].filter(s => which === 'all' || which.split(',').includes(s.id))
function ffmpeg(argv, input) {
  return new Promise((res, rej) => { const p = spawn('ffmpeg', argv, { stdio: ['pipe', 'pipe', 'inherit'] }); const out = []; p.stdout.on('data', d => out.push(d)); p.on('close', c => c === 0 ? res(Buffer.concat(out)) : rej(new Error('ffmpeg ' + c))); if (input) p.stdin.end(input); else p.stdin.end() })
}
async function main() {
  const root = path.join(repo, 'www'), types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' }
  const server = await new Promise(resolve => { const s = createServer(async (req, res) => { let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html'; const file = path.join(root, p); if (!file.startsWith(root)) { res.writeHead(403).end(); return } let body; try { body = await readFile(file) } catch { res.writeHead(404).end(); return } res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }).end(body) }).listen(0, '127.0.0.1', () => resolve(s)) })
  const tmp = mkdtempSync(path.join(tmpdir(), 'ferroview-')), dport = 9800 + Math.floor(Math.random() * 90)
  const gl = gpu ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  const proc = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + dport, '--no-first-run', '--hide-scrollbars', '--mute-audio', ...gl, '--user-data-dir=' + path.join(tmp, 'p'), 'about:blank'], { stdio: 'ignore' })
  let ws, failed = false
  try {
    for (let i = 0; i < 80; i++) { try { await (await fetch('http://127.0.0.1:' + dport + '/json/version')).json(); break } catch { await sleep(250) } }
    for (const sc of SCENARIOS) {
      const tab = await (await fetch('http://127.0.0.1:' + dport + '/json/new?about:blank', { method: 'PUT' })).json()
      ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r, { once: true }))
      let id = 0; const waiting = new Map(), errors = []
      ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); return } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text) })
      const send = (method, params) => new Promise(r => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
      const ev = async x => { const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result?.result?.value }
      await send('Runtime.enable'); await send('Page.enable')
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: true, screenOrientation: { type: 'portraitPrimary', angle: 0 } })
      await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
      await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 17; SM-S928U) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36' })
      await send('Page.addScriptToEvaluateOnNewDocument', { source: 'try { localStorage.clear(); localStorage.setItem("vizlab.legend.seen", "1") } catch (_) {}' })
      if (int16) await send('Page.addScriptToEvaluateOnNewDocument', { source: INT16 })
      await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?live=0' })
      for (let i = 0; i < 80 && !(await ev('!!(window.VizApp && VizApp.state)').catch(() => false)); i++) await sleep(250)
      await ev(`(() => { const A = VizApp, v = JSON.parse(JSON.stringify(A.state))
        v.shape = 10; v.bank = 2; v.decayScale = .125; v.morphTime = .25
        for (const [k, s] of Object.entries({ rotate: .5, breathe: 6, swirl: 6, wave: 6, orbit: 6, tumble: 6, shimmer: 6 })) if (v.motions[k]) v.motions[k].speed = s
        for (const k of Object.keys(v.effects)) if (v.effects[k] && 'speed' in v.effects[k]) v.effects[k].speed = 8
        v.metronome.bpm = 120; v.pads.visible = ${sc.pads}
        A.applyState(v); A.toggleLegend?.(false)
        if (${sc.sim}) A.setFerroSim(true, 'button'); else { A.setFerro(true, 'button'); A.setFerroPreset(${JSON.stringify(sc.preset)}, 'button') }
        if (${JSON.stringify(sc.trigger || '')}) A.setFerroOption('trigger', ${JSON.stringify(sc.trigger || '')})
        if (${JSON.stringify(sc.container || '')}) A.setFsimContainer(${JSON.stringify(sc.container || 'round')}, ${JSON.stringify(sc.obstacles || 'pegs')}, 'panel')
        A.fire('explode', .9, 'pad', false); return true })()`)
      if (sc.multi) await ev(`(() => { const A = VizApp; A.fsimSpot({ x: -.6, y: 0 }, { hold: true, key: 'probe:a' }); A.fsimSpot({ x: .6, y: 0 }, { hold: true, key: 'probe:b' }); A.fsimSpot({ x: 0, y: .6 }, { hold: true, key: 'probe:c' })
        A.hitPad(12, .9, 'probe', false); A.fsimFx('split-lr', 1); A.fsimFx('spikes', 1); A.fsimFx('orbit-cw', 1); A.fsimFx('push', 1); return A.fsimPoints().length })()`)
      await sleep(seconds * 1000)
      const geo = await ev(`(() => { const A = VizApp, c = document.getElementById('cloud').getBoundingClientRect(), pads = document.getElementById('pads'), hud = document.querySelector('.hud'), hs = document.querySelector('.hud-status')
        const padsTop = pads && !pads.hidden && getComputedStyle(pads).display !== 'none' ? pads.getBoundingClientRect().top : null
        const hudBottom = Math.max(hud ? hud.getBoundingClientRect().bottom : 0, hs ? hs.getBoundingClientRect().bottom : 0)
        const info = A.ferroInfo(), win = info.window || {}
        return { canvas: [c.left, c.top, c.width, c.height], padsTop, hudBottom, win, phoneParticles: A.state.particles, preset: info.preset, sim: info.sim, centroid: info.centroid, pieces: info.pieces, health: A.ferroHealth ? A.ferroHealth() : null, diag: A.diagnostics ? A.diagnostics() : null, int16Patched: window.__int16 || 0, int16Frag: window.__int16Frag || 0, int16Missing: window.__int16Missing || [], points: A.fsimPoints ? A.fsimPoints().length : null, bank: A.state.bank } })()`)
      const shot = await send('Page.captureScreenshot', { format: 'png' }), png = Buffer.from(shot.result.data, 'base64')
      const W = Math.round(width * dpr), H = Math.round(height * dpr)
      const gray = await ffmpeg(['-loglevel', 'error', '-i', 'pipe:0', '-vf', `scale=${W}:${H}`, '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'], png)
      // The window on screen: centre = the canvas centre shifted by cy (NDC, + up); radius = r × half the canvas height.
      const [cl, ct, cw, ch] = geo.canvas, r = (geo.win.r || .9) * ch / 2, cx = cl + cw / 2, cy = ct + ch / 2 - (geo.win.cy || 0) * ch / 2
      let total = 0, visible = 0, behindPads = 0, behindHud = 0
      // v0.20.0: a Ferro Sim container (Big / Obstacles) is tested by its φ (core fsimSdf), not the circle
      const cg = geo.win.geo && geo.win.geo.kind !== 'round' ? geo.win.geo : null
      const toSim = (X, Y) => [.5 + (X - cx) / r * .5, .5 - (Y - cy) / r * .5]
      const box = cg ? { top: cy - (cg.by * 2) * r, bottom: cy + (cg.by * 2) * r, left: cx - (cg.bx * 2) * r, right: cx + (cg.bx * 2) * r } : null
      for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
        const X = x / dpr, Y = y / dpr
        if (cg) { const q = toSim(X, Y); if (FS.fsimSdf(cg, q[0], q[1]) > -.01) continue } else if ((X - cx) ** 2 + (Y - cy) ** 2 > (r * .97) ** 2) continue
        if (gray[y * W + x] > 70) continue
        total++
        if (geo.padsTop != null && Y >= geo.padsTop) behindPads++
        else if (Y <= geo.hudBottom) behindHud++
        else visible++
      }
      if (int16 && geo.int16Missing.length) errors.push('fragment shaders using int without highp int: ' + geo.int16Missing.length)
      const containerOnScreen = box ? { box: [box.left, box.top, box.right, box.bottom].map(Math.round), aboveThePads: geo.padsTop == null || box.bottom <= geo.padsTop + 1, belowTheBar: box.top >= geo.hudBottom - 1, shareOfFreeHeight: geo.padsTop != null ? +((box.bottom - box.top) / (geo.padsTop - geo.hudBottom)).toFixed(3) : null, shareOfWidth: +((box.right - box.left) / geo.canvas[2]).toFixed(3) } : null
      const line = { scenario: sc.id, container: containerOnScreen, int16: int16 ? geo.int16Patched : null, int16Frag: int16 ? geo.int16Frag : null, int16Missing: int16 ? geo.int16Missing : null, points: geo.points, bank: geo.bank, ink: { total, visible, behindPads, behindHud }, visibleShare: total ? +(visible / total).toFixed(3) : 0, window: { centreY: Math.round(cy), radius: Math.round(r), r: geo.win.r, cy: geo.win.cy ?? 0 }, padsTop: geo.padsTop && Math.round(geo.padsTop), hudBottom: Math.round(geo.hudBottom), particles: geo.phoneParticles, centroid: geo.centroid, pieces: geo.pieces, health: geo.health, diag: geo.diag, errors }
      console.log(JSON.stringify(line))
      // Settings → 15 / Diagnostics shows the same lines (first scenario only).
      if (sc === SCENARIOS[0]) { await ev('VizApp.togglePanel(true)'); await sleep(1500); console.log('PANEL ' + JSON.stringify(await ev(`(() => { const el = document.getElementById('diag-lines'); return el ? el.textContent : null })()`))); await ev('VizApp.togglePanel(false)') }
      if (errors.length) failed = true
      if (shotB64) { const jpg = await ffmpeg(['-loglevel', 'error', '-i', 'pipe:0', '-vf', 'scale=270:-2', '-q:v', '6', '-f', 'mjpeg', 'pipe:1'], png); console.log('SHOT ' + sc.id + ' ' + jpg.toString('base64')) }
      try { await send('Page.close') } catch (_) {}
      try { ws.close() } catch (_) {}
    }
  } finally { try { ws?.close() } catch (_) {} try { proc.kill() } catch (_) {} server.close(); await sleep(300); try { rmSync(tmp, { recursive: true, force: true }) } catch (_) {} }
  if (failed) process.exitCode = 1
}
main().then(() => process.exit(process.exitCode || 0), e => { console.error('ferro-view-probe: ' + (e && e.stack || e)); process.exit(1) })
