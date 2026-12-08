#!/usr/bin/env node
/* Ferro Sim multi-touch probe (v0.20.0, 2026-11-28, task-1314). Run on the PC.
 *   node tools/ferro-touch-probe.mjs [--gpu] [--chrome <path>] [--width 384 --height 832] [--no-pads]
 *        [--set '{"ferro.trigger":"hits"}'] [--scenes one,two,swipe,three] [--hold 4] [--json out.json] [--check]
 * the player (voice 2026-11-28 22:54, on the S24 Ultra with 0.19.0): "it doesn't seem like the more than one finger
 * touching and swiping is working". This drives the LIVE page (normal animation loop, phone emulation, the pads
 * up) with REAL multi-touch: CDP Input.dispatchTouchEvent with 1, 2 and 3 simultaneous touchPoints (down, each
 * finger swiping its own way, then up one at a time), not synthetic PointerEvent objects. For each scene:
 *   - the page's own pointer events, counted by capture listeners (down / move per finger, pointercancel,
 *     lostpointercapture), so a lost or cancelled finger shows;
 *   - the pull points the controller holds (VizApp.fsimPoints) and how far each is from its finger;
 *   - the fluid (read back from the GPU): spread, bounding box width, pieces and the two biggest pieces' sizes.
 *   - v0.20.0: per pull point (VizApp.fsimProbe) its strength, the mean pull it exerts on the fluid now and the
 *     share of the fluid within .3 (lab units) of it, and magnet 1's (which sat under finger 1 up to 0.19.0).
 * --check exits 1 unless: N fingers = N held touch points, each within .03 of its finger while swiping, no
 * cancel and no capture lost while a finger is still down, lifting one finger at a time drops one point each, the
 * fingers pull EQUALLY (same strength; magnet 1 under finger 1 ≤ 10 % of a finger; with two fingers on symmetric
 * paths each holds a comparable share of the fluid and its mean stays near the middle), two fingers spread the blob
 * clearly more than one, two swiping apart split it into 2 sizeable pieces, three make three lobes, and a finger
 * held far from the blob draws fluid to it within 2 s. Every scene starts from a fresh blob that has settled for 3 s.
 * --set '{"fsim.container":"big"}' (or fsim.obstacles) picks a container. */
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
const flag = k => { const i = args.indexOf(k); if (i >= 0) { args.splice(i, 1); return true } return false }
const chrome = opt('--chrome', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'), gpu = flag('--gpu')
const width = +opt('--width', '384'), height = +opt('--height', '832'), noPads = flag('--no-pads'), doCheck = flag('--check')
// --set: JSON, or k=v,k=v (shell-friendly)
const setArg = opt('--set', '{}'), set = setArg.trim().startsWith('{') ? JSON.parse(setArg) : Object.fromEntries(setArg.split(',').map(kv => kv.split('=')).map(([k, v]) => [k, isNaN(+v) ? v : +v])), hold = +opt('--hold', '4'), jsonOut = opt('--json', null)
const scenes = opt('--scenes', 'one,oneR,two,swipe,three,far').split(',').filter(Boolean)
const sleep = ms => new Promise(r => setTimeout(r, ms))
let fails = 0
const check = (name, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra !== undefined ? ' · ' + JSON.stringify(extra) : '')); if (!ok) fails++ }
// Finger paths in the window's own units (lab -1..1 of the window radius; y up). Each: [from, to] (a swipe) or a
// fixed point. The blob rests at the bottom of the window before each scene.
const SCENES = {
  one: [[[-.1, -.55], [-.45, .15]]],
  oneR: [[[.1, -.55], [.45, .15]]],   // finger 2's path of "two", alone
  far: [[[0, .8], [0, .8]]],          // one finger held still at the top, far from the resting blob
  two: [[[-.1, -.55], [-.45, .15]], [[.1, -.55], [.45, .15]]],
  swipe: [[[-.08, -.6], [-.7, .05]], [[.08, -.6], [.7, .05]]],
  // three fingers put down ON the resting blob (paths relative to its centre: rel) and pulled apart 120° from each other
  three: { rel: true, paths: [[[-.06, .03], [-.55, -.3]], [[.06, .03], [.55, -.3]], [[0, -.05], [0, .6]]] }
}
async function main() {
  const root = path.join(repo, 'www'), types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' }
  const server = await new Promise(resolve => { const s = createServer(async (req, res) => { let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html'; const file = path.join(root, p); if (!file.startsWith(root)) { res.writeHead(403).end(); return } let body; try { body = await readFile(file) } catch { res.writeHead(404).end(); return } res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }).end(body) }).listen(0, '127.0.0.1', () => resolve(s)) })
  const tmp = mkdtempSync(path.join(tmpdir(), 'ftouch-')), dport = 9600 + Math.floor(Math.random() * 90)
  const gl = gpu ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  const proc = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + dport, '--no-first-run', '--hide-scrollbars', '--mute-audio', ...gl, '--user-data-dir=' + path.join(tmp, 'p'), 'about:blank'], { stdio: 'ignore' })
  let ws
  const report = { width, height, pads: !noPads, set, hold, scenes: {} }
  try {
    for (let i = 0; i < 80; i++) { try { await (await fetch('http://127.0.0.1:' + dport + '/json/version')).json(); break } catch { await sleep(250) } }
    const tab = await (await fetch('http://127.0.0.1:' + dport + '/json/new?about:blank', { method: 'PUT' })).json()
    ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r, { once: true }))
    let id = 0; const waiting = new Map(), errors = []
    ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); return } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text) })
    const send = (method, params) => new Promise(r => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
    const ev = async x => { const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result?.result?.value }
    await send('Runtime.enable'); await send('Page.enable')
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 3, mobile: true, screenOrientation: { type: 'portraitPrimary', angle: 0 } })
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 10 })
    // The page's own view of the pointers (capture phase on window: sees every event before the app's handlers).
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.clear(); localStorage.setItem("vizlab.legend.seen", "1") } catch (_) {}
      window.__pc = { down: {}, move: {}, up: 0, cancel: 0, lost: 0, lostEarly: 0, got: 0, primary: {}, live: {} };
      for (const n of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture', 'gotpointercapture']) window.addEventListener(n, e => { const c = window.__pc;
        if (n === 'pointerdown') { c.down[e.pointerId] = (c.down[e.pointerId] || 0) + 1; c.primary[e.pointerId] = e.isPrimary; c.live[e.pointerId] = 1 } else if (n === 'pointermove') c.move[e.pointerId] = (c.move[e.pointerId] || 0) + 1
        else if (n === 'pointerup') { c.up++; delete c.live[e.pointerId] } else if (n === 'pointercancel') { c.cancel++; delete c.live[e.pointerId] } else if (n === 'lostpointercapture') { c.lost++; if (c.live[e.pointerId]) c.lostEarly++ } else c.got++ }, true)` })
    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/?live=0' })
    for (let i = 0; i < 80 && !(await ev('!!(window.VizApp && VizApp.state)').catch(() => false)); i++) await sleep(250)
    await ev(`(() => { const A = VizApp; A.toggleLegend?.(false); if (${!noPads} !== !!A.state.pads.visible) A.togglePads(); return true })()`)
    await ev(`VizApp.setFerroSim(true, 'button')`); await sleep(400)
    for (const [k, v] of Object.entries(set)) await ev(`(() => { const k = ${JSON.stringify(k)}, v = ${JSON.stringify(v)}; if (k === 'fsim.container') return VizApp.setFsimContainer(v, null, 'load'); if (k === 'fsim.obstacles') return VizApp.setFsimContainer(null, v, 'load'); const [a, b] = k.split('.'); VizApp.state[a][b] = v; VizApp.changed?.(); return true })()`)
    report.version = await ev('window.VIZLAB_VERSION')
    report.gl = await ev('VizApp.diagnostics().gl')
    const geo = async () => ev(`(() => { const r = document.getElementById('cloud').getBoundingClientRect(), w = VizApp.ferroInfo().window, R = w.r * r.height / 2; return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 - (w.cy || 0) * r.height / 2, R, aspect: r.width / r.height } })()`)
    const fluid = async () => { const h = await ev('VizApp.ferroHealth()'), s = await ev('VizApp.fsimStats()'); return { spread: h?.spread, boxW: h ? +(h.box[2] - h.box[0]).toFixed(3) : null, boxH: h ? +(h.box[3] - h.box[1]).toFixed(3) : null, mean: h?.mean, pieces: s?.pieces, pieceCells: s?.pieceCells?.slice(0, 3) } }
    for (const name of scenes) {
      const sc = SCENES[name]; if (!sc) { console.log('skip unknown scene ' + name); continue }
      let paths = Array.isArray(sc) ? sc : sc.paths
      await ev('VizApp.fsimResetFluid()'); await ev('(() => { const c = window.__pc; c.down = {}; c.move = {}; c.up = c.cancel = c.lost = c.lostEarly = c.got = 0; c.primary = {}; c.live = {}; return true })()')
      await sleep(3000)
      const g = await geo(), at = (p, i) => ({ x: g.cx + p[0] * g.R, y: g.cy - p[1] * g.R, id: i + 1, radiusX: 6, radiusY: 6, force: .5 })
      const rest = await fluid()
      if (sc.rel && rest.mean) { const c = rest.mean, cl = v => Math.max(-.85, Math.min(.85, v)); paths = paths.map(p => p.map(q => [cl(q[0] + c[0]), cl(q[1] + c[1])])) }
      const pts = paths.map(p => p[0])
      // fingers land one after another (40 ms apart, as real fingers do), each on its own touchStart
      for (let i = 0; i < pts.length; i++) { await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts.slice(0, i + 1).map(at) }); await sleep(40) }
      const steps = 25, track = []
      for (let k = 1; k <= steps; k++) {
        const f = k / steps, cur = paths.map(p => [p[0][0] + (p[1][0] - p[0][0]) * f, p[0][1] + (p[1][1] - p[0][1]) * f])
        await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: cur.map(at) }); await sleep(40)
        if (k % 5 === 0) {
          await ev('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))')   // the moves reach the page at the next frame
          const held = (await ev(`VizApp.fsimPoints().filter(p => p.kind === 'touch' && p.held)`)) || []
          const err = cur.map(c => held.length ? Math.min(...held.map(p => Math.hypot(p.x - c[0], p.y - c[1]))) : 9)
          track.push({ f: +f.toFixed(2), held: held.length, maxErr: +Math.max(...err).toFixed(3) })
        }
      }
      const end = paths.map(p => p[1])
      const samples = []
      // per finger (matched to the nearest pull point): strength a, mean pull on the fluid, the fluid's share near it
      const perFinger = async () => { const pr = (await ev('VizApp.fsimProbe(.3)')) || [], m1 = pr.find(p => p.m1) || null, pts = pr.filter(p => !p.m1)
        return { m1: m1 && { a: m1.a, force: m1.force, x: m1.x, y: m1.y }, fingers: end.map(e => { const p = pts.slice().sort((a, b) => Math.hypot(a.x - e[0], a.y - e[1]) - Math.hypot(b.x - e[0], b.y - e[1]))[0]; return p ? { a: p.a, force: p.force, near: p.near, err: +Math.hypot(p.x - e[0], p.y - e[1]).toFixed(3) } : null }) } }
      for (let s = 1; s <= hold; s++) { await sleep(1000); samples.push(Object.assign({ t: s }, await fluid(), { held: (await ev(`VizApp.fsimPoints().filter(p => p.kind === 'touch' && p.held).length`)) }, await perFinger())) }
      const info = await ev('VizApp.ferroInfo().fsim')
      // lift one finger at a time
      const lifts = []
      // (CDP: a touchEnd that carries the lifted point releases just that finger, as Puppeteer's touch handles do;
      // 0.20.0 probe fix: the first version left the point out of a touchMove, which Chrome ignores)
      for (let i = end.length - 1; i >= 0; i--) { await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [at(end[i], i)] }); await sleep(150); lifts.push(await ev(`VizApp.fsimPoints().filter(p => p.kind === 'touch' && p.held).length`)) }
      const pc = await ev('window.__pc')
      const out = { fingers: paths.length, rest, track, samples, last: samples[samples.length - 1], s1: info?.s1, s2: info?.s2, lifts, pointer: pc, touch: info?.touch, container: info?.container }
      report.scenes[name] = out
      console.log(name + ': ' + JSON.stringify(out))
    }
    report.errors = errors
    if (doCheck) {
      for (const [name, r] of Object.entries(report.scenes)) {
        check(name + ': every finger reached the page (pointerdown per id)', Object.keys(r.pointer.down).length === r.fingers, r.pointer.down)
        check(name + ': no pointercancel, no capture lost while a finger is down', r.pointer.cancel === 0 && r.pointer.lostEarly === 0, { cancel: r.pointer.cancel, lostEarly: r.pointer.lostEarly, lost: r.pointer.lost })
        check(name + ': ' + r.fingers + ' finger(s) = ' + r.fingers + ' held pull point(s) while swiping', r.track.every(t => t.held === r.fingers), r.track.map(t => t.held))
        check(name + ': each point follows its own finger (≤ .03)', r.track.every(t => t.maxErr <= .03), r.track.map(t => t.maxErr))
        check(name + ': lifting one at a time drops one point each', r.lifts.every((n, i) => n === r.fingers - 1 - i), r.lifts)
      }
      // EQUAL fingers (v0.20.0): same strength; magnet 1 (under finger 1 up to 0.19.0) adds ≤ 10 % of a finger
      for (const [name, r] of Object.entries(report.scenes)) { if (r.fingers < 2) continue; const L = r.last, a = L.fingers.map(f => Math.abs(f?.a || 0)), mx = Math.max(...a)
        check(name + ': every finger pulls with the same strength (±5 %)', Math.min(...a) >= .95 * mx, a)
        check(name + ': magnet 1 adds ≤ 10 % of a finger at finger 1', Math.abs(L.m1?.a || 0) <= .1 * mx, { m1: L.m1, finger: mx })
        check(name + ': each finger holds a comparable share of the fluid (min ≥ .4 × max)', Math.min(...L.fingers.map(f => f.near)) >= .4 * Math.max(...L.fingers.map(f => f.near)), L.fingers.map(f => f.near)) }
      for (const name of ['two', 'swipe']) { const L = report.scenes[name]?.last; if (L) check(name + ': symmetric fingers keep the fluid centred (|mean x| ≤ .15)', Math.abs(L.mean[0]) <= .15, L.mean) }
      { const two = report.scenes.two?.last, oneR = report.scenes.oneR?.last
        if (two && oneR) check('finger two pulls like a lone finger at the same spot (its pull on the fluid ≥ .5 × the lone finger\'s)', two.fingers[1].force >= .5 * oneR.fingers[0].force, { asSecond: two.fingers[1], alone: oneR.fingers[0] }) }
      { const th = report.scenes.three?.last; if (th) check('three fingers make three lobes (each ≥ 8 % of the fluid near its finger)', th.fingers.every(f => f.near >= .08), th.fingers.map(f => f.near)) }
      { const far = report.scenes.far; if (far) check('a finger held far from the blob draws fluid to it within 2 s (≥ 10 % near it)', far.samples.slice(0, 2).some(s => s.fingers[0].near >= .1), far.samples.map(s => s.fingers[0].near)) }
      const one = report.scenes.one?.last, two = report.scenes.two?.last, sw = report.scenes.swipe?.last
      const split = r => r && (r.pieces >= 2 && r.pieceCells.length >= 2 && r.pieceCells[1] >= .25 * r.pieceCells[0])
      if (one && two) check('two fingers spread the blob clearly more than one (box width ≥ 1.35×; 2 sizeable pieces or spread ≥ 1.3×)', two.boxW >= 1.35 * one.boxW && (split(two) || two.spread >= 1.3 * one.spread), { one, two })
      if (one && sw) check('two fingers swiping apart split the blob (2 sizeable pieces)', split(sw) && sw.boxW >= 1.35 * one.boxW, { sw })
      check('no page errors', !errors.length, errors)
    }
    if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 1))
  } finally { try { ws?.close() } catch (_) {} try { proc.kill() } catch (_) {} server.close(); await sleep(300); try { rmSync(tmp, { recursive: true, force: true }) } catch (_) {} }
}
main().then(() => process.exit(fails ? 1 : 0), e => { console.error('ferro-touch-probe: ' + (e && e.stack || e)); process.exit(1) })
