/*
 * Yakala — in-page UI (content script, classic): the "İndir" pill next to videos, the quality
 * panel and small toasts, all inside one closed Shadow DOM.
 *
 * The host is a zero-interaction, full-viewport layer (pointer-events: none; only our own
 * controls take events) shown as a manual popover, so it sits in the browser's top layer: above
 * any z-index, above the page's own dialogs/popovers and above fullscreen players. Nothing is
 * inserted into the page's layout and the page's CSS cannot reach inside.
 *
 * The pill sits just outside the video (above, below or beside it) so it never hides the
 * picture; inside the video's corner only when there is no room around it (fullscreen, theatre
 * mode, a video that fills the window). The user can drag it anywhere: content.js remembers the
 * drop per site, and a remembered place wins over the automatic one.
 */
;(() => {
  const V = globalThis.YakalaView
  const I18N = globalThis.YakalaI18n
  const t = (k, v) => I18N.t(k, v)

  const INSET = 12
  const MARGIN = 8
  const GAP = 8 // between the video's edge and a pill placed outside it
  const NEAR = 160 // a drop this close to the video stays tied to the video (farther: to the screen)
  const DRAG_START = 5 // a press becomes a drag once the pointer has travelled more than this
  // A drag that ends this close to where it began was a click whose hand slipped: the pill goes back
  // and the click counts. Remembering such a drop would also end the automatic placement on every
  // site without a place of its own (the '*' entry).
  const SLIP = 24
  const LEAVE_MS = 1500
  const PANEL_GAP = 8
  const PANEL_WIDTH = 328

  const UI_CSS = `
.yk-btn {
  position: fixed; top: 0; left: 0; z-index: 3;
  display: inline-flex; align-items: center; gap: 8px; height: 34px; padding: 0 15px 0 2px; margin: 0;
  border-radius: 999px; border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(12, 12, 18, 0.62);
  backdrop-filter: blur(16px) saturate(1.8); -webkit-backdrop-filter: blur(16px) saturate(1.8);
  color: #fff; cursor: pointer; pointer-events: auto; outline: none; user-select: none; -webkit-user-select: none;
  touch-action: none;
  font: 600 13.5px/1 "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, Arial, sans-serif; letter-spacing: 0.01em;
  -webkit-font-smoothing: antialiased; text-shadow: 0 1px 1px rgba(0, 0, 0, 0.25);
  box-shadow: 0 10px 28px -8px rgba(0, 0, 0, 0.55), 0 1px 3px rgba(0, 0, 0, 0.3), inset 0 1px 0 rgba(255, 255, 255, 0.16);
  opacity: 0; visibility: hidden; translate: 0 -4px; scale: 0.94;
  transition: opacity .18s ease, translate .24s cubic-bezier(.2, .8, .2, 1), scale .24s cubic-bezier(.2, .8, .2, 1),
    background-color .16s ease, border-color .16s ease, visibility 0s linear .2s;
}
.yk-btn[data-show] { opacity: 1; visibility: visible; translate: 0 0; scale: 1; transition-delay: 0s; }
.yk-btn:not([data-show]) { pointer-events: none; }
/* idle fade: invisible AND click-through, so a click meant for the player never opens our menu */
.yk-btn[data-dim] { opacity: 0; translate: 0 -2px; pointer-events: none; }
.yk-btn::before {
  content: ""; position: absolute; inset: -1px; border-radius: inherit; padding: 1px; pointer-events: none;
  background: linear-gradient(135deg, rgba(150, 120, 255, 0.9), rgba(255, 79, 154, 0.75));
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor;
  mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0);
  opacity: 0.7; transition: opacity .16s ease;
}
.yk-btn:hover, .yk-btn[data-active] { background: linear-gradient(135deg, rgba(117, 71, 255, 0.96), rgba(255, 79, 154, 0.94)); border-color: rgba(255, 255, 255, 0.3); }
.yk-btn:hover::before, .yk-btn[data-active]::before { opacity: 0; }
.yk-btn:focus-visible { box-shadow: 0 0 0 3px rgba(150, 115, 255, 0.65), 0 10px 28px -8px rgba(0, 0, 0, 0.55); }
.yk-btn:active { scale: 0.96; }
.yk-ic {
  width: 24px; height: 24px; border-radius: 50%; display: grid; place-items: center; flex: none;
  background: linear-gradient(135deg, #7547ff, #ff4f9a); box-shadow: 0 2px 8px -2px rgba(117, 71, 255, 0.9);
  transition: background-color .16s ease, box-shadow .16s ease;
}
.yk-btn:hover .yk-ic, .yk-btn[data-active] .yk-ic { background: rgba(255, 255, 255, 0.24); box-shadow: none; }
.yk-label { white-space: nowrap; }
/* the handle that says "you can move me" */
.yk-grip { display: grid; place-items: center; width: 10px; height: 26px; margin-right: -4px; flex: none; color: rgba(255, 255, 255, 0.5); cursor: grab; transition: color .16s ease; }
.yk-btn:hover .yk-grip, .yk-btn[data-drag] .yk-grip { color: rgba(255, 255, 255, 0.92); }
/* lifted while it is being dragged */
.yk-btn[data-drag] { scale: 1.04; box-shadow: 0 16px 34px -10px rgba(0, 0, 0, 0.6), 0 2px 6px rgba(0, 0, 0, 0.3), inset 0 1px 0 rgba(255, 255, 255, 0.16); }
.yk-btn[data-drag], .yk-btn[data-drag] * { cursor: grabbing; }

.yk-panel {
  position: fixed; top: 0; left: 0; z-index: 2; width: ${PANEL_WIDTH}px; max-width: calc(100vw - ${MARGIN * 2}px);
  display: flex; pointer-events: auto; opacity: 0; visibility: hidden; scale: 0.96; transform-origin: top right;
  transition: opacity .16s ease, scale .2s cubic-bezier(.2, .8, .2, 1), visibility 0s linear .18s;
}
.yk-panel[data-open] { opacity: 1; visibility: visible; scale: 1; transition-delay: 0s; }
.yk-panel[data-above] { transform-origin: bottom right; }
.yk-panel[data-left] { transform-origin: top left; }
.yk-panel[data-above][data-left] { transform-origin: bottom left; }
.yk-panel > .ykm { max-height: inherit; }

.yk-toast {
  position: fixed; top: 16px; right: 16px; z-index: 4; display: flex; align-items: center; gap: 10px; max-width: min(380px, calc(100vw - 32px));
  padding: 10px 14px 10px 10px; border-radius: 12px; pointer-events: auto;
  background: rgba(22, 22, 29, 0.94); color: #f4f4f6; border: 1px solid rgba(255, 255, 255, 0.1);
  backdrop-filter: blur(20px) saturate(1.5); -webkit-backdrop-filter: blur(20px) saturate(1.5);
  box-shadow: 0 18px 44px -14px rgba(0, 0, 0, 0.6), 0 2px 8px rgba(0, 0, 0, 0.3);
  font: 600 13px/1.35 "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, Arial, sans-serif; -webkit-font-smoothing: antialiased;
  opacity: 0; visibility: hidden; translate: 0 -8px;
  transition: opacity .2s ease, translate .26s cubic-bezier(.2, .8, .2, 1), visibility 0s linear .22s;
}
.yk-toast[data-show] { opacity: 1; visibility: visible; translate: 0 0; transition-delay: 0s; }
.yk-toast[data-theme="light"] { background: rgba(255, 255, 255, 0.97); color: #111114; border-color: rgba(17, 17, 20, 0.08); box-shadow: 0 18px 44px -16px rgba(28, 20, 60, 0.35), 0 2px 8px rgba(28, 20, 60, 0.08); }
.yk-toast-ic { width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; flex: none; color: #fff; background: linear-gradient(135deg, #7547ff, #ff4f9a); }
.yk-toast[data-tone="error"] .yk-toast-ic { background: #ef4444; }
.yk-toast[data-tone="info"] .yk-toast-ic { background: rgba(117, 71, 255, 0.9); }

@media (prefers-reduced-motion: reduce) {
  .yk-btn, .yk-panel, .yk-toast { transition-duration: 1ms !important; translate: none !important; scale: none !important; }
}
`

  const HOST_STYLE = [
    'all: initial',
    'position: fixed',
    'inset: 0',
    'width: 100vw',
    'height: 100vh',
    'max-width: none',
    'max-height: none',
    'margin: 0',
    'padding: 0',
    'border: 0',
    'background: transparent',
    'overflow: visible',
    'pointer-events: none',
    'z-index: 2147483647',
    'display: block',
    'contain: layout style',
    'color-scheme: normal'
  ]
    .map((d) => `${d} !important`)
    .join('; ')

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

  /* ------------------------------ geometry (pure; YakalaUI.layout for the tests) ------------------------------ */
  // `r` is the video's box in viewport px ({ left, top, right, bottom }, like a DOMRect), a place
  // is the pill's top-left { x, y }, `w`/`h` the pill's size and `vp` the viewport { w, h }.

  /** Places around the video, best first: above it (right, left), below it (right, left), beside its top (right, left). */
  function outsidePlaces(r, w, h) {
    return [
      { x: r.right - w, y: r.top - GAP - h },
      { x: r.left, y: r.top - GAP - h },
      { x: r.right - w, y: r.bottom + GAP },
      { x: r.left, y: r.bottom + GAP },
      { x: r.right + GAP, y: r.top },
      { x: r.left - GAP - w, y: r.top }
    ]
  }

  /** The whole pill is on screen, MARGIN px clear of the viewport's edges. */
  const fitsViewport = (p, w, h, vp) => p.x >= MARGIN && p.y >= MARGIN && p.x + w <= vp.w - MARGIN && p.y + h <= vp.h - MARGIN

  /** Index of the first place that fits and covers nothing (`covers(place)` asks the page); -1 if there is none. */
  function freePlace(places, w, h, vp, covers) {
    for (let i = 0; i < places.length; i++) if (fitsViewport(places[i], w, h, vp) && !covers(places[i])) return i
    return -1
  }

  /** Index of the place to use: the first free one, else the first that fits even though it covers something; -1 when none fits at all. */
  function pickPlace(places, w, h, vp, covers) {
    const free = freePlace(places, w, h, vp, covers)
    return free >= 0 ? free : places.findIndex((p) => fitsViewport(p, w, h, vp))
  }

  const clampPlace = (p, w, h, vp) => ({ x: clamp(p.x, MARGIN, vp.w - w - MARGIN), y: clamp(p.y, MARGIN, vp.h - h - MARGIN) })

  /** The pill at `p` and the box `r` share some area. */
  const overlaps = (p, w, h, r) => p.x < r.right && p.x + w > r.left && p.y < r.bottom && p.y + h > r.top

  /** A press whose pointer moved (dx, dy) since it went down is a drag. */
  const isDrag = (dx, dy) => Math.hypot(dx, dy) > DRAG_START

  const screenBox = (vp) => ({ left: 0, top: 0, right: vp.w, bottom: vp.h })
  const cornerOf = (box, corner) => ({ x: corner[1] === 'l' ? box.left : box.right, y: corner[0] === 't' ? box.top : box.bottom })

  /**
   * What to remember for a pill dropped with its centre at (cx, cy). On the video or near it: the
   * offset from the video's closest corner, so it lands at the same spot of every video of the
   * site, whatever their size. Farther away: the offset from the screen's closest corner.
   */
  function spotFromDrop(cx, cy, r, vp) {
    const away = r ? Math.hypot(Math.max(r.left - cx, 0, cx - r.right), Math.max(r.top - cy, 0, cy - r.bottom)) : Infinity
    const anchor = away <= NEAR ? 'video' : 'page'
    const box = anchor === 'video' ? r : screenBox(vp)
    const corner = `${cy - box.top <= box.bottom - cy ? 't' : 'b'}${cx - box.left <= box.right - cx ? 'l' : 'r'}`
    const o = cornerOf(box, corner)
    return { anchor, corner, dx: Math.round(cx - o.x), dy: Math.round(cy - o.y) }
  }

  /** Top-left of the pill for a remembered spot (around this video, or on the screen), pulled back on screen if needed. */
  function placeFromSpot(spot, r, w, h, vp) {
    const o = cornerOf(spot.anchor === 'video' && r ? r : screenBox(vp), spot.corner)
    return clampPlace({ x: o.x + spot.dx - w / 2, y: o.y + spot.dy - h / 2 }, w, h, vp)
  }

  const sameSpot = (a, b) => a === b || (!!a && !!b && a.anchor === b.anchor && a.corner === b.corner && a.dx === b.dx && a.dy === b.dy)

  function create(handlers) {
    const host = document.createElement('yakala-ui')
    const supportsPopover = typeof host.showPopover === 'function'
    if (supportsPopover) host.setAttribute('popover', 'manual')
    host.style.cssText = HOST_STYLE
    const root = host.attachShadow({ mode: 'closed' })
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(V.CSS + UI_CSS)
    root.adoptedStyleSheets = [sheet]

    const label = V.h('span', { class: 'yk-label' }, t('download'))
    const grip = V.h('span', { class: 'yk-grip', 'aria-hidden': 'true' }, V.icon('grip', 16, 3.2))
    const btn = V.h(
      'button',
      { class: 'yk-btn', type: 'button', 'aria-label': t('downloadAria'), title: t('downloadTip') },
      grip,
      V.h('span', { class: 'yk-ic' }, V.icon('download', 14, 2.6)),
      label
    )
    const panel = V.h('div', { class: 'yk-panel', role: 'dialog', 'aria-label': 'Yakala' })
    const body = V.h('div', { class: 'ykm' })
    panel.append(body)
    const toastEl = V.h('div', { class: 'yk-toast', role: 'status', 'aria-live': 'polite' })
    root.append(btn, panel, toastEl)
    V.attachKeyboard(body)

    let target = null
    let lastRect = null
    let locked = false
    let visible = false
    let panelOpen = false
    let raf = 0
    let hideTimer = 0
    let toastTimer = 0
    let pos = { x: -1000, y: -1000, w: 0, h: 0 }
    let panelHeight = 0
    let prevFocus = null
    let theme = 'dark'
    let saved = null // the place the user dropped the pill on this site (content.js), or null
    let place = { key: '', at: 0, checked: 0, i: -1 } // the automatic place for the current video (-1: inside it)
    let drag = null // { id, sx, sy, x0, y0, moved, cancelled } from press to release
    let swallowClick = false

    /* ------------------------------ host / top layer ------------------------------ */

    function preferredParent() {
      // A modal <dialog> makes the rest of the page inert: our controls must live inside it then.
      const sites = globalThis.YakalaSites
      const modal = target && sites ? sites.closestComposed(target, 'dialog') : null
      if (modal && modal.matches(':modal')) return modal
      if (!supportsPopover) {
        const fs = document.fullscreenElement
        if (fs && fs.localName !== 'video') return fs
      }
      return document.documentElement
    }

    function attach() {
      const parent = preferredParent()
      if (host.parentNode !== parent) {
        parent.append(host)
        raise(true)
      }
    }

    /** Puts the host (back) on top of the top layer. */
    function raise(force) {
      if (!supportsPopover) return
      try {
        const open = host.matches(':popover-open')
        if (open && !force) return
        if (open) host.hidePopover()
        host.showPopover()
      } catch {
        /* not connected / not allowed here: plain fixed positioning still works */
      }
    }

    /* ------------------------------ positioning ------------------------------ */

    function viewport() {
      const de = document.documentElement
      return { w: (de && de.clientWidth) || innerWidth, h: innerHeight }
    }

    /** Live rect of the video (follows scroll); the last known one while `locked` and the video is gone. */
    function targetRect() {
      if (target && target.isConnected) {
        const r = target.getBoundingClientRect()
        if (r.width >= 40 && r.height >= 30) {
          lastRect = r
          return r
        }
      }
      return locked ? lastRect : null
    }

    /* The site's own small controls (share / watch-later / menu buttons) often live in the same
       corner. Find a spot that does not cover them: top-right, a bit lower, or top-left. */
    const CONTROL = 'button, a[href], [role="button"], input, select, textarea'
    let spot = { key: '', at: 0, dx: 0, dy: 0, left: false }

    /** `el` is `node` or one of its ancestors, across shadow boundaries. */
    function holds(el, node) {
      for (let n = node; n; n = n.parentNode || (n.host instanceof Element ? n.host : null)) if (n === el) return true
      return false
    }

    function controlAt(x, y, vr) {
      let list
      try {
        list = document.elementsFromPoint(x, y)
      } catch {
        return false
      }
      for (const el of list) {
        if (el === host) continue
        // reached the video (or the player/shadow host holding it): whatever follows is behind it
        if (!target || holds(el, target)) return false
        const c = el.closest ? el.closest(CONTROL) : null
        if (!c || holds(c, target)) continue // a link wrapping the whole card is not "a control"
        const cr = c.getBoundingClientRect()
        if (cr.width * cr.height < vr.width * vr.height * 0.2) return true
      }
      return false
    }

    function chooseSpot(r, w, hgt) {
      const key = `${Math.round(r.width)}x${Math.round(r.height)}`
      const now = performance.now()
      if (spot.key === key && now - spot.at < 1000) return spot
      const tries = [
        { dx: 0, dy: 0, left: false },
        { dx: 0, dy: hgt + 8, left: false },
        { dx: 0, dy: 2 * (hgt + 8), left: false },
        { dx: 0, dy: 0, left: true }
      ]
      let chosen = tries[0]
      for (const c of tries) {
        const x = c.left ? r.left + INSET : r.right - INSET - w
        const y = r.top + INSET + c.dy
        if (y + hgt > r.bottom - INSET) continue
        const blocked = [
          [x + w / 2, y + hgt / 2],
          [x + 4, y + 4],
          [x + w - 4, y + hgt - 4]
        ].some(([px, py]) => px >= 0 && py >= 0 && px <= innerWidth && py <= innerHeight && controlAt(px, py, r))
        if (!blocked) {
          chosen = c
          break
        }
      }
      spot = { key, at: now, ...chosen }
      return spot
    }

    /** The page's shadow root on `el`, open or closed (content scripts may look into both; lib/util.js). */
    function shadowOf(el) {
      return globalThis.YakalaUtil.shadowRootOf(el)
    }

    /**
     * Everything under (x, y), topmost first, the insides of web components included: the
     * document's own list only names a component's host, never the buttons drawn inside it. A
     * component's insides come right before its host, which is where they are drawn.
     */
    function stackAt(x, y) {
      const out = []
      const visit = (root, depth) => {
        let list
        try {
          list = root.elementsFromPoint(x, y)
        } catch {
          return
        }
        for (const el of list) {
          // our own UI, and the elements of the trees around this root (their own visit has them)
          if (el === host || el.getRootNode() !== root) continue
          const sr = depth < 4 && el.localName !== 'video' ? shadowOf(el) : null
          if (sr) visit(sr, depth + 1)
          out.push(el)
        }
      }
      visit(document, 0)
      return out
    }

    /**
     * `el` holds `node` on screen: as its ancestor (across shadow boundaries), or, inside a web
     * component, around the <slot> that shows it (the component's own link around a whole post
     * card, which is no more "a control" than such a link in the page itself).
     */
    function encloses(el, node) {
      if (holds(el, node)) return true
      if (!(el.getRootNode() instanceof ShadowRoot)) return false
      const slots = el.localName === 'slot' ? [el] : el.querySelectorAll('slot')
      for (const s of slots) for (const n of s.assignedElements({ flatten: true })) if (holds(n, node)) return true
      return false
    }

    /** Under (x, y), in front of whatever holds our video: a control of the page (web components' own too), or another video. */
    function busyAt(x, y) {
      for (const el of stackAt(x, y)) {
        // a container of our video: from here on it is the page's background
        if (!target || encloses(el, target)) return false
        if (el.localName === 'video') return true
        const c = el.closest ? el.closest(CONTROL) : null
        if (c && !encloses(c, target)) return true
      }
      return false
    }

    /** A pill at `p` would hide something the user may want to click (sampled at its centre and corners). */
    function covers(p, w, hgt) {
      return [
        [p.x + w / 2, p.y + hgt / 2],
        [p.x + 4, p.y + 4],
        [p.x + w - 4, p.y + 4],
        [p.x + 4, p.y + hgt - 4],
        [p.x + w - 4, p.y + hgt - 4]
      ].some(([x, y]) => busyAt(x, y))
    }

    /**
     * The automatic place outside the video, or null for the corner inside it. Chosen once and
     * then kept while it fits, so the pill never hops between places as the pointer moves; a new
     * video, a new video size (theatre mode, fullscreen, a resize) or a place that no longer fits
     * makes it choose again, and so does a control of the page that turns up under it later.
     */
    function outside(r, w, hgt, vp) {
      const places = outsidePlaces(r, w, hgt)
      const current = place.i >= 0 ? places[place.i] : null
      // under an open panel nothing changes place: like the inside corner, it is only kept on screen
      if (panelOpen) return current && clampPlace(current, w, hgt, vp)
      const key = `${Math.round(r.width)}x${Math.round(r.height)}`
      const now = performance.now()
      const kept = place.key === key && (visible || now - place.at < 1000)
      if (kept && !current) return null
      if (kept && fitsViewport(current, w, hgt, vp)) {
        // Pages finish their layout late (a search box that appears, the switch to theatre mode
        // still going on when the pill chose): once a second, a place that has come to cover a
        // control gives way to a free one. Never the other way round, so the pill cannot hop
        // back and forth with the page's hover effects; and never under the pointer.
        if (now - place.checked < 1000 || btn.matches(':hover')) return current
        place.checked = now
        if (!covers(current, w, hgt)) return current
        const free = freePlace(places, w, hgt, vp, (p) => covers(p, w, hgt))
        if (free >= 0) place = { key, at: now, checked: now, i: free }
        return places[place.i]
      }
      place = { key, at: now, checked: now, i: pickPlace(places, w, hgt, vp, (p) => covers(p, w, hgt)) }
      return place.i >= 0 ? places[place.i] : null
    }

    function move(x, y, w, hgt) {
      if (x !== pos.x || y !== pos.y || w !== pos.w || hgt !== pos.h) {
        const tx = Math.round(x)
        const ty = Math.round(y)
        btn.style.setProperty('transform', `translate3d(${tx}px, ${ty}px, 0)`)
        // `scale` (pressed, lifted while dragged, the entry) works around transform-origin, taken
        // in the pill's untransformed box up in the screen's top-left corner: centred there, a
        // scaled pill would also slide by a few percent of its distance from that corner
        btn.style.setProperty('transform-origin', `${tx + w / 2}px ${ty + hgt / 2}px`)
      }
      pos = { x, y, w, h: hgt }
    }

    function placeButton(r) {
      const vp = viewport()
      const w = btn.offsetWidth || 86
      const hgt = btn.offsetHeight || 32
      if (drag && drag.moved && !drag.cancelled) return true // the pointer holds it
      const top = Math.max(r.top, 0)
      const bottom = Math.min(r.bottom, vp.h)
      const right = Math.min(r.right, vp.w)
      const left = Math.max(r.left, 0)
      if (saved) {
        const p = placeFromSpot(saved, r, w, hgt, vp)
        move(p.x, p.y, w, hgt)
        return bottom > top && right > left
      }
      const out = outside(r, w, hgt, vp)
      if (out) {
        move(out.x, out.y, w, hgt)
        return true
      }
      // no room around the video: in its top-right corner, out of the way of the site's controls
      const fits = bottom - top >= hgt + INSET && right - left >= w + INSET
      const s = !panelOpen && fits ? chooseSpot(r, w, hgt) : spot
      const x = clamp(s.left ? left + INSET : right - INSET - w, MARGIN, vp.w - w - MARGIN)
      const y = clamp(top + INSET + s.dy, MARGIN, vp.h - hgt - MARGIN)
      move(x, y, w, hgt)
      return fits
    }

    function measurePanel() {
      panel.style.setProperty('max-height', 'none')
      panelHeight = panel.offsetHeight
    }

    function placePanel() {
      const vp = viewport()
      const pw = panel.offsetWidth || PANEL_WIDTH
      const below = vp.h - (pos.y + pos.h) - PANEL_GAP - MARGIN
      const above = pos.y - PANEL_GAP - MARGIN
      const placeBelow = panelHeight <= below || below >= above
      const maxH = Math.max(160, placeBelow ? below : above)
      const shown = Math.min(panelHeight, maxH)
      // right edges aligned with the pill; left edges when the pill sits too far left for that
      const fromLeft = pos.x + pos.w - pw < MARGIN
      const x = clamp(fromLeft ? pos.x : pos.x + pos.w - pw, MARGIN, vp.w - pw - MARGIN)
      const y = placeBelow ? pos.y + pos.h + PANEL_GAP : pos.y - PANEL_GAP - shown
      panel.style.setProperty('max-height', `${Math.round(maxH)}px`)
      panel.style.setProperty('transform', `translate3d(${Math.round(x)}px, ${Math.round(Math.max(MARGIN, y))}px, 0)`)
      panel.toggleAttribute('data-above', !placeBelow)
      panel.toggleAttribute('data-left', fromLeft)
    }

    function frame() {
      raf = 0
      if (!visible && !panelOpen) return
      let r = targetRect()
      if (!r && lastRect && !panelOpen && !drag) {
        // The video went away under a pill that is still shown: hover previews tear theirs down
        // the moment the pointer leaves them, on its way to the pill outside. Its last box stands
        // in for it, for the time the pill always stays after the pointer leaves the video.
        locked = true
        r = lastRect
        scheduleHide(LEAVE_MS)
      }
      if (!r) {
        if (!panelOpen && !drag && !btn.matches(':hover')) {
          hideNow()
          return
        }
      } else {
        const fits = placeButton(r)
        if (!fits && !panelOpen && !drag && !btn.matches(':hover')) {
          hideNow()
          return
        }
        // only a pill over the picture fades (see dim); one that moved off it shows again
        if (btn.hasAttribute('data-dim') && !overlaps(pos, pos.w, pos.h, r)) btn.removeAttribute('data-dim')
      }
      if (panelOpen) placePanel()
      raf = requestAnimationFrame(frame)
    }

    const loop = () => {
      if (!raf) raf = requestAnimationFrame(frame)
    }

    /* ------------------------------ button ------------------------------ */

    function showFor(video) {
      clearTimeout(hideTimer)
      hideTimer = 0
      if (panelOpen || drag) return
      if (video !== target) {
        target = video
        locked = false
        lastRect = null
        spot = { key: '', at: 0, dx: 0, dy: 0, left: false }
        place = { key: '', at: 0, checked: 0, i: -1 }
      }
      attach()
      raise(false)
      const r = targetRect()
      if (!r || !placeButton(r)) return
      btn.removeAttribute('data-dim')
      if (!visible) {
        visible = true
        btn.setAttribute('data-show', '')
      }
      loop()
    }

    function scheduleHide(ms = LEAVE_MS) {
      if (!visible || panelOpen || hideTimer || drag) return
      hideTimer = setTimeout(() => {
        hideTimer = 0
        if (!btn.matches(':hover')) hideNow()
      }, ms)
    }

    function keep() {
      clearTimeout(hideTimer)
      hideTimer = 0
    }

    /**
     * Idle fade (pointer resting on the video, like native player controls). Only for a pill over
     * the picture: one beside the video hides nothing, so it stays.
     */
    function dim(on) {
      if (!visible || panelOpen || drag) return
      if (on) {
        const r = targetRect()
        if (!r || !overlaps(pos, pos.w, pos.h, r)) return
      }
      btn.toggleAttribute('data-dim', !!on)
    }

    function hideNow() {
      clearTimeout(hideTimer)
      hideTimer = 0
      if (panelOpen || drag) return
      visible = false
      locked = false
      btn.removeAttribute('data-show')
      btn.removeAttribute('data-dim')
    }

    /** A short glide from `from` to where the pill is now; none at all with reduced motion. */
    function glide(from) {
      if (typeof btn.animate !== 'function' || (Math.round(from.x) === Math.round(pos.x) && Math.round(from.y) === Math.round(pos.y))) return
      try {
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
        const fx = Math.round(from.x)
        const fy = Math.round(from.y)
        // the origin travels along (see move): a pill still shown pressed scales where it is drawn
        const start = { transform: `translate3d(${fx}px, ${fy}px, 0)`, transformOrigin: `${fx + pos.w / 2}px ${fy + pos.h / 2}px` }
        const end = { transform: btn.style.getPropertyValue('transform'), transformOrigin: btn.style.getPropertyValue('transform-origin') }
        btn.animate([start, end], { duration: 180, easing: 'cubic-bezier(.2, .8, .2, 1)' })
      } catch {
        /* no animation: it is simply there */
      }
    }

    /** The place the user dropped the pill on this site (null: the automatic place). A shown pill moves there now. */
    function setSpot(next) {
      if (sameSpot(saved, next || null)) return // also the echo of our own drop coming back from storage
      saved = next || null
      place = { key: '', at: 0, checked: 0, i: -1 }
      if (!visible || drag) return
      const from = { x: pos.x, y: pos.y }
      const r = targetRect()
      if (r && placeButton(r)) glide(from)
      loop()
    }

    btn.addEventListener('pointerenter', () => {
      keep()
      // Hover-preview players (YouTube feeds …) may tear the video down once the pointer leaves
      // it; freeze the anchor so the button does not vanish under the cursor.
      if (target) {
        targetRect()
        locked = true
      }
      handlers.onButtonHover && handlers.onButtonHover(target)
    })
    btn.addEventListener('pointerleave', () => {
      if (!panelOpen && !drag) {
        locked = false
        scheduleHide(LEAVE_MS)
      }
    })
    btn.addEventListener('click', (e) => {
      e.preventDefault()
      if (!e.isTrusted) return // pages cannot script our button
      // the release that ends a drag is no click (a keyboard click, detail 0, always is one)
      if (swallowClick && e.detail !== 0) {
        swallowClick = false
        return
      }
      swallowClick = false
      if (panelOpen) close()
      else handlers.onButtonClick(target)
    })

    /* ------------------------------ dragging ------------------------------ */

    const noSelect = (e) => e.preventDefault()

    function startDrag() {
      drag.moved = true
      keep()
      if (panelOpen) close()
      // the video may go away under a moving pointer (hover previews): keep its last box
      if (target) {
        targetRect()
        locked = true
      }
      btn.removeAttribute('data-dim')
      btn.setAttribute('data-drag', '')
    }

    function endDrag() {
      const d = drag
      drag = null
      btn.removeAttribute('data-drag')
      removeEventListener('selectstart', noSelect, true)
      removeEventListener('dragstart', noSelect, true)
      try {
        if (d && btn.hasPointerCapture(d.id)) btn.releasePointerCapture(d.id)
      } catch {
        /* already released */
      }
      return d
    }

    /** A cancelled drag: back to its place (wherever the video is now). */
    function settleBack(d) {
      const from = { x: pos.x, y: pos.y }
      const r = targetRect()
      if (r) placeButton(r)
      else move(d.x0, d.y0, pos.w, pos.h)
      glide(from)
      loop()
    }

    function dropped() {
      saved = spotFromDrop(pos.x + pos.w / 2, pos.y + pos.h / 2, targetRect(), viewport())
      handlers.onDrop && handlers.onDrop({ ...saved })
      loop()
    }

    btn.addEventListener('pointerdown', (e) => {
      // only the user's own main-button press moves it: pages cannot script our button
      if (!e.isTrusted) return
      swallowClick = false
      if (!e.isPrimary || e.button !== 0 || drag) return
      try {
        btn.setPointerCapture(e.pointerId)
      } catch {
        return // not capturable: this press can only be a click
      }
      drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, x0: pos.x, y0: pos.y, moved: false, cancelled: false }
      // dragging across the page must not select its text
      addEventListener('selectstart', noSelect, true)
      addEventListener('dragstart', noSelect, true)
    })

    btn.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id || drag.cancelled || !e.isTrusted) return
      const dx = e.clientX - drag.sx
      const dy = e.clientY - drag.sy
      if (!drag.moved) {
        if (!isDrag(dx, dy)) return
        startDrag()
      }
      const p = clampPlace({ x: drag.x0 + dx, y: drag.y0 + dy }, pos.w, pos.h, viewport())
      move(p.x, p.y, pos.w, pos.h)
    })

    btn.addEventListener('pointerup', (e) => {
      if (!drag || e.pointerId !== drag.id || !e.isTrusted) return
      const d = endDrag()
      if (!d.moved) return // a plain press: the click that follows opens the menu as always
      if (!d.cancelled && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < SLIP) {
        settleBack(d)
        return // a click that slipped: the click that follows opens the menu
      }
      swallowClick = true
      if (!d.cancelled) dropped()
      // as after any visit: it goes once the pointer is neither on it nor back on the video
      scheduleHide(LEAVE_MS)
    })

    const onCaptureLost = (e) => {
      if (!drag || e.pointerId !== drag.id || !e.isTrusted) return
      const d = endDrag()
      if (d.moved && !d.cancelled) settleBack(d)
    }
    btn.addEventListener('pointercancel', onCaptureLost)
    btn.addEventListener('lostpointercapture', onCaptureLost)

    // Esc while dragging puts the pill back. The page never sees that Esc.
    const onDragKey = (e) => {
      if (!drag || !drag.moved || drag.cancelled || e.key !== 'Escape' || !e.isTrusted) return
      e.preventDefault()
      e.stopPropagation()
      drag.cancelled = true // the release that follows is no click either
      btn.removeAttribute('data-drag')
      settleBack(drag)
    }

    /* ------------------------------ panel ------------------------------ */

    function render(state) {
      body.dataset.theme = theme
      V.render(body, state, { onAction: (a) => handlers.onAction(a), lang: I18N.getLang() })
      measurePanel()
      if (panelOpen) {
        placePanel()
        const active = root.activeElement
        if (!active || !body.contains(active) || !active.isConnected) {
          const f = V.initialFocus(body)
          if (f) f.focus({ preventScroll: true })
        }
      }
    }

    function open(state) {
      keep()
      attach()
      raise(false)
      if (target) {
        targetRect()
        locked = true
      }
      if (!panelOpen) {
        const active = document.activeElement
        prevFocus = active && active !== host && active !== document.body ? active : null
      }
      panelOpen = true
      visible = true
      btn.setAttribute('data-show', '')
      btn.setAttribute('data-active', '')
      btn.setAttribute('aria-expanded', 'true')
      render(state)
      panel.setAttribute('data-open', '')
      placePanel()
      const f = V.initialFocus(body)
      if (f) f.focus({ preventScroll: true })
      loop()
    }

    function close() {
      if (!panelOpen) return
      panelOpen = false
      locked = false
      panel.removeAttribute('data-open')
      btn.removeAttribute('data-active')
      btn.setAttribute('aria-expanded', 'false')
      const hadFocus = !!root.activeElement
      if (hadFocus) {
        if (prevFocus && prevFocus.isConnected && typeof prevFocus.focus === 'function') {
          try {
            prevFocus.focus({ preventScroll: true })
          } catch {
            /* ignore */
          }
        } else if (root.activeElement && root.activeElement.blur) root.activeElement.blur()
      }
      prevFocus = null
      scheduleHide(1200)
      handlers.onClose && handlers.onClose()
    }

    // Keyboard: Esc closes, Tab stays inside the panel, page shortcuts never see our keys.
    root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && panelOpen) {
        e.preventDefault()
        close()
      } else if (e.key === 'Tab' && panelOpen) {
        const items = [...panel.querySelectorAll('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')].filter((el) => el.offsetParent !== null)
        if (items.length) {
          const i = items.indexOf(root.activeElement)
          const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : i === items.length - 1 ? 0 : i + 1
          e.preventDefault()
          items[next].focus({ preventScroll: true })
        }
      }
      e.stopPropagation()
    })
    for (const type of ['keyup', 'keypress', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'wheel', 'touchstart']) {
      root.addEventListener(type, (e) => e.stopPropagation(), { passive: type === 'wheel' || type === 'touchstart' })
    }

    const onOutsidePointer = (e) => {
      if (!panelOpen) return
      if (e.composedPath().includes(host)) return
      close()
    }
    const onWindowKey = (e) => {
      if (panelOpen && e.key === 'Escape' && !e.composedPath().includes(host)) close()
    }
    const onResize = () => {
      if (panelOpen) measurePanel()
      loop()
    }
    const onFullscreen = () => {
      attach()
      raise(true)
      loop()
    }
    addEventListener('pointerdown', onOutsidePointer, true)
    addEventListener('keydown', onDragKey, true)
    addEventListener('keydown', onWindowKey, true)
    addEventListener('resize', onResize, { passive: true })
    document.addEventListener('fullscreenchange', onFullscreen)

    /* ------------------------------ toast ------------------------------ */

    function toast(text, tone = 'success') {
      attach()
      raise(true)
      const iconName = tone === 'error' ? 'alert' : tone === 'info' ? 'sparkle' : 'check'
      toastEl.replaceChildren(V.h('span', { class: 'yk-toast-ic' }, V.icon(iconName, 14, 2.6)), V.h('span', null, text))
      toastEl.dataset.tone = tone
      toastEl.dataset.theme = theme
      toastEl.setAttribute('data-show', '')
      clearTimeout(toastTimer)
      toastTimer = setTimeout(() => toastEl.removeAttribute('data-show'), tone === 'error' ? 4200 : 2800)
    }

    /* ------------------------------ public ------------------------------ */

    function isOverUI(x, y) {
      if (visible && x >= pos.x && x <= pos.x + pos.w && y >= pos.y && y <= pos.y + pos.h) return true
      if (panelOpen) {
        const r = panel.getBoundingClientRect()
        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return true
      }
      return false
    }

    function setTheme(next) {
      theme = next === 'light' ? 'light' : 'dark'
      body.dataset.theme = theme
    }

    function relabel() {
      label.textContent = t('download')
      btn.setAttribute('aria-label', t('downloadAria'))
      btn.setAttribute('title', t('downloadTip'))
    }

    function destroy() {
      cancelAnimationFrame(raf)
      clearTimeout(hideTimer)
      clearTimeout(toastTimer)
      endDrag()
      removeEventListener('pointerdown', onOutsidePointer, true)
      removeEventListener('keydown', onDragKey, true)
      removeEventListener('keydown', onWindowKey, true)
      removeEventListener('resize', onResize)
      document.removeEventListener('fullscreenchange', onFullscreen)
      try {
        if (supportsPopover && host.matches(':popover-open')) host.hidePopover()
      } catch {
        /* ignore */
      }
      host.remove()
    }

    return {
      host,
      showFor,
      scheduleHide,
      keep,
      dim,
      hide: hideNow,
      open,
      render,
      close,
      toast,
      isOverUI,
      setTheme,
      relabel,
      setSpot,
      destroy,
      get panelOpen() {
        return panelOpen
      },
      get visible() {
        return visible
      },
      get dimmed() {
        return visible && btn.hasAttribute('data-dim')
      },
      get dragging() {
        return !!drag && drag.moved
      },
      get target() {
        return target
      }
    }
  }

  const layout = Object.freeze({ GAP, MARGIN, NEAR, DRAG_START, SLIP, outsidePlaces, fitsViewport, freePlace, pickPlace, clampPlace, overlaps, isDrag, spotFromDrop, placeFromSpot })

  globalThis.YakalaUI = Object.freeze({ create, layout })
})()
