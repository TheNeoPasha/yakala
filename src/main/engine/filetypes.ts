/**
 * What kind of file a name is, as far as Windows is concerned. Shared by both download engines:
 *  - needsMark: the file gets the Mark of the Web (http/motw.ts), like a browser download would;
 *  - isProgram: Windows runs it, follows it or lets it change the system when it is opened;
 *  - isMediaFile: video, audio, image or subtitle. Downloads asked for through the local API by a
 *    program with the local key (`source: 'api'`, an AI connection) are saved only when they are one
 *    of these. An assistant can be talked into a download by a page it reads, and nobody looks at that
 *    file name: a list of what is dangerous is never complete (a git hook has no extension, an AI
 *    app's settings file or a plug-in folder runs what lands in it), a list of what is media is.
 *    Whoever wants another kind of file downloads it in Yakala's window or in the browser.
 * The program list is based on the file types Microsoft blocks as attachments in Outlook (its "Level 1"
 * list), plus the types used in attacks since (Windows Sandbox and Remote Desktop configurations, App
 * Installer files, themes that leak credentials, Office add-ins and web queries).
 */
import { extname } from 'node:path'
import { MEDIA_EXTENSIONS } from '../../shared/media'

const PROGRAMS = [
  // programs, installers, packages, libraries
  'exe', 'com', 'scr', 'pif', 'msi', 'msp', 'mst', 'msu', 'msix', 'msixbundle', 'appx', 'appxbundle', 'appinstaller',
  'application', 'appref-ms', 'xbap', 'vsto', 'gadget', 'diagcab', 'cpl', 'dll', 'ocx', 'sys', 'drv', 'jar', 'jnlp', 'app', 'fxp',
  // scripts: Windows Script Host, PowerShell, HTML applications, interpreters that register themselves
  'bat', 'cmd', 'ps1', 'ps1xml', 'ps2', 'ps2xml', 'psc1', 'psc2', 'psd1', 'psdm1', 'psm1',
  'msh', 'msh1', 'msh2', 'mshxml', 'msh1xml', 'msh2xml',
  'vb', 'vbe', 'vbs', 'vbp', 'js', 'jse', 'ws', 'wsf', 'wsh', 'wsc', 'sct', 'hta', 'htc',
  'py', 'pyc', 'pyo', 'pyw', 'pyz', 'pyzw', 'pl', 'csh', 'ksh', 'bas', 'prg',
  // shortcuts and links that run something or reach elsewhere
  'lnk', 'url', 'website', 'scf', 'shb', 'shs', 'xnk', 'library-ms', 'search-ms', 'searchconnector-ms', 'settingcontent-ms',
  'rdp', 'wsb', 'mad', 'maf', 'mag', 'mam', 'maq', 'mar', 'mas', 'mat', 'mau', 'mav', 'maw',
  // settings, system changes and help files that run code
  'reg', 'inf', 'ins', 'isp', 'msc', 'theme', 'themepack', 'deskthemepack', 'msstyles', 'printerexport', 'prf', 'ops',
  'osd', 'webpnp', 'bgi', 'its', 'grp', 'cnt', 'hpj', 'hlp', 'chm', 'mcf', 'pcd',
  // Office add-ins, web queries and databases that carry code
  'xll', 'xlam', 'xla', 'ppam', 'wll', 'iqy', 'slk', 'ade', 'adp', 'mda', 'mdb', 'mde', 'mdt', 'mdw', 'mdz', 'pst',
  'accdb', 'accde', 'vsmacros', 'vsw', 'plg', 'asp', 'aspx'
]

const RISKY = new Set([
  ...PROGRAMS,
  // archives and disk images (Explorer passes the mark on to what is extracted or mounted)
  'zip', '7z', 'rar', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst', 'cab', 'iso', 'img', 'vhd', 'vhdx',
  // documents with active content: Office only blocks the macros of a file that carries the mark,
  // so its templates, binary workbooks and slide shows count as well
  'pdf', 'rtf', 'one', 'svg', 'html', 'htm', 'xhtml', 'mht', 'mhtml',
  'doc', 'docm', 'docx', 'dot', 'dotm', 'dotx',
  'xls', 'xlsm', 'xlsx', 'xlsb', 'xlt', 'xltm', 'xltx', 'xlw',
  'ppt', 'pptm', 'pptx', 'pot', 'potm', 'potx', 'pps', 'ppsm', 'ppsx', 'sldm',
  'odt', 'ods', 'odp',
  // playlists, which can point at network shares
  'asx', 'm3u', 'm3u8', 'pls', 'wpl', 'xspf',
  // certificates (opening one offers to install it)
  'cer', 'crt', 'der'
])

const PROGRAM = new Set(PROGRAMS)


/** What a download for the local API is told when its file would not be a media file. */
export const ONLY_MEDIA = 'Through the local API (the AI connection) only video, audio, image and subtitle files are saved'

/**
 * The extension Windows goes by: the last one, whatever its length (`.appref-ms`, `.application`),
 * and without the trailing dots and spaces Windows drops from a name (`setup.exe.` is `setup.exe`).
 */
function extOf(fileName: string): string {
  return extname(fileName.replace(/[. ]+$/, '')).slice(1).toLowerCase()
}

/** Programs, scripts, archives, documents, playlists and certificates: the files a browser's mark protects. Media stay unmarked. */
export function needsMark(fileName: string): boolean {
  return RISKY.has(extOf(fileName))
}

/** Would Windows run this file, follow it, or let it change the system when it is opened? */
export function isProgram(fileName: string): boolean {
  return PROGRAM.has(extOf(fileName))
}

/** A video, audio, image or subtitle file, by the extension Windows goes by (src/shared/media.ts, which the window uses too). */
export function isMediaFile(fileName: string): boolean {
  return MEDIA_EXTENSIONS.has(extOf(fileName))
}
