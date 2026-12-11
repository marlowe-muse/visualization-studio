/* Visualizer Lab · Gallery prefs (2026-12-11): favourites and archive, saved in this browser
   (localStorage), shared by the gallery index and VJ Play. Not synced between devices. */
(function () {
  'use strict'
  const KEY = { fav: 'gallery.favs', arch: 'gallery.archived' }
  function load(k) { try { const v = JSON.parse(localStorage.getItem(KEY[k]) || '[]'); return new Set(Array.isArray(v) ? v.filter(s => typeof s === 'string') : []) } catch (_) { return new Set() } }
  function save(k, set) { try { localStorage.setItem(KEY[k], JSON.stringify([...set].sort())) } catch (_) {} }
  const P = {
    favs: () => load('fav'),
    archived: () => load('arch'),
    isFav: slug => load('fav').has(slug),
    isArchived: slug => load('arch').has(slug),
    // Favouriting an archived entry restores it; archiving drops it from favourites.
    setFav(slug, on) { const f = load('fav'); on ? f.add(slug) : f.delete(slug); save('fav', f); if (on) { const a = load('arch'); if (a.delete(slug)) save('arch', a) } },
    setArchived(slug, on) { const a = load('arch'); on ? a.add(slug) : a.delete(slug); save('arch', a); if (on) { const f = load('fav'); if (f.delete(slug)) save('fav', f) } },
    // Call fn when another tab changes favourites or archive.
    onChange(fn) { addEventListener('storage', e => { if (e.key === KEY.fav || e.key === KEY.arch) fn() }) },
  }
  window.GalleryPrefs = P
})()
