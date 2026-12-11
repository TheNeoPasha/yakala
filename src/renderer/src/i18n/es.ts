/** Spanish UI copy. Must mirror tr.ts exactly (checked by the Dict type and by tests). */
import type { Dict } from './tr'
import { updateEs } from './update.es'

/** Counts as Spain writes them: 2000 elementos, 12.345 vídeos (four digits stay together). */
const num = (n: number): string => n.toLocaleString('es-ES')
const plural = (n: number, one: string, many: string): string => (n === 1 ? `1 ${one}` : `${num(n)} ${many}`)

export const es: Dict = {
  langName: 'Español',

  common: {
    cancel: 'Cancelar',
    close: 'Cerrar',
    change: 'Cambiar',
    open: 'Abrir',
    retry: 'Reintentar',
    details: 'Detalles',
    copy: 'Copiar',
    copied: 'Copiado',
    back: 'Atrás',
    next: 'Continuar',
    done: 'Listo',
    remove: 'Quitar',
    delete: 'Eliminar',
    keep: 'Conservar',
    saved: 'Guardado',
    unknown: 'Desconocido',
    loading: 'Cargando…',
    reload: 'Recargar'
  },

  titlebar: {
    toggleTheme: 'Cambiar tema',
    shortcuts: 'Atajos de teclado',
    collapse: 'Contraer la barra lateral',
    expand: 'Expandir la barra lateral'
  },

  nav: {
    section: 'Descargas',
    types: 'Tipos',
    all: 'Todas',
    active: 'En curso',
    completed: 'Completadas',
    problems: 'Con problemas',
    video: 'Vídeo',
    audio: 'Audio',
    file: 'Archivos',
    settings: 'Configuración',
    extension: 'Extensión del navegador',
    downloads: 'Descargas'
  },

  sidebar: {
    extConnected: 'Extensión conectada',
    extInstall: 'Instalar la extensión',
    extInstallHint: 'Añade un botón «Descargar» a los vídeos',
    activeSummary: (n, speed) => `${plural(n, 'descarga', 'descargas')} · ${speed}`,
    activeCount: (n) => `${plural(n, 'descarga', 'descargas')} en curso`,
    queuedSummary: (n) => `${plural(n, 'descarga', 'descargas')} en cola`,
    engine: {
      ready: 'listo',
      upToDate: 'al día',
      checking: 'comprobando…',
      installing: 'instalando…',
      updating: 'actualizando…',
      error: 'requiere atención'
    }
  },

  paste: {
    placeholder: 'Pega un enlace…',
    aria: 'Enlace del vídeo',
    button: 'Atrápalo',
    buttonTip: 'Analiza el enlace y muestra las calidades',
    helper: 'Funciona en YouTube, Instagram, TikTok, X y cientos de sitios más · Calidad original, sin pérdida',
    invalid: 'Eso no parece un enlace. Pega una dirección que empiece por https://.',
    clipboardEmpty: 'No hay ningún enlace en el portapapeles. Primero copia un enlace.',
    pasteHint: 'pegar'
  },

  toolbar: {
    search: 'Buscar…',
    searchAria: 'Buscar en las descargas',
    sort: 'Ordenar',
    sortNewest: 'Más recientes',
    sortName: 'Por nombre',
    sortSize: 'Por tamaño',
    pauseAll: 'Pausar todo',
    resumeAll: 'Reanudar todo',
    clearFinished: 'Quitar terminadas',
    selected: (n) => (n === 1 ? '1 seleccionado' : `${num(n)} seleccionados`),
    clearSelection: 'Quitar selección',
    pause: 'Pausar',
    resume: 'Reanudar',
    retry: 'Reintentar',
    remove: 'Quitar',
    count: (n) => plural(n, 'elemento', 'elementos')
  },

  row: {
    probing: 'Obteniendo información…',
    queued: 'En cola',
    queuedPos: (n) => `En cola · ${n}.º`,
    downloading: 'Descargando',
    video: (i, n) => `Descargando vídeo (${i}/${n})`,
    audio: (i, n) => `Descargando audio (${i}/${n})`,
    merging: 'Uniendo (sin pérdida)…',
    processing: 'Últimos retoques…',
    paused: (p) => (p ? `En pausa · ${p}` : 'En pausa'),
    completed: 'Completada',
    canceled: 'Cancelada',
    fileMissing: 'El archivo se movió o se eliminó',
    missingPieces: (n) => `Completada, pero el sitio no tenía ${plural(n, 'fragmento', 'fragmentos')}`,
    missingPiecesTip: (n, ofPart) =>
      (n === 1
        ? 'El sitio no envió este fragmento del vídeo. En ese punto, la imagen o el sonido pueden saltar. Si lo vuelves a descargar en otra calidad, puede que quede completo.'
        : 'El sitio no envió estos fragmentos del vídeo. En esos puntos, la imagen o el sonido pueden saltar. Si lo vuelves a descargar en otra calidad, puede que quede completo.') +
      (ofPart ? ' Lo que falta también puede estar fuera de la parte que descargaste.' : ''),
    // "1 min" takes the singular: "Queda 1 min", but "Quedan 1 min 20 s".
    remaining: (eta) => (/^1 \S+$/.test(eta) ? `Queda ${eta}` : `Quedan ${eta}`),
    connections: (n) => plural(n, 'conexión', 'conexiones'),
    starting: 'Iniciando…',
    restarted: 'No coincidía con el archivo del servidor; empezando de nuevo',
    lossless: 'Sin pérdida',
    losslessTip: 'Vídeo y audio originales, guardados sin recodificar.',
    converted: 'Convertido',
    convertedDone: 'Convertido',
    clipTip: 'Solo esta parte del vídeo.',
    convertedTip: 'El audio se convierte a MP3 (con pérdida); todas las demás opciones son originales.',
    pause: 'Pausar',
    resume: 'Reanudar',
    cancel: 'Cancelar',
    open: 'Abrir',
    openFile: 'Abrir archivo',
    showInFolder: 'Mostrar en carpeta',
    copyLink: 'Copiar enlace',
    retry: 'Reintentar',
    redownload: 'Volver a descargar',
    removeFromList: 'Quitar de la lista',
    deleteWithFile: 'Eliminar junto con el archivo',
    details: 'Detalles',
    more: 'Más acciones',
    listAria: 'Descargas',
    many: (n) => plural(n, 'elemento', 'elementos'),
    more_n: (n) => `+${num(n)} más`
  },

  empty: {
    title: 'Aún no hay descargas',
    subtitle: 'Atrapa tu primer vídeo en tres pasos:',
    steps: [
      { title: 'Copia el enlace', text: 'Desde la barra de direcciones del navegador' },
      { title: 'Pégalo en Yakala', text: 'Ctrl+V o arrastrar y soltar' },
      { title: 'Elige una calidad', text: 'La adecuada ya está seleccionada' }
    ],
    cta: 'Instalar la extensión del navegador',
    ctaHint: 'La extensión pone un botón Descargar junto a los vídeos.',
    filtered: {
      active: 'No se está descargando nada ahora mismo.',
      completed: 'Aún no hay descargas completadas.',
      problems: 'Ningún problema. ¡Todo bien!',
      video: 'Aún no se ha descargado ningún vídeo.',
      audio: 'Aún no se ha descargado ningún audio.',
      file: 'Aún no se ha descargado ningún archivo.'
    },
    search: (q) => `No hay resultados para «${q}»`,
    searchHint: 'Prueba con otra palabra o cambia el filtro.',
    showAll: 'Mostrar todo'
  },

  toast: {
    started: 'Descarga iniciada',
    startedMany: (n) => `${plural(n, 'descarga', 'descargas')} en cola`,
    startedHint: 'Puedes seguirla en la lista.',
    completed: 'Descarga completada',
    completedMissing: (n) => (n === 1 ? 'Descargado, pero falta 1 fragmento' : `Descargado, pero faltan ${num(n)} fragmentos`),
    completedSomeMissing: (n) => (n === 1 ? 'Descargas completadas, pero a 1 le faltan fragmentos' : `Descargas completadas, pero a ${num(n)} les faltan fragmentos`),
    clipboard: 'Hay un enlace de vídeo en el portapapeles',
    download: 'Descargar',
    removed: (n) => (n === 1 ? 'Quitado de la lista' : `${num(n)} elementos quitados de la lista`),
    removedHint: 'Los archivos siguen en el disco.',
    deleted: (n) => (n === 1 ? 'Archivo movido a la Papelera de reciclaje' : `${num(n)} archivos movidos a la Papelera de reciclaje`),
    cleared: 'Se quitaron las descargas terminadas',
    fileMissing: 'Archivo no encontrado',
    fileMissingHint: 'Puede que se haya movido o eliminado.',
    linkCopied: 'Enlace copiado',
    actionFailed: 'No se pudo completar',
    engineUpdated: 'Motor de descarga actualizado',
    engineUpdateFailed: 'No se pudo actualizar el motor',
    extensionConnected: 'Extensión del navegador conectada',
    dismiss: 'Cerrar'
  },

  engineBanner: {
    checking: 'Comprobando el motor de descarga…',
    installing: (component) => `Instalando ${component}`,
    updating: (component) => `Actualizando ${component}`,
    hint: 'Puede que las descargas esperen un momento.',
    error: 'El motor de descarga no está listo',
    retry: 'Reintentar'
  },

  drop: {
    title: 'Suéltalo, Yakala se encarga',
    subtitle: 'Suelta un enlace o cualquier texto que contenga uno.'
  },

  add: {
    titleProbing: 'Buscando el vídeo',
    titleVideo: 'Listo para descargar',
    titlePlaylist: 'Lista de reproducción',
    titleFile: 'Descargar archivo',
    titleError: 'No se puede descargar',
    titleIdle: 'Añadir un enlace',
    microcopy: ['Buscando el vídeo…', 'Leyendo las calidades…', 'Emparejando audio y vídeo…', 'Casi listo…'],
    fetch: 'Obtener información',
    live: 'En vivo',
    quality: 'Calidad',
    audioOnly: 'Solo audio',
    allFormats: 'Todos los formatos',
    hideFormats: 'Ocultar formatos',
    recommended: 'Recomendada',
    recommendedTip: 'La calidad más alta, pistas originales.',
    defaultBadge: 'Predeterminada',
    defaultTip: 'La calidad predeterminada que elegiste en Configuración.',
    compatible: 'Más compatible',
    compatibleTip: 'Vídeo H.264 + audio AAC en MP4: teléfonos, televisores, apps de mensajería, reproductores y programas de edición como DaVinci Resolve y Premiere lo abren sin convertirlo. Nunca se recodifica.',
    editHint: (label) => `Teléfonos, televisores, apps de mensajería y programas de edición abren la versión ${label} · H.264 · AAC sin convertirla.`,
    editPick: 'Elegir',
    editMakeDefault: 'Usar siempre',
    editDefaultSaved: 'Guardado: a partir de ahora, la versión más compatible viene preseleccionada siempre.',
    fallbackCompat: 'Este vídeo no tiene versión «Más compatible» (H.264 · AAC · MP4); se seleccionó la mejor calidad.',
    fallbackOther: (label) => `Tu calidad predeterminada (${label}) no está disponible para este vídeo; se seleccionó la mejor calidad.`,
    compatibleAudio: 'Suena en todas partes',
    hdr: 'HDR',
    converted: 'Convertido',
    convertedTip: 'Esta opción convierte el audio a MP3, con una pequeña pérdida de calidad. Todas las demás opciones son originales.',
    losslessNote: 'Todas las opciones son pistas originales; nada se recodifica.',
    sizeUnknown: 'Tamaño desconocido',
    subtitles: 'Subtítulos',
    embed: 'Incrustar en el vídeo',
    autoCaption: 'auto',
    destination: 'Guardar en',
    download: 'Descargar',
    summaryFormat: (id) => `Formato ${id}`,
    bestAudioMerged: 'con el mejor audio',
    clip: {
      open: 'Descargar una parte',
      openTip: 'Descarga solo el tramo que quieras, por ejemplo 1:20–⁠1:50.',
      closeTip: 'Desactiva esto: se descarga el vídeo completo.',
      start: 'Inicio',
      end: 'Fin',
      length: (t: string) => `Duración: ${t}`,
      chapter: 'Elegir un capítulo',
      noteVideo: 'Para mantener la calidad, el vídeo puede empezar unos segundos antes del momento que elegiste.',
      noteAudio: 'El sonido empieza justo donde elegiste.',
      noteWhole: (size: string) => `En este sitio puede que primero haya que descargar el vídeo completo${size ? ` (${size})` : ''}; después se recorta tu parte.`,
      badTime: 'Escribe el tiempo así: 1:20 o 1:02:03.',
      badOrder: 'El final tiene que ir después del inicio.',
      tooLate: (d: string) => `Este vídeo dura ${d}.`
    },
    by: (name) => name,
    formats: {
      id: 'ID',
      resolution: 'Resolución',
      fps: 'FPS',
      codecs: 'Códecs',
      size: 'Tamaño',
      protocol: 'Protocolo',
      note: 'Nota',
      audioOnly: 'solo audio',
      videoOnly: 'solo vídeo',
      hint: 'Elige una fila para descargar exactamente ese formato. A los formatos de solo vídeo se les añade el mejor audio.'
    },
    playlist: {
      count: (n) => plural(n, 'vídeo', 'vídeos'),
      onlyThis: 'Solo este vídeo',
      wholeList: (n) => `Toda la lista (${num(n)})`,
      selectAll: 'Seleccionar todo',
      selectNone: 'Quitar selección',
      selectedOf: (a, b) => `${num(a)}/${num(b)} seleccionados`,
      partial: (listed, total) => `Esta lista tiene ${num(total)} vídeos; aquí se muestran ${num(listed)}.`,
      unavailable: 'No disponible',
      preset: 'Calidad',
      presets: { best: 'La mejor', compat: 'Más compatible', h1080: '1080p', h720: '720p', audio: 'Audio', mp3: 'MP3' },
      presetMp3Tip: 'MP3 se convierte; todo lo demás tiene la calidad original.',
      presetBestTip: 'La resolución más alta con los códecs originales (puede ser AV1 o VP9).',
      presetCompatTip: 'H.264 · AAC (MP4): teléfonos, televisores, apps de mensajería, reproductores y programas de edición como DaVinci Resolve y Premiere lo abren sin convertirlo. Los vídeos que no tienen esa versión se descargan en la mejor calidad.',
      downloadN: (n) => `Descargar ${plural(n, 'vídeo', 'vídeos')}`,
      subfolder: (name) => `Se guardan en la carpeta «${name}»`
    },
    file: {
      name: 'Nombre del archivo',
      size: 'Tamaño',
      accelerated: (n) => `Acelerado con ${n} conexiones`,
      resumable: 'Se puede reanudar',
      notResumable: 'No se puede reanudar',
      notResumableTip: 'El servidor no puede seguir donde lo dejó; si lo pausas, vuelve a empezar desde el principio.',
      invalidChars: 'Estos caracteres no se pueden usar en nombres de archivo: < > : " / \\ | ? *',
      emptyName: 'Escribe un nombre de archivo.'
    },
    error: {
      tryAgain: 'Reintentar',
      installExtension: 'Instalar la extensión',
      openInBrowser: 'Abrir en el navegador',
      sessionConnected: 'Abre el vídeo en tu navegador y haz clic en el botón Descargar que aparece junto a él. La extensión usa tu sesión de forma segura, solo para esta descarga.',
      sessionInstall: 'Instala la extensión del navegador; cuando abras el vídeo en tu navegador y hagas clic en Descargar, tu sesión se usará de forma segura, solo para esta descarga.',
      setProxy: 'Configurar un proxy',
      engineSettings: 'Configuración del motor',
      folderSettings: 'Cambiar carpeta'
    }
  },

  errors: {
    'blocked-type': { title: 'La conexión de IA no guarda este tipo de archivo.', hint: 'A través de una aplicación de IA solo se descargan archivos de vídeo, audio, imagen y subtítulos. Si necesitas este archivo, pega el enlace en Yakala por tu cuenta.' },
    unsupported: { title: 'No se encontró ningún vídeo descargable en esta página.', hint: 'Asegúrate de que el enlace lleve al vídeo en sí, o prueba la página con la extensión del navegador.' },
    drm: { title: 'Este vídeo tiene protección DRM y no se puede descargar.', hint: 'Servicios como Netflix, Disney+ y Spotify cifran su contenido. Yakala nunca rompe esa protección.' },
    'no-parts': { title: 'Este vídeo solo se puede descargar completo.', hint: 'El sitio no lo ofrece por partes, y es grande. Vuelve a pegar el enlace y descárgalo entero, o elige una calidad más baja.' },
    'login-required': { title: 'Este vídeo requiere iniciar sesión.', hint: 'Descárgalo con la extensión del navegador: usa la sesión de tu navegador de forma segura, solo para esta descarga.' },
    private: { title: 'Este vídeo es privado o se eliminó.', hint: 'Solo pueden verlo las personas a las que el propietario da permiso. Si tienes acceso, descárgalo con la extensión del navegador.' },
    'age-restricted': { title: 'Este vídeo tiene restricción de edad.', hint: 'Inicia sesión en tu navegador y descárgalo con la extensión; tu sesión confirma tu edad.' },
    'geo-blocked': { title: 'Este vídeo no está disponible en tu país.', hint: 'Puedes configurar un proxy en Configuración › Descargas.' },
    'not-found': { title: 'Vídeo no encontrado.', hint: 'Puede que se haya eliminado o que el enlace sea incorrecto.' },
    'rate-limited': { title: 'El sitio dice que está recibiendo demasiadas solicitudes.', hint: 'Espera unos minutos y vuelve a intentarlo, o descárgalo con la extensión del navegador usando tu propia sesión.' },
    network: { title: 'No se pudo conectar.', hint: 'Comprueba tu conexión a internet. Si funciona, puede que el problema sea del sitio; vuelve a intentarlo más tarde.' },
    'pieces-refused': { title: 'El sitio no envió todo el vídeo.', hint: 'Vuelve a intentarlo más tarde; la descarga sigue donde se detuvo. Si eso no ayuda, vuelve a pegar el enlace y elige otra calidad, o usa la extensión del navegador.' },
    live: { title: 'Esta transmisión en vivo no se puede descargar ahora.', hint: 'Intenta descargar la grabación cuando termine la transmisión.' },
    'disk-full': { title: 'El disco está lleno.', hint: 'Libera espacio o elige otra carpeta en Configuración.' },
    permission: { title: 'No se puede guardar en esta carpeta.', hint: 'Si el archivo está abierto en otro programa, ciérralo allí y vuelve a intentarlo. Si no, elige otra carpeta de descargas en Configuración.' },
    'engine-missing': { title: 'El motor de descarga no está listo.', hint: 'Intenta actualizarlo en Configuración › Motor.' },
    'invalid-url': { title: 'Eso no parece un enlace.', hint: 'Pega una dirección que empiece por https://.' },
    'link-expired': { title: 'Este enlace ya no funciona.', hint: 'Algunos sitios crean enlaces que solo funcionan durante poco tiempo o solo mientras tienes la sesión iniciada. Abre en tu navegador la página de donde lo sacaste y empieza la descarga desde allí.' },
    'browser-check': { title: 'El sitio quiere comprobar primero tu navegador.', hint: 'Abre la página en tu navegador, supera la verificación «No soy un robot» y empieza la descarga desde allí. Yakala no puede superar esa verificación.' },
    'not-a-file': { title: 'Este enlace devolvió una página web en lugar del archivo.', hint: 'Puede que el enlace haya caducado o que el sitio quiera que inicies sesión. Abre la página en tu navegador e intenta descargarlo desde allí.' },
    paused: { title: 'En pausa.', hint: '' },
    canceled: { title: 'Cancelada.', hint: '' },
    unknown: { title: 'Ocurrió un error inesperado.', hint: 'Vuelve a intentarlo; si sigue pasando, mira los Detalles.' }
  },

  details: {
    title: 'Detalles del error',
    code: 'Código',
    message: 'Mensaje técnico',
    log: 'Detalles',
    noDetail: 'No hay más detalles.',
    copyAll: 'Copiar todo'
  },

  confirm: {
    deleteTitle: (n) => (n === 1 ? '¿Eliminar también el archivo?' : `¿Eliminar también los ${num(n)} archivos?`),
    deleteText: (name) => `«${name}» se moverá a la Papelera de reciclaje y se quitará de la lista.`,
    deleteTextMany: (n) => `${num(n)} archivos se moverán a la Papelera de reciclaje y se quitarán de la lista.`,
    deleteConfirm: 'Eliminar',
    removeActiveTitle: (n) => (n === 1 ? '¿Cancelar esta descarga?' : `¿Cancelar ${num(n)} descargas?`),
    removeActiveText: 'Las descargas en curso se detendrán y se quitarán de la lista. Los datos descargados a medias se eliminan.',
    removeActiveConfirm: 'Cancelar y quitar'
  },

  settings: {
    title: 'Configuración',
    saved: 'Guardado',
    sections: {
      general: 'General',
      connections: 'Conexiones',
      downloads: 'Descargas',
      subtitles: 'Subtítulos',
      files: 'Archivos',
      app: 'Aplicación',
      engine: 'Motor',
      about: 'Acerca de'
    },
    general: {
      language: 'Idioma',
      languageHint: 'El idioma de la interfaz.',
      theme: 'Tema',
      themeHint: '«Sistema» sigue el modo claro u oscuro de Windows.',
      themeSystem: 'Sistema',
      themeDark: 'Oscuro',
      themeLight: 'Claro',
      folder: 'Carpeta de descargas',
      folderHint: 'Las descargas nuevas se guardan aquí.',
      folderNotSet: 'Aún sin elegir',
      openFolder: 'Abrir carpeta',
      defaultQuality: 'Calidad predeterminada',
      defaultQualityHint: 'Viene preseleccionada en la ventana de descarga y la usa el botón Descargar del navegador.',
      qualities: {
        ask: 'Preguntar cada vez',
        best: 'La mejor calidad (original)',
        'compat-best': 'Más compatible (H.264 · AAC · MP4)',
        h2160: '4K (2160p)',
        h1440: '1440p',
        h1080: '1080p',
        h720: '720p',
        h480: '480p',
        audio: 'Solo audio (original)',
        'audio-mp3': 'MP3 (convertido)'
      },
      container: 'Contenedor',
      containerAuto: 'Automático',
      containerHints: {
        auto: 'La mejor calidad. Se guarda como MP4 cuando los códecs lo permiten; si no, como MKV. Nunca se recodifica.',
        mp4: 'Prefiere las pistas compatibles con MP4 (H.264, H.265 o AV1 + AAC); nunca se recodifica. Para archivos que se abran en todas partes, lo más seguro es la calidad predeterminada «Más compatible».',
        mkv: 'Siempre MKV. Admite cualquier códec; reproductores como VLC lo abren sin problema. Para teléfonos, televisores, apps de mensajería y programas de edición, MP4 (H.264 · AAC) es la opción más segura.'
      }
    },
    connections: {
      extension: 'Extensión del navegador',
      extensionHint: 'Pone un botón Descargar junto a los vídeos en tu navegador.',
      extensionConnected: (browser) => (browser ? `Conectada: ${browser}` : 'Conectada'),
      extensionInstall: 'Instalar la extensión',
      ai: 'Aplicaciones de IA',
      aiChecking: 'Comprobando…',
      aiHint: 'Tus aplicaciones de IA pueden descargar vídeos con Yakala: basta con decir «descarga este vídeo».',
      aiNone: 'En este equipo no se encontró ninguna aplicación de IA que se conecte con un clic. Puedes conectar la tuya a mano con los datos de abajo.',
      aiUnavailable: 'Solo disponible en la versión instalada.',
      aiApps: {
        'claude-code': 'Claude Code',
        'claude-desktop': 'Claude Desktop',
        codex: 'ChatGPT y Codex',
        cursor: 'Cursor',
        vscode: 'VS Code (GitHub Copilot)',
        gemini: 'Gemini CLI',
        'copilot-cli': 'GitHub Copilot CLI',
        lmstudio: 'LM Studio',
        windsurf: 'Windsurf / Devin'
      },
      aiStates: {
        connected: 'Conectada',
        restart: 'Conectada · reinicia la aplicación',
        'not-connected': 'Sin conectar',
        'other-install': 'Conectada a otra instalación de Yakala',
        unreadable: 'No se pudo leer su archivo de configuración',
        'no-cli': 'No se encontró su programa'
      },
      aiIncomplete: 'Incompleta · vuelve a conectarla',
      aiAfter: {
        'claude-code': 'Las sesiones de Claude Code que abras a partir de ahora pueden usar Yakala; las que ya están abiertas lo verán cuando las reinicies.',
        'claude-desktop': 'Las herramientas de Yakala estarán listas la próxima vez que abras Claude.',
        codex: 'Reinicia la aplicación de ChatGPT o Codex y aparecerá Yakala; en Codex CLI, empieza una sesión nueva.',
        cursor: 'Si Cursor está abierto, ciérralo y vuelve a abrirlo; Yakala aparece en la sección MCP de su configuración.',
        vscode: 'Se inicia con tu próximo mensaje en el chat de Copilot; puede que VS Code te pida una vez que confíes en él.',
        gemini: 'Empieza una sesión nueva de Gemini CLI o escribe /mcp reload en una abierta.',
        'copilot-cli': 'Empieza una sesión nueva de Copilot CLI.',
        lmstudio: 'LM Studio carga la configuración por sí solo y pregunta antes de usar las herramientas de Yakala.',
        windsurf: 'Actualiza la lista MCP de la aplicación o vuelve a abrirla.'
      },
      aiNoCli: 'No se encontró el programa de Claude Code. Si está instalado, puedes copiar el comando y ejecutarlo en una terminal.',
      aiUnreadable: 'No se pudo leer su archivo de configuración, así que Yakala no lo toca. Puedes usar la configuración manual de abajo.',
      aiConnect: 'Conectar',
      aiReconnect: 'Reconectar',
      aiConnecting: 'Conectando…',
      aiDisconnect: 'Quitar conexión',
      aiDisconnecting: 'Quitando…',
      aiCopy: 'Copiar comando',
      aiManualButton: 'Configurar a mano',
      aiReplaces: 'El comando primero quita la conexión antigua y después conecta esta instalación.',
      aiConnected: (app) => `Se conectó ${app}`,
      aiDisconnected: (app) => `Se quitó la conexión de ${app}`,
      aiConnectFailed: (app) => `No se pudo conectar ${app}`,
      aiDisconnectFailed: (app) => `No se pudo quitar la conexión de ${app}`,
      aiFailures: {
        unavailable: 'Solo disponible en la versión instalada.',
        'not-found': 'La aplicación ya no está en este equipo.',
        'no-cli': 'No se encontró Claude Code en este equipo.',
        'unsafe-path': 'Un carácter especial en el nombre de una carpeta impide ejecutar desde aquí el programa de la aplicación. Puedes copiar el comando y ejecutarlo en una terminal.',
        'start-failed': 'No se pudo iniciar el programa de la aplicación.',
        timeout: 'El programa de la aplicación no respondió a tiempo.',
        'cli-failed': 'El programa de la aplicación devolvió un error.',
        'not-applied': 'El programa dijo que había terminado, pero su configuración no cambió.',
        unreadable: 'No se pudo leer su archivo de configuración o cambiarlo de forma segura; no se escribió nada. Puedes usar la configuración manual.',
        'write-failed': 'No se pudo guardar su archivo de configuración.',
        'app-running': 'Mientras Claude está abierto, reescribe su configuración por su cuenta. Primero cierra Claude por completo desde su icono de la bandeja del sistema y después vuelve a intentarlo.',
        'foreign-entry': 'Esta entrada pertenece a otra instalación de Yakala.'
      },
      aiForeign: 'Esta entrada inicia otra instalación de Yakala. ¿Quitarla de todos modos?',
      aiForeignConfirm: 'Quitar de todos modos',
      aiForeignCancel: 'Cancelar',
      manual: {
        title: 'Una aplicación que no está en la lista',
        intro: 'Cualquier aplicación de IA que pueda iniciar programas en este equipo se conecta con estos datos: añádelos a la configuración MCP de la aplicación y después reiníciala.',
        json: 'Configuración MCP (JSON)',
        toml: 'ChatGPT para escritorio y Codex (config.toml)',
        fields: 'Campo por campo',
        command: 'Comando',
        argument: 'Argumento',
        env: 'Variable de entorno',
        copy: 'Copiar',
        others: 'Otras aplicaciones',
        apps: [
          'JetBrains AI Assistant: pega el JSON en Settings › Tools › AI Assistant › Model Context Protocol (MCP), o tómalo de Claude Desktop con «Import from Claude».',
          'Visual Studio: en %USERPROFILE%\\.mcp.json escribe "servers" en lugar de "mcpServers" y añade "type": "stdio" a la entrada.',
          'Cline: añade la entrada del JSON al archivo que se abre con MCP Servers › Configure › Configure MCP Servers.',
          'Antigravity: añade el JSON a %USERPROFILE%\\.gemini\\config\\mcp_config.json.',
          'Qwen Code: añade el JSON a %USERPROFILE%\\.qwen\\settings.json.',
          'opencode y Kilo: el formato es distinto; el comando y el argumento van en una sola lista ("command": [comando, argumento]) y la variable de entorno va en "environment".',
          'Warp: pega el JSON en Settings › Agents › MCP servers › + Add.',
          'AnythingLLM: añade el JSON a %APPDATA%\\anythingllm-desktop\\storage\\plugins\\anythingllm_mcp_servers.json y después actualiza la página Agent Skills.'
        ],
        web: 'ChatGPT y Gemini en la web y la aplicación Microsoft Copilot no pueden iniciar programas en este equipo; la aplicación de ChatGPT para escritorio sí puede, a través de su configuración de Codex.'
      },
      apiPort: 'Puerto de la extensión',
      apiPortHint: 'La extensión del navegador se comunica con Yakala a través de este puerto local.'
    },
    downloads: {
      concurrent: 'Descargas simultáneas',
      concurrentHint: 'Cuántas descargas se ejecutan a la vez.',
      connections: 'Conexiones',
      connectionsHint: 'Conexiones en paralelo para archivos y fragmentos HLS/DASH. Casi siempre, 8 es lo ideal.',
      speedLimit: 'Límite de velocidad',
      speedLimitHint: 'Ralentiza las descargas si compartes tu conexión.',
      unlimited: 'Sin límite',
      custom: 'Personalizado',
      customUnit: 'MB/s',
      customAria: 'Límite de velocidad personalizado (MB/s)',
      proxy: 'Proxy',
      proxyHint: 'Déjalo vacío salvo que lo necesites. Una dirección http, https, socks4 o socks5.',
      proxyPlaceholder: 'http://127.0.0.1:8080',
      proxyInvalid: 'No es una dirección de proxy válida. Ejemplo: socks5://127.0.0.1:1080'
    },
    subtitles: {
      enabled: 'Descargar subtítulos',
      enabledHint: 'Los subtítulos en los idiomas elegidos se descargan cuando están disponibles.',
      langs: 'Idiomas',
      langsHint: 'Estos idiomas vienen preseleccionados en la ventana de descarga.',
      embed: 'Incrustar en el vídeo',
      embedHint: 'Los subtítulos van dentro del archivo de vídeo (sin pérdida). Si está desactivado, se guardan como .srt junto a él.',
      auto: 'Subtítulos automáticos',
      autoHint: 'Usar subtítulos generados automáticamente cuando no hay subtítulos hechos a mano.',
      addLang: 'Añade un código de idioma (p. ej., pt-BR)'
    },
    files: {
      embedThumbnail: 'Incrustar imagen de portada',
      embedThumbnailHint: 'La miniatura del vídeo se guarda dentro de los archivos de audio y de los vídeos MKV. Los vídeos MP4 no la llevan: en ellos, los programas de edición de vídeo pueden mostrarla como una pista de vídeo extra.',
      embedMetadata: 'Añadir metadatos',
      embedMetadataHint: 'El título, el canal, la fecha y la descripción se escriben en el archivo.',
      embedChapters: 'Añadir capítulos',
      embedChaptersHint: 'Se conservan las marcas de capítulo del vídeo.',
      playlistSubfolder: 'Carpeta para listas de reproducción',
      playlistSubfolderHint: 'Los vídeos de una lista se guardan en una carpeta con el nombre de la lista.'
    },
    app: {
      clipboardWatch: 'Vigilar el portapapeles',
      clipboardWatchHint: 'Cuando copias un enlace de vídeo, Yakala muestra una pequeña sugerencia.',
      notify: 'Notificaciones',
      notifyHint: 'Mostrar una notificación de Windows cuando termina una descarga.',
      closeToTray: 'Minimizar a la bandeja al cerrar',
      closeToTrayHint: 'Las descargas siguen en segundo plano cuando cierras la ventana.',
      launchAtStartup: 'Iniciar con Windows',
      launchAtStartupHint: 'Yakala espera en la bandeja del sistema cuando se inicia tu equipo.'
    },
    engine: {
      title: 'Motor de descarga',
      states: {
        checking: 'Comprobando',
        installing: 'Instalando',
        updating: 'Actualizando',
        ready: 'Listo',
        error: 'Requiere atención'
      },
      components: {
        'yt-dlp': 'Compatibilidad con sitios y descarga',
        ffmpeg: 'Unión sin pérdida',
        ffprobe: 'Información multimedia',
        deno: 'JavaScript para YouTube'
      },
      sources: { bundled: 'Incluido', downloaded: 'Descargado', system: 'Instalado en el sistema' },
      missing: 'Falta',
      nodeFallback: (source) => (source === 'electron' ? 'De reserva: el Node integrado de Yakala' : 'De reserva: el Node del sistema'),
      updateNow: 'Actualizar ahora',
      updating: 'Actualizando…',
      lastCheck: (rel) => `Última comprobación: ${rel}`,
      neverChecked: 'Aún sin comprobar',
      lastCheckFailed: (rel) => `La última comprobación falló; se volverá a intentar (${rel})`,
      autoUpdate: 'Actualizar automáticamente',
      autoUpdateHint: 'Los sitios cambian a menudo; mantener yt-dlp al día hace que las descargas sigan funcionando.',
      channel: 'Canal de actualización',
      channelHint: 'Nightly trae enseguida las correcciones más recientes y a veces puede fallar.',
      stable: 'Estable',
      nightly: 'Nightly'
    },
    about: {
      version: (v) => `Versión ${v}`,
      tagline: 'Descarga lo que quieras de internet: archivos rápido, vídeos en su calidad original.',
      credits: 'Agradecimientos',
      creditsText: 'Yakala funciona gracias a estos magníficos proyectos de código abierto:',
      creditItems: {
        ytdlp: 'Compatibilidad con sitios y descarga',
        ffmpeg: 'Unión sin pérdida',
        deno: 'Entorno de ejecución de JavaScript',
        electron: 'Base de la aplicación de escritorio'
      },
      license: 'Licencia',
      licenseText:
        'Yakala es software libre: puedes redistribuirlo y/o modificarlo según los términos de la Licencia Pública General de GNU tal como la publica la Free Software Foundation, ya sea la versión 3 de la Licencia o (a tu elección) cualquier versión posterior. Se distribuye SIN NINGUNA GARANTÍA; consulta el texto de la licencia para conocer los detalles.',
      licenseFile: 'Texto de la licencia',
      thirdPartyLicenses: 'Licencias de terceros',
      sourceCode: 'Código fuente',
      licensesMissing: 'No se encontraron los archivos de licencia',
      privacy: 'Privacidad',
      privacyText:
        'La sesión de tu navegador (cookies) solo se usa para la descarga que pediste y nunca se conserva: Yakala no la guarda ni la escribe en el archivo de registro. Mientras se lee la página y se descarga el vídeo, está en un archivo temporal que se elimina en cuanto termina ese paso. Para que la descarga pueda empezar enseguida, los datos del vídeo leídos de la página (título, calidades, enlaces de descarga) se quedan en la carpeta temporal hasta una hora mientras Yakala está abierto; el archivo que los guarda no contiene cookies. Todos estos archivos se eliminan cuando Yakala se cierra o mientras Windows se apaga. Si Yakala no pudo hacerlo, por ejemplo porque Windows lo cerró sin esperar o porque hubo un corte de luz, los elimina la próxima vez que se inicia.',
      shortcuts: 'Atajos de teclado'
    }
  },

  update: updateEs,

  shortcuts: {
    paste: 'Pegar un enlace y atraparlo',
    settings: 'Configuración',
    search: 'Buscar en la lista',
    selectAll: 'Seleccionar todo',
    pauseResume: 'Pausar / reanudar',
    remove: 'Quitar de la lista',
    open: 'Abrir archivo',
    menu: 'Menú de acciones',
    escape: 'Quitar selección / cerrar'
  },

  extension: {
    title: 'Extensión del navegador',
    heroTitle: 'Un botón «Descargar» junto a los vídeos',
    heroText: 'Con la extensión instalada, aparece un discreto botón Descargar junto a los vídeos que ves; puedes arrastrarlo adonde quieras. Con un clic, los envías a Yakala en su calidad original.',
    notConnected: 'Aún sin conectar',
    waiting: 'Esperando a la extensión…',
    connected: 'Extensión conectada',
    connectedDetail: (parts) => parts,
    lastSeen: (rel) => `última conexión: ${rel}`,
    stepLabel: (n) => `Paso ${n}`,
    step1: 'Abre la página de extensiones',
    step1Text:
      'Haz clic en el navegador que usas. Yakala lo abre en una ventana nueva y copia la dirección de su página de extensiones. En la ventana nueva, haz clic en la barra de direcciones, pega con Ctrl+V y pulsa Enter.',
    noBrowsers: 'No se encontró ningún navegador. Abre por tu cuenta la página de extensiones de tu navegador: en Chrome y en la mayoría de los navegadores basados en él, basta con escribir chrome://extensions en la barra de direcciones.',
    defaultBrowser: 'Predeterminado',
    pasteTitle: (browser) => `${browser} se está abriendo en una ventana nueva`,
    pasteSteps: 'Haz clic en la barra de direcciones, pega con «Ctrl+V» y pulsa «Enter». Se abre la página de extensiones.',
    typeTitle: (browser) => `Dirección para ${browser}`,
    typeStepsOpen: 'Escribe esta dirección en la barra de direcciones, o cópiala con «Copiar dirección» y pégala; después pulsa «Enter».',
    typeStepsManual: 'Abre el navegador por tu cuenta, escribe o pega esta dirección en la barra de direcciones y pulsa «Enter».',
    pasteWhy: 'Los navegadores no dejan que otros programas abran esta página, así que tienes que pegar tú la dirección.',
    copyAddress: 'Copiar dirección',
    // Chrome's and Brave's Spanish label; Spanish Edge says "Modo para desarrolladores" (step2Text, step2TextEdge).
    step2: 'Activa el «Modo Desarrollador»',
    step2Text: 'Arriba a la derecha en Chrome y Brave; en Edge, al final del menú de la izquierda, con el nombre «Modo para desarrolladores». Te permite cargar una extensión desde tu equipo.',
    step2TextRight: 'Arriba a la derecha de la página de extensiones. Te permite cargar una extensión desde tu equipo.',
    step2TextEdge: 'Al final del menú de la izquierda, con el nombre «Modo para desarrolladores». Te permite cargar una extensión desde tu equipo.',
    developerMode: 'Modo Desarrollador',
    step3: (button) => `Elige la carpeta de abajo con «${button}»`,
    step3Text: (button) =>
      `Primero haz clic en «Copiar ruta», aquí abajo. Después haz clic en «${button}» en tu navegador, pega en el cuadro «Carpeta» de la parte inferior de la ventana que se abre (Ctrl+V) y haz clic en «Seleccionar carpeta».`,
    step3Drag: 'O haz clic en «Mostrar carpeta» y arrastra la carpeta «extension» seleccionada a la página de extensiones.',
    step3EdgeNote: 'En Edge, el botón «Cargar descomprimida» se llama «Cargar desempaquetado».',
    step3ChromeNote: 'En Chrome y Brave, el botón «Cargar desempaquetado» se llama «Cargar descomprimida».',
    // The browsers' own Spanish labels (Chrome/Brave and Edge), so the user finds the button.
    loadUnpacked: 'Cargar descomprimida',
    loadUnpackedEdge: 'Cargar desempaquetado',
    showFolder: 'Mostrar carpeta',
    copyPath: 'Copiar ruta',
    successTitle: '¡Genial! La extensión está conectada.',
    successText: 'Pasa el puntero sobre un vídeo en tu navegador y verás el botón Descargar.',
    backToDownloads: 'Volver a las descargas',
    anotherBrowser: 'Configurar otro navegador',
    privacy:
      'La extensión solo se comunica con Yakala para las descargas que inicias tú y para mantenerse actualizada. Tu sesión (cookies) solo se usa para esa descarga y nunca se conserva; el archivo temporal en el que está mientras se lee la página y se descarga el vídeo se elimina en cuanto termina ese paso. Si ocurre algo como un corte de luz, Yakala elimina ese archivo la próxima vez que se inicia.',
    openFailed: 'No se pudo abrir el navegador. Ábrelo por tu cuenta y pega la dirección en su barra de direcciones.',
    step3LabelNote: 'Puede que el botón tenga un nombre algo distinto en este navegador: es el botón «Cargar …» que aparece arriba cuando el «Modo Desarrollador» está activado.',
    yandexNote:
      'Cada vez que se reinicia, Yandex Browser desactiva las extensiones que no vienen de Chrome Web Store ni de los complementos de Opera. Tendrías que volver a activar la extensión en su página de extensiones; si no quieres hacerlo, usa otro navegador como Chrome, Edge u Opera.',
    firefox: {
      comingTitle: 'La versión para Firefox llegará pronto',
      comingText: (browsers) => `La extensión de Yakala para ${browsers} está en camino. Mientras tanto, usa un navegador como Chrome, Edge, Brave u Opera.`,
      step1: (browser) => `Añade la extensión a ${browser}`,
      step1Text: (browser) => `Haz clic en ${browser}, aquí abajo. Yakala abre el archivo de la extensión en ${browser}.`,
      openingTitle: (browser) => `${browser} se está abriendo`,
      openingText: (browser) =>
        `${browser} te pregunta si quieres añadir la extensión. Si no lo hace, haz clic en «Mostrar archivo» y arrastra el archivo seleccionado a una ventana de ${browser}.`,
      failedText: (browser) => `No se pudo abrir ${browser}. Haz clic en «Mostrar archivo» y arrastra el archivo seleccionado a una ventana de ${browser}.`,
      showFile: 'Mostrar archivo',
      step2: (browser) => `Haz clic en «Añadir» en ${browser}`,
      step2Text: (browser) =>
        `${browser} muestra qué permisos pide Yakala y te pregunta si quieres añadir la extensión. También puedes dejar que funcione en las ventanas privadas y fijar su botón en la barra de herramientas.`,
      step3: 'Confirma la conexión',
      step3Text: (browser) =>
        `Haz clic en el icono de Yakala en la barra de herramientas de ${browser} y después en «Conectar». La extensión muestra un código corto, y Yakala muestra el mismo código y te pide que lo confirmes. Si los códigos coinciden, haz clic en «Conectar».`
    },
    pairing: {
      title: (browser) => (browser ? `La extensión de Yakala en ${browser} quiere conectarse` : 'La extensión de Yakala de un navegador quiere conectarse'),
      codeLabel: 'Código en el navegador:',
      text: 'Si este código es el que muestra la extensión de Yakala en tu navegador, haz clic en «Conectar». Si no lo iniciaste tú, o los códigos no coinciden, haz clic en «Rechazar».',
      allow: 'Conectar',
      deny: 'Rechazar',
      expiresIn: (time) => `Caduca en ${time}`,
      connected: (browser) => `${browser} conectado`,
      denied: 'Solicitud de conexión rechazada',
      expired: 'La solicitud de conexión caducó',
      failed: 'No se pudo responder a la solicitud de conexión'
    },
    paired: {
      title: 'Navegadores emparejados',
      hint: 'Navegadores como Firefox se conectan a Yakala cuando los apruebas una vez. Si quitas la conexión, la extensión de ese navegador volverá a pedir tu aprobación.',
      unpair: 'Quitar conexión',
      unpaired: (browser) => `${browser} desconectado`,
      unpairFailed: 'No se pudo quitar la conexión',
      unknownBrowser: 'Extensión del navegador'
    }
  },

  onboarding: {
    stepOf: (i, n) => `Paso ${i} de ${n}`,
    welcomeTitle: 'Te damos la bienvenida a Yakala',
    welcomeText: 'Descarga lo que quieras de internet con un clic: archivos rápido, vídeos en su calidad original.',
    features: [
      { title: 'Calidad original', text: 'Sin recodificar, sin pérdida.' },
      { title: 'Un clic', text: 'Pega el enlace; la calidad adecuada ya está elegida.' },
      { title: 'En todas partes', text: 'Cientos de sitios, de YouTube a Instagram.' }
    ],
    folderTitle: '¿Dónde quieres guardar las descargas?',
    folderText: 'Puedes cambiarlo cuando quieras en Configuración.',
    useTitle: '¿Qué es más importante para ti?',
    useWatch: 'La máxima calidad',
    useEdit: 'Que funcione en todo',
    useWatchHint: 'Pistas originales, la resolución más alta. El códec puede ser AV1 o VP9, que algunos teléfonos, televisores y programas no pueden abrir.',
    useEditHint: 'H.264 · AAC en MP4: teléfonos, televisores, apps de mensajería y programas de edición como DaVinci Resolve lo abren sin convertirlo. En YouTube, normalmente hasta 1080p.',
    extTitle: 'Instala la extensión del navegador',
    extText: 'La extensión pone un botón Descargar junto a los vídeos. Instalarla lleva un minuto.',
    install: 'Instalar la extensión',
    later: 'Ahora no',
    doneTitle: '¡Todo listo!',
    doneText: 'Copia un enlace de vídeo y pulsa Ctrl+V en Yakala. Nosotros nos encargamos del resto.',
    start: '¡Vamos!',
    finish: '¡A atrapar vídeos!'
  },

  crash: {
    title: 'Algo salió mal',
    text: 'La interfaz encontró un error inesperado. Tus descargas siguen en segundo plano.',
    reload: 'Recargar la interfaz'
  }
}
