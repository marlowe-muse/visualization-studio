/* Visualizer Lab · Gallery index (2026-11-05; 2026-12-11: created date, sort, tags, favourites, archive).
   Cards from entries.js (tools/gallery-build.mjs); favourites and archive from prefs.js (this browser only). */
(function () {
  'use strict'
  const all = window.GALLERY_ENTRIES || [], P = window.GalleryPrefs
  const $ = id => document.getElementById(id)
  const grid = $('grid'), q = $('q'), chips = $('chips'), tagsEl = $('tags'), sortSel = $('sort')
  // Views: 'fav' and 'archived' are lists of their own; the rest filter by category. Archived entries show only in 'archived'.
  const VIEWS = [['all', 'All'], ['fav', '★ Favourites'], ['original', 'Eco originals'], ['import', 'Open-source imports'], ['classic', 'Classics re-built'], ['sellable', 'Sellable only'], ['archived', 'Archived']]
  // Eco's picks to start with (2026-11-05 burn) — dance first
  const FEATURED = ['milkdrop-beat-cut', 'temple-of-light', 'five-rhythms', 'skeleton-fireworks', 'instanced-cube-wave', 'tribe-circle', 'guitar-hero-highway', 'fluid-splats', 'build-and-drop', 'seascape-tdm', 'visual-looper', 'power-coils-fizzer']
  const title = { original: 'Eco originals', import: 'Open-source imports', classic: 'Classics, re-implemented' }
  const TAG_MIN = 4, TAG_TOP = 18   // tag chips: tags on at least TAG_MIN entries; the first TAG_TOP show until "more"
  const ss = (k, v) => { try { if (v === undefined) return sessionStorage.getItem(k); sessionStorage.setItem(k, v) } catch (_) { return null } }
  const ls = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v) } catch (_) { return null } }
  let view = ss('gallery.cat') || 'all', sort = ls('gallery.sort') || 'sections', tag = ss('gallery.tag') || '', moreTags = false
  const tagFromHash = () => { try { return decodeURIComponent((location.hash.match(/tag=([^&]+)/) || [])[1] || '') } catch (_) { return '' } }
  const hashTag = tagFromHash(); if (hashTag) { tag = hashTag; view = 'all' }
  if (!VIEWS.some(v => v[0] === view)) view = 'all'
  if (![...sortSel.options].some(o => o.value === sort)) sort = 'sections'
  sortSel.value = sort

  const time = e => { const t = Date.parse(e.created || ''); return isNaN(t) ? 0 : t }
  const dayKey = e => { const t = time(e); if (!t) return ''; const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') }
  const fmtDay = e => { const t = time(e); return t ? new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '' }
  const fmtDayLong = e => { const t = time(e); return t ? new Date(t).toLocaleDateString(undefined, { weekday: 'short', year: 'numeric', month: 'long', day: 'numeric' }) : 'No date' }
  function hue(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h }

  // A tag narrows whatever view is on (All, Favourites, Archived, a category).
  function setTag(t) { tag = t; ss('gallery.tag', t); history.replaceState(null, '', t ? '#tag=' + encodeURIComponent(t) : location.pathname + location.search); render(); scrollTo({ top: 0 }) }

  // Undo toast after archiving; the timer pauses while the toast is hovered or focused
  const toast = $('toast'); let toastT = 0
  const hideLater = () => { clearTimeout(toastT); toastT = setTimeout(() => { toast.hidden = true }, 6000) }
  toast.addEventListener('pointerenter', () => clearTimeout(toastT)); toast.addEventListener('pointerleave', hideLater)
  toast.addEventListener('focusin', () => clearTimeout(toastT)); toast.addEventListener('focusout', hideLater)
  function showToast(text, undo, focusUndo) {
    toast.textContent = ''; const s = document.createElement('span'); s.textContent = text; toast.append(s)
    let b = null
    if (undo) { b = document.createElement('button'); b.textContent = 'Undo'; b.onclick = () => { clearTimeout(toastT); toast.hidden = true; undo() }; toast.append(b) }
    toast.hidden = false; hideLater()
    if (b && focusUndo) b.focus()
  }
  // Re-render without losing the user's place: keep the clicked card where it was on screen and put focus back on the same button.
  function rerender(slug, sec, focusSel) {
    const sel = '.g-card[data-slug="' + CSS.escape(slug) + '"][data-sec="' + CSS.escape(sec) + '"]'
    const before = grid.querySelector(sel), top = before ? before.getBoundingClientRect().top : null
    render()
    const after = grid.querySelector(sel)
    if (after && top !== null) scrollBy(0, after.getBoundingClientRect().top - top)
    if (after && focusSel) { const f = after.querySelector(focusSel); if (f) f.focus({ preventScroll: true }) }
  }

  function card(e, favs, arch, sec) {
    const isFav = favs.has(e.slug), isArch = arch.has(e.slug)
    const c = document.createElement('div'); c.className = 'g-card' + (isFav ? ' fav' : '') + (isArch ? ' arch' : ''); c.dataset.slug = e.slug; c.dataset.sec = sec
    const a = document.createElement('a'); a.className = 'g-link'; a.href = e.slug + '/'
    const th = document.createElement('div'); th.className = 'g-thumb' + (e.thumb ? '' : ' none')
    if (e.thumb) th.style.backgroundImage = 'url("' + e.thumb + '")'; else { const h = hue(e.slug); th.style.setProperty('--h1', 'hsl(' + h + ',80%,45%)'); th.style.setProperty('--h2', 'hsl(' + (h + 120) % 360 + ',80%,40%)') }
    const b1 = document.createElement('span'); b1.className = 'g-badge'; b1.textContent = e.license
    const b2 = document.createElement('span'); b2.className = 'g-badge g-sell ' + (e.sellable === 'yes' ? 'yes' : 'no'); b2.textContent = e.sellable === 'yes' ? '$ sellable' : 'web only'
    th.append(b1, b2)
    const body = document.createElement('div'); body.className = 'g-body'
    const h = document.createElement('h3'); h.textContent = e.name
    const m = document.createElement('div'); m.className = 'g-meta'; m.textContent = [e.origin, e.author].filter(Boolean).join(' · ')
    const t = document.createElement('div'); t.className = 'g-try'; t.textContent = e.try
    body.append(h, m, t); a.append(th, body)
    // Date + tags (outside the link, so tag buttons are real buttons)
    const foot = document.createElement('div'); foot.className = 'g-cfoot'
    const d = document.createElement('time'); d.className = 'g-date'; d.textContent = fmtDay(e); if (e.created) { d.dateTime = e.created; d.title = 'Created ' + new Date(time(e)).toLocaleString() }
    foot.append(d)
    for (const tg of (e.tags || []).slice(0, 4)) { const b = document.createElement('button'); b.className = 'g-tag' + (tg === tag ? ' on' : ''); b.setAttribute('aria-pressed', String(tg === tag)); b.textContent = '#' + tg; b.title = 'Show everything tagged ' + tg; b.onclick = () => setTag(tg === tag ? '' : tg); foot.append(b) }
    // Favourite / archive buttons over the thumbnail
    const acts = document.createElement('div'); acts.className = 'g-acts'
    const fb = document.createElement('button'); fb.className = 'g-act g-fav'; fb.textContent = isFav ? '★' : '☆'; fb.setAttribute('aria-pressed', String(isFav)); fb.title = isFav ? 'Remove from favourites' : 'Add to favourites'; fb.setAttribute('aria-label', fb.title + ': ' + e.name)
    fb.onclick = () => { P.setFav(e.slug, !isFav); rerender(e.slug, sec, '.g-fav') }
    const ab = document.createElement('button'); ab.className = 'g-act g-arch'; ab.textContent = isArch ? '↩' : '🗄'; ab.title = isArch ? 'Restore to the gallery' : 'Archive (hide from the gallery, 🎲 and VJ Play)'; ab.setAttribute('aria-label', (isArch ? 'Restore ' : 'Archive ') + e.name)
    ab.onclick = ev => {
      const wasFav = isFav, byKeyboard = ev.detail === 0
      P.setArchived(e.slug, !isArch); rerender(e.slug, sec, '.g-arch')
      if (!isArch) showToast('Archived ' + e.name, () => { P.setArchived(e.slug, false); if (wasFav) P.setFav(e.slug, true); rerender(e.slug, sec, '.g-arch') }, byKeyboard)
      else showToast('Restored ' + e.name)
    }
    acts.append(fb, ab)
    c.append(a, acts, foot); return c   // tab order: open, ☆, 🗄, then tags
  }

  function section(heading, rows, favs, arch) {
    if (!rows.length) return
    const h = document.createElement('h2'); h.textContent = heading + ' · ' + rows.length
    const row = document.createElement('div'); row.className = 'g-row'; rows.forEach(e => row.append(card(e, favs, arch, heading))); grid.append(h, row)
  }

  function renderChips(favs, arch, live) {
    chips.textContent = ''
    const count = k => k === 'all' ? live.length : k === 'fav' ? live.filter(e => favs.has(e.slug)).length : k === 'archived' ? all.filter(e => arch.has(e.slug)).length : k === 'sellable' ? live.filter(e => e.sellable === 'yes').length : live.filter(e => e.category === k).length
    for (const [k, l] of VIEWS) {
      const n = count(k)
      if (!n && k !== 'all' && k !== 'fav' && k !== view) continue   // hide empty categories (and Archived until something is archived)
      const b = document.createElement('button'); b.textContent = l + (k === 'all' ? '' : ' ' + n); b.dataset.k = k; b.classList.toggle('on', k === view); b.setAttribute('aria-pressed', String(k === view))
      b.onclick = () => { view = k; ss('gallery.cat', k); render() }; chips.append(b)
    }
  }

  function renderTags(pool) {
    const counts = new Map(); for (const e of pool) for (const t of e.tags || []) counts.set(t, (counts.get(t) || 0) + 1)
    const min = pool.length < 60 ? 1 : TAG_MIN   // small pools (favourites, archived): show every tag they have
    const ranked = [...counts].filter(([t, n]) => n >= min && t !== tag).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    const extra = ranked.length - TAG_TOP, shown = moreTags || extra <= 0 ? ranked : ranked.slice(0, TAG_TOP)
    tagsEl.textContent = ''
    const lab = document.createElement('span'); lab.className = 'g-tags-lab'; lab.textContent = 'Tags'; tagsEl.append(lab)
    const chip = (t, n) => { const b = document.createElement('button'); b.className = 'g-tag' + (t === tag ? ' on' : ''); b.setAttribute('aria-pressed', String(t === tag)); b.textContent = '#' + t + ' ' + n; b.onclick = () => setTag(t === tag ? '' : t); tagsEl.append(b) }
    // The active tag and its clear button go first, so they are on screen on a phone (where the row scrolls sideways).
    if (tag) { chip(tag, counts.get(tag) || 0); const b = document.createElement('button'); b.className = 'g-tag g-clear'; b.textContent = '✕ clear'; b.title = 'Clear the #' + tag + ' filter'; b.onclick = () => setTag(''); tagsEl.append(b) }
    for (const [t, n] of shown) chip(t, n)
    if (extra > 0) { const b = document.createElement('button'); b.className = 'g-tag g-more'; b.textContent = moreTags ? 'fewer' : '+' + extra + ' more'; b.onclick = () => { moreTags = !moreTags; render() }; tagsEl.append(b) }
    tagsEl.scrollLeft = 0
  }

  function render() {
    const favs = P.favs(), arch = P.archived()
    const live = all.filter(e => !arch.has(e.slug))
    const s = q.value.trim().toLowerCase()
    const base = view === 'archived' ? all.filter(e => arch.has(e.slug)) : view === 'fav' ? live.filter(e => favs.has(e.slug)) : view === 'all' ? live : view === 'sellable' ? live.filter(e => e.sellable === 'yes') : live.filter(e => e.category === view)
    renderChips(favs, arch, live); renderTags(base)
    const list = base.filter(e => (!tag || (e.tags || []).includes(tag)) && (!s || [e.name, e.origin, e.author, e.try, e.license, (e.tags || []).join(' ')].join(' ').toLowerCase().includes(s)))
    grid.textContent = ''
    if (sort === 'sections') {
      if (view === 'all' && !s && !tag) {
        section('★ Your favourites', live.filter(e => favs.has(e.slug)).sort((a, b) => a.name.localeCompare(b.name)), favs, arch)
        const feat = FEATURED.map(f => live.find(e => e.slug === f)).filter(Boolean)
        if (feat.length) section('Start here · Eco\'s picks', feat, favs, arch)
      }
      for (const c of ['original', 'import', 'classic']) section(title[c], list.filter(e => e.category === c), favs, arch)
      const other = list.filter(e => !title[e.category]); section('Other', other, favs, arch)
    } else if (sort === 'name') {
      section('A–Z', list.slice().sort((a, b) => a.name.localeCompare(b.name)), favs, arch)
    } else {
      const dir = sort === 'oldest' ? 1 : -1
      const sorted = list.slice().sort((a, b) => dir * (time(a) - time(b)) || a.name.localeCompare(b.name))
      let cur = null, rows = []
      for (const e of sorted) { const k = dayKey(e); if (cur !== null && k !== cur) { section(fmtDayLong(rows[0]), rows, favs, arch); rows = [] } cur = k; rows.push(e) }
      if (rows.length) section(fmtDayLong(rows[0]), rows, favs, arch)
    }
    if (!list.length) { const p = document.createElement('p'); p.className = 'g-empty'; p.textContent = view === 'fav' ? 'No favourites yet: tap ☆ on any card.' : view === 'archived' ? 'Nothing archived. 🗄 on a card hides it from the gallery, 🎲 and VJ Play.' : 'Nothing matches.'; grid.append(p) }
    const nArch = all.length - live.length   // only archived slugs that still exist (stale ones in storage are ignored)
    $('count').textContent = list.length + ' of ' + all.length + ' shown' + (nArch && view !== 'archived' ? ' · ' + nArch + ' archived' : '') + '.'
  }

  q.oninput = render
  sortSel.onchange = () => { sort = sortSel.value; ls('gallery.sort', sort); render() }
  $('rand').onclick = () => { const arch = P.archived(); const pool = all.filter(e => !arch.has(e.slug)); const e = pool[Math.floor(Math.random() * pool.length)]; if (e) location.href = e.slug + '/' }
  addEventListener('hashchange', () => { const t = tagFromHash(); if (t !== tag) { tag = t; ss('gallery.tag', t); render() } })
  P.onChange(render)
  // Where favourites / archive live: shared through the host, or this browser only
  const SYNC_TEXT = { synced: ['☁ Favourites and archive synced across your devices', 'ok'], syncing: ['☁ Syncing favourites…', ''], offline: ['☁ Can\'t reach the sync right now: changes are kept here and sent later', 'warn'], local: ['Favourites and archive are saved in this browser', ''] }
  const showSync = s => { const el = $('sync'), [t, c] = SYNC_TEXT[s] || SYNC_TEXT.local; el.textContent = t; el.className = 'g-sync ' + c }
  P.onStatus(showSync); showSync(P.status())
  render()
})()
