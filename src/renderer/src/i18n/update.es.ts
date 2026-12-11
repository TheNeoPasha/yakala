/** Spanish texts of Yakala's own updates. Must mirror update.tr.ts. */
import type { updateTr } from './update.tr'

export const updateEs: typeof updateTr = {
  whatsNew: 'Novedades',
  update: 'Actualizar',
  updateNow: 'Actualizar ahora',
  updateWhenDone: 'Actualizar al terminar las descargas',
  later: 'Más tarde',
  stop: 'Cancelar',
  releasePage: 'Página de la versión',
  restart: 'Reiniciar Yakala',
  ok: 'Aceptar',

  banner: {
    offer: (v) => `Ya está disponible Yakala ${v}`,
    offerHint: 'Mira las novedades o actualiza ahora mismo. Tu configuración y tu lista de descargas se quedan como están.',
    downloading: (v) => `Descargando Yakala ${v}`,
    downloadingHint: (done, total) => `${done} de ${total} · Mientras tanto, puedes seguir usando Yakala.`,
    verifying: 'Comprobando el instalador',
    verifyingHint: 'Se comprueba que el archivo está completo y que viene realmente de Yakala.',
    waiting: (v) => `Yakala ${v} está listo para instalarse`,
    waitingHint: 'Cuando terminen tus descargas, Yakala se cerrará, se actualizará y se volverá a abrir.'
  },

  dialog: {
    title: (v) => `Yakala ${v}`,
    list: 'Novedades',
    what: 'Yakala se cierra, instala la nueva versión y se vuelve a abrir. Suele tardar uno o dos minutos. Tu configuración y tu lista de descargas se quedan como están.',
    running: (n) =>
      n === 1
        ? 'Hay una descarga en curso. Puedes esperar a que termine. Si actualizas ahora, se pausa y continúa por sí sola cuando Yakala vuelva a abrirse. Puede que los vídeos que usan la sesión de tu navegador no puedan continuar donde se quedaron; vuelve a descargarlos en el navegador con la extensión.'
        : `Hay ${n} descargas en curso. Puedes esperar a que terminen. Si actualizas ahora, se pausan y continúan por sí solas cuando Yakala vuelva a abrirse. Puede que los vídeos que usan la sesión de tu navegador no puedan continuar donde se quedaron; vuelve a descargarlos en el navegador con la extensión.`,
    ai: 'Después de la actualización, reinicia la aplicación de IA que tengas abierta: su conexión con Yakala puede cerrarse durante la instalación.'
  },

  countdown: {
    title: (s) => (s === 1 ? 'Yakala se cerrará y se actualizará en 1 segundo' : `Yakala se cerrará y se actualizará en ${s} segundos`),
    hint: 'Se vuelve a abrir automáticamente cuando termina la instalación.'
  },

  installing: {
    title: 'Actualizando Yakala',
    hint: 'Yakala está a punto de cerrarse y se volverá a abrir automáticamente cuando termine la instalación.',
    slow: 'Windows está comprobando el instalador. Puede tardar un momento.'
  },

  news: {
    title: (v) => `Se instaló Yakala ${v}`,
    hint: 'Tu configuración y tu lista de descargas están donde las dejaste.'
  },

  about: {
    title: 'Actualizaciones',
    upToDate: 'Yakala está al día',
    checking: 'Comprobando…',
    never: 'Aún sin comprobar',
    lastCheck: (rel) => `Última comprobación: ${rel}`,
    check: 'Buscar actualizaciones',
    auto: 'Buscar versiones nuevas automáticamente',
    autoHint:
      'Al iniciarse y una vez al día, Yakala busca una versión nueva en GitHub, el sitio donde se publica. No envía nada sobre ti; GitHub ve tu dirección IP, como cualquier sitio que visitas. No se descarga ni se instala nada hasta que hagas clic en «Actualizar».',
    off: {
      development: 'Una versión de desarrollo no se actualiza sola.',
      test: 'Un Yakala iniciado con un perfil de prueba no se actualiza solo.',
      'not-installed': 'Este Yakala se ejecuta sin haberse instalado, así que no puede actualizarse.',
      'no-key': 'Este Yakala no se actualiza solo.'
    }
  },

  blocked: {
    windows: (v, need) => ({
      title: `Yakala ${v} necesita una versión más reciente de Windows`,
      hint: `Esta versión necesita Windows ${need} o posterior. El Yakala que tienes sigue funcionando.`
    }),
    byHand: (v) => ({
      title: `Yakala ${v} tiene que instalarse a mano`,
      hint: 'Para pasar a esta versión, descarga una vez el instalador desde la página de la versión y ejecútalo. Tu configuración y tu lista de descargas se conservan.'
    })
  },

  problems: {
    offline: { title: 'Sin conexión a internet', hint: 'Comprueba tu conexión y vuelve a intentarlo.' },
    unreachable: { title: 'No se pudo conectar con GitHub', hint: 'Este sitio, donde se publican las versiones nuevas, no responde, o tu red lo bloquea. Vuelve a intentarlo un poco más tarde.' },
    'not-found': { title: 'No se encontró ninguna actualización', hint: 'Puede que los archivos de la nueva versión aún no se hayan subido o que se hayan retirado. Vuelve a intentarlo más tarde.' },
    unreadable: { title: 'No se pudo leer la información de la actualización', hint: 'En la red de un hotel o de una cafetería, puede que primero tengas que iniciar sesión en esa red. Después vuelve a intentarlo.' },
    untrusted: { title: 'No se pudo verificar la información de la actualización', hint: 'No hay certeza de que venga de Yakala, así que no se usó y no se descargó nada. Si esto sigue así durante semanas, mira si la página de Yakala en GitHub explica por qué.' },
    mismatch: { title: 'No se pudo verificar el instalador', hint: 'El archivo descargado no es el que publicó Yakala: puede que se dañara por el camino o que alguien lo modificara. Se eliminó sin ejecutarse. Puedes volver a intentarlo.' },
    'disk-full': { title: 'No hay suficiente espacio en el disco', hint: 'La actualización necesita más espacio libre durante un rato. Libera espacio y vuelve a intentarlo.' },
    'cannot-write': { title: 'No se pudo guardar el instalador', hint: 'Yakala no pudo escribir en su propia carpeta; puede que tu antivirus lo esté bloqueando. Vuelve a intentarlo, o descarga la nueva versión desde la página de la versión e instálala por tu cuenta.' },
    gone: { title: 'El instalador ya no está', hint: 'Puede que tu antivirus lo haya puesto en cuarentena. Vuelve a intentarlo, o descarga la nueva versión desde la página de la versión e instálala por tu cuenta.' },
    'start-failed': { title: 'No se pudo iniciar el instalador', hint: 'Puede que Windows o tu antivirus lo hayan bloqueado. Puedes descargar la nueva versión desde la página de la versión e instalarla por tu cuenta.' },
    'install-failed': { title: 'La actualización no terminó', hint: 'Yakala sigue usando la versión anterior y no se perdió nada. Vuelve a intentarlo, o descarga la nueva versión desde la página de la versión e instálala por tu cuenta.' },
    'inside-package': { title: 'Yakala no puede actualizarse desde aquí', hint: 'Tienes que reiniciar Yakala. Haz clic en el botón que hay junto a este texto y vuelve a actualizar.' }
  },
  diskNeeds: (bytes) => `La actualización necesita unos ${bytes} de espacio libre durante un rato; después, la mayor parte vuelve a quedar libre. Libera espacio y vuelve a intentarlo.`,

  extensionOld: (browser, version) =>
    `${browser} usa una versión antigua de la extensión (${version}). Cierra el navegador y vuelve a abrirlo. Si eso no ayuda, reinicia el equipo o haz clic en el botón para recargar Yakala en la página de extensiones del navegador.`
}
