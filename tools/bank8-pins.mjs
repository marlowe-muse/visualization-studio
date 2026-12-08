#!/usr/bin/env node
/* Bank 8 · Groove and the "there are exactly 7 banks" pins in the older tests.
 *   node tools/bank8-pins.mjs            list the pinned assertions Bank 8 contradicts, then run the
 *                                        whole suite on a TEMP COPY with only those pins updated
 *                                        (the repo's tests are not touched) and report the result
 *   node tools/bank8-pins.mjs --apply    write the same updates into test/ (for whoever approves it)
 * The Bank 8 brief said "never edit an existing test", and adding a bank cannot satisfy assertions
 * such as `bankForKey(Alt+8) === null`, `effects.length === 122` or `nextBank(7, 1) === 1`. So the
 * builder left them alone; this lists every one (old → new) and shows nothing else fails. */
import { readFileSync, writeFileSync, mkdtempSync, cpSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const PINS = [
  ['banks.test.mjs', "assert.equal(new C.Engine().values.length, 122)", "assert.equal(new C.Engine().values.length, 138)"],
  ['banks.test.mjs', "assert.equal(C.bankForKey({ code: 'Digit8', altKey: true }), null) // banks 1–7 exist since 2026-11-04", "assert.equal(C.bankForKey({ code: 'Digit9', altKey: true }), null) // banks 1–8 exist since 2026-11-09"],
  ['banks.test.mjs', "assert.equal(C.nextBank(1, 1), 2); assert.equal(C.nextBank(7, 1), 1); assert.equal(C.nextBank(1, -1), 7)", "assert.equal(C.nextBank(1, 1), 2); assert.equal(C.nextBank(8, 1), 1); assert.equal(C.nextBank(1, -1), 8)"],
  ['banks.test.mjs', "assert.equal(C.planSet(s, 'global', { bank: 8 }).ops[0].value, 7)", "assert.equal(C.planSet(s, 'global', { bank: 9 }).ops[0].value, 8)"],
  ['banks.test.mjs', "[6, 'Glitch'], [7, 'Droplet']]) // Bank 7 2026-11-04", "[6, 'Glitch'], [7, 'Droplet'], [8, 'Groove']]) // Bank 8 2026-11-09"],
  ['banks.test.mjs', "assert.equal(new Set(C.effectIds).size, 122); assert.equal(new Set(C.effects.map(e => e.name)).size, 122)", "assert.equal(new Set(C.effectIds).size, 138); assert.equal(new Set(C.effects.map(e => e.name)).size, 138)"],
  ['banks.test.mjs', "for (let i = 0; i < 7; i++) { b = C.nextBank(b, 1); seen.push(b) }", "for (let i = 0; i < 8; i++) { b = C.nextBank(b, 1); seen.push(b) }"],
  ['banks.test.mjs', "assert.deepEqual(seen, [2, 3, 4, 5, 6, 7, 1])", "assert.deepEqual(seen, [2, 3, 4, 5, 6, 7, 8, 1])"],
  ['droplet.test.mjs', "assert.equal(C.nextBank(6, 1), 7); assert.equal(C.nextBank(7, 1), 1)", "assert.equal(C.nextBank(6, 1), 7); assert.equal(C.nextBank(7, 1), 8)"],
  ['glitch.test.mjs', "assert.equal(C.effects.length, 122)", "assert.equal(C.effects.length, 138)"],
  ['glitch.test.mjs', "assert.equal(C.bankForKey({ code: 'Digit8', altKey: true }), null) // Bank 7 · Droplet since 2026-11-04", "assert.equal(C.bankForKey({ code: 'Digit9', altKey: true }), null) // Bank 8 · Groove since 2026-11-09"],
  ['glitch.test.mjs', "assert.equal(C.nextBank(7, 1), 1); assert.equal(C.nextBank(1, -1), 7)", "assert.equal(C.nextBank(7, 1), 8); assert.equal(C.nextBank(1, -1), 8)"],
  ['glitch.test.mjs', "assert.equal(cat.global.find(g => g.key === 'bank').max, 7)", "assert.equal(cat.global.find(g => g.key === 'bank').max, 8)"],
  ['keymap.test.mjs', "/^(spike|flow|swarm|mirror|glitch|drop)-/", "/^(spike|flow|swarm|mirror|glitch|drop|grv)-/"],
  ['live.test.mjs', "assert.equal(cat.effects.length, 122)", "assert.equal(cat.effects.length, 138)"],
  ['live.test.mjs', "['Classic', 'Spikes', 'Flow', 'Swarm', 'Mirror', 'Glitch', 'Droplet']", "['Classic', 'Spikes', 'Flow', 'Swarm', 'Mirror', 'Glitch', 'Droplet', 'Groove']"]
]
const apply = process.argv.includes('--apply')
const dir = apply ? root : mkdtempSync(path.join(tmpdir(), 'vizlab-pins-'))
try {
  if (!apply) { cpSync(path.join(root, 'test'), path.join(dir, 'test'), { recursive: true }); cpSync(path.join(root, 'www'), path.join(dir, 'www'), { recursive: true, filter: s => !/[\\/]gallery[\\/]./.test(s) }) }
  let missing = 0
  for (const [file, from, to] of PINS) {
    const p = path.join(dir, 'test', file), src = readFileSync(p, 'utf8'), n = src.split(from).length - 1
    console.log((n === 1 ? 'pin  ' : 'MISSING ') + 'test/' + file + '\n   - ' + from.replace(/\n\s*/g, ' ⏎ ') + '\n   + ' + to.replace(/\n\s*/g, ' ⏎ '))
    if (n !== 1) { missing++; continue }
    writeFileSync(p, src.replace(from, to))
  }
  if (missing) { console.log(missing + ' pin(s) not found: the tests changed since this list was written'); process.exitCode = 1 }
  else if (apply) console.log(PINS.length + ' pins updated in test/')
  else {
    const r = spawnSync(process.execPath, ['--test', 'test/'], { cwd: dir, encoding: 'utf8' })
    const out = r.stdout || ''
    for (const line of out.split('\n')) if (/^not ok /.test(line)) console.log(line)
    console.log('with only the ' + PINS.length + ' pins updated (temp copy): ' + (out.match(/^# tests \d+/m) || [''])[0] + ' ' + (out.match(/^# pass \d+/m) || [''])[0] + ' ' + (out.match(/^# fail \d+/m) || [''])[0])
    process.exitCode = r.status
  }
} finally { if (!apply) rmSync(dir, { recursive: true, force: true }) }
