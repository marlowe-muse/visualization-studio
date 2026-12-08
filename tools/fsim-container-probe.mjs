#!/usr/bin/env node
/* Ferro Sim containers (v0.20.0, 2026-11-28, task-1315): does the fluid stay in the container and out of every
 * obstacle, whatever is thrown at it? Run on the PC (headless Chrome).
 *   node tools/fsim-container-probe.mjs [--containers round,big,pegs,bars,mixed] [--seconds 14] [--width 384 --height 832]
 *        [--count 32768] [--speed 1] [--shots <dir>] [--gpu] [--chrome <path>] [--check]
 * For each container: a fresh blob (checked: spawned in free space), then every Ferro FX at full strength (Push,
 * Squeeze, Split ↔ / ↕, Orbit ↻ / ↺, Spikes, Swirl, Stir, Shake, Flip and back, all 16 pull pads held at once,
 * two far fingers) fired over the run at --speed (1 = the fast v0.18 time: the hardest case), on the render mode's
 * fixed 1/60 s step. Every particle is read back and tested against the container's φ (≤ 0 = free space): the
 * count outside (in a wall or inside an obstacle), non-finite, the worst φ. --shots writes a PNG per container
 * at the end. --check exits 1 unless 100 % are inside and finite at spawn, mid-run and the end. */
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
const width = +opt('--width', '384'), height = +opt('--height', '832'), seconds = +opt('--seconds', '14'), count = +opt('--count', '32768'), speed = +opt('--speed', '1')
const shotsDir = opt('--shots', null)
const CONT = { round: ['round', 'pegs'], big: ['big', 'pegs'], pegs: ['obstacles', 'pegs'], bars: ['obstacles', 'bars'], mixed: ['obstacles', 'mixed'] }
const list = opt('--containers', 'round,big,pegs,bars,mixed').split(',').filter(k => CONT[k])
const sleep = ms => new Promise(r => setTimeout(r, ms))
let fails = 0
const check = (name, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra !== undefined ? ' · ' + JSON.stringify(extra) : '')); if (!ok) fails++ }
// the barrage: [t, render-track event] (intensity 1 = the strongest a pad sends)
const FX = ['push', 'squeeze', 'split-lr', 'split-ud', 'orbit-cw', 'orbit-ccw', 'spikes', 'swirl', 'stir', 'shake', 'flip', 'push', 'split-lr', 'flip']
async function main() {
  const root = path.join(repo, 'www'), types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' }
  const server = await new Promise(resolve => { const s = createServer(async (req, res) => { let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html'; const file = path.join(root, p); if (!file.startsWith(root)) { res.writeHead(403).end(); return } let body; try { body = await readFile(file) } catch { res.writeHead(404).end(); return } res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }).end(body) }).listen(0, '127.0.0.1', () => resolve(s)) })
  const tmp = mkdtempSync(path.join(tmpdir(), 'fcont-')), dport = 9700 + Math.floor(Math.random() * 90)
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
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'try { localStorage.clear(); localStorage.setItem("vizlab.legend.seen", "1") } catch (_) {}' })
    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?live=0&render=1' })
    for (let i = 0; i < 80 && !(await ev('!!window.VizApp').catch(() => false)); i++) await sleep(250)
    await ev(`(() => { const A = VizApp, v = JSON.parse(JSON.stringify(A.state)); for (const k of Object.keys(v.motions)) v.motions[k].on = false; v.look.hueDrift = 0; A.applyState(v); A.toggleLegend(false); A.render.set('ferro.trigger', 'hits'); A.render.set('fsim.on', true); A.render.set('fsim.count', ${count}); A.render.set('fsim.speed', ${speed}); return true })()`)
    if (shotsDir) mkdirSync(shotsDir, { recursive: true })
    const dt = 1 / 60, steps = Math.round(seconds / dt)
    for (const name of list) {
      const [c, o] = CONT[name]
      await ev(`VizApp.render.set('fsim.container', ${JSON.stringify(c)}); VizApp.render.set('fsim.obstacles', ${JSON.stringify(o)}); VizApp.fsimResetFluid(); true`)
      for (let i = 0; i < 3; i++) await ev(`VizApp.render.step(${i ? dt : 0})`)
      const spawnC = await ev('VizApp.fsimContainment()')
      const evs = []; FX.forEach((n, k) => evs.push({ t: .8 + k * (seconds - 3) / FX.length, kind: 'ffx', name: n, intensity: 1, id: 'f' + k, hold: true }))
      evs.push({ t: seconds * .45, kind: 'pulls' }); evs.push({ t: seconds * .45 + 1.5, kind: 'unpulls' })
      evs.push({ t: seconds * .7, kind: 'tug', x: -.95, y: .95 }); evs.push({ t: seconds * .7, kind: 'tug', x: .95, y: -.95 })
      let mid = null, worst = { outside: 0, nonFinite: 0, worst: -1 }
      for (let i = 0; i <= steps; i++) {
        const t = i * dt
        for (const e of evs) if (!e.done && e.t <= t + 1e-9) { e.done = true
          if (e.kind === 'ffx') { await ev(`VizApp.render.apply(${JSON.stringify(e)})`); evs.push({ t: t + .6, kind: 'unffx', id: e.id }) }
          else if (e.kind === 'unffx') await ev(`VizApp.render.apply(${JSON.stringify(e)})`)
          else if (e.kind === 'pulls') await ev(`(() => { for (let k = 0; k < 16; k++) VizApp.fsimSpot(k, { hold: true, intensity: 1, key: 'probe:' + k }); return true })()`)
          else if (e.kind === 'unpulls') await ev(`(() => { for (let k = 0; k < 16; k++) VizApp.fsimSpotRelease('probe:' + k); return true })()`)
          else if (e.kind === 'tug') await ev(`VizApp.fsimSpot({ x: ${e.x}, y: ${e.y} }, { hold: false, intensity: 1 })`)
        }
        await ev(`VizApp.render.step(${i === 0 ? 0 : dt})`)
        if (i % 30 === 0 && i) { const r = await ev('VizApp.fsimContainment()'); if (r) { worst.outside = Math.max(worst.outside, r.outside); worst.nonFinite = Math.max(worst.nonFinite, r.nonFinite); worst.worst = Math.max(worst.worst, r.worst) } if (Math.abs(t - seconds / 2) < .26) mid = r }
      }
      const endC = await ev('VizApp.fsimContainment()'), stats = await ev('VizApp.fsimStats()')
      if (shotsDir) { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(path.join(shotsDir, 'container-' + name + '.png'), Buffer.from(r.result.data, 'base64')) }
      const out = { container: name, spawn: spawnC, mid, end: endC, worstDuring: worst, pieces: stats?.pieces }
      console.log(JSON.stringify(out))
      if (doCheck) {
        check(name + ': the fresh blob spawns in free space (0 outside)', spawnC && spawnC.outside === 0 && spawnC.nonFinite === 0, spawnC)
        check(name + ': 100 % inside the container and outside every obstacle, all finite, sampled every .5 s under every Ferro FX', worst.outside === 0 && worst.nonFinite === 0, worst)
        check(name + ': and at the end', endC && endC.outside === 0 && endC.nonFinite === 0, endC)
      }
    }
    check('no page errors', !errors.length, errors)
  } finally { try { ws?.close() } catch (_) {} try { proc.kill() } catch (_) {} server.close(); await sleep(300); try { rmSync(tmp, { recursive: true, force: true }) } catch (_) {} }
}
main().then(() => process.exit(fails ? 1 : 0), e => { console.error('fsim-container-probe: ' + (e && e.stack || e)); process.exit(1) })
