#!/usr/bin/env node
/* Tiny static server for www/ so the headless smokes can test a commit before it is live on the NAS.
 *   node tools/serve.mjs [port=8791] [exitAfterSeconds=900]
 * Serves www/ at / and at /webapps/visualizer-lab/ (same layout as the bridge); exits on its own. */
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'www')
const port = +(process.argv[2] || 8791), life = +(process.argv[3] || 900)
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wasm': 'application/wasm', '.task': 'application/octet-stream', '.tflite': 'application/octet-stream' }
createServer(async (req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/webapps\/visualizer-lab/, '')
  if (p.endsWith('/')) p += 'index.html'
  const file = path.join(root, p)
  if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return }
  try { const body = await readFile(file); res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(body) } catch { res.writeHead(404).end('not found') }
}).listen(port, '127.0.0.1', () => console.log('serving ' + root + ' on http://127.0.0.1:' + port + '/ for ' + life + ' s'))
setTimeout(() => process.exit(0), life * 1000)
