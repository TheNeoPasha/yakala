/** Every word of the Spanish page: the same shape as tr.mjs, which is the original. */
export default {
  lang: 'es',
  name: 'Español',
  locale: 'es_ES',
  meta: {
    title: 'Yakala: descargador de vídeos gratuito para Windows',
    description:
      'Pega un enlace y guarda el vídeo en tu PC con Windows en calidad original. Funciona en YouTube, Instagram, X, TikTok y muchos más. Sin anuncios ni registro.',
    ogTitle: 'Yakala: ¿ves un vídeo? Atrápalo',
    ogDescription: 'Descargador de vídeos gratuito y de código abierto para Windows. Funciona con un enlace, un botón en tu navegador o tu app de IA.',
    ogAlt: 'La ventana de Yakala con vídeos de ejemplo descargándose en su calidad original',
    card: 'Un descargador de vídeos gratuito y de código abierto para Windows'
  },
  skip: 'Saltar al contenido',
  nav: { label: 'Página', demo: 'Demo interactiva', ai: 'Apps de IA', safe: '¿Es seguro?', source: 'GitHub', languages: 'Idioma' },
  hero: {
    line1: '¿Ves un vídeo?',
    line2: 'Atrápalo',
    lead: 'Pega un enlace o haz clic en Descargar junto a un vídeo en tu navegador. Yakala («atrápalo» en turco) guarda el vídeo en tu PC con Windows en la calidad original que ofrece el sitio.',
    facts: ['Gratis', 'Sin anuncios', 'Sin registro', 'Código abierto'],
    demo: 'Pruébalo sin instalar'
  },
  get: {
    title: 'Yakala {version}',
    system: 'Windows 10 y 11, 64 bits',
    size: '{size} MB',
    from: 'Desde GitHub',
    button: 'Descargar',
    started: 'Tu navegador lo está descargando. Cuando termine:',
    steps: [
      'Si el navegador dice que el archivo no se suele descargar, consérvalo. En Chrome, haz clic en **Descargar archivo sospechoso**. En Edge, abre el menú **…** que hay junto al archivo y elige **Conservar**; después, haz clic en **Mostrar más** y en **Mantener de todos modos**.',
      'Abre el archivo. En la ventana «Windows protegió su PC», haz clic primero en **Más información** y después en **Ejecutar de todas formas**.',
      'El instalador no pregunta nada más, termina por sí solo y abre Yakala.'
    ],
    why: '¿Por qué aparece un aviso?',
    elsewhere: 'Yakala es un programa para Windows. Envíate el enlace de esta página y ábrelo en tu PC.',
    send: 'Enviar el enlace',
    copied: 'Enlace copiado',
    anyway: 'Descargar el archivo de todos modos'
  },
  window: {
    alt: 'La ventana principal de Yakala con una lista de descargas de ejemplo: una en curso, otra uniéndose, otra en pausa y las demás terminadas',
    caption: 'La ventana real de Yakala, con vídeos de ejemplo.',
    try: 'Pruébalo aquí',
    frame: 'Demo interactiva de Yakala'
  },
  ways: {
    title: 'Tres formas de atrapar un vídeo',
    paste: {
      title: 'Pega un enlace',
      text: 'Copia un enlace y pulsa **Ctrl+V** en Yakala. La calidad que prefieres ya está seleccionada, y con Enter empieza la descarga. Antes de empezar ves la resolución, el tipo de archivo y el tamaño.',
      alt: 'Vídeo corto: se pega un enlace, se elige la calidad «Más compatible», la descarga avanza y termina',
      note: 'En este vídeo, la descarga va acelerada.',
      stop: 'Detener el vídeo',
      play: 'Reproducir el vídeo'
    },
    browser: {
      title: 'Haz clic en Descargar en tu navegador',
      text: 'La extensión pone un botón **Descargar** junto al vídeo. Eliges la calidad sin salir de la página. Puedes arrastrar el botón adonde quieras.',
      note: 'La extensión viene con Yakala, no de una tienda. La configuras una vez, en unos pocos pasos que Yakala te muestra. Funciona en Chrome, Edge, Brave, Opera y Vivaldi. La versión para Firefox llegará pronto.',
      alt: 'El botón Descargar sobre un vídeo en una página web, con la lista de calidades abierta'
    }
  },
  ai: {
    title: 'Pídele a tu aplicación de IA que lo descargue',
    lead: 'Yakala puede conectarse con la aplicación de IA de tu equipo. Haz clic una vez en **Conectar** en Yakala y después basta con pedir un vídeo en el chat.',
    you: 'Tú',
    app: 'Tu aplicación de IA',
    ask: 'Descarga este vídeo con Yakala en D:\\Vídeos: youtube.com/watch?v=…',
    row: { title: 'Navegando por el Egeo, día uno', meta: ['YouTube', '1080p60', 'H.264 · AAC', 'MP4'], lossless: 'Sin pérdida', done: 'Completada · 742 MB' },
    answer: 'Listo. El archivo está aquí:',
    path: 'D:\\Vídeos\\Navegando por el Egeo, día uno.mp4',
    points: [
      ['Sabe dónde está el archivo.', 'Tu aplicación recibe la ruta completa y puede usar el archivo en su siguiente paso.'],
      ['Recibe la versión más compatible.', 'Salvo que pidas otra calidad, recibes un MP4 con H.264 y AAC.'],
      ['Tiene límites claros.', 'Por esta vía solo se guardan archivos de vídeo, audio, imagen y subtítulos. Nada de programas, y no se escribe nada en la carpeta desde la que Windows inicia programas.']
    ],
    appsTitle: 'Se conectan con un clic',
    apps: ['Claude Code', 'Claude Desktop', 'ChatGPT para escritorio y Codex', 'Cursor', 'VS Code (GitHub Copilot)', 'Gemini CLI', 'GitHub Copilot CLI', 'LM Studio', 'Windsurf / Devin'],
    appsNote: 'Para otras aplicaciones que pueden añadir servidores MCP, Yakala muestra la configuración lista para pegar. La aplicación tiene que estar instalada en tu equipo, porque las versiones web no pueden iniciar programas en él.',
    developers: 'Para desarrolladores: Yakala incluye un servidor MCP local. Tiene tres herramientas: **download**, **info** y **status**. [Detalles en el README, en inglés]({repo}/blob/main/README.en.md#ai-apps-mcp).'
  },
  quality: {
    title: '¿Qué significa «sin pérdida»?',
    text: 'Los sitios suelen guardar un vídeo en dos partes: imagen y sonido. Yakala descarga las dos tal como están y las une en un solo archivo. La imagen nunca se vuelve a comprimir.',
    stages: [
      ['Descargando vídeo (1/2)', 'AV1 · 4K60'],
      ['Descargando audio (2/2)', 'Opus'],
      ['Uniendo (sin pérdida)', 'MKV']
    ],
    options: [
      { name: 'La mejor', chips: ['4K', 'AV1', 'MKV'], text: 'La resolución más alta que tenga el sitio. Para archivarlo y para verlo en tu PC.' },
      {
        name: 'Más compatible',
        chips: ['1080p', 'H.264', 'MP4'],
        text: 'Teléfonos, televisores, apps de mensajería y programas de edición (como DaVinci Resolve y Premiere) lo abren sin convertirlo. YouTube suele ofrecerlo hasta 1080p.'
      },
      { name: 'Solo audio', chips: ['Opus', 'M4A', 'MP3'], text: 'El audio original, tal cual. MP3 se convierte: es la única opción con pérdida, y así lo indica.' }
    ]
  },
  limits: {
    title: 'Lo que no puede hacer',
    items: [
      ['Solo funciona en Windows', 'Windows 10 y 11, 64 bits. No es para teléfonos, Mac ni Linux.'],
      ['No descarga contenido con DRM', 'La mayoría de las suscripciones de películas, series y música están protegidas. Yakala no rompe la protección y te lo dice.'],
      ['No graba transmisiones en vivo', 'Intenta descargar la grabación cuando termine la transmisión.'],
      ['Los vídeos que piden iniciar sesión necesitan la extensión', 'La extensión usa la sesión abierta en tu navegador solo para esa descarga. Yakala no la conserva.'],
      ['El instalador no está firmado', 'Un certificado de firma de código cuesta dinero. Por eso Windows muestra un aviso la primera vez. [Más detalles abajo](#safe).'],
      ['La descarga es grande', 'Los motores de vídeo (yt-dlp, FFmpeg, Deno) van incluidos, así que ocupa {size} MB. La instalación necesita unos 2 GB libres durante un momento. Después, Yakala ocupa unos 700 MB.']
    ]
  },
  safe: {
    id: 'safe',
    title: '¿Es seguro este archivo?',
    text: 'Es una pregunta razonable. El [código fuente de Yakala es público]({repo}) y el instalador viene de GitHub.',
    canCheck: 'Puedes comprobar por tu cuenta que el archivo que tienes es el que se publicó allí.',
    whyTitle: '¿Por qué me avisa Windows?',
    why: 'El archivo no tiene firma digital, que cuesta dinero. Además es nuevo, así que Microsoft y los navegadores aún no lo conocen. El aviso no significa que se haya encontrado un virus, pero tampoco demuestra que el archivo esté limpio. Por eso, descarga Yakala solo desde esta página o desde GitHub.',
    sac: 'Si el **Control Inteligente de Aplicaciones** está activado en Windows 11, Windows nunca ejecuta un programa sin firmar y no ofrece ningún «de todas formas». Yakala no se puede instalar en ese equipo. No te recomendamos desactivar esta protección por Yakala.',
    antivirus: 'Algunos antivirus consideran sospechoso por error yt-dlp.exe, que Yakala usa, y lo ponen en cuarentena. Si quieres salir de dudas, envía el archivo a la empresa de tu antivirus para que lo revise.',
    doTitle: '¿Dónde hago clic?',
    dialogs: {
      browser: { title: 'Navegador', text: 'Este archivo no se suele descargar y puede ser peligroso', link: 'Descargar archivo sospechoso', hint: 'El texto de Chrome. En Edge: … › Conservar › Mostrar más › Mantener de todos modos' },
      windows: { title: 'Windows protegió su PC', text: 'Primero haz clic en «Más información». Después aparece el botón.', link: 'Más información', button: 'Ejecutar de todas formas', hint: 'El cuadro azul de Windows' }
    },
    checkTitle: 'Comprueba el archivo por tu cuenta',
    check: 'Descarga [SHA256SUMS.txt]({repo}/releases/latest/download/SHA256SUMS.txt) en la misma carpeta. Escribe **powershell** en la barra de direcciones de la carpeta, pulsa Enter y pega esto:',
    command: "if (Select-String (Get-FileHash Yakala-Setup.exe).Hash SHA256SUMS.txt -Quiet) { 'El archivo es correcto.' } else { 'El archivo es distinto: no lo ejecutes.' }",
    copy: 'Copiar',
    copied: 'Copiado',
    checkNote: '«El archivo es correcto.» significa que tu archivo es el mismo que se subió a GitHub. Si ves un error en rojo, asegúrate de que los dos archivos están en esta carpeta y de que sus nombres son exactamente estos. Lo que hace el programa puedes verlo en su código fuente.',
    updates: [
      'Las actualizaciones no lo necesitan',
      'Esta comprobación es para la primera instalación, cuando descargas el archivo a mano. Desde la versión 1.0.6, Yakala se actualiza por sí solo. Cuando haces clic en **Actualizar**, descarga la nueva versión, comprueba con la firma propia del proyecto que viene realmente de Yakala y solo entonces la instala. Si la firma no es correcta, el archivo no se ejecuta.',
      '1.0.6'
    ]
  },
  privacy: {
    id: 'privacy',
    title: 'Privacidad',
    items: [
      ['Yakala', 'No pide ninguna cuenta, no informa a nadie sobre tu uso y no muestra anuncios. Solo se conecta a internet para los sitios de los que descargas y para las actualizaciones. Las cookies que envía la extensión solo se usan para esa descarga y se eliminan cuando termina.'],
      [
        'Actualizaciones',
        'Yakala busca una versión nueva en GitHub al iniciarse y una vez al día. Al hacerlo, no envía nada sobre ti. GitHub ve tu dirección IP, como cualquier sitio que visitas. Si no lo quieres, desactiva **Buscar versiones nuevas automáticamente** en Configuración › Acerca de.',
        '1.0.6'
      ],
      ['Esta página', 'Sin cookies, sin anuncios, sin rastreadores. GitHub aloja la página y registra las direcciones IP de los visitantes por seguridad.']
    ]
  },
  faq: {
    title: 'Preguntas frecuentes',
    items: [
      ['¿De verdad es gratis?', 'Sí. No hay periodo de prueba, ni versión de pago, ni publicidad. Yakala es software libre con licencia GPL-3.0.'],
      [
        '¿En qué sitios funciona?',
        'En YouTube, Instagram, X, TikTok, Facebook, Vimeo, Twitch, Reddit, SoundCloud y cientos de sitios más que admite yt-dlp. En otras páginas, la extensión intenta atrapar el vídeo que reproduce la página. Los sitios cambian a menudo, así que el motor de vídeo se actualiza automáticamente una vez al día.'
      ],
      [
        '¿En qué idiomas está?',
        'Turco, inglés, alemán, español, italiano, portugués (Brasil), ruso e indonesio. Yakala se abre en el idioma de tu Windows; puedes cambiarlo en Configuración › General › Idioma. La extensión del navegador usa el mismo idioma.',
        '1.0.7'
      ],
      [
        '¿Puedo descargar solo una parte de un vídeo?',
        'Sí. En la ventana que se abre al pegar un enlace, haz clic en **Descargar una parte** y escribe dónde empieza y dónde termina. Si un sitio ofrece el vídeo por fragmentos, como hace YouTube, normalmente solo se descarga esa parte. Si lo ofrece en un solo archivo, Yakala lo descarga entero y recorta tu parte. Para mantener la calidad, el vídeo puede empezar unos segundos antes del momento que elegiste.',
        '1.0.6'
      ],
      [
        '¿Es legal descargar vídeos?',
        'No hay problema con tus propios vídeos, con los vídeos con licencia abierta ni con los vídeos cuyo propietario lo permite. Para los vídeos de otras personas, se aplican los derechos de autor y las condiciones del sitio. Respetarlos es responsabilidad tuya.'
      ],
      ['¿Por qué mi teléfono no abre el vídeo?', 'La calidad más alta suele venir en AV1 o VP9, que algunos dispositivos no pueden reproducir. Elige **Más compatible** en la lista de calidades.'],
      ['¿Descarga Reels de Instagram?', 'Los Reels públicos suelen descargarse al pegar el enlace. Cuando Instagram pide iniciar sesión, usa la extensión del navegador: descarga con la sesión que tienes abierta en tu navegador.']
    ]
  },
  end: {
    title: 'Descarga Yakala',
    legal: 'Descarga solo contenido que tengas derecho a descargar. Yakala no tiene relación con los sitios ni con las aplicaciones que se mencionan aquí. Los nombres pertenecen a sus propietarios.',
    links: [
      ['Código fuente', '{repo}'],
      ['Versiones', '{repo}/releases'],
      ['Comunicar un problema', '{repo}/issues/new/choose'],
      ['Guía de uso (en inglés)', '{repo}/blob/main/README.en.md'],
      ['Seguridad', '{repo}/security/policy'],
      ['Licencia', '{repo}/blob/main/LICENSE'],
      ['Licencias de terceros', '{root}lisanslar.txt']
    ]
  },
  notFound: { title: 'Esta página no existe', text: 'Puede que el enlace sea antiguo o que esté mal escrito.', home: 'Ir a la página de inicio' }
}
