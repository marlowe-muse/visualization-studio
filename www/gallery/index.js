/* Visualizer Lab · Gallery index (2026-11-05): cards from entries.js (tools/gallery-build.mjs). */
(function () {
  'use strict'
  const all = window.GALLERY_ENTRIES || [], grid = document.getElementById('grid'), q = document.getElementById('q'), chips = document.getElementById('chips')
  const cats = [['all', 'All'], ['original', 'Eco originals'], ['import', 'Open-source imports'], ['classic', 'Classics re-built'], ['sellable', 'Sellable only']]
  // Eco's picks to start with (2026-11-05 burn) — dance first
  const FEATURED = ['milkdrop-beat-cut', 'temple-of-light', 'five-rhythms', 'skeleton-fireworks', 'instanced-cube-wave', 'tribe-circle', 'guitar-hero-highway', 'fluid-splats', 'build-and-drop', 'seascape-tdm', 'visual-looper', 'power-coils-fizzer']
  const title = { original: 'Eco originals', import: 'Open-source imports', classic: 'Classics, re-implemented' }
  let cat = sessionStorage.getItem('gallery.cat') || 'all'
  for (const [k, l] of cats) { const b = document.createElement('button'); b.textContent = l; b.dataset.k = k; b.onclick = () => { cat = k; sessionStorage.setItem('gallery.cat', k); render() }; chips.append(b) }
  function hue(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h }
  function card(e) {
    const a = document.createElement('a'); a.className = 'g-card'; a.href = e.slug + '/'
    const th = document.createElement('div'); th.className = 'g-thumb' + (e.thumb ? '' : ' none')
    if (e.thumb) th.style.backgroundImage = 'url("' + e.thumb + '")'; else { const h = hue(e.slug); th.style.setProperty('--h1', 'hsl(' + h + ',80%,45%)'); th.style.setProperty('--h2', 'hsl(' + (h + 120) % 360 + ',80%,40%)') }
    const b1 = document.createElement('span'); b1.className = 'g-badge'; b1.textContent = e.license
    const b2 = document.createElement('span'); b2.className = 'g-badge g-sell ' + (e.sellable === 'yes' ? 'yes' : 'no'); b2.textContent = e.sellable === 'yes' ? '$ sellable' : 'web only'
    th.append(b1, b2)
    const body = document.createElement('div'); body.className = 'g-body'
    const h = document.createElement('h3'); h.textContent = e.name
    const m = document.createElement('div'); m.className = 'g-meta'; m.textContent = [e.origin, e.author].filter(Boolean).join(' · ')
    const t = document.createElement('div'); t.className = 'g-try'; t.textContent = e.try
    body.append(h, m, t); a.append(th, body); return a
  }
  function render() {
    for (const b of chips.children) b.classList.toggle('on', b.dataset.k === cat)
    const s = q.value.trim().toLowerCase()
    const list = all.filter(e => (cat === 'all' || (cat === 'sellable' ? e.sellable === 'yes' : e.category === cat)) && (!s || [e.name, e.origin, e.author, e.try, e.license, (e.tags || []).join(' ')].join(' ').toLowerCase().includes(s)))
    grid.textContent = ''
    if (cat === 'all' && !s) {
      const feat = FEATURED.map(f => all.find(e => e.slug === f)).filter(Boolean)
      if (feat.length) { const h = document.createElement('h2'); h.textContent = 'Start here · Eco\'s picks'; const row = document.createElement('div'); row.className = 'g-row'; feat.forEach(e => row.append(card(e))); grid.append(h, row) }
    }
    for (const c of ['original', 'import', 'classic']) {
      const rows = list.filter(e => e.category === c); if (!rows.length) continue
      const h = document.createElement('h2'); h.textContent = title[c] + ' · ' + rows.length; const row = document.createElement('div'); row.className = 'g-row'
      rows.forEach(e => row.append(card(e))); grid.append(h, row)
    }
    document.getElementById('count').textContent = list.length + ' of ' + all.length + ' shown.'
  }
  q.oninput = render
  document.getElementById('rand').onclick = () => { const e = all[Math.floor(Math.random() * all.length)]; if (e) location.href = e.slug + '/' }
  render()
})()
