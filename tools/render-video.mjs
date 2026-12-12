#!/usr/bin/env node
/* Render the lab to an mp4, deterministically (v0.17.0, 2026-11-28, task-1306). Run on the PC (headless Chrome + ffmpeg).
 *
 *   node tools/render-video.mjs --track <track.json> --out <out.mp4> [--audio <file> | --test-signal] [--audio-start s]
 *        [--audio-drive] [--width 480 --height 520] [--seconds 10] [--fps 30] [--substeps 2] [--particles N]
 *        [--side-by-side <reference.mp4> [--label "Ours"] [--ref-label "Reference"]] [--sheet <contact.jpg>]
 *        [--gpu] [--chrome <path>] [--measure-fps] [--set '{"fsim.count": 32768}']
 *   node tools/render-video.mjs --grid a.mp4,b.mp4,c.mp4,d.mp4 --labels "A|B|C|D" --out grid.mp4 [--audio <file>]
 *   node tools/render-video.mjs --side-by-side <reference.mp4> --ours <ours.mp4> --out sbs.mp4 [--label …]
 *
 * How: a tiny static server serves www/; headless Chrome opens it with ?render=1 (no animation loop: the page
 * waits for app.render.step). The track (core/render-track.js) is played on a fixed timestep: frame i is the
 * picture at exactly i / fps, reached in `substeps` equal simulation steps, with the track's events and
 * magnet / spot path applied at the substep they fall in. Each frame is a screenshot piped to ffmpeg, then
 * muxed with the audio (a file from --audio-start, or the built-in test signal: a kick at the lab BPM).
 * --audio-drive also feeds the audio's bass bands to the page each frame (🎤-style triggers: ferro.trigger = audio).
 * Math.random is seeded, so the same track renders the same video. Default 480p (480 × 480), 10 s, 30 fps;
 * with --side-by-side and no size given, the reference's size. --measure-fps opens the page in normal (live)
 * mode with the track's setup and reports the real frame rate and point count.
 * Exit 1 on an error. */
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const require = createRequire(import.meta.url)
const RT = require('../www/core/render-track.js')
const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : d }
const flag = k => { const i = args.indexOf(k); if (i >= 0) { args.splice(i, 1); return true } return false }
const chrome = opt('--chrome', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe')
const FFMPEG = opt('--ffmpeg', 'ffmpeg'), FFPROBE = opt('--ffprobe', 'ffprobe')
const sleep = ms => new Promise(r => setTimeout(r, ms))
const tmp = mkdtempSync(path.join(tmpdir(), 'vizrender-'))
const log = (...a) => console.log('[render]', ...a)

function run(cmd, argv, input) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, argv, { stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] }); let out = '', err = ''
    p.stdout.on('data', d => { out += d }); p.stderr.on('data', d => { err += d })
    p.on('error', reject); p.on('close', code => code === 0 ? resolve(out) : reject(new Error(cmd + ' exited ' + code + ': ' + err.slice(-1500))))
    if (input) { p.stdin.end(input) }
  })
}
async function probe(file) {
  const j = JSON.parse(await run(FFPROBE, ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,r_frame_rate:format=duration', '-of', 'json', file]))
  const v = j.streams.find(s => s.codec_type === 'video'), a = j.streams.find(s => s.codec_type === 'audio')
  return { width: v?.width, height: v?.height, duration: +j.format?.duration || 0, audio: !!a }
}
// drawtext needs a font file; the colon in a Windows path is escaped for the filter parser.
function font() { for (const f of ['C:/Windows/Fonts/arial.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf']) if (existsSync(f)) return f.replace(':', '\\:'); return null }
const esc = t => String(t).replace(/\\/g, '\\\\').replace(/'/g, "\u2019").replace(/:/g, '\\:').replace(/%/g, '\\%')
function label(text, size) { const f = font(); return f ? `drawtext=fontfile='${f}':text='${esc(text)}':x=10:y=10:fontsize=${size}:fontcolor=white:box=1:boxcolor=black@0.55:boxborderw=6` : 'null' }

// Side by side: the reference left, ours right, same height, time-aligned from 0, labelled; the reference's audio.
async function sideBySide(ref, ours, out, refLabel, ourLabel, seconds) {
  const r = await probe(ref), o = await probe(ours), H = Math.min(r.height || 480, o.height || 480) & ~1
  const T = seconds || Math.min(r.duration || 10, o.duration || 10), fs = Math.max(14, Math.round(H / 26))
  const graph = `[0:v]trim=0:${T},setpts=PTS-STARTPTS,scale=-2:${H},setsar=1,${label(refLabel, fs)}[a];[1:v]trim=0:${T},setpts=PTS-STARTPTS,scale=-2:${H},setsar=1,${label(ourLabel, fs)}[b];[a][b]hstack=inputs=2[v]`
  const gf = path.join(tmp, 'sbs.txt'); writeFileSync(gf, graph)
  const audio = r.audio ? ['-map', '0:a', '-c:a', 'aac', '-b:a', '128k'] : o.audio ? ['-map', '1:a', '-c:a', 'aac', '-b:a', '128k'] : []
  await run(FFMPEG, ['-y', '-i', ref, '-i', ours, '-filter_complex_script', gf, '-map', '[v]', ...audio, '-t', String(T), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', out])
  log('side by side →', out)
}
// 2 × 2 grid of four videos (each scaled into the same cell), labelled; audio from --audio or the first input.
async function grid(files, labels, out, audioFile, seconds) {
  if (files.length !== 4) throw new Error('--grid needs exactly four videos')
  const ps = await Promise.all(files.map(probe)), W = 480, H = 520, fs = 20
  const T = seconds || Math.min(...ps.map(p => p.duration || 10))
  let g = ''
  files.forEach((_, i) => { g += `[${i}:v]trim=0:${T},setpts=PTS-STARTPTS,scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,${label(labels[i] || path.basename(files[i]), fs)}[v${i}];` })
  g += `[v0][v1][v2][v3]xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0[v]`
  const gf = path.join(tmp, 'grid.txt'); writeFileSync(gf, g)
  const inputs = files.flatMap(f => ['-i', f]), aIn = audioFile ? ['-i', audioFile] : []
  const amap = audioFile ? ['-map', '4:a', '-c:a', 'aac', '-b:a', '128k'] : ps[0].audio ? ['-map', '0:a', '-c:a', 'aac', '-b:a', '128k'] : []
  await run(FFMPEG, ['-y', ...inputs, ...aIn, '-filter_complex_script', gf, '-map', '[v]', ...amap, '-t', String(T), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '21', out])
  log('grid →', out)
}
// One contact sheet: 10 frames (one per second of a 10 s clip) in a 5 × 2 tile.
async function sheet(video, out, seconds) {
  const n = 10, step = Math.max(.1, (seconds || 10) / n)
  await run(FFMPEG, ['-y', '-i', video, '-vf', `fps=1/${step},scale=-2:240,tile=5x2:padding=4:color=white`, '-frames:v', '1', '-q:v', '4', out])
  log('contact sheet →', out)
}

async function main() {
  const out = opt('--out', null)
  const gridArg = opt('--grid', null)
  if (gridArg) { await grid(gridArg.split(','), (opt('--labels', '') || '').split('|'), out || 'grid.mp4', opt('--audio', null), +opt('--seconds', '0') || null); return }
  const sbsRef = opt('--side-by-side', null), oursArg = opt('--ours', null)
  const ourLabel = opt('--label', 'Visualizer Lab'), refLabel = opt('--ref-label', 'Reference')
  if (sbsRef && oursArg) { await sideBySide(sbsRef, oursArg, out || 'sbs.mp4', refLabel, ourLabel, +opt('--seconds', '0') || null); return }
  const trackFile = opt('--track', null)
  const track = RT.parseTrack(trackFile ? readFileSync(trackFile, 'utf8') : '{}')
  // --set '{"path": value}' adds to (or overrides) the track's state (2026-11-28, v0.18.0).
  { const extra = opt('--set', null); if (extra) Object.assign(track.state, JSON.parse(extra)) }
  const seconds = +opt('--seconds', String(track.seconds)), fps = +opt('--fps', String(track.fps)), substeps = +opt('--substeps', '2')
  let width = +opt('--width', '0'), height = +opt('--height', '0')
  if ((!width || !height) && sbsRef) { const r = await probe(sbsRef); width = width || r.width; height = height || r.height }
  width = (width || 480) & ~1; height = (height || 480) & ~1
  const particles = +opt('--particles', '0') || track.particles || 131072
  const audioArg = opt('--audio', null), testSignal = flag('--test-signal'), audioStart = +opt('--audio-start', '0'), audioDrive = flag('--audio-drive')
  const gpu = flag('--gpu'), measure = flag('--measure-fps'), sheetOut = opt('--sheet', null)
  if (!out && !measure) throw new Error('--out <file.mp4> is required')

  // The page: www/ on a local port.
  const root = path.join(repo, 'www'), types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.wasm': 'application/wasm' }
  const server = await new Promise(resolve => { const s = createServer(async (req, res) => { let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html'; const file = path.join(root, p); if (!file.startsWith(root)) { res.writeHead(403).end(); return } let body; try { body = await readFile(file) } catch { res.writeHead(404).end('not found'); return } res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(body) }).listen(0, '127.0.0.1', () => resolve(s)) })
  const port = server.address().port
  const profile = mkdtempSync(path.join(tmpdir(), 'vizrender-chrome-')), dport = 9400 + Math.floor(Math.random() * 500)
  const gl = gpu ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  const proc = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + dport, '--no-first-run', '--hide-scrollbars', '--mute-audio', ...gl, '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' })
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
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'Math.random = (() => { let a = 7; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 } })(); try { localStorage.clear(); localStorage.setItem("vizlab.legend.seen", "1") } catch (_) {}' })
    const url = 'http://127.0.0.1:' + port + '/?live=0' + (measure ? '' : '&render=1')
    await send('Page.navigate', { url })
    for (let i = 0; i < 80 && !(await ev('!!window.VizApp').catch(() => false)); i++) await sleep(250)
    if (!(await ev('!!window.VizApp'))) throw new Error('the lab did not start: ' + errors.join(' | '))
    // Setup: quiet look (no motions or hue drift), the track's particles, preset and state.
    const setup = { particles, ferroPreset: track.ferroPreset, state: track.state }
    await ev(`(() => { const s = ${JSON.stringify(setup)}, A = VizApp, v = JSON.parse(JSON.stringify(A.state)); for (const k of Object.keys(v.motions)) v.motions[k].on = false; v.look.hueDrift = 0; v.particles = s.particles; A.applyState(v); A.toggleLegend(false)
      if (s.ferroPreset) { A.setFerro(true, 'load'); A.setFerroPreset(s.ferroPreset, 'load') }
      const set = A.render ? A.render.set : (k, v) => { if (k === 'fsim.on') A.setFerroSim(!!v, 'load'); else if (k === 'fsim.engine') A.setFsimEngine(v, 'load'); else if (k === 'fsim.quality') A.setFsimQuality(v, 'load'); else if (k === 'fsim.count') A.setFsimCount(+v); else if (k === 'ferro.on') A.setFerro(!!v, 'load'); else if (k === 'ferro.preset') A.setFerroPreset(v, 'load'); else if (k.startsWith('ferro.') && ['trigger','source','backlit'].includes(k.slice(6))) A.setFerroOption(k.slice(6), v); else A.setParam(k, +v) }
      for (const [k, val] of Object.entries(s.state || {})) set(k, val); return true })()`)
    if (measure) {
      // Live mode: the real frame rate on this machine (and the point count drawn).
      await sleep(3000)
      const fpsNow = await ev('new Promise(r => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 5000) requestAnimationFrame(f); else r(n * 1000 / (performance.now() - t0)) }; requestAnimationFrame(f) })')
      const info = await ev('({ particles: VizApp.state.particles, ferro: VizApp.ferroInfo(), w: innerWidth, h: innerHeight })')
      console.log(JSON.stringify({ measure: 'live frame rate', gpu: gpu ? 'd3d11 (the PC GPU)' : 'swiftshader (CPU)', fps: +fpsNow.toFixed(1), particles: info.particles, size: info.w + 'x' + info.h, ferro: info.ferro.on, preset: info.ferro.preset, fsim: info.ferro.fsim ? { engine: info.ferro.fsim.engine, particles: info.ferro.fsim.particles, drawn: info.ferro.fsim.drawn, substeps: info.ferro.fsim.substeps, floatState: info.ferro.fsim.floatState } : null }))
      return
    }
    // Audio: a file (from --audio-start) or the test signal (a kick at the lab BPM), decoded on this machine.
    let audioFile = null
    if (audioArg) audioFile = audioArg
    else if (testSignal) {
      const bpm = await ev('VizApp.state.metronome.bpm'); audioFile = path.join(tmp, 'test-signal.wav')
      await run(FFMPEG, ['-y', '-f', 'lavfi', '-i', `aevalsrc='0.9*sin(2*PI*(50+90*exp(-30*mod(t,60/${bpm})))*t)*exp(-9*mod(t,60/${bpm}))':s=44100:d=${seconds + audioStart}`, audioFile])
    }
    let bands = null
    if (audioDrive && audioFile) {
      const raw = path.join(tmp, 'pcm.f32'); await run(FFMPEG, ['-y', '-ss', String(audioStart), '-i', audioFile, '-t', String(seconds), '-ac', '1', '-ar', '22050', '-f', 'f32le', raw])
      const buf = readFileSync(raw), samples = new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4)
      bands = RT.audioBands(samples, 22050, fps, Math.round(seconds * fps))
      log('audio drive: ' + bands.filter(b => b.onset).length + ' bass onsets at ' + bands.map((b, i) => b.onset ? (i / fps).toFixed(2) : null).filter(Boolean).join(' '))
    }
    // Pre-roll: let the fluid / cloud settle before t = 0 (not recorded).
    const sch = RT.renderSchedule(fps, seconds, substeps)
    const pre = Math.round(track.preRoll / sch.dt)
    await ev(`(() => { for (let i = 0; i < ${pre}; i++) VizApp.render.step(${sch.dt}); return true })()`)
    // ffmpeg reads the frames from a pipe.
    const vidOnly = audioFile ? path.join(tmp, 'video.mp4') : out
    const enc = spawn(FFMPEG, ['-y', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-r', String(fps), vidOnly], { stdio: ['pipe', 'ignore', 'pipe'] })
    let encErr = ''; enc.stderr.on('data', d => { encErr += d })
    const encDone = new Promise((res, rej) => enc.on('close', c => c === 0 ? res() : rej(new Error('ffmpeg encode failed: ' + encErr.slice(-1200)))))
    const t0 = Date.now(); let prev = -Infinity
    for (let i = 0; i < sch.frames; i++) {
      const times = i === 0 ? [0] : sch.subTimes(i), steps = []
      for (const ts of times) {
        const evs = RT.eventsBetween(track, prev, ts); prev = ts
        steps.push({ evs, mag: RT.pathAt(track.magnetPath, ts), spot: RT.pathAt(track.spotPath, ts), dt: i === 0 ? 0 : sch.dt })
      }
      const heard = bands ? bands[i] : null
      await ev(`(() => { const A = VizApp, R = A.render; R.heard(${JSON.stringify(heard)}); for (const s of ${JSON.stringify(steps)}) { for (const e of s.evs) R.apply(e); if (s.mag) A.setMagnet(s.mag.x, s.mag.y, false); if (s.spot) A.setSpotPos(s.spot.x, s.spot.y, false); R.step(s.dt) } return true })()`)
      const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 92 })
      if (!shot.result?.data) throw new Error('screenshot failed at frame ' + i)
      if (!enc.stdin.write(Buffer.from(shot.result.data, 'base64'))) await new Promise(r => enc.stdin.once('drain', r))
      if (i % 30 === 0) log('frame ' + i + ' / ' + sch.frames + ' (t = ' + sch.frameTime(i).toFixed(2) + ' s)')
    }
    enc.stdin.end(); await encDone
    const info = await ev('({ particles: VizApp.state.particles, ferro: VizApp.ferroInfo() })')
    if (audioFile) {
      await run(FFMPEG, ['-y', '-i', vidOnly, '-ss', String(audioStart), '-i', audioFile, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-t', String(seconds), '-shortest', out])
    }
    const ms = Date.now() - t0
    log('wrote ' + out + ' · ' + sch.frames + ' frames at ' + fps + ' fps, ' + width + 'x' + height + ', ' + info.particles + ' points, ' + (ms / sch.frames).toFixed(0) + ' ms per frame to render (' + (gpu ? 'GPU' : 'swiftshader') + ')' + (errors.length ? ' · page errors: ' + errors.join(' | ') : ''))
    console.log(JSON.stringify({ out, frames: sch.frames, fps, width, height, particles: info.particles, renderMsPerFrame: Math.round(ms / sch.frames), ferro: info.ferro, audio: audioFile ? path.basename(audioFile) : null, pageErrors: errors }))
    if (sbsRef) { const sbsOut = out.replace(/\.mp4$/i, '') + '-sbs.mp4'; await sideBySide(sbsRef, out, sbsOut, refLabel, ourLabel, seconds) }
    if (sheetOut) await sheet(out, sheetOut, seconds)
  } finally {
    try { ws?.close() } catch (_) {}
    try { proc.kill() } catch (_) {}
    server.close()
    await sleep(300); try { rmSync(profile, { recursive: true, force: true }) } catch (_) {}
  }
}
main().then(() => { try { rmSync(tmp, { recursive: true, force: true }) } catch (_) {} process.exit(0) }, e => { console.error('render-video: ' + (e && e.stack || e)); process.exit(1) })
