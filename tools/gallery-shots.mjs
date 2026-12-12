#!/usr/bin/env node
/* Gallery verify + thumbnails (2026-11-05). Run on the PC (headless Chrome):
 *   node tools/gallery-shots.mjs [--only a,b] [--chrome path] [--angle gl|swiftshader] [--wait 4500] [--no-thumbs]
 * Serves www/ (tools/serve.mjs), opens every gallery entry with ?shot=1 (demo beat auto-starts, HUD hidden),
 * fails an entry on a page exception / console.error / a blank frame, and saves www/gallery/<slug>/thumb.jpg
 * (640×360). Also loads the gallery index and the lab itself and fails on exceptions there. */
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const here = path.dirname(fileURLToPath(import.meta.url)), gdir = path.join(here, '..', 'www', 'gallery')
const args = process.argv.slice(2)
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : d }
const chrome = opt('--chrome', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe')
const angle = opt('--angle', 'gl'), wait = +opt('--wait', '4500'), only = opt('--only', ''), thumbs = !args.includes('--no-thumbs')
const sleep = ms => new Promise(r => setTimeout(r, ms))
const sport = 8790 + Math.floor(Math.random() * 90)
const server = spawn(process.execPath, [path.join(here, 'serve.mjs'), String(sport), '1800'], { stdio: 'ignore' })
await sleep(800)
const slugs = readdirSync(gdir).filter(s => statSync(path.join(gdir, s)).isDirectory() && existsSync(path.join(gdir, s, 'index.html')) && s !== 'shared' && s !== 'vendor').filter(s => !only || only.split(',').includes(s)).sort()
const profile = mkdtempSync(path.join(tmpdir(), 'vizgal-'))
const port = 9300 + Math.floor(Math.random() * 600)
const flags = ['--headless=new', '--remote-debugging-port=' + port, '--no-first-run', '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--user-data-dir=' + profile, '--window-size=960,540', '--ignore-gpu-blocklist']
if (angle === 'swiftshader') flags.push('--use-angle=swiftshader', '--enable-unsafe-swiftshader'); else flags.push('--use-angle=' + angle, '--enable-gpu')
const proc = spawn(chrome, [...flags, 'about:blank'], { stdio: 'ignore' })
for (let i = 0; i < 60; i++) { try { await (await fetch('http://127.0.0.1:' + port + '/json/version')).json(); break } catch { await sleep(250) } }
const tab = await (await fetch('http://127.0.0.1:' + port + '/json/new?about:blank', { method: 'PUT' })).json()
const ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r, { once: true }))
let id = 0; const waiting = new Map(); let logs = []
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data)
  if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); return }
  if (m.method === 'Runtime.exceptionThrown') logs.push('EXCEPTION: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0])
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') logs.push('console.error: ' + m.params.args.map(a => a.value ?? a.description).join(' ').slice(0, 200))
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/favicon|ERR_FILE_NOT_FOUND.*thumb|api\/gallery-prefs/.test(m.params.entry.text + m.params.entry.url)) logs.push('log: ' + m.params.entry.text.slice(0, 160) + ' ' + (m.params.entry.url || ''))
})
const send = (method, params = {}) => new Promise(r => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable')
await send('Emulation.setDeviceMetricsOverride', { width: 960, height: 540, deviceScaleFactor: 1, mobile: false })
const base = 'http://127.0.0.1:' + sport + '/webapps/visualizer-lab/'
const report = []; let failed = 0
async function visit(url, ms) { logs = []; await send('Page.navigate', { url }); await sleep(ms) }
for (const slug of slugs) {
  await visit(base + 'gallery/' + slug + '/?shot=1&demo=1', wait)
  // tap a few pads so hit paths run too
  for (const k of ['a', 's', 'd']) { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: 'Key' + k.toUpperCase() }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: 'Key' + k.toUpperCase() }); await sleep(120) }
  await sleep(600)
  const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 70, clip: { x: 0, y: 0, width: 960, height: 540, scale: 2 / 3 } })
  const buf = Buffer.from(shot.result?.data || '', 'base64')
  const blank = buf.length < 3500
  const errs = logs.filter(l => !/AudioContext was not allowed|requestMIDIAccess|Permissions policy/.test(l))
  const ok = !errs.length && !blank
  if (!ok) failed++
  if (thumbs && buf.length && !errs.length) writeFileSync(path.join(gdir, slug, 'thumb.jpg'), buf)
  report.push({ slug, ok, bytes: buf.length, blank, errs })
  console.log((ok ? 'PASS ' : 'FAIL ') + slug + '  (' + Math.round(buf.length / 1024) + ' KB)' + (blank ? '  BLANK?' : '') + (errs.length ? '\n     ' + errs.slice(0, 4).join('\n     ') : ''))
}
await visit(base + 'gallery/', 1500); const gi = logs.slice();
if (args.includes('--index-shot')) { for (const [w, h] of [[390, 844], [1280, 800]]) { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 500 }); await sleep(800); const sh = await send('Page.captureScreenshot', { format: 'jpeg', quality: 60 }); console.log('INDEXSHOT' + w + ':' + sh.result.data) } await send('Emulation.setDeviceMetricsOverride', { width: 960, height: 540, deviceScaleFactor: 1, mobile: false }) } console.log((gi.length ? 'FAIL' : 'PASS') + ' gallery index' + (gi.length ? '  ' + gi.join(' | ') : '')); if (gi.length) failed++
await visit(base + 'gallery/play.html?src=demo', 4000); const pk = await send('Runtime.evaluate', { expression: 'document.querySelectorAll("iframe").length', returnByValue: true }); const pl = logs.slice(); const pok = !pl.length && pk.result?.result?.value >= 1; console.log((pok ? 'PASS' : 'FAIL') + ' VJ play page (iframes ' + pk.result?.result?.value + ')' + (pl.length ? '  ' + pl.join(' | ') : '')); if (!pok) failed++
await visit(base + '?live=0', 3000); const li = logs.filter(l => !/requestMIDIAccess/.test(l)); console.log((li.length ? 'FAIL' : 'PASS') + ' lab page' + (li.length ? '  ' + li.join(' | ') : '')); if (li.length) failed++
writeFileSync(path.join(tmpdir(), 'gallery-shots-report.json'), JSON.stringify(report, null, 1))
console.log(slugs.length + ' entries, ' + failed + ' failed')
ws.close(); proc.kill(); server.kill()
process.exit(failed ? 1 : 0)
