#!/usr/bin/env node
/* Ferro Sim probe (v0.18.0, 2026-11-28, task-1308): run the sim headless and print numbers, for tuning and tests.
 *   node tools/fsim-probe.mjs [--set '{"fsim.stiffness": 20}'] [--events '[{"t":1,"pulse":1}]'] [--seconds 6]
 *        [--every .5] [--shots 0,1,2,3 --shots-out sheet.jpg] [--gpu] [--chrome <path>]
 *        [--set-file f.json] [--events-file f.json]   (v0.19.0: JSON from a file, no shell quoting; events use the
 *        render-track format, so pull / ferro events work: {"t":1,"pull":13,"hold":.5}, {"t":2,"ferro":"split-lr"})
 * Prints one JSON line per --every seconds: time, the fluid's pieces (connected blobs of ≥ 3 particles on a
 * 64² grid), centroid, lowest / highest particle, mean ρ/ρ0 and the share of the window the fluid covers,
 * then a summary. Uses the render mode's fixed timestep (1/60 s per step). Run on the PC. */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
const RT = createRequire(import.meta.url)('../www/core/render-track.js')
const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : d }
const flag = k => { const i = args.indexOf(k); if (i >= 0) { args.splice(i, 1); return true } return false }
const chrome = opt('--chrome', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe')
const setFile = opt('--set-file', null), evFile = opt('--events-file', null)
const set = Object.assign(JSON.parse(opt('--set', '{}')), setFile ? JSON.parse(readFileSync(setFile, 'utf8')) : {})
const events = RT.parseTrack({ events: evFile ? JSON.parse(readFileSync(evFile, 'utf8')) : JSON.parse(opt('--events', '[]')) }).events
const seconds = +opt('--seconds', '6'), every = +opt('--every', '.5'), gpu = flag('--gpu')
const shots = (opt('--shots', '') || '').split(',').filter(Boolean).map(Number), shotsOut = opt('--shots-out', null)
const width = +opt('--width', '360'), height = +opt('--height', '380')
const sleep = ms => new Promise(r => setTimeout(r, ms))
async function main() {
  const root = path.join(repo, 'www'), types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' }
  const server = await new Promise(resolve => { const s = createServer(async (req, res) => { let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html'; const file = path.join(root, p); if (!file.startsWith(root)) { res.writeHead(403).end(); return } let body; try { body = await readFile(file) } catch { res.writeHead(404).end(); return } res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }).end(body) }).listen(0, '127.0.0.1', () => resolve(s)) })
  const tmp = mkdtempSync(path.join(tmpdir(), 'fsimprobe-')), dport = 9900 + Math.floor(Math.random() * 90)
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
    await ev(`(() => { const A = VizApp, v = JSON.parse(JSON.stringify(A.state)); for (const k of Object.keys(v.motions)) v.motions[k].on = false; v.look.hueDrift = 0; A.applyState(v); A.toggleLegend(false); A.render.set('ferro.trigger', 'hits'); A.render.set('fsim.on', true)
      for (const [k, val] of Object.entries(${JSON.stringify(set)})) A.render.set(k, val); return true })()`)
    const dt = 1 / 60, steps = Math.round(seconds / dt), per = Math.max(1, Math.round(every / dt)), frames = []
    const evs = events.map(e => Object.assign({ done: false }, e))
    const t0 = Date.now()
    for (let i = 0; i <= steps; i++) {
      const t = i * dt
      for (const e of evs) if (!e.done && e.t <= t + 1e-9) { e.done = true; await ev(`VizApp.render.apply(${JSON.stringify(e)})`) }
      await ev(`VizApp.render.step(${i === 0 ? 0 : dt})`)
      if (i % per === 0) { const s = await ev('VizApp.fsimStats()'), f = await ev('VizApp.ferroInfo().fsim'); const line = Object.assign({ t: +t.toFixed(2), s1: f?.s1, s2: f?.s2, pts: f?.points?.length || 0 }, s); console.log(JSON.stringify(line)); frames.push(line) }
      for (const st of shots) if (Math.abs(st - t) < dt / 2) { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(path.join(tmp, 'shot-' + String(shots.indexOf(st)).padStart(3, '0') + '.png'), Buffer.from(r.result.data, 'base64')) }
    }
    console.log(JSON.stringify({ summary: true, msPerStep: +((Date.now() - t0) / steps).toFixed(1), info: await ev('VizApp.ferroInfo().fsim'), errors }))
    if (shotsOut && shots.length) {
      const cols = Math.min(shots.length, 6), rows = Math.ceil(shots.length / cols)
      await new Promise((res, rej) => { const p = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '1', '-i', path.join(tmp, 'shot-%03d.png'), '-vf', `scale=-2:200,tile=${cols}x${rows}:padding=3:color=white`, '-frames:v', '1', shotsOut], { stdio: 'inherit' }); p.on('close', c => c === 0 ? res() : rej(new Error('ffmpeg ' + c))) })
      console.log('shots → ' + shotsOut)
    }
  } finally { try { ws?.close() } catch (_) {} try { proc.kill() } catch (_) {} server.close(); await sleep(300); try { rmSync(tmp, { recursive: true, force: true }) } catch (_) {} }
}
main().then(() => process.exit(0), e => { console.error('fsim-probe: ' + (e && e.stack || e)); process.exit(1) })
