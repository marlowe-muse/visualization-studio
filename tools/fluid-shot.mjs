#!/usr/bin/env node
/* Look at one gallery entry in headless Chrome on the real GPU and save what it draws (2026-12-10).
 *   node tools/fluid-shot.mjs <slug> [--out dir] [--at 2,8,20] [--size 960x540] [--query "warm=2000&x=1"]
 *        [--drag "3:0.3,0.5>0.7,0.5:1.2"]... [--keys "5:a,s"]... [--eval "expr"] [--nodemo] [--angle gl|swiftshader] [--png]
 *   --at     seconds after the page loads at which to take a picture (default 3,8)
 *   --drag   at T seconds press at x0,y0, move to x1,y1 over DUR seconds, release (fractions of the window, y down)
 *   --keys   at T seconds press these keys (pads are a s d f g h j k l ; q w e r t y)
 *   --eval   a JS expression evaluated in the page at every picture; its JSON value is printed
 * Serves www/ itself (tools/serve.mjs) on a random port, so several can run at once. Prints one line per picture
 * (file, fps from window.__fluidStats) and every page exception / console.error. Exit code 1 if there were errors. */
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const here = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : d }
const multi = k => { const out = []; let i; while ((i = args.indexOf(k)) >= 0) out.push(args.splice(i, 2)[1]); return out }
const flag = k => { const i = args.indexOf(k); if (i >= 0) { args.splice(i, 1); return true } return false }
const chrome = opt('--chrome', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe')
const angle = opt('--angle', 'gl'), out = path.resolve(opt('--out', path.join(tmpdir(), 'fluid-shots')))
const at = opt('--at', '3,8').split(',').map(Number).sort((a, b) => a - b)
const [W, H] = opt('--size', '960x540').split('x').map(Number)
const query = opt('--query', ''), expr = opt('--eval', ''), png = flag('--png'), nodemo = flag('--nodemo')
const drags = multi('--drag').map(s => { const m = /^([\d.]+):([\d.]+),([\d.]+)>([\d.]+),([\d.]+)(?::([\d.]+))?$/.exec(s); if (!m) throw new Error('bad --drag ' + s); return { t: +m[1], x0: +m[2], y0: +m[3], x1: +m[4], y1: +m[5], dur: +(m[6] || 1) } })
const keys = multi('--keys').map(s => { const [t, list] = s.split(':'); return { t: +t, keys: list.split(',') } })
const slug = args[0]
if (!slug) { console.error('usage: node tools/fluid-shot.mjs <slug> [--out dir] [--at 2,8,20] [--size 960x540] [--query q] [--drag t:x0,y0>x1,y1:dur] [--keys t:a,s] [--eval expr]'); process.exit(2) }
mkdirSync(out, { recursive: true })
const sleep = ms => new Promise(r => setTimeout(r, ms))
const sport = 8800 + Math.floor(Math.random() * 180)
const server = spawn(process.execPath, [path.join(here, 'serve.mjs'), String(sport), '1800'], { stdio: 'ignore' })
await sleep(700)
const profile = mkdtempSync(path.join(tmpdir(), 'fluidshot-'))
const port = 9300 + Math.floor(Math.random() * 600)
const flags = ['--headless=new', '--remote-debugging-port=' + port, '--no-first-run', '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--user-data-dir=' + profile, '--window-size=' + W + ',' + H, '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-renderer-backgrounding']
if (angle === 'swiftshader') flags.push('--use-angle=swiftshader', '--enable-unsafe-swiftshader'); else flags.push('--use-angle=' + angle, '--enable-gpu')
const proc = spawn(chrome, [...flags, 'about:blank'], { stdio: 'ignore' })
let failed = 0
try {
  for (let i = 0; i < 60; i++) { try { await (await fetch('http://127.0.0.1:' + port + '/json/version')).json(); break } catch { await sleep(250) } }
  const tab = await (await fetch('http://127.0.0.1:' + port + '/json/new?about:blank', { method: 'PUT' })).json()
  const ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r, { once: true }))
  let id = 0; const waiting = new Map(); const logs = []
  ws.addEventListener('message', e => {
    const m = JSON.parse(e.data)
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); return }
    if (m.method === 'Runtime.exceptionThrown') logs.push('EXCEPTION: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n').slice(0, 3).join(' | '))
    if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'warning')) logs.push('console.' + m.params.type + ': ' + m.params.args.map(a => a.value ?? a.description).join(' ').slice(0, 900))
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/favicon/.test(m.params.entry.text + m.params.entry.url)) logs.push('log: ' + m.params.entry.text.slice(0, 300) + ' ' + (m.params.entry.url || ''))
  })
  const send = (method, params = {}) => new Promise(r => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
  await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false })
  const url = 'http://127.0.0.1:' + sport + '/webapps/visualizer-lab/gallery/' + slug + '/?shot=1' + (nodemo ? '' : '&demo=1') + (query ? '&' + query : '')
  console.log('URL ' + url + '  (' + W + 'x' + H + ', angle ' + angle + ')')
  await send('Page.navigate', { url }); const t0 = Date.now()
  const events = [...at.map(t => ({ t, shot: true })), ...drags.map(d => ({ ...d, drag: true })), ...keys.map(k => ({ ...k, key: true }))].sort((a, b) => a.t - b.t)
  const mouse = (type, x, y, buttons) => send('Input.dispatchMouseEvent', { type, x: Math.round(x * W), y: Math.round(y * H), button: 'left', buttons, clickCount: 1 })
  for (const ev of events) {
    const waitMs = ev.t * 1000 - (Date.now() - t0); if (waitMs > 0) await sleep(waitMs)
    if (ev.drag) {
      const n = Math.max(2, Math.round(ev.dur * 30))
      await mouse('mouseMoved', ev.x0, ev.y0, 0); await mouse('mousePressed', ev.x0, ev.y0, 1)
      for (let i = 1; i <= n; i++) { await sleep(ev.dur * 1000 / n); await mouse('mouseMoved', ev.x0 + (ev.x1 - ev.x0) * i / n, ev.y0 + (ev.y1 - ev.y0) * i / n, 1) }
      await mouse('mouseReleased', ev.x1, ev.y1, 0)
    } else if (ev.key) {
      for (const k of ev.keys) { const code = k === ';' ? 'Semicolon' : k === ' ' ? 'Space' : k.length === 1 ? 'Key' + k.toUpperCase() : k; await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code }); await sleep(90) }
    } else {
      const shot = await send('Page.captureScreenshot', png ? { format: 'png' } : { format: 'jpeg', quality: 88 })
      const buf = Buffer.from(shot.result?.data || '', 'base64')
      const file = path.join(out, slug + '-t' + String(ev.t).replace('.', '_') + (W < H ? '-portrait' : '') + (png ? '.png' : '.jpg'))
      writeFileSync(file, buf)
      const st = await send('Runtime.evaluate', { expression: 'JSON.stringify(window.__fluidStats || null)', returnByValue: true })
      let line = 'SHOT ' + file + '  ' + Math.round(buf.length / 1024) + ' KB  stats ' + (st.result?.result?.value || 'none')
      if (buf.length < 4000) line += '  BLANK?'
      if (expr) { const r = await send('Runtime.evaluate', { expression: 'JSON.stringify((function(){ return (' + expr + ') })())', returnByValue: true, awaitPromise: true }); line += '\n  eval ' + (r.result?.result?.value ?? JSON.stringify(r.result?.exceptionDetails?.exception?.description || r.result)) }
      console.log(line)
    }
  }
  const errs = logs.filter(l => !/AudioContext was not allowed|requestMIDIAccess|Permissions policy|GPU stall due to ReadPixels/.test(l))
  if (errs.length) { failed = 1; console.log('ERRORS (' + errs.length + '):\n  ' + [...new Set(errs)].slice(0, 12).join('\n  ')) } else console.log('no page errors')
  ws.close()
} finally {
  proc.kill(); server.kill()
  // Delete the throwaway Chrome profile (~160 MB each; 300 runs filled the disk once).
  // Chrome holds files open for a moment after kill, so wait for exit and retry.
  await new Promise(r => { if (proc.exitCode !== null) r(); else { proc.once('exit', r); setTimeout(r, 5000) } })
  for (let i = 0; i < 10; i++) { try { rmSync(profile, { recursive: true, force: true }); break } catch { await new Promise(r => setTimeout(r, 500)) } }
}
process.exit(failed)
