#!/usr/bin/env node
/* Headless Chrome check of the Effect spot + Follow hands (v0.16.0, 2026-11-28, task-1297). Run on the PC.
 *   node tools/spot-smoke.mjs [--chrome path] [--port 8797] [--old-ref <git ref>] [--shots dir]
 * 1. Spot OFF = the picture is unchanged: this commit and --old-ref (default 6df11c2, v0.15.0 + gallery
 *    fixes, the parent of the spot work) are served side by side with the same seeded Math.random, no
 *    motions, no hue drift; after the cloud settles the two screenshots are compared cell by cell.
 * 2. Spot ON confines an effect: per effect (Pulse, Wobble, Flash, Kaleido 6, RGB split) the change it
 *    makes to the picture is measured inside the spot and far outside it, spot on vs spot off.
 * 3. Drag on the cloud moves the spot (the camera does not orbit), Shift + drag still orbits, the strip in
 *    Spot mode moves it, Alt+P / Alt+O toggle, the ring shows (and hides in full screen).
 * 4. Follow hands: a synthetic hand (hands.feed) pulls the cloud near it.
 * --shots saves a PNG per state. Exit 1 on any FAIL. */
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'
const args = process.argv.slice(2)
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : d }
const chrome = opt('--chrome', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe')
const port0 = +opt('--port', '8797'), oldRef = opt('--old-ref', '6df11c2'), shots = opt('--shots', null)
if (shots) mkdirSync(shots, { recursive: true })
const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const sleep = ms => new Promise(r => setTimeout(r, ms))
let failed = 0
const check = (name, ok, detail = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  — ' + detail : '')); if (!ok) failed++ }

// Static servers: this commit's www/ and the old ref's www/ (git archive into a temp folder).
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.wasm': 'application/wasm' }
function serve(root, port) {
  return new Promise(resolve => {
    const s = createServer(async (req, res) => {
      let p = decodeURIComponent(new URL(req.url, 'http://x').pathname)
      if (p.endsWith('/')) p += 'index.html'
      const file = path.join(root, p)
      if (!file.startsWith(root)) { res.writeHead(403).end(); return }
      try { const body = await readFile(file); res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(body) } catch { res.writeHead(404).end('not found') }
    }).listen(port, '127.0.0.1', () => resolve(s))
  })
}
const tmp = mkdtempSync(path.join(tmpdir(), 'vizspot-'))
let oldRoot = null
try {
  const tar = path.join(tmp, 'old.tar'); execFileSync('git', ['-C', repo, 'archive', '--format=tar', '-o', tar, oldRef, 'www'])
  mkdirSync(path.join(tmp, 'old')); execFileSync('tar', ['-xf', tar, '-C', path.join(tmp, 'old')]); oldRoot = path.join(tmp, 'old', 'www')
} catch (e) { console.log('NOTE could not unpack ' + oldRef + ': ' + e.message) }
const servers = [await serve(path.join(repo, 'www'), port0)]
if (oldRoot) servers.push(await serve(oldRoot, port0 + 1))
const NEW = 'http://127.0.0.1:' + port0 + '/?live=0', OLD = 'http://127.0.0.1:' + (port0 + 1) + '/?live=0'

// PNG → RGBA (8-bit RGB / RGBA, non-interlaced: what Chrome's screenshots are).
function png(buf) {
  let o = 8, w = 0, h = 0, ct = 0; const idat = []
  while (o < buf.length) { const n = buf.readUInt32BE(o), t = buf.toString('ascii', o + 4, o + 8), d = buf.subarray(o + 8, o + 8 + n); if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9] } else if (t === 'IDAT') idat.push(d); else if (t === 'IEND') break; o += 12 + n }
  const bpp = ct === 6 ? 4 : 3, raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * bpp, out = Buffer.alloc(w * h * 4); let prev = Buffer.alloc(stride)
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)))
    for (let i = 0; i < stride; i++) { const a = i >= bpp ? line[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0; let v = line[i]
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1; else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c }
      line[i] = v & 255 }
    for (let x = 0; x < w; x++) { out[(y * w + x) * 4] = line[x * bpp]; out[(y * w + x) * 4 + 1] = line[x * bpp + 1]; out[(y * w + x) * 4 + 2] = line[x * bpp + 2]; out[(y * w + x) * 4 + 3] = 255 }
    prev = line
  }
  return { w, h, data: out }
}
// Luminance on a grid of cells (GX × GY), 0..255.
const GX = 48, GY = 32
function grid(img) {
  const g = new Float64Array(GX * GY), n = new Float64Array(GX * GY)
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) { const i = (y * img.w + x) * 4, k = Math.floor(y * GY / img.h) * GX + Math.floor(x * GX / img.w); g[k] += .2126 * img.data[i] + .7152 * img.data[i + 1] + .0722 * img.data[i + 2]; n[k]++ }
  for (let k = 0; k < g.length; k++) g[k] /= n[k] || 1
  return g
}
// Mean |change| in the cells whose centre is inside the spot (d < r·.6) and far outside it (d > r·1.6).
function zones(a, b, spot, aspect) {
  let inS = 0, inN = 0, outS = 0, outN = 0
  for (let j = 0; j < GY; j++) for (let i = 0; i < GX; i++) {
    const x = (i + .5) / GX * 2 - 1, y = 1 - (j + .5) / GY * 2, d = Math.hypot((x - spot.x) * aspect, y - spot.y) * .5, v = Math.abs(a[j * GX + i] - b[j * GX + i])
    if (d < spot.radius * .6) { inS += v; inN++ } else if (d > spot.radius * 1.6) { outS += v; outN++ }
  }
  return { inside: inS / Math.max(1, inN), outside: outS / Math.max(1, outN) }
}

const profile = mkdtempSync(path.join(tmpdir(), 'vizspotc-'))
const dport = 9300 + Math.floor(Math.random() * 600)
const proc = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + dport, '--no-first-run', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' })
for (let i = 0; i < 60; i++) { try { await (await fetch('http://127.0.0.1:' + dport + '/json/version')).json(); break } catch { await sleep(250) } }
const tab = await (await fetch('http://127.0.0.1:' + dport + '/json/new?about:blank', { method: 'PUT' })).json()
const ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r, { once: true }))
let id = 0; const waiting = new Map(), logs = []
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data)
  if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); return }
  if (m.method === 'Runtime.exceptionThrown') logs.push('EXCEPTION: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text))
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') logs.push('console.error: ' + m.params.args.map(a => a.value || a.description).join(' '))
})
const send = (method, params) => new Promise(r => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
const ev = async x => { const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result?.result?.value }
await send('Runtime.enable'); await send('Page.enable')
const W = 960, H = 600, aspect = W / H
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false })
// The same random seed in both versions: the particles start (and so rest) in the same places.
await send('Page.addScriptToEvaluateOnNewDocument', { source: 'Math.random = (() => { let a = 7; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 } })(); try { localStorage.clear() } catch (_) {}' })
const shotPng = async name => { const r = await send('Page.captureScreenshot', { format: 'png' }); const buf = Buffer.from(r.result.data, 'base64'); if (shots) writeFileSync(path.join(shots, name + '.png'), buf); return png(buf) }
const quiet = `{ const s = VizApp.state; const v = JSON.parse(JSON.stringify(s)); for (const k of Object.keys(v.motions)) v.motions[k].on = false; v.look.hueDrift = 0; v.particles = 32768; v.shape = 0; v.spot = Object.assign(v.spot || {}, { on: false }); VizApp.applyState(v); VizApp.toggleLegend(false); true }`
// Wait until the cloud has stopped moving: the 90th-percentile radius of a row of particles holds still
// for ~0.6 s (swiftshader is slow, so a fixed wait is not enough), then a little longer.
async function settle(maxMs = 20000) {
  const t0 = Date.now(); let last = null, still = 0
  while (Date.now() - t0 < maxMs) { await sleep(200); const r = await ev('VizApp.sampleRadius()'); if (last != null && Math.abs(r - last) < .004) { if (++still >= 3) break } else still = 0; last = r }
  await sleep(400)
}
async function open(url) {
  await send('Page.navigate', { url }); await sleep(1500)
  for (let i = 0; i < 40 && !(await ev('!!window.VizApp').catch(() => false)); i++) await sleep(250)
  await ev(quiet); await sleep(1500); await settle(30000)
}

try {
  // 1. Spot off = unchanged. A second load of this commit gives the run-to-run noise (the particle
  // simulation runs on real frame times, so two loads never match pixel for pixel); the old ref must be
  // within that noise (or 6 % of the mean luminance, whichever is larger).
  const madOf = (a, b) => { let m = 0, mean = 0; for (let k = 0; k < a.length; k++) { m += Math.abs(a[k] - b[k]); mean += a[k] } return { mad: m / a.length, mean: mean / a.length } }
  if (oldRoot) {
    await open(OLD); await sleep(8000); const gOld = grid(await shotPng('1-off-old-' + oldRef))
    await open(NEW); await sleep(8000); const gNew = grid(await shotPng('1-off-new'))
    await open(NEW); await sleep(8000); const gNew2 = grid(await shotPng('1-off-new-again'))
    const d = madOf(gOld, gNew), n = madOf(gNew2, gNew), limit = Math.max(.06, 1.5 * n.mad / n.mean)
    check('Spot off: the settled cloud matches ' + oldRef + ' within run-to-run noise', d.mean > 1 && d.mad / d.mean <= limit, 'old vs new ' + (d.mad / d.mean).toFixed(3) + ' · new vs new ' + (n.mad / n.mean).toFixed(3) + ' (mean |Δ| per cell / mean luminance ' + d.mean.toFixed(1) + ')')
  } else { await open(NEW); check('Spot off comparison against ' + oldRef, false, 'old ref not available') }
  // Frame rate, this commit vs the old ref, at the desktop default (131 072 points, motions on), spot off:
  // the spot work must not slow the lab down (swiftshader is slow, so it is a ratio, not an fps target).
  if (oldRoot) {
    const fps = async url => { await send('Page.navigate', { url }); await sleep(1500); for (let i = 0; i < 40 && !(await ev('!!window.VizApp').catch(() => false)); i++) await sleep(250); await ev('VizApp.toggleLegend(false); true'); await sleep(3000); return ev('new Promise(r => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 4000) requestAnimationFrame(f); else r(n * 1000 / (performance.now() - t0)) }; requestAnimationFrame(f) })') }
    const fo = await fps(OLD), fn = await fps(NEW), fo2 = await fps(OLD), fn2 = await fps(NEW), a = (fo + fo2) / 2, b = (fn + fn2) / 2
    check('frame rate with the spot off is not lower than ' + oldRef + ' (' + b.toFixed(1) + ' vs ' + a.toFixed(1) + ' fps, swiftshader, 131k points)', b >= a * .85, [fo, fn, fo2, fn2].map(v => v.toFixed(1)).join(' / '))
    await open(NEW)
  }
  check('Spot is off by default', await ev('VizApp.state.spot.on === false && VizApp.state.follow.on === false && document.getElementById("spot-badge").hidden'))

  // 2. Confinement, per effect: the change it makes inside vs far outside the spot, spot off vs on.
  const spot = { x: -.2, y: .05, radius: .16, softness: .35 }   // over the left side of the sphere
  const effects = [['pulse', 'Pulse', 250], ['wobble', 'Wobble', 900], ['flash', 'Flash', 120], ['mirror-k6', 'Kaleido 6', 600], ['glitch-rgb', 'RGB split', 400]]
  const measure = async (fx, on, wait) => {
    await ev(`VizApp.resetEffects(); VizApp.setSpot(${on}, 'load'); Object.assign(VizApp.state.spot, ${JSON.stringify(spot)}); true`); await sleep(600); await settle(); await sleep(3500)   // + the 'Effects cleared' notice fades
    const g0 = grid(await shotPng('2-' + fx + '-' + (on ? 'on' : 'off') + '-before'))
    await ev(`VizApp.fire(${JSON.stringify(fx)}, 1, 'smoke', true); true`); await sleep(wait)
    const g1 = grid(await shotPng('2-' + fx + '-' + (on ? 'on' : 'off') + '-during'))
    await ev(`VizApp.release(${JSON.stringify(fx)}, 'smoke'); true`)
    return zones(g0, g1, spot, aspect)
  }
  for (const [fx, name, wait] of effects) {
    const off = await measure(fx, false, wait), on = await measure(fx, true, wait)
    const detail = 'spot off: inside ' + off.inside.toFixed(1) + ' / outside ' + off.outside.toFixed(1) + ' · spot on: inside ' + on.inside.toFixed(1) + ' / outside ' + on.outside.toFixed(1)
    check(name + ' is confined to the spot', on.inside > .4 && on.outside < Math.max(.25, off.outside * .3) && on.outside < on.inside * .35, detail)
  }
  await ev(`VizApp.resetEffects(); true`); await sleep(800)

  // 3. Moving it.
  await ev(`VizApp.setSpot(true, 'load'); VizApp.setSpotSource('touch'); Object.assign(VizApp.state.spot, { x: 0, y: 0, radius: .2 }); true`); await sleep(300)
  const g0 = grid(await shotPng('3-before-drag'))
  const drag = async (x0, y0, x1, y1, mods = 0) => { await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y: y0, button: 'left', buttons: 1, clickCount: 1, modifiers: mods }); for (let k = 1; k <= 6; k++) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0 + (x1 - x0) * k / 6, y: y0 + (y1 - y0) * k / 6, button: 'left', buttons: 1, modifiers: mods }); await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x1, y: y1, button: 'left', buttons: 0, clickCount: 1, modifiers: mods }); await sleep(400) }
  await drag(W / 2, H / 2, W * .8, H * .3)
  const after = await ev(`VizApp.spotInfo()`)
  check('drag on the cloud moves the spot to the finger', Math.abs(after.spot.x - .6) < .03 && Math.abs(after.spot.y - .4) < .03, JSON.stringify(after.spot))
  const g1 = grid(await shotPng('3-after-drag'))
  let still = 0; for (let k = 0; k < g0.length; k++) still += Math.abs(g0[k] - g1[k]); still /= g0.length
  check('…and the camera did not orbit (the cloud stayed put)', still < 2.5, 'mean |Δ| ' + still.toFixed(2))
  check('the ring is shown at the spot', await ev(`(() => { const r = document.getElementById('spot-ring').getBoundingClientRect(); return !document.getElementById('spot-ring').hidden && Math.abs(r.left + r.width / 2 - ${W * .8}) < 3 && Math.abs(r.top + r.height / 2 - ${H * .3}) < 3 && Math.abs(r.width - ${2 * .2 * H}) < 3 })()`))
  await drag(W / 2, H / 2, W * .7, H / 2, 8)   // Shift + drag
  const g2 = grid(await shotPng('3-after-shift-drag'))
  let moved = 0; for (let k = 0; k < g0.length; k++) moved += Math.abs(g1[k] - g2[k]); moved /= g0.length
  check('Shift + drag still orbits the camera and leaves the spot', moved > still * 2 && moved > 1 && Math.abs((await ev('VizApp.state.spot.x')) - .6) < .03, 'mean |Δ| ' + moved.toFixed(2))
  await ev(`VizApp.setStripMode('spot'); VizApp.stripTouch(); VizApp.stripMove(.1); true`); await sleep(100)
  check('touch strip in Spot mode moves the spot (strip 10 % → x −0.8)', Math.abs((await ev('VizApp.state.spot.x')) + .8) < .02 && /Spot/.test(await ev(`document.getElementById('strip-chip').textContent`)))
  await ev(`VizApp.stripLift(); true`)
  const press = async (code, mods) => { const p = { code, key: code.slice(3).toLowerCase(), windowsVirtualKeyCode: code.charCodeAt(3), modifiers: mods }; await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...p }); await send('Input.dispatchKeyEvent', { type: 'keyUp', ...p }); await sleep(150) }
  await press('KeyP', 1)
  check('Alt+P turns the spot off (strip back to Morph, ring and badge hidden)', await ev(`!VizApp.state.spot.on && VizApp.state.strip.mode === 'morph' && document.getElementById('spot-ring').hidden && document.getElementById('spot-badge').hidden`))
  await press('KeyP', 1)
  check('Alt+P turns it back on (badge shows)', await ev(`VizApp.state.spot.on && !document.getElementById('spot-badge').hidden`))
  await ev(`VizApp.setFullscreen(true, 'smoke'); true`); await sleep(400)
  check('the ring hides in full screen (unless Show the ring in full screen)', await ev(`document.getElementById('spot-ring').hidden`))
  await ev(`VizApp.state.spot.ringFs = true; true`); await sleep(200)
  check('…and shows there when that is on', await ev(`!document.getElementById('spot-ring').hidden`))
  await shotPng('3-fullscreen-ring')
  await ev(`VizApp.state.spot.ringFs = false; VizApp.setFullscreen(false, 'smoke'); true`); await sleep(400)

  // 4. Follow hands: a synthetic hand at the right of the view (as he sees it) pulls the cloud there.
  await ev(`VizApp.setSpot(false, 'load'); VizApp.setFollow(true, 'load'); Object.assign(VizApp.state.follow, { force: 1, radius: .3, stir: .5 }); true`); await sleep(600); await settle()
  const f0 = grid(await shotPng('4-follow-before'))
  // 21 landmarks of an open hand centred at (cx, cy) in the raw camera frame (the front camera is mirrored).
  const handAt = (cx, cy) => Array.from({ length: 21 }, (_, i) => ({ x: cx + (i === 4 ? -.08 : i === 8 ? .04 : (i % 5 - 2) * .02), y: cy + (i === 0 ? .1 : i === 9 ? -.02 : i === 4 || i === 8 ? -.1 : -.05), z: 0 }))
  for (let k = 0; k < 40; k++) { await ev(`VizApp.hands.feed([{ landmarks: ${JSON.stringify(handAt(.3, .5))}, label: 'Left', score: .95 }]); true`); await sleep(40) }
  const info = await ev(`VizApp.spotInfo()`)
  check('Follow hands sees the hand and hands it to the renderer', !!info.hands && info.hands.length === 1, JSON.stringify(info.hands))
  const f1 = grid(await shotPng('4-follow-during'))
  const hs = info.hands ? { x: info.hands[0].x, y: info.hands[0].y, radius: .3 } : { x: 0, y: 0, radius: .3 }
  const z = zones(f0, f1, hs, aspect)
  check('…and the cloud moves near the hand, not far from it', z.inside > 2 && z.inside > z.outside * 2, 'near ' + z.inside.toFixed(1) + ' / far ' + z.outside.toFixed(1))
  await ev(`VizApp.setFollow(false, 'load'); VizApp.hands.stop(); true`)
} catch (e) { check('smoke ran to the end', false, e.message) }

check('no page exceptions', !logs.length, logs.slice(0, 5).join(' | '))
ws.close(); proc.kill(); for (const s of servers) s.close()
await sleep(500); try { rmSync(profile, { recursive: true, force: true }); rmSync(tmp, { recursive: true, force: true }) } catch {}
console.log(failed ? failed + ' FAILED' : 'ALL PASS')
process.exit(failed ? 1 : 0)
