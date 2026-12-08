// Node 22 resolves an explicitly supplied directory as an entry point on Windows.
// Keep the requested `node --test test/` command portable without dependencies.
const { readdirSync } = require('node:fs')
Promise.all(readdirSync(__dirname).filter(name => name.endsWith('.test.mjs'))
  .sort().map(name => import('./' + name)))
  .catch(error => { console.error(error); process.exitCode = 1 })
