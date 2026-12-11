// What the page does on top of its HTML. Without this file everything still works: the links are links, the
// steps are in the "safe" section and the film simply plays. Nothing is stored, nothing is sent.
;(() => {
  const all = (q, el = document) => [...el.querySelectorAll(q)]
  document.documentElement.classList.add('js')

  // An .exe is of no use on a phone or a Mac: there the row offers to send the page to a computer.
  const windows = /Windows/.test(navigator.userAgent)
  for (const get of all('[data-get]')) {
    const button = get.querySelector('[data-download]')
    get.querySelector('[data-elsewhere]').hidden = windows
    button.hidden = !windows
    button.addEventListener('click', () => (get.querySelector('[data-next]').hidden = false))
  }

  /** Shows `text` in the button for a moment. */
  const say = (button, text) => {
    const span = button.querySelector('span')
    const before = span.textContent
    if (before === text) return
    span.textContent = text
    setTimeout(() => (span.textContent = before), 2200)
  }
  for (const b of all('[data-send]')) {
    b.addEventListener('click', async () => {
      const url = location.href.split(/[?#]/)[0]
      try {
        if (navigator.share) return await navigator.share({ title: document.title, url })
        await navigator.clipboard.writeText(url)
        say(b, b.dataset.copied)
      } catch {
        // The share sheet was closed, or there is no clipboard: nothing to say.
      }
    })
  }
  for (const b of all('[data-copy]')) {
    if (!navigator.clipboard) continue
    b.hidden = false
    b.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(b.parentElement.querySelector('code').textContent)
        say(b, b.dataset.copied)
      } catch {
        // Not allowed here: the text can still be selected.
      }
    })
  }

  // The language menu closes like a menu: a click elsewhere or Escape (without this file it closes on its own button).
  for (const menu of all('[data-langs]')) {
    document.addEventListener('click', (e) => menu.open && !menu.contains(e.target) && (menu.open = false))
    menu.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !menu.open) return
      menu.open = false
      menu.querySelector('summary').focus()
    })
  }

  // The live demo takes the picture's place where there is room for the app's smallest window; else the link opens it.
  for (const w of all('[data-window]')) {
    for (const link of [...all('[data-try]', w), ...all('[data-demo-link]')]) {
      link.addEventListener('click', (e) => {
        if (w.clientWidth < 900 || e.ctrlKey || e.metaKey || e.shiftKey) return
        e.preventDefault()
        if (!w.querySelector('iframe')) {
          const frame = document.createElement('iframe')
          frame.src = w.dataset.src
          frame.title = w.dataset.title
          frame.addEventListener('load', () => frame.focus())
          w.replaceChildren(frame)
        }
        w.scrollIntoView({ block: 'center' })
      })
    }
  }

  // The film plays by itself when motion is welcome, and can be stopped (the still is its first picture).
  for (const film of all('[data-film]')) {
    const button = film.closest('figure').querySelector('[data-film-btn]')
    const moving = film.getAttribute('src')
    let on = !matchMedia('(prefers-reduced-motion: reduce)').matches
    const label = () => (button.textContent = on ? button.dataset.stop : button.dataset.play)
    button.hidden = false
    label()
    button.addEventListener('click', () => {
      on = !on
      all('source', film.parentElement).forEach((s) => s.remove())
      film.src = on ? moving : film.dataset.still
      label()
    })
  }

  // The conversation and the three stages play once, when they come into view.
  const seen = (el) => el.classList.add('seen')
  if (!('IntersectionObserver' in window)) return all('[data-inview]').forEach(seen)
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue
        seen(e.target)
        io.unobserve(e.target)
      }
    },
    { threshold: 0.35 }
  )
  all('[data-inview]').forEach((el) => io.observe(el))
})()
