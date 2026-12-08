import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import vm from 'node:vm'

test('all web scripts are classic scripts and HTML assets resolve inside www at a subpath', () => {
  const base = new URL('../www/', import.meta.url)
  for (const folder of ['core', 'render', 'ui', 'input', 'audio']) for (const name of readdirSync(new URL(folder, base)).filter(n => n.endsWith('.js'))) new vm.Script(readFileSync(new URL(folder + '/' + name, base), 'utf8'), { filename: folder + '/' + name })
  new vm.Script(readFileSync(new URL('app.js', base), 'utf8'))
  const html = readFileSync(new URL('index.html', base), 'utf8')
  assert.ok(!html.includes('type="module"'))
  for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const url = new URL(match[1], 'http://nas:8787/webapps/visualizer-lab/')
    assert.equal(url.origin, 'http://nas:8787'); assert.ok(url.pathname.startsWith('/webapps/visualizer-lab/'))
    assert.ok(existsSync(new URL(match[1], base)), match[1] + ' exists')
  }
  assert.equal(readFileSync(new URL('version.js', base), 'utf8').trim(), "window.VIZLAB_VERSION = '0.22.0'")
})
test('every kit sound is bundled in www', async () => {
  const { createRequire } = await import('node:module'); const require = createRequire(import.meta.url)
  const { sounds } = require('../www/core/kit.js')
  assert.equal(sounds.length, 24)
  for (const s of sounds) assert.ok(existsSync(new URL('../www/' + s.file, import.meta.url)), s.file)
})
