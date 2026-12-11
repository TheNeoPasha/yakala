/**
 * Makes Yakala's bridge as one file, and its entry for the official MCP registry (docs/specs/site.md §7):
 *
 *   Yakala.mcpb   an MCP Bundle: the bridge in a file that AI apps such as Claude Desktop install with one click.
 *                 It belongs to the release, next to the installer (scripts/make-release.mjs makes it there).
 *   server.json   the registry's entry. It names the bundle of this very release and its SHA-256, so it is made
 *                 from the release's tag and never committed. Nothing is submitted before the bundle was tried in
 *                 a real AI app: what the registry has once can neither be changed nor taken back.
 *
 *   npm run mcpb               → both in out/mcpb/
 *
 * The same files give the same bundle, byte for byte: fixed dates, fixed order (zipFiles in build-firefox.mjs).
 * Formats: manifest 0.3 (github.com/modelcontextprotocol/mcpb, MANIFEST.md) and server.json 2025-12-11
 * (static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json).
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { BRIDGE_VERSION, createBridge } from '../mcp/yakala-mcp.mjs'
import { zipFiles } from './build-firefox.mjs'
import { addressesOf, MCPB_ASSET } from './lib/site.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** GitHub's number for the repository: the registry uses it to notice a repository that was deleted and made anew. */
const REPOSITORY_ID = { 'https://github.com/TheNeoPasha/yakala': '1476561537' }

/**
 * The bundle's texts. English is the manifest's own language; each other language of the app goes into
 * mcpb-resources/<locale>.json (LOCALES), which an AI app picks by its own language. Like the bridge (HOME_URL) they
 * name the repository, which is there for sure: a bundle stays installed for years.
 */
export const TEXT = {
  en: {
    description: 'Download videos with the Yakala app on this Windows computer.',
    long: (repo) =>
      'Connects your AI app to **Yakala**, a free, open-source video downloader for Windows. Ask it to download a video: Yakala saves it as the site has it, without compressing it again, and your AI app gets the path of the finished file.\n\n' +
      `**Yakala has to be installed on this computer.** Get it at ${repo} . Without it the tools only say where to find it.\n\n` +
      'If you connected this app in Yakala already (Settings › Connections › AI apps), you do not need this bundle: it would be the same connection twice.\n\n' +
      'Only download content you have the right to use. DRM-protected services are not supported.',
    tools: {
      download: 'Downloads the whole video or a part of it, or only the audio, from one web page and returns the path of the file.',
      status: 'Progress and result of the downloads asked for through this connection.',
      info: 'Title, length, chapters and available qualities of a page, without downloading.'
    }
  },
  tr: {
    description: 'Videoları bu Windows bilgisayarındaki Yakala ile indirir.',
    long: (repo) =>
      'Yapay zekâ uygulamanı, Windows için ücretsiz ve açık kaynak bir video indirici olan **Yakala**’ya bağlar. Uygulamandan bir video indirmesini iste. Yakala videoyu sitedeki hâliyle, yeniden sıkıştırmadan kaydeder ve biten dosyanın yolunu uygulamana verir.\n\n' +
      `**Yakala’nın bu bilgisayarda kurulu olması gerekir.** Buradan indirebilirsin: ${repo} . Yakala yoksa araçlar yalnızca onu nereden indireceğini söyler.\n\n` +
      'Bu uygulamayı Yakala’da bağladıysan (Ayarlar › Bağlantılar › Yapay zekâ bağlantısı) bu pakete ihtiyacın yok. Aynı bağlantı iki kez kurulmuş olur.\n\n' +
      'Yalnızca kullanma hakkın olan içeriği indir. DRM korumalı servisler desteklenmez.',
    tools: {
      download: 'Bir sayfadaki videonun tamamını ya da bir kısmını, istersen yalnızca sesini indirir ve dosyanın yolunu verir.',
      status: 'Bu bağlantıyla istenen indirmelerin durumu ve sonucu.',
      info: 'İndirmeden sayfadaki videonun başlığı, süresi, bölümleri ve kaliteleri.'
    }
  },
  de: {
    description: 'Lade Videos mit der Yakala-App auf diesem Windows-Computer herunter.',
    long: (repo) =>
      'Verbindet deine KI-App mit **Yakala**, einem kostenlosen Open-Source-Video-Downloader für Windows. Bitte deine App, ein Video herunterzuladen: Yakala speichert es so, wie die Website es hat, ohne es erneut zu komprimieren, und deine KI-App bekommt den Pfad der fertigen Datei.\n\n' +
      `**Yakala muss auf diesem Computer installiert sein.** Du bekommst es unter ${repo} . Ohne Yakala sagen die Werkzeuge nur, wo es zu finden ist.\n\n` +
      'Wenn du diese App schon in Yakala verbunden hast (Einstellungen › Verbindungen › KI-Apps), brauchst du dieses Paket nicht, denn es wäre dieselbe Verbindung zweimal.\n\n' +
      'Lade nur Inhalte herunter, die du verwenden darfst. DRM-geschützte Dienste werden nicht unterstützt.',
    tools: {
      download: 'Lädt von einer Webseite das ganze Video oder einen Ausschnitt davon herunter, auf Wunsch nur den Ton, und gibt den Pfad der Datei zurück.',
      status: 'Fortschritt und Ergebnis der Downloads, die über diese Verbindung angefordert wurden.',
      info: 'Titel, Länge, Kapitel und verfügbare Qualitäten einer Seite, ohne etwas herunterzuladen.'
    }
  },
  es: {
    description: 'Descarga vídeos con la aplicación Yakala en este equipo con Windows.',
    long: (repo) =>
      'Conecta tu aplicación de IA con **Yakala**, un descargador de vídeos gratuito y de código abierto para Windows. Pídele que descargue un vídeo: Yakala lo guarda tal como lo tiene el sitio, sin volver a comprimirlo, y tu aplicación de IA recibe la ruta del archivo terminado.\n\n' +
      `**Yakala tiene que estar instalado en este equipo.** Puedes descargarlo en ${repo} . Sin él, las herramientas solo dicen dónde encontrarlo.\n\n` +
      'Si ya conectaste esta aplicación en Yakala (Configuración › Conexiones › Aplicaciones de IA), no necesitas este paquete: sería la misma conexión dos veces.\n\n' +
      'Descarga solo contenido que tengas derecho a usar. Los servicios protegidos con DRM no son compatibles.',
    tools: {
      download: 'Descarga el vídeo completo o una parte de él, o solo el audio, de una página web y devuelve la ruta del archivo.',
      status: 'Progreso y resultado de las descargas pedidas a través de esta conexión.',
      info: 'Título, duración, capítulos y calidades disponibles de una página, sin descargar nada.'
    }
  },
  id: {
    description: 'Unduh video dengan aplikasi Yakala di komputer Windows ini.',
    long: (repo) =>
      'Menghubungkan aplikasi AI Anda ke **Yakala**, pengunduh video gratis dan open source untuk Windows. Minta aplikasi itu mengunduh sebuah video: Yakala menyimpannya seperti yang ada di situs, tanpa mengompresnya ulang, dan aplikasi AI Anda mendapatkan jalur file yang sudah selesai.\n\n' +
      `**Yakala harus terinstal di komputer ini.** Dapatkan di ${repo} . Tanpa Yakala, alat-alat ini hanya memberi tahu di mana Yakala bisa didapatkan.\n\n` +
      'Jika Anda sudah menghubungkan aplikasi ini di Yakala (Pengaturan › Koneksi › Aplikasi AI), Anda tidak memerlukan paket ini: koneksi yang sama akan terpasang dua kali.\n\n' +
      'Unduh hanya konten yang berhak Anda gunakan. Layanan yang dilindungi DRM tidak didukung.',
    tools: {
      download: 'Mengunduh seluruh video atau sebagian, atau audionya saja, dari satu halaman web, lalu memberikan jalur file-nya.',
      status: 'Progres dan hasil unduhan yang diminta lewat koneksi ini.',
      info: 'Judul, durasi, bab, dan pilihan kualitas video di sebuah halaman, tanpa mengunduh.'
    }
  },
  it: {
    description: 'Scarica video con l’app Yakala su questo computer Windows.',
    long: (repo) =>
      'Connette la tua app di IA a **Yakala**, un programma gratuito e open source per scaricare video su Windows. Chiedile di scaricare un video: Yakala lo salva così come lo offre il sito, senza ricomprimerlo, e la tua app di IA riceve il percorso del file finito.\n\n' +
      `**Yakala deve essere installato su questo computer.** Lo trovi su ${repo} . Senza Yakala, gli strumenti dicono solo dove trovarlo.\n\n` +
      'Se hai già connesso questa app in Yakala (Impostazioni › Connessioni › App di IA), non ti serve questo pacchetto: sarebbe la stessa connessione due volte.\n\n' +
      'Scarica solo contenuti che hai il diritto di usare. I servizi protetti da DRM non sono supportati.',
    tools: {
      download: 'Scarica tutto il video o una sua parte, oppure solo l’audio, da una pagina web e restituisce il percorso del file.',
      status: 'Avanzamento e risultato dei download richiesti tramite questa connessione.',
      info: 'Titolo, durata, capitoli e qualità disponibili di una pagina, senza scaricare nulla.'
    }
  },
  'pt-BR': {
    description: 'Baixa vídeos com o app Yakala neste computador com Windows.',
    long: (repo) =>
      'Conecta o seu app de IA ao **Yakala**, um programa gratuito e de código aberto para baixar vídeos no Windows. Peça ao app que baixe um vídeo: o Yakala salva o vídeo como o site o oferece, sem comprimir de novo, e o seu app de IA recebe o caminho do arquivo pronto.\n\n' +
      `**O Yakala precisa estar instalado neste computador.** Baixe em ${repo} . Sem ele, as ferramentas só dizem onde encontrá-lo.\n\n` +
      'Se você já conectou este app no Yakala (Configurações › Conexões › Apps de IA), não precisa deste pacote: seria a mesma conexão duas vezes.\n\n' +
      'Só baixe conteúdo que você tem o direito de usar. Serviços protegidos por DRM não têm suporte.',
    tools: {
      download: 'Baixa o vídeo inteiro ou um trecho dele, ou só o áudio, de uma página da web e devolve o caminho do arquivo.',
      status: 'Andamento e resultado dos downloads pedidos por esta conexão.',
      info: 'Título, duração, capítulos e qualidades disponíveis de uma página, sem baixar nada.'
    }
  },
  ru: {
    description: 'Скачивает видео с помощью приложения Yakala на этом компьютере с Windows.',
    long: (repo) =>
      'Подключает ваше ИИ-приложение к **Yakala**, бесплатной программе с открытым исходным кодом для скачивания видео на Windows. Попросите его скачать видео: Yakala сохранит его в том виде, в каком оно есть на сайте, без повторного сжатия, а ваше ИИ-приложение получит путь к готовому файлу.\n\n' +
      `**Yakala должна быть установлена на этом компьютере.** Скачать её можно здесь: ${repo} . Без неё инструменты только подскажут, где её найти.\n\n` +
      'Если вы уже подключили это приложение в Yakala (Настройки › Подключения › ИИ-приложения), этот пакет вам не нужен: получилось бы одно и то же подключение дважды.\n\n' +
      'Скачивайте только тот контент, который вы вправе использовать. Сервисы с защитой DRM не поддерживаются.',
    tools: {
      download: 'Скачивает с одной веб-страницы видео целиком или его часть либо только звук и возвращает путь к файлу.',
      status: 'Ход и результат загрузок, запрошенных через это подключение.',
      info: 'Название, длительность, главы и доступные варианты качества видео на странице, без скачивания.'
    }
  }
}

/** The file of each language besides English, by the locale an AI app names it with (BCP 47, as tr-TR). */
export const LOCALES = { tr: 'tr-TR', de: 'de-DE', es: 'es-ES', id: 'id-ID', it: 'it-IT', 'pt-BR': 'pt-BR', ru: 'ru-RU' }

/** The bridge's own list of tools, asked the way a client asks. */
function bridgeTools() {
  let tools
  createBridge({ send: (m) => (tools = m.result.tools) }).handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
  return tools
}

/** @returns {object} manifest.json of the bundle */
export function bundleManifest(pkg) {
  const { repo } = addressesOf(pkg)
  return {
    manifest_version: '0.3',
    name: 'yakala',
    display_name: 'Yakala',
    version: pkg.version,
    description: TEXT.en.description,
    long_description: TEXT.en.long(repo),
    author: { name: 'The Yakala Authors', url: repo },
    repository: { type: 'git', url: `${repo}.git` },
    homepage: repo,
    documentation: `${repo}/blob/main/README.en.md#ai-apps-mcp`,
    support: `${repo}/issues`,
    icon: 'icon.png',
    server: { type: 'node', entry_point: 'server/index.mjs', mcp_config: { command: 'node', args: ['${__dirname}/server/index.mjs'], env: {} } },
    tools: bridgeTools().map(({ name }) => ({ name, description: TEXT.en.tools[name] })),
    keywords: ['video', 'download', 'downloader', 'audio', 'yt-dlp', 'windows'],
    license: 'GPL-3.0-or-later',
    localization: { resources: 'mcpb-resources/${locale}.json', default_locale: 'en-US' },
    compatibility: { platforms: ['win32'], runtimes: { node: '>=20.0.0' } }
  }
}

/** @returns {Buffer} Yakala.mcpb */
export function makeBundle(pkg) {
  const { repo } = addressesOf(pkg)
  const json = (o) => Buffer.from(`${JSON.stringify(o, null, 2)}\n`)
  const manifest = bundleManifest(pkg)
  const resources = Object.entries(LOCALES).map(([lang, locale]) => {
    const t = TEXT[lang]
    const text = { description: t.description, long_description: t.long(repo), tools: manifest.tools.map(({ name }) => ({ name, description: t.tools[name] })) }
    return { name: `mcpb-resources/${locale}.json`, data: json(text) }
  })
  return zipFiles([
    { name: 'manifest.json', data: json(manifest) },
    { name: 'icon.png', data: readFileSync(join(root, 'resources', 'icon.png')) },
    { name: 'LICENSE', data: readFileSync(join(root, 'LICENSE')) },
    ...resources,
    { name: 'server/index.mjs', data: readFileSync(join(root, 'mcpb', 'server', 'index.mjs')) },
    { name: 'server/yakala-mcp.mjs', data: readFileSync(join(root, 'mcp', 'yakala-mcp.mjs')) }
  ])
}

/** @returns {object} server.json for the registry, for the bundle `bytes` of the release v<version> */
export function registryEntry(pkg, bytes) {
  const { repo, account, name, site, mcpName } = addressesOf(pkg)
  return {
    $schema: 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json',
    // GitHub's spelling of the account, letter for letter: the registry compares it with the signed-in user's.
    name: mcpName,
    title: 'Yakala',
    // At most 100 characters.
    description: 'Download videos with the free Yakala app for Windows (must be installed). Returns the file path.',
    repository: { url: repo, source: 'github', ...(REPOSITORY_ID[repo] ? { id: REPOSITORY_ID[repo] } : {}), subfolder: 'mcp' },
    // The site: the entry is submitted after the release, when the site is up (docs/specs/site.md §7).
    websiteUrl: `${site}en/`,
    icons: [{ src: `https://raw.githubusercontent.com/${account}/${name}/v${pkg.version}/resources/icon.png`, mimeType: 'image/png', sizes: ['512x512'] }],
    version: pkg.version,
    packages: [
      {
        registryType: 'mcpb',
        identifier: `${repo}/releases/download/v${pkg.version}/${MCPB_ASSET}`,
        version: pkg.version,
        fileSha256: createHash('sha256').update(bytes).digest('hex'),
        transport: { type: 'stdio' }
      }
    ],
    _meta: { 'io.modelcontextprotocol.registry/publisher-provided': { bridgeVersion: BRIDGE_VERSION } }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const out = join(root, 'out', 'mcpb')
  mkdirSync(out, { recursive: true })
  const bytes = makeBundle(pkg)
  writeFileSync(join(out, MCPB_ASSET), bytes)
  writeFileSync(join(out, 'server.json'), `${JSON.stringify(registryEntry(pkg, bytes), null, 2)}\n`)
  console.log(`[mcpb] out\\mcpb: ${MCPB_ASSET} (${Math.round(bytes.length / 1024)} KB, bridge ${BRIDGE_VERSION}) and server.json for v${pkg.version}`)
}
