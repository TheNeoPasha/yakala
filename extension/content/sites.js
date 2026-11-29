/*
 * Yakala — which URL should the app get for a hovered <video>? (content script, classic)
 *
 * yt-dlp works best with the page that *owns* the video: a YouTube watch/Shorts URL, an
 * Instagram /p/ or /reel/ permalink, a tweet's /status/ URL … — not the blob: the player plays.
 * Feeds show many videos on one page, so for those we find the item's permalink in the DOM.
 * Inside iframes the frame URL is usually perfect (youtube.com/embed/ID, player.vimeo.com/…).
 *
 * resolve(video, point?) → { url, how } where how ∈ permalink | page | embed | direct | frame
 */
;(() => {

  const isTop = (() => {
    try {
      return window.top === window
    } catch {
      return false
    }
  })()

  function abs(href) {
    if (!href) return null
    try {
      const u = new URL(href, location.href)
      return u.protocol === 'http:' || u.protocol === 'https:' ? u : null
    } catch {
      return null
    }
  }

  /** closest() that also climbs out of shadow roots (Reddit, many custom players). */
  function closestComposed(el, selector) {
    let node = el
    while (node) {
      if (node.nodeType === 1 && node.matches(selector)) return node
      if (node.parentElement) node = node.parentElement
      else {
        const root = node.getRootNode && node.getRootNode()
        node = root && root.host ? root.host : null
      }
    }
    return null
  }

  function parentComposed(node) {
    if (node.parentElement) return node.parentElement
    const root = node.getRootNode && node.getRootNode()
    return root && root.host ? root.host : null
  }

  /** In `container`, the link matching `selector` — preferring the one that wraps a <time> (a permalink). */
  function permalinkIn(container, selector) {
    if (!container || !container.querySelectorAll) return null
    const links = container.querySelectorAll(selector)
    let first = null
    for (const a of links) {
      if (!a.getAttribute('href')) continue
      if (a.querySelector('time')) return a
      if (!first) first = a
    }
    return first
  }

  /** Walks up from `el` (max `depth` levels) and returns the first ancestor's matching link. */
  function nearestLink(el, selector, depth = 8) {
    let node = parentComposed(el)
    for (let i = 0; node && i < depth; i++, node = parentComposed(node)) {
      if (node.matches && node.matches(selector)) return node
      const a = permalinkIn(node, selector)
      if (a) return a
    }
    return null
  }

  /** Links lying *under* a video (hover previews float above a thumbnail link). */
  function linkUnderVideo(video, selector) {
    const r = video.getBoundingClientRect()
    const x = r.left + r.width / 2
    const y = r.top + r.height / 2
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return null
    for (const el of document.elementsFromPoint(x, y)) {
      const a = el.closest && el.closest('a[href]')
      if (a && a.matches(selector)) return a
    }
    return null
  }

  function directSrc(video) {
    const candidates = [video.currentSrc, video.src]
    const source = video.querySelector && video.querySelector('source[src]')
    if (source) candidates.push(source.src)
    for (const s of candidates) {
      const u = abs(s)
      if (u) return u.href
    }
    return null
  }

  /* -------------------------------- site rules -------------------------------- */

  function youtubeWatch(u) {
    const p = u.pathname
    let m = /^\/shorts\/([\w-]{6,})/.exec(p)
    if (m) return `https://www.youtube.com/shorts/${m[1]}`
    m = /^\/(?:embed|live|v)\/([\w-]{6,})/.exec(p)
    const id = m ? m[1] : p === '/watch' ? u.searchParams.get('v') : null
    if (!id || !/^[\w-]{6,}$/.test(id)) return null
    const out = new URL('https://www.youtube.com/watch')
    out.searchParams.set('v', id)
    const list = u.searchParams.get('list')
    if (list && /^[\w-]+$/.test(list)) out.searchParams.set('list', list)
    return out.href
  }

  const YT_LINKS = 'a#thumbnail[href], a#media-container-link[href], a[href*="/watch?v="], a[href*="/shorts/"]'

  function youtube(video) {
    const here = new URL(location.href)
    const inPreview = closestComposed(video, 'ytd-video-preview, #inline-preview-player, ytd-moving-thumbnail-renderer, #video-preview')
    if (!inPreview) {
      const own = youtubeWatch(here)
      if (own) return { url: own, how: isTop ? 'page' : 'embed' }
      // the mini-player keeps playing the last watch page while you browse
      const flexy = closestComposed(video, '#movie_player') && document.querySelector('ytd-watch-flexy[video-id]')
      const id = flexy && flexy.getAttribute('video-id')
      if (id && /^[\w-]{6,}$/.test(id)) return { url: `https://www.youtube.com/watch?v=${id}`, how: 'page' }
    }
    const a = nearestLink(video, YT_LINKS, 10) || linkUnderVideo(video, YT_LINKS)
    const u = a && abs(a.getAttribute('href'))
    const watch = u && youtubeWatch(u)
    if (watch) return { url: watch, how: 'permalink' }
    return null
  }

  const IG_LINKS = 'a[href*="/p/"], a[href*="/reel/"], a[href*="/tv/"]'

  function instagramCanonical(u) {
    const m = /\/(p|reel|reels|tv)\/([\w-]+)/.exec(u.pathname)
    if (!m) return null
    return `https://www.instagram.com/${m[1] === 'reels' ? 'reel' : m[1]}/${m[2]}/`
  }

  function instagram(video) {
    const here = new URL(location.href)
    // a post / reel page or the post modal: the address bar already names the video
    const own = instagramCanonical(here)
    const article = closestComposed(video, 'article')
    const a = (article && permalinkIn(article, IG_LINKS)) || nearestLink(video, IG_LINKS, 8)
    const linked = a && abs(a.getAttribute('href'))
    const fromLink = linked && instagramCanonical(linked)
    if (own && (!fromLink || !article)) return { url: own, how: 'page' }
    if (fromLink) return { url: fromLink, how: 'permalink' }
    if (/\/stories\//.test(here.pathname)) return { url: here.href, how: 'page' }
    return null
  }

  function statusCanonical(u) {
    const m = /^\/([^/]+)\/status(?:es)?\/(\d+)/.exec(u.pathname)
    if (m) return `https://x.com/${m[1]}/status/${m[2]}`
    const id = u.searchParams.get('id')
    if (/platform\.twitter\.com$/.test(u.hostname) && id && /^\d+$/.test(id)) return `https://x.com/i/status/${id}`
    return null
  }

  function twitter(video) {
    const article = closestComposed(video, 'article[data-testid="tweet"], article')
    const a = article && permalinkIn(article, 'a[href*="/status/"]')
    const linked = a && abs(a.getAttribute('href'))
    const fromLink = linked && statusCanonical(linked)
    if (fromLink) return { url: fromLink, how: 'permalink' }
    const own = statusCanonical(new URL(location.href))
    return own ? { url: own, how: isTop ? 'page' : 'embed' } : null
  }

  function tiktok(video) {
    const here = new URL(location.href)
    if (/\/(video|photo)\/\d+/.test(here.pathname)) return { url: `${here.origin}${here.pathname}`, how: 'page' }
    const a = nearestLink(video, 'a[href*="/video/"]', 10)
    const u = a && abs(a.getAttribute('href'))
    if (u && /\/video\/\d+/.test(u.pathname)) return { url: `${u.origin}${u.pathname}`, how: 'permalink' }
    return null
  }

  const FB_LINKS =
    'a[href*="/videos/"], a[href*="/reel/"], a[href*="/watch/?v="], a[href*="/watch?v="], a[href*="/posts/"], a[href*="permalink.php"], a[href*="story.php"]'

  function facebookClean(u) {
    const keep = new URLSearchParams()
    for (const k of ['v', 'story_fbid', 'id', 'fbid']) {
      const v = u.searchParams.get(k)
      if (v) keep.set(k, v)
    }
    const q = keep.toString()
    return `https://www.facebook.com${u.pathname}${q ? `?${q}` : ''}`
  }

  function facebook(video) {
    const here = new URL(location.href)
    if (/\/(reel|videos|watch)\b/.test(here.pathname) && (here.searchParams.has('v') || /\/(reel|videos)\/\d+/.test(here.pathname))) {
      return { url: facebookClean(here), how: 'page' }
    }
    const post = closestComposed(video, '[role="article"], [aria-posinset]')
    const a = (post && permalinkIn(post, FB_LINKS)) || nearestLink(video, FB_LINKS, 10)
    const u = a && abs(a.getAttribute('href'))
    if (u) return { url: facebookClean(u), how: 'permalink' }
    return null
  }

  function reddit(video) {
    const post = closestComposed(video, 'shreddit-post[permalink], [data-permalink]')
    const p = post && (post.getAttribute('permalink') || post.getAttribute('data-permalink'))
    const u = p && abs(p)
    if (u) return { url: `https://www.reddit.com${u.pathname}`, how: 'permalink' }
    if (/\/comments\//.test(location.pathname)) return { url: location.href.split('#')[0], how: 'page' }
    const a = nearestLink(video, 'a[href*="/comments/"]', 8)
    const linked = a && abs(a.getAttribute('href'))
    return linked ? { url: `https://www.reddit.com${linked.pathname}`, how: 'permalink' } : null
  }

  /** Unknown sites with feeds (Mastodon, Bluesky-likes, blogs …): an article's time permalink. */
  function articlePermalink(video) {
    const article = closestComposed(video, 'article, [role="article"]')
    if (!article) return null
    let a = null
    for (const cand of article.querySelectorAll('a[href]')) {
      if (cand.querySelector('time') || /(^|\s)bookmark(\s|$)/.test(cand.getAttribute('rel') || '')) {
        a = cand
        break
      }
    }
    const u = a && abs(a.getAttribute('href'))
    if (!u) return null
    const here = location.href.split('#')[0]
    return u.href.split('#')[0] === here ? null : { url: u.href, how: 'permalink' }
  }

  const RULES = [
    [/(^|\.)(youtube|youtube-nocookie)\.com$/, youtube],
    [/(^|\.)instagram\.com$/, instagram],
    [/(^|\.)(x|twitter)\.com$/, twitter],
    [/(^|\.)tiktok\.com$/, tiktok],
    [/(^|\.)facebook\.com$/, facebook],
    [/(^|\.)reddit\.com$/, reddit]
  ]

  /** Sites where the page/frame address is exactly what yt-dlp wants. */
  const PAGE_SITES = /(^|\.)(vimeo\.com|dailymotion\.com|dai\.ly|twitch\.tv|kick\.com|streamable\.com|rumble\.com|bilibili\.com|soundcloud\.com|ok\.ru|vk\.com|izlesene\.com|puhutv\.com|youtu\.be|fb\.watch|bsky\.app|threads\.net|threads\.com)$/

  function resolve(video) {
    const host = location.hostname.toLowerCase()
    for (const [re, rule] of RULES) {
      if (!re.test(host)) continue
      try {
        const r = rule(video)
        if (r) return r
      } catch {
        /* DOM changed under us → fall back below */
      }
      break
    }
    if (PAGE_SITES.test(host)) return { url: location.href.split('#')[0], how: isTop ? 'page' : 'embed' }
    const perma = articlePermalink(video)
    if (perma) return perma
    const src = directSrc(video)
    if (src) return { url: src, how: 'direct' }
    return { url: location.href.split('#')[0], how: isTop ? 'page' : 'frame' }
  }

  function pageTitle() {
    const og = document.querySelector('meta[property="og:title"], meta[name="twitter:title"]')
    const t = (og && og.getAttribute('content')) || document.title || ''
    return t.replace(/\s+/g, ' ').trim().slice(0, 300)
  }

  globalThis.YakalaSites = Object.freeze({ resolve, pageTitle, directSrc, closestComposed, isTop })
})()
