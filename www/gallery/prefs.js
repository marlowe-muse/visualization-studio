/* Visualizer Lab · Gallery prefs (2026-12-11): favourites and archive, shared by the gallery index and VJ Play.
   localStorage is the copy the page reads (fast, works offline). When the page is served by a host that
   answers ../api/gallery-prefs (GET → {ok, favs, archived, rev}; POST {op, slug} | {op:'merge', favs, archived}),
   every change is also sent there and the host's list is adopted, so all devices share one list.
   Anywhere else (a plain static server, a file, the app) it stays per-browser, silently.

   How sync stays correct (review 2026-12-11):
   - Each change is queued with an id and removed by that id once the host has it; only one tab sends at a time
     (Web Locks), so two open tabs never send a change twice or drop one.
   - Whatever the host answers, changes still waiting in the queue are applied on top, so a tap never flips back.
   - The host's store has an identity (`epoch`, made on its first write). A different one than this browser
     last saw means the store was reset or replaced: this browser uploads its lists (merge) first, then its
     queued changes, instead of adopting the empty ones.
   - Changes made where there is no host are carried to a host later by a merge (union; removals don't travel). */
(function () {
  'use strict'
  const KEY = { fav: 'gallery.favs', arch: 'gallery.archived', pending: 'gallery.pending', synced: 'gallery.synced', epoch: 'gallery.epoch' }
  const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/
  const get = k => { try { return localStorage.getItem(k) } catch (_) { return null } }
  const put = (k, v) => { try { localStorage.setItem(k, v) } catch (_) {} }
  const del = k => { try { localStorage.removeItem(k) } catch (_) {} }
  function load(k) { try { const v = JSON.parse(get(KEY[k]) || '[]'); return new Set(Array.isArray(v) ? v.filter(s => typeof s === 'string') : []) } catch (_) { return new Set() } }
  function save(k, set) { put(KEY[k], JSON.stringify([...set].sort())) }
  function pending() { try { const v = JSON.parse(get(KEY.pending) || '[]'); return Array.isArray(v) ? v.filter(o => o && typeof o.id === 'string') : [] } catch (_) { return [] } }
  // The one rule set (the host applies the same): favouriting restores an archived entry; archiving drops the favourite.
  function apply(f, a, o) {
    if (o.op === 'fav') { f.add(o.slug); a.delete(o.slug) } else if (o.op === 'unfav') f.delete(o.slug)
    else if (o.op === 'archive') { a.add(o.slug); f.delete(o.slug) } else if (o.op === 'unarchive') a.delete(o.slug)
  }

  // ── where the shared list lives (only over http(s), next to this script: <app>/api/gallery-prefs) ──
  const script = document.currentScript && document.currentScript.src
  const API = /^https?:/.test(location.protocol) && script ? new URL('../api/gallery-prefs', script).href : null
  let status = API ? 'syncing' : 'local'   // syncing | synced | offline | local
  const listeners = [], statusListeners = []
  const changed = () => listeners.forEach(fn => { try { fn() } catch (_) {} })
  const setStatus = s => { if (s !== status) { status = s; statusListeners.forEach(fn => { try { fn(s) } catch (_) {} }) } }

  // Adopt the host's lists, with this browser's unsent changes applied on top.
  function adopt(j) {
    const f = new Set(j.favs.filter(s => SLUG.test(s))), a = new Set(j.archived.filter(s => SLUG.test(s)))
    for (const o of pending()) apply(f, a, o)
    const before = get(KEY.fav) + '|' + get(KEY.arch)
    save('fav', f); save('arch', a)
    if (get(KEY.fav) + '|' + get(KEY.arch) !== before) changed()
  }
  async function call(body) {
    let r
    try { r = await fetch(API, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin', cache: 'no-store' } : { credentials: 'same-origin', cache: 'no-store' }) }
    catch (e) { e.offline = true; throw e }
    const isJson = /json/i.test(r.headers.get('content-type') || '')
    const j = isJson ? await r.json().catch(() => null) : null
    // No sync here: missing route, method not allowed / not implemented, or a static host answering with a page.
    if (!j || typeof j.ok !== 'boolean') { const e = new Error('no api (HTTP ' + r.status + ')'); e.noApi = true; throw e }
    if (!r.ok || !j.ok) { const e = new Error(j.error || 'HTTP ' + r.status); e.bad = r.status === 400; throw e }
    if (!Array.isArray(j.favs) || !Array.isArray(j.archived) || typeof j.rev !== 'number') { const e = new Error('bad answer'); e.noApi = true; throw e }
    return j
  }
  const mergeBody = () => ({ op: 'merge', favs: [...load('fav')], archived: [...load('arch')] })

  // The host's store identity: a random id it gets on its first write. A different one (or none) than this
  // browser last saw = a new, reset or replaced store, so this browser's lists are uploaded before anything else.
  const epochOf = j => (typeof j.epoch === 'string' ? j.epoch : '')
  const sameStore = j => get(KEY.synced) === '1' && epochOf(j) === (get(KEY.epoch) || '')
  async function flush() {
    let j = await call(null)
    if (!sameStore(j)) { j = await call(mergeBody()); put(KEY.synced, '1') }
    put(KEY.epoch, epochOf(j)); adopt(j)
    for (let q = pending(); q.length; q = pending()) {
      const o = q[0]
      try { j = await call({ op: o.op, slug: o.slug }) }
      catch (e) { if (!e.bad) throw e; put(KEY.pending, JSON.stringify(pending().filter(x => x.id !== o.id))); continue }   // refused: dropped, never retried forever
      if (epochOf(j) !== (get(KEY.epoch) || '') && get(KEY.epoch)) { del(KEY.synced); throw new Error('store changed during sync') }   // retry from the top: merge first
      put(KEY.epoch, epochOf(j))
      put(KEY.pending, JSON.stringify(pending().filter(x => x.id !== o.id))); adopt(j)
    }
  }
  // One sync at a time per tab, and one tab at a time per browser.
  let chain = Promise.resolve()
  function sync() {
    if (!API) return Promise.resolve()
    const run = async () => {
      try { await flush(); setStatus('synced') }
      catch (e) {
        if (e.noApi) { del(KEY.pending); del(KEY.synced); setStatus('local') }   // this browser's lists stay the truth; a future host gets a merge
        else setStatus('offline')
      }
    }
    chain = chain.then(() => navigator.locks && navigator.locks.request ? navigator.locks.request('gallery-prefs-sync', run) : run())
    return chain
  }
  function record(op, slug) {
    if (!API) return
    if (status === 'local') { del(KEY.synced); return }   // no host here: the next host merges this browser's lists
    const q = pending(); q.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), op, slug }); put(KEY.pending, JSON.stringify(q.slice(-500)))
    sync()
  }
  function change(op, slug) { const f = load('fav'), a = load('arch'); apply(f, a, { op, slug }); save('fav', f); save('arch', a); record(op, slug) }

  const P = {
    favs: () => load('fav'),
    archived: () => load('arch'),
    isFav: slug => load('fav').has(slug),
    isArchived: slug => load('arch').has(slug),
    setFav(slug, on) { change(on ? 'fav' : 'unfav', slug) },
    setArchived(slug, on) { change(on ? 'archive' : 'unarchive', slug) },
    // fn() when the lists change from elsewhere: another tab, or another device (picked up on sync).
    onChange(fn) { listeners.push(fn) },
    // 'synced' (shared through the host), 'syncing', 'offline' (host unreachable; changes wait), 'local' (this browser only)
    status: () => status,
    onStatus(fn) { statusListeners.push(fn) },
    sync,
  }
  addEventListener('storage', e => { if (e.key === KEY.fav || e.key === KEY.arch) changed() })
  if (API) {
    sync()
    addEventListener('online', sync)
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync() })
    setInterval(() => { if (document.visibilityState === 'visible' && status !== 'local') sync() }, 60000)
  }
  window.GalleryPrefs = P
})()
