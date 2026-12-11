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
    },
    // The other languages of the app (src/shared/languages.ts); each leads to its own page (site/page.mjs, pathOf).
    de: {
      text: '<b>Live-Demo.</b> Die Oberfläche ist echt, die Videos sind Beispiele. Es wird nichts heruntergeladen, und ein Link, den du eingibst, verlässt diese Seite nie.',
      get: 'Hol dir Yakala',
      href: '../de/',
      file: 'In der Demo gibt es keine echte Datei. Das installierte Yakala öffnet hier das Video oder seinen Ordner.',
      computer: 'Die Demo öffnet und ändert nichts auf deinem Computer. Das macht das installierte Yakala.'
    },
    es: {
      text: '<b>Demo interactiva.</b> La interfaz es real y los vídeos son de ejemplo. No se descarga nada, y ningún enlace que escribas sale de esta página.',
      get: 'Descargar Yakala',
      href: '../es/',
      file: 'En la demo no hay ningún archivo real. El Yakala instalado abre aquí el vídeo o su carpeta.',
      computer: 'La demo no abre ni cambia nada en tu equipo. El Yakala instalado sí lo hace.'
    },
    id: {
      text: '<b>Demo langsung.</b> Antarmukanya asli, videonya contoh. Tidak ada yang diunduh, dan link yang Anda ketik tidak pernah keluar dari halaman ini.',
      get: 'Dapatkan Yakala',
      href: '../id/',
      file: 'Di demo ini tidak ada file sungguhan. Yakala yang terinstal akan membuka video atau foldernya di sini.',
      computer: 'Demo ini tidak membuka atau mengubah apa pun di komputer Anda. Yang melakukannya adalah Yakala yang terinstal.'
    },
    it: {
      text: '<b>Demo interattiva.</b> L’interfaccia è vera, i video sono di esempio. Non viene scaricato nulla, e un link che scrivi non esce mai da questa pagina.',
      get: 'Scarica Yakala',
      href: '../it/',
      file: 'Nella demo non c’è nessun file vero. Qui Yakala, una volta installato, apre il video o la sua cartella.',
      computer: 'La demo non apre e non cambia nulla sul tuo computer. Lo fa Yakala, una volta installato.'
    },
    'pt-BR': {
      text: '<b>Demo ao vivo.</b> A interface é real, os vídeos são exemplos. Nada é baixado, e um link que você digitar nunca sai desta página.',
      get: 'Baixar o Yakala',
      href: '../pt-br/',
      file: 'Não há arquivos de verdade na demo. O Yakala instalado abre aqui o vídeo ou a pasta dele.',
      computer: 'A demo não abre nem muda nada no seu computador. Quem faz isso é o Yakala instalado.'
    },
    ru: {
      text: '<b>Онлайн-демо.</b> Интерфейс настоящий, а видео здесь для примера. Ничего не скачивается, и введённая вами ссылка не покидает эту страницу.',
      get: 'Скачать Yakala',
      href: '../ru/',
      file: 'В демо нет настоящих файлов. Установленная Yakala открыла бы здесь видео или его папку.',
      computer: 'Демо ничего не открывает и не меняет на вашем компьютере. Это делает установленная Yakala.'
    }
  }
  const root = document.documentElement
  const known = (l) => Object.prototype.hasOwnProperty.call(T, l)
  const lang = () => (known(root.lang) ? root.lang : 'tr')
  const asked = new URLSearchParams(location.search).get('lang')
  if (known(asked)) root.lang = asked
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
