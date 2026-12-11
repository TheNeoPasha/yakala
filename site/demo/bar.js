// The live demo's note (site/, scripts/build-site.mjs). A classic script in <head>, so that the viewport is
// right before the first layout: the app's window is never narrower than 900 px, so a phone shows it zoomed out.
;(() => {
  if (Math.min(screen.width, window.innerWidth || screen.width) < 900) document.querySelector('meta[name=viewport]').content = 'width=1000'
  const T = {
    tr: {
      text: '<b>Canlı demo.</b> Arayüz gerçek, videolar örnek. Hiçbir şey indirilmez ve yazdığın link bu sayfadan çıkmaz.',
      get: 'Yakala’yı indir',
      href: '../',
      file: 'Demoda gerçek bir dosya yok. Kurulu Yakala burada videoyu ya da klasörünü açar.',
      computer: 'Demo, bilgisayarında hiçbir şey açmaz ve değiştirmez. Bunu kurulu Yakala yapar.'
    },
    en: {
      text: '<b>Live demo.</b> The interface is real, the videos are samples. Nothing is downloaded, and a link you type never leaves this page.',
      get: 'Get Yakala',
      href: '../en/',
      file: 'There is no real file in the demo. The installed Yakala opens the video or its folder here.',
      computer: 'The demo opens and changes nothing on your computer. The installed Yakala does.'
    }
  }
  const root = document.documentElement
  const lang = () => (root.lang === 'en' ? 'en' : 'tr')
  if (new URLSearchParams(location.search).get('lang') === 'en') root.lang = 'en'
  let timer = 0
  addEventListener('DOMContentLoaded', () => {
    const bar = document.getElementById('yk-demo')
    const text = bar.querySelector('p')
    const link = bar.querySelector('a')
    const show = () => {
      const t = T[lang()]
      text.innerHTML = t.text
      link.textContent = t.get
      link.href = t.href
      bar.removeAttribute('data-note')
    }
    show()
    // The app changes <html lang> when the language is changed in its settings.
    new MutationObserver(show).observe(root, { attributeFilter: ['lang'] })
    addEventListener('yakala-demo', (e) => {
      const note = T[lang()][e.detail]
      if (!note) return
      text.textContent = note
      bar.setAttribute('data-note', '')
      clearTimeout(timer)
      timer = setTimeout(show, 6000)
    })
  })
})()
