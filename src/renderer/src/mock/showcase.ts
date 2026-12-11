/**
 * What the public demo (site/, /demo/) and the pictures of the README and the site show. Everything is
 * made up for this purpose: no real video, channel, person or file, no other product's mark, and the
 * thumbnails are the drawn scenes of thumbs.ts. In every language of the interface, so the English pictures have
 * English titles. The list for developers (seedDemo in api.ts, with its failed and missing rows) stays as it is.
 */
import releaseNotes from '../../../../release-notes.json'
import type { AppRelease } from '../../../shared/app-update'
import { EXTENSIONS_PAGE, SOURCE_URL } from '../../../shared/constants'
import { isLang } from '../../../shared/languages'
import type { Lang, MediaInfo, ProbeResult, Settings, YakalaAPI } from '../../../shared/types'
import type { MockSeed } from './api'
import { probeFixture } from './fixtures'
import { sceneThumb } from './thumbs'

const MB = 1024 * 1024
const GB = 1024 * MB
const MIN = 60_000

const EN = {
  balloons: 'Sunrise Balloons over Cappadocia',
  night: 'The Bosphorus at Night',
  sailing: 'Sailing the Aegean, Day One',
  podcast: 'How to Record the Sounds of Nature (Episode 12)',
  morning: 'A Morning in the Highlands',
  lights: 'Northern Lights',
  zip: 'Camping_Photos.zip',
  sample: 'Sample video: Sunset over the Cliffs',
  channel: 'Sample channel',
  list: 'Sample playlist'
}

const TEXT: Record<Lang, Record<keyof typeof EN, string>> = {
  tr: {
    balloons: 'Kapadokya’da Gün Doğumu: Balonlar',
    night: 'İstanbul Boğazı’nda Gece',
    sailing: 'Ege’de Yelken, Birinci Gün',
    podcast: 'Doğa Sesleri Nasıl Kaydedilir? (12. Bölüm)',
    morning: 'Yaylada Bir Sabah',
    lights: 'Kuzey Işıkları',
    zip: 'Kamp_Fotograflari.zip',
    sample: 'Örnek video: Kayalıklarda Gün Batımı',
    channel: 'Örnek kanal',
    list: 'Örnek oynatma listesi'
  },
  en: EN,
  de: {
    balloons: 'Ballons bei Sonnenaufgang über Kappadokien',
    night: 'Der Bosporus bei Nacht',
    sailing: 'Segeln in der Ägäis, Tag eins',
    podcast: 'Wie man Naturgeräusche aufnimmt (Folge 12)',
    morning: 'Ein Morgen im Hochland',
    lights: 'Nordlichter',
    zip: 'Camping_Fotos.zip',
    sample: 'Beispielvideo: Sonnenuntergang über den Klippen',
    channel: 'Beispielkanal',
    list: 'Beispiel-Playlist'
  },
  es: {
    balloons: 'Globos al amanecer sobre Capadocia',
    night: 'El Bósforo de noche',
    sailing: 'Navegando por el Egeo, día uno',
    podcast: 'Cómo grabar los sonidos de la naturaleza (episodio 12)',
    morning: 'Una mañana en las tierras altas',
    lights: 'Auroras boreales',
    zip: 'Fotos_del_campamento.zip',
    sample: 'Vídeo de ejemplo: Atardecer en los acantilados',
    channel: 'Canal de ejemplo',
    list: 'Lista de reproducción de ejemplo'
  },
  id: {
    balloons: 'Balon Udara di Kapadokia saat Matahari Terbit',
    night: 'Selat Bosporus di Malam Hari',
    sailing: 'Berlayar di Laut Aegea, Hari Pertama',
    podcast: 'Cara Merekam Suara Alam (Episode 12)',
    morning: 'Suatu Pagi di Dataran Tinggi',
    lights: 'Cahaya Utara',
    zip: 'Foto_Berkemah.zip',
    sample: 'Video contoh: Matahari Terbenam di Tebing',
    channel: 'Channel contoh',
    list: 'Playlist contoh'
  },
  it: {
    balloons: 'Mongolfiere all’alba in Cappadocia',
    night: 'Il Bosforo di notte',
    sailing: 'In barca a vela nell’Egeo, primo giorno',
    podcast: 'Come registrare i suoni della natura (Episodio 12)',
    morning: 'Una mattina sull’altopiano',
    lights: 'Aurora boreale',
    zip: 'Foto_campeggio.zip',
    sample: 'Video di esempio: Tramonto sulle scogliere',
    channel: 'Canale di esempio',
    list: 'Playlist di esempio'
  },
  'pt-BR': {
    balloons: 'Balões ao nascer do sol na Capadócia',
    night: 'O Bósforo à noite',
    sailing: 'Velejando pelo Egeu, primeiro dia',
    podcast: 'Como gravar os sons da natureza (episódio 12)',
    morning: 'Uma manhã na serra',
    lights: 'Aurora boreal',
    zip: 'Fotos_do_Acampamento.zip',
    sample: 'Vídeo de exemplo: Pôr do sol nas falésias',
    channel: 'Canal de exemplo',
    list: 'Playlist de exemplo'
  },
  ru: {
    balloons: 'Воздушные шары над Каппадокией на рассвете',
    night: 'Ночной Босфор',
    sailing: 'Под парусом по Эгейскому морю, день первый',
    podcast: 'Как записать звуки природы (выпуск 12)',
    morning: 'Утро в горах',
    lights: 'Северное сияние',
    zip: 'Фото_из_похода.zip',
    sample: 'Пример видео: Закат над скалами',
    channel: 'Пример канала',
    list: 'Пример плейлиста'
  }
}

/** The sample video's chapters, as many as the mock's video has. */
const CHAPTERS_EN = ['Intro', 'Down the path', 'The waves', 'On top of the cliffs', 'The sun goes down', 'The end']

export const CHAPTERS: Record<Lang, readonly string[]> = {
  tr: ['Giriş', 'Patikadan iniş', 'Dalgalar', 'Kayalıkların üstünde', 'Güneş batarken', 'Kapanış'],
  en: CHAPTERS_EN,
  de: ['Intro', 'Den Pfad hinunter', 'Die Wellen', 'Oben auf den Klippen', 'Die Sonne geht unter', 'Das Ende'],
  es: ['Introducción', 'Bajando por el sendero', 'Las olas', 'En lo alto de los acantilados', 'Se pone el sol', 'Final'],
  id: ['Pembuka', 'Menyusuri jalan setapak', 'Ombak', 'Di atas tebing', 'Matahari terbenam', 'Penutup'],
  it: ['Introduzione', 'Giù per il sentiero', 'Le onde', 'In cima alle scogliere', 'Il sole tramonta', 'Fine'],
  'pt-BR': ['Abertura', 'Descendo a trilha', 'As ondas', 'No alto das falésias', 'O sol se põe', 'Fim'],
  ru: ['Вступление', 'Вниз по тропе', 'Волны', 'На вершине скал', 'Солнце садится', 'Финал']
}

/** The rows the demo starts with, newest first: two running, one paused, four finished, none failed. */
export function showcaseSeeds(settings: Settings, now: number): MockSeed[] {
  const t = TEXT[settings.language]
  const file = (name: string, ext: string): string => `${settings.downloadDir}\\${name.replace(/[:?]/g, '')}.${ext}`
  const done = (bytes: number): { downloadedBytes: number; totalBytes: number; percent: number } => ({ downloadedBytes: bytes, totalBytes: bytes, percent: 100 })
  return [
    {
      id: 'vitrin-1',
      item: {
        status: 'downloading',
        title: t.balloons,
        thumbnail: sceneThumb('cappadocia', 7),
        site: 'YouTube',
        duration: 754,
        qualityLabel: '4K60',
        qualityDetail: 'AV1 · Opus · HDR',
        ext: 'mkv',
        createdAt: now - 2 * MIN,
        request: { url: 'https://www.youtube.com/watch?v=ornek-balonlar', qualityId: 'best', expectedSize: 1.39 * GB }
      },
      plan: { parts: [{ stage: 'video', bytes: 1.37 * GB }, { stage: 'audio', bytes: 15 * MB }], partDone: 0.62 * 1.39 * GB, speed: 24 * MB, phase: 1 }
    },
    {
      id: 'vitrin-2',
      item: {
        status: 'merging',
        title: t.night,
        thumbnail: sceneThumb('bosphorus', 11),
        site: 'Vimeo',
        duration: 212,
        qualityLabel: '1440p',
        qualityDetail: 'H.264 · AAC',
        ext: 'mp4',
        createdAt: now - 4 * MIN,
        progress: { downloadedBytes: 318 * MB, totalBytes: 318 * MB, percent: 100, stage: 'merge' },
        request: { url: 'https://vimeo.com/ornek', qualityId: 'h1440', expectedSize: 318 * MB }
      },
      plan: { parts: [{ stage: 'video', bytes: 300 * MB }, { stage: 'audio', bytes: 18 * MB }], part: 1, partDone: 18 * MB, until: now + 6500, mergeMs: 6500, postMs: 1800, phase: 2 }
    },
    {
      id: 'vitrin-3',
      item: {
        status: 'completed',
        title: t.sailing,
        thumbnail: sceneThumb('sailing', 5),
        site: 'YouTube',
        duration: 1_284,
        qualityLabel: '1080p60',
        qualityDetail: 'H.264 · AAC',
        ext: 'mp4',
        createdAt: now - 12 * MIN,
        completedAt: now - 9 * MIN,
        filePath: file(t.sailing, 'mp4'),
        progress: done(742 * MB),
        request: { url: 'https://www.youtube.com/watch?v=ornek-yelken', qualityId: 'compat-best' }
      }
    },
    {
      id: 'vitrin-4',
      item: {
        status: 'completed',
        title: t.podcast,
        thumbnail: sceneThumb('podcast', 6),
        site: 'SoundCloud',
        duration: 2_460,
        qualityLabel: 'AAC',
        qualityDetail: '160 kbps',
        ext: 'm4a',
        createdAt: now - 34 * MIN,
        completedAt: now - 33 * MIN,
        filePath: file(t.podcast, 'm4a'),
        progress: done(47 * MB),
        request: { url: 'https://soundcloud.com/ornek/bolum-12', qualityId: 'audio-m4a' }
      }
    },
    {
      id: 'vitrin-5',
      item: {
        status: 'paused',
        title: t.lights,
        thumbnail: sceneThumb('aurora', 3),
        site: 'YouTube',
        duration: 3_010,
        qualityLabel: '4K',
        qualityDetail: 'VP9 · Opus',
        ext: 'mkv',
        createdAt: now - 58 * MIN,
        request: { url: 'https://www.youtube.com/watch?v=ornek-isiklar', qualityId: 'h2160', expectedSize: 2.2 * GB }
      },
      plan: { parts: [{ stage: 'video', bytes: 2.15 * GB }, { stage: 'audio', bytes: 50 * MB }], partDone: 0.44 * 2.2 * GB, phase: 3 }
    },
    {
      id: 'vitrin-6',
      item: {
        kind: 'file',
        status: 'completed',
        title: t.zip,
        site: 'dosyalar.example.com',
        ext: 'zip',
        createdAt: now - 2 * 60 * MIN,
        completedAt: now - 2 * 60 * MIN + 40_000,
        filePath: `${settings.downloadDir}\\${t.zip}`,
        progress: done(1.8 * GB),
        request: { url: `https://dosyalar.example.com/${t.zip}`, kind: 'file', qualityId: 'file' }
      }
    },
    {
      id: 'vitrin-7',
      item: {
        status: 'completed',
        title: t.morning,
        thumbnail: sceneThumb('mountains', 40),
        site: 'YouTube',
        duration: 605,
        qualityLabel: '4K',
        qualityDetail: 'AV1 · Opus',
        ext: 'mkv',
        createdAt: now - 26 * 60 * MIN,
        completedAt: now - 26 * 60 * MIN + 3 * MIN,
        filePath: file(t.morning, 'mkv'),
        progress: done(1.1 * GB),
        request: { url: 'https://www.youtube.com/watch?v=ornek-yayla', qualityId: 'best' }
      }
    }
  ]
}

/** What any link turns out to be in the demo: the mock's answers, under titles that say "sample". */
export function showcaseProbe(lang: () => Lang): (url: string) => ProbeResult {
  return (url) => {
    const t = TEXT[lang()]
    const sample = (info: MediaInfo): MediaInfo => ({
      ...info,
      title: t.sample,
      uploader: t.channel,
      thumbnail: sceneThumb('desert', 12),
      chapters: info.chapters?.map((c, i) => ({ ...c, title: CHAPTERS[lang()][i] }))
    })
    const r = probeFixture(url, false)
    if (r.type === 'video') return { type: 'video', info: sample(r.info) }
    if (r.type === 'playlist') {
      const entries = r.playlist.entries.map((e, i) => ({ ...e, title: `${t.sample} ${i + 1}`, uploader: t.channel }))
      return { type: 'playlist', playlist: { ...r.playlist, title: t.list, uploader: t.channel, entries }, ...(r.video ? { video: sample(r.video) } : {}) }
    }
    return r
  }
}

/** The Yakala the demo shows: the version the site was built for. The repository's notes may already be about the next one. */
export function demoRelease(version: string, notes: { version: string; date: string; tr: string[]; en: string[] } = releaseNotes): AppRelease {
  // The other languages are there when the release has notes in them (src/shared/app-update.ts).
  const more = Object.fromEntries(Object.entries(notes).filter(([k, v]) => k !== 'tr' && k !== 'en' && isLang(k) && Array.isArray(v)))
  return notes.version === version ? { version, date: notes.date, notes: { tr: notes.tr, en: notes.en, ...more } } : { version, date: '', notes: { tr: [], en: [] } }
}

/** What the demo page is told when a click would have reached the visitor's computer in the installed app. */
export type DemoNote = 'file' | 'computer'

/**
 * The calls that open or change something on a computer. In the site's demo they only tell the page
 * (site/demo/bar.js says it in the bar); links open in a new tab, as a web page's links do. "Bağla" next to
 * an AI app plays the mock's answer, and the bar says that nothing was really connected.
 */
export function demoActions(api: YakalaAPI): Partial<YakalaAPI> {
  const { connectAi, getAppUpdate } = api
  // The page, without the DOM's types: the tests check this file as Node code.
  const page = globalThis as unknown as { dispatchEvent(e: Event): boolean; open(url: string, target: string, features: string): unknown }
  const note = (what: DemoNote): void => void page.dispatchEvent(new CustomEvent<DemoNote>('yakala-demo', { detail: what }))
  const open = (url: string): void => {
    if (/^https:\/\//.test(url)) page.open(url, '_blank', 'noopener,noreferrer')
  }
  return {
    openFile: async () => {
      note('file')
      return true
    },
    showInFolder: async () => note('file'),
    openPath: async () => note('file'),
    openExternal: async (url) => open(url),
    openLicenses: async () => {
      open(`${SOURCE_URL}/blob/main/LICENSE`)
      return true
    },
    showExtensionFolder: async () => note('computer'),
    showFirefoxAddon: async () => note('computer'),
    openExtensionsPage: async (id) => {
      note('computer')
      return { opened: true, copied: false, url: EXTENSIONS_PAGE[id] }
    },
    connectAi: async (app) => {
      note('computer')
      return connectAi(app)
    },
    // The demo is always up to date, so nothing in the window leads to these two.
    startAppUpdate: async () => {
      note('computer')
      return getAppUpdate()
    },
    restartOutside: async () => note('computer')
  }
}
