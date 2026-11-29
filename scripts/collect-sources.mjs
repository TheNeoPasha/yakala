// The components inside the engines and the installer, and the sources of the copyleft ones:
//   npm run sources              downloads the sources scripts/sources.lock.json pins, checks each against
//                                its size and SHA-256 and packs them into
//                                Paketler\Yakala-<version>-Bilesen-Kaynaklari.zip (cache: .cache\component-src)
//   npm run sources -- --update  maintainers, after `npm run engines:update` (and `npm run fetch-bin`):
//                                rewrites the lock from FFmpeg-Builds' scripts.d at the pinned commit,
//                                yt-dlp's build requirements at the pinned tag and the installer's plug-ins
//
// The lock names, for the FFmpeg build engines.lock.json pins (yt-dlp/FFmpeg-Builds, win64 gpl-shared,
// FFmpeg master), every library its stages compile in, with the exact commit, tag or revision, the
// licence, the licence files and the source address; then the parts of yt-dlp's build that its
// THIRD_PARTY_LICENSES.txt does not cover, and the installer's LGPL plug-ins. What each stage builds and
// under which licence is written down by hand in STAGES, checked against the stage's own files:
// --update refuses a stage, a submodule or a download step it does not know. For the Rust code
// (librsvg, rav1e and the Rust standard library inside them) the lock also names every crate Cargo
// compiles for Windows, with its version, Cargo.lock checksum and licence (resolveCrates).
// collect-licenses.mjs ships the licence files and the list; this script packs the sources of the
// GPL, LGPL and MPL ones.
//
// Git sources are fetched at the pinned commit and packed with `git archive --format=tar`; Subversion
// sources (LAME, Xvid) are read file by file at the pinned revision and packed the same way; a crate's
// source is its .crate archive from static.crates.io. The lock records the size and SHA-256 of each
// tar (or of the downloaded file; a crate's is its Cargo.lock checksum), and nothing is packed that
// does not match.
import { execFile, execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, posix, resolve } from 'node:path'
import { Readable, Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { createGunzip, createGzip, gunzipSync } from 'node:zlib'
import { engineDir, readLock } from './lib/engines.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const SOURCES_LOCK = join(root, 'scripts', 'sources.lock.json')
const binDir = join(root, 'resources', 'bin')
const cacheDir = join(root, '.cache', 'component-src')
const outDir = join(root, 'Paketler')
const TAR = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
const UA = 'Yakala-collect-sources/1.0'
export const BUILDS_REPO = 'https://github.com/yt-dlp/FFmpeg-Builds'

/** The share file with the component sources, next to the share package in Paketler\. */
export const componentsZipName = (version) => `Yakala-${version}-Bilesen-Kaynaklari.zip`

/** The folders of the zip (and of the cache): one per part of Yakala. */
export const GROUPS = { ffmpeg: 'ffmpeg', ytdlp: 'yt-dlp', installer: 'kurulum' }

/* ---------------------------------------------------------------------------------- */
/* what each FFmpeg-Builds stage brings in                                             */
/* ---------------------------------------------------------------------------------- */

// use: "linked" = its code is in the FFmpeg DLLs; "headers" = only its headers are compiled in (the
// library itself is loaded at run time when it is installed, or not used).
// files: licence and copyright files in the repository (a {path, comment, as} entry takes only the
// licence comment at the top of a source file). extra: SCRIPT_REPO2/3 of the stage (false = fetched
// but not built for FFmpeg master). submodules, deps (shaderc's DEPS), wraps (meson): the parts the
// stage's download step adds, keyed by path; ignore: what that step fetches but the build leaves out.
// crates: the Rust package the stage builds with Cargo (its Cargo.toml in the repository), the features
// its build turns on ("default" for the package's default features), and what its ffbuild_dockerbuild
// must still say for those features to be right.
const FREETYPE = { id: 'freetype', name: 'FreeType', licence: 'FTL OR GPL-2.0-or-later', use: 'linked', files: ['LICENSE.TXT', 'docs/FTL.TXT'] }
const VULKAN_HEADERS = { id: 'vulkan-headers', name: 'Vulkan-Headers', licence: 'Apache-2.0 AND MIT', use: 'headers', files: ['LICENSE.md', 'LICENSES/Apache-2.0.txt', 'LICENSES/MIT.txt'] }

export const STAGES = {
  '10-mingw': { id: 'mingw-w64', name: 'mingw-w64 runtime and winpthreads', licence: 'ZPL-2.1 AND MIT AND BSD-3-Clause', use: 'linked', files: ['COPYING.MinGW-w64-runtime/COPYING.MinGW-w64-runtime.txt', 'mingw-w64-libraries/winpthreads/COPYING'] },
  '10-mingw-std-threads': { id: 'mingw-std-threads', name: 'mingw-std-threads', licence: 'BSD-2-Clause', use: 'headers', files: ['LICENSE'] },
  '20-libiconv': {
    id: 'libiconv', name: 'GNU libiconv', licence: 'LGPL-2.1-or-later', use: 'linked', files: ['COPYING.LIB'],
    extra: { 2: { id: 'gnulib', name: 'Gnulib (in libiconv)', licence: 'LGPL-2.1-or-later', use: 'linked', files: ['COPYING'] } }
  },
  '20-zlib': { id: 'zlib', name: 'zlib', licence: 'Zlib', use: 'linked', files: ['LICENSE'] },
  '25-fftw3': { id: 'fftw3', name: 'FFTW 3 (in Rubber Band)', licence: 'GPL-2.0-or-later', use: 'linked', files: ['COPYING', 'COPYRIGHT'] },
  '25-fribidi': { id: 'fribidi', name: 'GNU FriBidi', licence: 'LGPL-2.1-or-later', use: 'linked', files: ['COPYING'] },
  '25-gmp': { id: 'gmp', name: 'GNU MP (GMP)', licence: 'LGPL-3.0-or-later OR GPL-2.0-or-later', use: 'linked', files: ['COPYING.LESSERv3', 'COPYINGv3', 'COPYINGv2'] },
  '25-libogg': { id: 'libogg', name: 'libogg', licence: 'BSD-3-Clause', use: 'linked', files: ['COPYING'] },
  '25-libpng': { id: 'libpng', name: 'libpng', licence: 'libpng-2.0', use: 'linked', files: ['LICENSE.md'] },
  '25-libxml2': { id: 'libxml2', name: 'libxml2', licence: 'MIT', use: 'linked', files: ['Copyright'] },
  '25-openssl': {
    id: 'openssl', name: 'OpenSSL (in libssh, SRT and libcurl)', licence: 'Apache-2.0', use: 'linked', files: ['LICENSE.txt'],
    // test suites and engines; libcrypto and libssl use none of them
    ignore: ['cloudflare-quiche', 'fuzz/corpora', 'gost-engine', 'krb5', 'oqs-provider', 'pkcs11-provider', 'pyca-cryptography', 'python-ecdsa', 'tlsfuzzer', 'tlslite-ng', 'wycheproof']
  },
  '25-xz': { id: 'xz', name: 'XZ Utils (liblzma)', licence: '0BSD', use: 'linked', files: ['COPYING', 'COPYING.0BSD'] },
  '45-brotli': { id: 'brotli', name: 'Brotli', licence: 'MIT', use: 'linked', files: ['LICENSE'] },
  '45-fonts/25-freetype': FREETYPE,
  '45-fonts/35-fontconfig': { id: 'fontconfig', name: 'Fontconfig', licence: 'HPND-sell-variant', use: 'linked', files: ['COPYING'] },
  '45-fonts/45-harfbuzz': { id: 'harfbuzz', name: 'HarfBuzz', licence: 'MIT-Modern-Variant', use: 'linked', files: ['COPYING'] },
  '45-fonts/50-freetype': FREETYPE,
  '45-lcms2': { id: 'lcms2', name: 'Little CMS', licence: 'MIT', use: 'linked', files: ['LICENSE'] },
  '45-libffi': { id: 'libffi', name: 'libffi (in GLib)', licence: 'MIT', use: 'linked', files: ['LICENSE'] },
  '45-libsamplerate': { id: 'libsamplerate', name: 'libsamplerate (in Rubber Band)', licence: 'BSD-2-Clause', use: 'linked', files: ['COPYING'] },
  '45-libudfread': { id: 'libudfread', name: 'libudfread (in libbluray)', licence: 'LGPL-2.1-or-later', use: 'linked', files: ['COPYING'] },
  '45-libunibreak': { id: 'libunibreak', name: 'libunibreak (in libass)', licence: 'Zlib', use: 'linked', files: ['LICENCE'] },
  '45-libvorbis': { id: 'libvorbis', name: 'libvorbis', licence: 'BSD-3-Clause', use: 'linked', files: ['COPYING'] },
  '45-opencl': {
    id: 'opencl-headers', name: 'OpenCL-Headers', licence: 'Apache-2.0', use: 'headers', files: ['LICENSE'],
    extra: { 2: { id: 'opencl-icd-loader', name: 'OpenCL ICD Loader', licence: 'Apache-2.0', use: 'linked', files: ['LICENSE'] } }
  },
  '45-pcre2': { id: 'pcre2', name: 'PCRE2 (in GLib)', licence: 'BSD-3-Clause WITH PCRE2-exception', use: 'linked', files: ['LICENCE.md'] },
  '45-pixman': { id: 'pixman', name: 'pixman (in cairo)', licence: 'MIT', use: 'linked', files: ['COPYING'] },
  '45-vmaf': { id: 'libvmaf', name: 'libvmaf', licence: 'BSD-2-Clause-Patent', use: 'linked', files: ['LICENSE'] },
  '45-xxhash': { id: 'xxhash', name: 'xxHash (in libplacebo)', licence: 'BSD-2-Clause', use: 'linked', files: ['LICENSE'] },
  '45-zstd': { id: 'zstd', name: 'Zstandard (in libcurl)', licence: 'BSD-3-Clause OR GPL-2.0-only', use: 'linked', files: ['LICENSE'] },
  '47-vulkan/40-vulkan-headers': VULKAN_HEADERS,
  '47-vulkan/45-vulkan-loader': { id: 'vulkan-shim-loader', name: 'Vulkan Shim Loader', licence: 'MIT', use: 'linked', files: ['LICENSE'], extra: { 2: VULKAN_HEADERS } },
  '47-vulkan/50-shaderc': {
    id: 'shaderc', name: 'shaderc (in libplacebo)', licence: 'Apache-2.0', use: 'linked', files: ['LICENSE'],
    deps: {
      'third_party/glslang': { id: 'glslang', name: 'glslang (in shaderc)', licence: 'BSD-3-Clause AND BSD-2-Clause AND MIT AND Apache-2.0', use: 'linked', files: ['LICENSE.txt'] },
      'third_party/spirv-tools': { id: 'spirv-tools', name: 'SPIRV-Tools (in shaderc)', licence: 'Apache-2.0', use: 'linked', files: ['LICENSE'] },
      'third_party/spirv-headers': { id: 'spirv-headers-shaderc', name: 'SPIRV-Headers (in shaderc)', licence: 'MIT', use: 'headers', files: ['LICENSE'] }
    },
    // only shaderc's tests use these (SHADERC_SKIP_TESTS)
    ignore: ['third_party/abseil_cpp', 'third_party/effcee', 'third_party/googletest', 'third_party/re2']
  },
  '47-vulkan/55-spirv-cross': { id: 'spirv-cross', name: 'SPIRV-Cross (in libplacebo)', licence: 'Apache-2.0 AND MIT AND LicenseRef-KhronosFreeUse', use: 'linked', files: ['LICENSE', 'LICENSES/MIT.txt', 'LICENSES/LicenseRef-KhronosFreeUse.txt'] },
  '47-vulkan/60-spirv-headers': { id: 'spirv-headers', name: 'SPIRV-Headers', licence: 'MIT', use: 'headers', files: ['LICENSE'] },
  '50-amf': { id: 'amf', name: 'AMD AMF', licence: 'MIT', use: 'headers', files: ['LICENSE.txt'] },
  '50-aom': { id: 'libaom', name: 'libaom', licence: 'BSD-2-Clause', use: 'linked', files: ['LICENSE', 'PATENTS'] },
  '50-avisynth': {
    id: 'avisynth', name: 'AviSynth+ (C interface header)', licence: 'GPL-2.0-or-later WITH LicenseRef-AviSynth-C-exception', use: 'headers',
    files: [{ path: 'avs_core/include/avisynth_c.h', comment: true, as: 'avisynth_c.h-licence.txt' }]
  },
  '50-chromaprint': { id: 'chromaprint', name: 'Chromaprint', licence: 'MIT AND LGPL-2.1-or-later', use: 'linked', files: ['LICENSE.md', 'src/3rdparty/kissfft/COPYING', 'src/3rdparty/kissfft/LICENSES/BSD-3-Clause'] },
  '50-dav1d': { id: 'dav1d', name: 'dav1d', licence: 'BSD-2-Clause', use: 'linked', files: ['COPYING'] },
  '50-davs2': { id: 'davs2', name: 'davs2', licence: 'GPL-2.0-or-later', use: 'linked', files: ['COPYING'] },
  '50-dvd/30-libdvdcss': { id: 'libdvdcss', name: 'libdvdcss (in libdvdread)', licence: 'GPL-2.0-or-later', use: 'linked', files: ['COPYING'] },
  '50-dvd/40-libdvdread': { id: 'libdvdread', name: 'libdvdread', licence: 'GPL-2.0-or-later', use: 'linked', files: ['COPYING'] },
  '50-dvd/50-libdvdnav': { id: 'libdvdnav', name: 'libdvdnav', licence: 'GPL-2.0-or-later', use: 'linked', files: ['COPYING'] },
  '50-ffnvcodec': {
    id: 'nv-codec-headers', name: 'nv-codec-headers', licence: 'MIT', use: 'headers',
    files: [
      { path: 'include/ffnvcodec/dynlink_loader.h', comment: true, as: 'dynlink-headers-licence.txt' },
      { path: 'include/ffnvcodec/nvEncodeAPI.h', comment: true, as: 'nvEncodeAPI.h-licence.txt' }
    ],
    // the sdk/13.0 and sdk/11.1 copies are for FFmpeg 8.1 and older
    extra: { 2: false, 3: false }
  },
  '50-frei0r': { id: 'frei0r', name: 'frei0r (header)', licence: 'GPL-2.0-or-later', use: 'headers', files: ['COPYING'] },
  '50-gme': { id: 'game-music-emu', name: 'Game_Music_Emu', licence: 'LGPL-2.1-or-later', use: 'linked', files: ['license.txt', 'license.gpl2.txt'] },
  '50-kvazaar': { id: 'kvazaar', name: 'Kvazaar', licence: 'BSD-3-Clause', use: 'linked', files: ['LICENSE'] },
  '50-lcevcdec': { id: 'lcevcdec', name: 'LCEVCdec', licence: 'BSD-3-Clause-Clear', use: 'linked', files: ['LICENSE.md', 'COPYING'] },
  '50-libaribb24': { id: 'aribb24', name: 'aribb24', licence: 'LGPL-3.0-or-later', use: 'linked', files: ['COPYING'] },
  '50-libaribcaption': { id: 'libaribcaption', name: 'libaribcaption', licence: 'MIT', use: 'linked', files: ['LICENSE'] },
  '50-libass': { id: 'libass', name: 'libass', licence: 'ISC', use: 'linked', files: ['COPYING'] },
  '50-libbluray': { id: 'libbluray', name: 'libbluray', licence: 'LGPL-2.1-or-later', use: 'linked', files: ['COPYING'] },
  '50-libcurl/40-libpsl': {
    id: 'libpsl', name: 'libpsl (in libcurl)', licence: 'MIT', use: 'linked', files: ['LICENSE'],
    extra: { 2: { id: 'publicsuffix-list', name: 'Public Suffix List (data in libpsl)', licence: 'MPL-2.0', use: 'linked', files: ['LICENSE'] } }
  },
  '50-libcurl/40-nghttp2': { id: 'nghttp2', name: 'nghttp2 (in libcurl)', licence: 'MIT', use: 'linked', files: ['COPYING'] },
  '50-libcurl/40-nghttp3': {
    id: 'nghttp3', name: 'nghttp3 (in libcurl)', licence: 'MIT', use: 'linked', files: ['COPYING'],
    submodules: { 'lib/sfparse': { id: 'sfparse', name: 'sfparse (in nghttp3)', licence: 'MIT', use: 'linked', files: ['COPYING'], ignore: ['munit'] } }
  },
  '50-libcurl/40-ngtcp2': { id: 'ngtcp2', name: 'ngtcp2 (in libcurl)', licence: 'MIT', use: 'linked', files: ['COPYING'] },
  '50-libcurl/50-libcurl': { id: 'curl', name: 'libcurl', licence: 'curl AND ISC AND BSD-4-Clause-UC', use: 'linked', files: ['COPYING', 'LICENSES/ISC.txt', 'LICENSES/BSD-4-Clause-UC.txt'] },
  '50-libjxl/50-libjxl': {
    id: 'libjxl', name: 'libjxl', licence: 'BSD-3-Clause', use: 'linked', files: ['LICENSE', 'PATENTS'],
    submodules: { 'third_party/highway': { id: 'highway', name: 'Highway (in libjxl)', licence: 'Apache-2.0 OR BSD-3-Clause', use: 'linked', files: ['LICENSE', 'LICENSE-BSD3'] } }
  },
  '50-libmp3lame': { id: 'lame', name: 'LAME', licence: 'LGPL-2.0-or-later', use: 'linked', files: ['COPYING', 'LICENSE'], svn: { root: 'https://svn.code.sf.net/p/lame/svn', path: 'trunk/lame' } },
  '50-libopus': { id: 'opus', name: 'Opus', licence: 'BSD-3-Clause', use: 'linked', files: ['COPYING'] },
  '50-libplacebo': {
    id: 'libplacebo', name: 'libplacebo', licence: 'LGPL-2.1-or-later', use: 'linked', files: ['LICENSE'],
    submodules: {
      '3rdparty/fast_float': { id: 'fast-float', name: 'fast_float (in libplacebo)', licence: 'Apache-2.0 OR BSL-1.0 OR MIT', use: 'headers', files: ['LICENSE-MIT', 'LICENSE-APACHE', 'LICENSE-BOOST'] },
      '3rdparty/glad': { id: 'glad', name: 'glad (OpenGL loader generated for libplacebo)', licence: 'MIT AND Apache-2.0', use: 'linked', files: ['LICENSE'] },
      '3rdparty/Vulkan-Headers': { id: 'vulkan-headers-libplacebo', name: 'Vulkan-Headers (in libplacebo)', licence: 'Apache-2.0 AND MIT', use: 'headers', files: ['LICENSE.md', 'LICENSES/Apache-2.0.txt', 'LICENSES/MIT.txt'] }
    },
    // Python modules that generate code at build time, and the demos
    ignore: ['3rdparty/jinja', '3rdparty/markupsafe', 'demos/3rdparty/nuklear']
  },
  '50-librist/40-mbedtls': {
    id: 'mbedtls', name: 'Mbed TLS (in librist)', licence: 'Apache-2.0 OR GPL-2.0-or-later', use: 'linked', files: ['LICENSE'],
    submodules: {
      // ML-DSA is off in the default configuration; the framework holds build scripts and test data
      'tf-psa-crypto': { id: 'tf-psa-crypto', name: 'TF-PSA-Crypto (in Mbed TLS)', licence: 'Apache-2.0 OR GPL-2.0-or-later', use: 'linked', files: ['LICENSE'], ignore: ['framework', 'drivers/pqcp/mldsa-native'] }
    },
    ignore: ['framework']
  },
  '50-librist/50-librist': { id: 'librist', name: 'librist', licence: 'BSD-2-Clause', use: 'linked', files: ['COPYING'] },
  '50-librsvg/10-glib': {
    id: 'glib', name: 'GLib (in librsvg)', licence: 'LGPL-2.1-or-later', use: 'linked', files: ['LICENSES/LGPL-2.1-or-later.txt'],
    submodules: { 'subprojects/gvdb': { id: 'gvdb', name: 'GVDB (in GLib)', licence: 'LGPL-2.1-or-later', use: 'linked', files: ['LICENSES/LGPL-2.1-or-later.txt'] } },
    wraps: { 'proxy-libintl': { id: 'proxy-libintl', name: 'proxy-libintl (in GLib)', licence: 'LGPL-2.1-or-later', use: 'linked', files: ['COPYING'] } }
  },
  '50-librsvg/20-cairo': { id: 'cairo', name: 'cairo (in librsvg)', licence: 'LGPL-2.1-only OR MPL-1.1', use: 'linked', files: ['COPYING', 'COPYING-LGPL-2.1', 'COPYING-MPL-1.1'] },
  '50-librsvg/30-pango': { id: 'pango', name: 'Pango (in librsvg)', licence: 'LGPL-2.0-or-later', use: 'linked', files: ['COPYING'] },
  '50-librsvg/99-librsvg': {
    id: 'librsvg', name: 'librsvg', licence: 'LGPL-2.1-or-later', use: 'linked', files: ['COPYING.LIB'],
    // meson (meson/cargo_wrapper.py) runs `cargo cbuild -p librsvg-c --features avif` for -Davif=enabled,
    // with the default features; -Dpixbuf=disabled leaves out the pixbuf feature, and librsvg-c asks
    // librsvg for capi itself
    crates: { manifest: 'librsvg-c/Cargo.toml', features: ['default', 'avif', 'capi'], build: ['-Davif=enabled', '-Dpixbuf=disabled'] }
  },
  '50-libssh': { id: 'libssh', name: 'libssh', licence: 'LGPL-2.1-or-later AND BSD-2-Clause', use: 'linked', files: ['COPYING', 'BSD'] },
  '50-libtheora': { id: 'libtheora', name: 'libtheora', licence: 'BSD-3-Clause', use: 'linked', files: ['COPYING', 'LICENSE'] },
  '50-libvpx': { id: 'libvpx', name: 'libvpx', licence: 'BSD-3-Clause', use: 'linked', files: ['LICENSE', 'PATENTS'] },
  '50-libwebp': { id: 'libwebp', name: 'libwebp', licence: 'BSD-3-Clause', use: 'linked', files: ['COPYING', 'PATENTS'] },
  '50-libzmq': { id: 'libzmq', name: 'ZeroMQ (libzmq)', licence: 'MPL-2.0', use: 'linked', files: ['LICENSE'] },
  '50-lilv/96-lv2': { id: 'lv2', name: 'LV2', licence: 'ISC', use: 'headers', files: ['COPYING'] },
  '50-lilv/96-serd': { id: 'serd', name: 'Serd (in Lilv)', licence: 'ISC', use: 'linked', files: ['COPYING'] },
  '50-lilv/96-zix': { id: 'zix', name: 'Zix (in Lilv)', licence: 'ISC', use: 'linked', files: ['COPYING'] },
  '50-lilv/97-sord': { id: 'sord', name: 'Sord (in Lilv)', licence: 'ISC', use: 'linked', files: ['COPYING'] },
  '50-lilv/98-sratom': { id: 'sratom', name: 'Sratom (in Lilv)', licence: 'ISC', use: 'linked', files: ['COPYING'] },
  '50-lilv/99-lilv': { id: 'lilv', name: 'Lilv', licence: 'ISC', use: 'linked', files: ['COPYING'] },
  '50-onevpl': { id: 'libvpl', name: 'Intel VPL dispatcher (libvpl)', licence: 'MIT', use: 'linked', files: ['LICENSE'] },
  '50-openal': { id: 'openal-soft', name: 'OpenAL Soft', licence: 'LGPL-2.0-or-later', use: 'linked', files: ['COPYING', 'LICENSE-pffft', 'LICENSE.BSD-3-Clause.txt', 'LICENSE.Apache-2.0.txt'] },
  '50-openapv': { id: 'openapv', name: 'OpenAPV', licence: 'BSD-3-Clause', use: 'linked', files: ['LICENSE'] },
  '50-opencore-amr': { id: 'opencore-amr', name: 'opencore-amr', licence: 'Apache-2.0', use: 'linked', files: ['LICENSE'] },
  '50-openh264': { id: 'openh264', name: 'OpenH264', licence: 'BSD-2-Clause', use: 'linked', files: ['LICENSE'] },
  '50-openjpeg': { id: 'openjpeg', name: 'OpenJPEG', licence: 'BSD-2-Clause', use: 'linked', files: ['LICENSE'] },
  '50-openmpt': { id: 'libopenmpt', name: 'libopenmpt', licence: 'BSD-3-Clause', use: 'linked', files: ['LICENSE'] },
  '50-rav1e': {
    id: 'rav1e', name: 'rav1e', licence: 'BSD-2-Clause', use: 'linked', files: ['LICENSE', 'PATENTS'],
    // `cargo cinstall` builds the C API (src/capi.rs, which needs the capi feature's scan_fmt) with the default features
    crates: { manifest: 'Cargo.toml', features: ['default', 'capi'], build: ['cargo cinstall -v "${myconf[@]}"'] }
  },
  '50-rubberband': { id: 'rubberband', name: 'Rubber Band Library', licence: 'GPL-2.0-or-later', use: 'linked', files: ['COPYING'] },
  '50-sdl': { id: 'sdl2', name: 'SDL 2', licence: 'Zlib', use: 'linked', files: ['LICENSE.txt'] },
  '50-snappy': { id: 'snappy', name: 'Snappy', licence: 'BSD-3-Clause', use: 'linked', files: ['COPYING'] },
  '50-soxr': { id: 'soxr', name: 'SoX Resampler (libsoxr)', licence: 'LGPL-2.1-or-later', use: 'linked', files: ['LICENCE', 'COPYING.LGPL'] },
  '50-srt': { id: 'srt', name: 'SRT', licence: 'MPL-2.0', use: 'linked', files: ['LICENSE'] },
  '50-svtav1': { id: 'svt-av1', name: 'SVT-AV1', licence: 'BSD-3-Clause-Clear AND BSD-2-Clause', use: 'linked', files: ['LICENSE.md', 'LICENSE-BSD2.md', 'PATENTS.md'] },
  '50-twolame': { id: 'twolame', name: 'TwoLAME', licence: 'LGPL-2.1-or-later', use: 'linked', files: ['COPYING'] },
  '50-uavs3d': { id: 'uavs3d', name: 'uavs3d', licence: 'BSD-3-Clause', use: 'linked', files: ['COPYING'] },
  '50-vaapi/50-libva': { id: 'libva', name: 'libva', licence: 'MIT', use: 'linked', files: ['COPYING'] },
  '50-vapoursynth': { id: 'vapoursynth', name: 'VapourSynth (headers)', licence: 'LGPL-2.1-or-later', use: 'headers', files: ['COPYING.LESSER'] },
  '50-vidstab': { id: 'vidstab', name: 'vid.stab', licence: 'LGPL-2.1-or-later', use: 'linked', files: ['LICENSE', 'COPYING.LESSER', 'RELICENSE.md'] },
  '50-vvenc': { id: 'vvenc', name: 'VVenC', licence: 'BSD-3-Clause-Clear', use: 'linked', files: ['LICENSE.txt'] },
  '50-x264': { id: 'x264', name: 'x264', licence: 'GPL-2.0-or-later', use: 'linked', files: ['COPYING'] },
  '50-x265': { id: 'x265', name: 'x265', licence: 'GPL-2.0-or-later', use: 'linked', files: ['COPYING'] },
  '50-xavs2': { id: 'xavs2', name: 'xavs2', licence: 'GPL-2.0-or-later', use: 'linked', files: ['COPYING'] },
  // svn.xvid.org lets anyone in as "anonymous" with an empty password (FFmpeg-Builds' xvid script does the same)
  '50-xvid': { id: 'xvid', name: 'Xvid (xvidcore)', licence: 'GPL-2.0-or-later', use: 'linked', files: ['LICENSE'], svn: { root: 'https://svn.xvid.org', path: 'trunk/xvidcore', user: 'anonymous' } },
  '50-zimg': {
    id: 'zimg', name: 'zimg', licence: 'WTFPL', use: 'linked', files: ['COPYING'],
    submodules: { graphengine: { id: 'graphengine', name: 'graphengine (in zimg)', licence: 'WTFPL', use: 'linked', files: ['COPYING'], ignore: ['test/googletest'] } },
    ignore: ['test/extra/googletest']
  },
  '50-zvbi': { id: 'zvbi', name: 'ZVBI', licence: 'LGPL-2.0-or-later AND GPL-2.0-or-later AND GPL-2.0-only AND MIT', use: 'linked', files: ['COPYING.md'] }
}

/** The compiler's runtime libraries in every DLL (libgcc, libstdc++ and libgomp, linked statically). */
const GCC = { id: 'gcc-runtime', name: 'GCC runtime libraries (libgcc, libstdc++, libgomp)', repo: 'https://gcc.gnu.org/git/gcc.git', licence: 'GPL-3.0-or-later WITH GCC-exception-3.1', use: 'linked', files: ['COPYING.RUNTIME', 'COPYING3'], source: false }

/**
 * The Rust standard library inside librsvg's and rav1e's static libraries: rustup's prebuilt one of
 * the Rust release whose commit the DLLs name (/rustc/<commit>/library/...), which Rust's release
 * builds make with the backtrace and panic-unwind features (the DLLs carry the backtrace crates).
 */
const RUST_STD = {
  id: 'rust-std', name: 'Rust standard library (in librsvg and rav1e)', repo: 'https://github.com/rust-lang/rust', licence: 'MIT OR Apache-2.0', use: 'linked', files: ['COPYRIGHT', 'LICENSE-APACHE', 'LICENSE-MIT'],
  crates: { manifest: 'library/std/Cargo.toml', features: ['backtrace', 'panic-unwind'] }
}

/** The Rust release commits the FFmpeg DLLs name in their paths: rustc's own (/rustc/<commit>/library\...). */
export function rustCommits(dir = binDir) {
  const commits = new Set()
  for (const f of readdirSync(dir).filter((n) => /\.dll$/i.test(n))) {
    for (const m of readFileSync(join(dir, f)).toString('latin1').matchAll(/\/rustc\/([0-9a-f]{40})[/\\]library[/\\]/g)) commits.add(m[1])
  }
  return [...commits].sort()
}

/**
 * A licence that asks for the source: every way of meeting the SPDX expression takes a GPL, LGPL or
 * MPL licence (A OR B: both do; A AND B: either does; parentheses group, WITH keeps the licence).
 */
export function copyleft(licence) {
  const tokens = String(licence).match(/[()]|[^\s()]+/g) ?? []
  let i = 0
  const op = (name) => (tokens[i] ?? '').toUpperCase() === name
  const term = () => {
    if (tokens[i] === '(') {
      i++
      const inner = any()
      if (tokens[i++] !== ')') throw new Error(`cannot read the licence ${licence}`)
      return inner
    }
    const asks = /\b(?:A|L)?GPL-\d|\bMPL-\d/.test(tokens[i++] ?? '')
    if (op('WITH')) i += 2
    return asks
  }
  const all = () => {
    let asks = term()
    while (op('AND')) {
      i++
      asks = term() || asks
    }
    return asks
  }
  const any = () => {
    let asks = all()
    while (op('OR')) {
      i++
      asks = all() && asks
    }
    return asks
  }
  const asks = any()
  if (i < tokens.length) throw new Error(`cannot read the licence ${licence}`)
  return asks
}

/* ---------------------------------------------------------------------------------- */
/* FFmpeg-Builds' scripts.d                                                            */
/* ---------------------------------------------------------------------------------- */

/** The build the lock pins: yt-dlp/FFmpeg-Builds (BtbN's scripts) for this target and variant, FFmpeg master. */
export const BUILD = { target: 'win64', variant: 'gpl-shared', addins: '', ffver: 99999999 }

/** The body of a bash function `name() { ... }` in a stage script (null when the script has none). */
function bashBody(text, name) {
  const m = new RegExp(`^${name}\\(\\)\\s*\\{[ \\t]*\\n([\\s\\S]*?)^\\}`, 'm').exec(text)
  return m ? m[1] : null
}

const globRe = (glob) => new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`)

/**
 * Runs the few bash forms FFmpeg-Builds uses in ffbuild_enabled, ffbuild_depends and
 * ffbuild_configure: `[[ $VAR == glob ]]` (also `!=` and `&&` inside), `(( $(ffbuild_ffver) OP N ))`,
 * `( source scripts.d/x.sh && ffbuild_enabled )`, `echo ...`, `return N`, `true`, joined by && and ||.
 * Anything else throws: the caller must not guess what a stage does.
 */
export function runBash(body, { build = BUILD, where = 'script', enabledOf } = {}) {
  const vars = { TARGET: build.target, VARIANT: build.variant, ADDINS_STR: build.addins }
  const out = []
  const test = (expr) =>
    expr.split(/\s+&&\s+/).every((p) => {
      const m = /^\$(\w+)\s+(==|!=)\s+(\S+)$/.exec(p.trim())
      if (!m || !(m[1] in vars)) throw new Error(`${where}: cannot read [[ ${expr} ]]`)
      const hit = globRe(m[3]).test(vars[m[1]])
      return m[2] === '==' ? hit : !hit
    })
  const arith = (expr) => {
    const m = /^\$\(ffbuild_ffver\)\s*(>=|<=|==|!=|>|<)\s*(\d+)$/.exec(expr.trim())
    if (!m) throw new Error(`${where}: cannot read (( ${expr} ))`)
    const [a, b] = [build.ffver, Number(m[2])]
    return { '>=': a >= b, '<=': a <= b, '==': a === b, '!=': a !== b, '>': a > b, '<': a < b }[m[1]]
  }
  // One command: its exit status, or { ret } for `return N`.
  const run = (cmd) => {
    let m
    if ((m = /^\[\[\s+(.+?)\s+\]\]$/.exec(cmd))) return test(m[1]) ? 0 : 1
    if ((m = /^\(\(\s*(.+?)\s*\)\)$/.exec(cmd))) return arith(m[1]) ? 0 : 1
    if ((m = /^return\s+(-?\d+)$/.exec(cmd))) return { ret: Number(m[1]) }
    if ((m = /^echo\s+(.+)$/.exec(cmd))) {
      if (/[$`"'\\]/.test(m[1])) throw new Error(`${where}: cannot read echo ${m[1]}`)
      out.push(...m[1].split(/\s+/))
      return 0
    }
    if (cmd === 'true') return 0
    if ((m = /^\(\s*source\s+(scripts\.d\/\S+\.sh)\s+&&\s+ffbuild_enabled\s*\)$/.exec(cmd)) && enabledOf) return enabledOf(m[1]) ? 0 : 1
    throw new Error(`${where}: cannot read \`${cmd}\``)
  }
  let status = 0
  for (const raw of body.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    // Split on && and || outside [[ ]], (( )) and ( ).
    const cmds = []
    const ops = []
    let depth = 0
    let cur = ''
    for (let i = 0; i < line.length; i++) {
      const two = line.slice(i, i + 2)
      if (two === '[[' || two === '((' || two === ']]' || two === '))') {
        depth += two[0] === '[' || two[0] === '(' ? 1 : -1
        cur += two
        i++
      } else if (line[i] === '(' || line[i] === ')') {
        depth += line[i] === '(' ? 1 : -1
        cur += line[i]
      } else if (depth === 0 && (two === '&&' || two === '||')) {
        cmds.push(cur.trim())
        ops.push(two)
        cur = ''
        i++
      } else cur += line[i]
    }
    cmds.push(cur.trim())
    let st = run(cmds[0])
    if (typeof st === 'object') return { status: st.ret, out }
    for (let k = 0; k < ops.length; k++) {
      if ((ops[k] === '&&') !== (st === 0)) continue
      st = run(cmds[k + 1])
      if (typeof st === 'object') return { status: st.ret, out }
    }
    status = st
  }
  return { status, out }
}

/** One stage script: its SCRIPT_* variables, whether it runs for this build, its dependencies, configure flags and download step. */
export function readStage(dir, rel, build = BUILD, cache = new Map()) {
  if (cache.has(rel)) return cache.get(rel)
  const text = readFileSync(join(dir, ...rel.split('/')), 'utf8').replace(/\r\n/g, '\n')
  const vars = {}
  for (const m of text.matchAll(/^SCRIPT_([A-Z0-9_]+)="([^"$`]*)"$/gm)) vars[m[1]] = m[2]
  const enabledOf = (other) => readStage(dir, other, build, cache).enabled
  const fn = (name) => bashBody(text, name)
  const where = (name) => `${rel} ${name}`
  const enabledBody = fn('ffbuild_enabled')
  const enabled = enabledBody === null ? true : runBash(enabledBody, { build, where: where('ffbuild_enabled'), enabledOf }).status === 0
  const dependsBody = fn('ffbuild_depends')
  const depends = dependsBody === null ? ['base'] : runBash(dependsBody, { build, where: where('ffbuild_depends') }).out
  const configureBody = fn('ffbuild_configure')
  const configure = configureBody === null ? [] : runBash(configureBody, { build, where: where('ffbuild_configure') }).out
  const stage = { rel, name: rel.replace(/^scripts\.d\//, '').replace(/\.sh$/, ''), vars, enabled, depends, configure, download: fn('ffbuild_dockerdl'), build: fn('ffbuild_dockerbuild'), skip: vars.SKIP === '1' }
  cache.set(rel, stage)
  return stage
}

/** scripts.d/??-<name>.sh, or every script of the folder scripts.d/??-<name>/. */
function resolveStage(dir, name) {
  const entries = readdirSync(join(dir, 'scripts.d'))
  const folder = entries.find((e) => /^\d\d-/.test(e) && e.slice(3) === name && statSync(join(dir, 'scripts.d', e)).isDirectory())
  if (folder) return readdirSync(join(dir, 'scripts.d', folder)).filter((f) => f.endsWith('.sh')).sort().map((f) => `scripts.d/${folder}/${f}`)
  const file = entries.find((e) => /^\d\d-/.test(e) && e.slice(3) === `${name}.sh`)
  if (!file) throw new Error(`FFmpeg-Builds: no stage "${name}" in scripts.d`)
  return [`scripts.d/${file}`]
}

/** Every stage the build runs, as generate.sh walks them: from zz-final through ffbuild_depends, only enabled stages. */
export function buildStages(dir, build = BUILD) {
  if (!existsSync(join(dir, 'scripts.d', 'zz-final.sh'))) throw new Error(`${dir} is not an FFmpeg-Builds tree`)
  const cache = new Map()
  const seen = new Set()
  const order = []
  const visit = (rel) => {
    if (seen.has(rel)) return
    seen.add(rel)
    const stage = readStage(dir, rel, build, cache)
    if (!stage.enabled) return
    for (const dep of stage.depends) for (const r of resolveStage(dir, dep)) visit(r)
    order.push(stage)
  }
  visit('scripts.d/zz-final.sh')
  return order
}

/**
 * What a stage's download step (ffbuild_dockerdl) adds to its clone: submodules ({ paths, recursive },
 * paths [] = all), shaderc's DEPS, meson wraps, cargo crates. A command it does not know throws, so a
 * new way of pulling in code is looked at before the lock is written.
 */
export function downloadSteps(stage) {
  const steps = { submodules: null, deps: false, wraps: [], crates: false }
  if (!stage.download) return steps
  for (const raw of stage.download.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#') || /^(default_dl\b|return 0$|true$)/.test(line)) continue
    const m = /^echo\s+(["'])(.*)\1$/.exec(line)
    if (!m) throw new Error(`${stage.rel} ffbuild_dockerdl: cannot read \`${line}\``)
    for (const part of m[2].split(/\s+&&\s+/)) {
      const cmd = part.replace(/\\"/g, '"').trim()
      let s
      if ((s = /^git submodule update --init\b(.*)$/.exec(cmd))) {
        const args = s[1].trim().split(/\s+/).filter(Boolean)
        steps.submodules = { recursive: args.includes('--recursive'), paths: args.filter((a) => !a.startsWith('-') && !/^\d+$/.test(a)) }
      } else if (/^\.\/utils\/git-sync-deps\b/.test(cmd)) steps.deps = true
      else if ((s = /^meson subprojects download\s+(.+)$/.exec(cmd))) steps.wraps.push(...s[1].split(/\s+/))
      else if (/\bcargo vendor\b/.test(cmd)) steps.crates = true
      else if (
        !/^(git-mini-clone |retry-tool |git clone |git -C \S+ checkout |git checkout |cd |mkdir |git fetch --unshallow|\.\/autogen\.sh$|autoreconf\b|rm -rf |svn )/.test(cmd)
      ) {
        throw new Error(`${stage.rel} ffbuild_dockerdl: unknown download step \`${cmd}\``)
      }
    }
  }
  return steps
}

/* ---------------------------------------------------------------------------------- */
/* network, git and archives                                                           */
/* ---------------------------------------------------------------------------------- */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function retry(fn, attempts = 3) {
  let last
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn()
    } catch (err) {
      last = err
      if (err?.notFound || i === attempts) break
      await sleep(1500 * i)
    }
  }
  throw last
}

/** GET with retries; a 404 throws at once (err.notFound). */
export function httpGet(url, { auth } = {}) {
  return retry(async () => {
    const headers = { 'User-Agent': UA }
    if (auth) headers.Authorization = `Basic ${Buffer.from(auth).toString('base64')}`
    const res = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(180_000) })
    if (res.status === 404) throw Object.assign(new Error(`not found: ${url}`), { notFound: true })
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
    return Buffer.from(await res.arrayBuffer())
  })
}

/** Runs async jobs with at most `n` at a time; resolves to their results in order. */
export async function pool(items, n, fn) {
  const results = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker))
  return results
}

const GITLAB = new Set(['code.videolan.org', 'gitlab.freedesktop.org', 'gitlab.com', 'gitlab.gnome.org'])
const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/')

/** The address of one file of a repository at a commit, where the host serves single files; null when it does not. */
export function rawFileUrl(repo, commit, path) {
  const u = new URL(repo)
  const p = u.pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/, '')
  if (u.host === 'github.com') return { url: `https://raw.githubusercontent.com/${p}/${commit}/${encodePath(path)}` }
  if (GITLAB.has(u.host)) return { url: `https://${u.host}/${p}/-/raw/${commit}/${encodePath(path)}` }
  if (u.host.endsWith('.googlesource.com')) return { url: `https://${u.host}/${p}/+/${commit}/${encodePath(path)}?format=TEXT`, base64: true }
  if (u.host === 'git.code.sf.net') return { url: `https://sourceforge.net/${p}/ci/${commit}/tree/${encodePath(path)}?format=raw` }
  if (u.host === 'gcc.gnu.org') return { url: `https://gcc.gnu.org/git/?p=${p.split('/').pop()}.git;a=blob_plain;f=${encodePath(path)};hb=${commit}` }
  return null
}

const execFileP = promisify(execFile)
const GIT_CONFIG = ['-c', 'core.autocrlf=false', '-c', 'core.eol=lf', '-c', 'advice.detachedHead=false']

async function git(cwd, args, { buffer = false } = {}) {
  const { stdout } = await execFileP('git', [...GIT_CONFIG, ...args], {
    cwd,
    encoding: buffer ? 'buffer' : 'utf8',
    maxBuffer: 512 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
  })
  return stdout
}

const tempDir = () => {
  const d = join(cacheDir, '.work', randomBytes(6).toString('hex'))
  mkdirSync(d, { recursive: true })
  return d
}

/** Fetches `ref` (a commit or a tag) of `repo` into the bare repository `dir`, depth 1; resolves to its commit. */
async function gitFetch(dir, repo, ref, { blobs = true } = {}) {
  if (!existsSync(join(dir, 'HEAD'))) {
    mkdirSync(dir, { recursive: true })
    await git(dir, ['init', '-q', '--bare'])
  }
  const want = /^[0-9a-f]{40}$/.test(ref) ? ref : `refs/tags/${ref}`
  await retry(() => git(dir, ['fetch', '-q', '--depth=1', '--no-tags', ...(blobs ? [] : ['--filter=blob:none']), repo, want]))
  return (await git(dir, ['rev-parse', 'FETCH_HEAD^{commit}'])).trim()
}

/** The commit a tag of `repo` names (git ls-remote; no clone). */
async function tagCommit(repo, tag) {
  mkdirSync(cacheDir, { recursive: true })
  const out = await retry(() => git(cacheDir, ['ls-remote', repo, `refs/tags/${tag}`, `refs/tags/${tag}^{}`]))
  const lines = out.trim().split('\n').filter(Boolean).map((l) => l.split('\t'))
  const peeled = lines.find((l) => l[1].endsWith('^{}')) ?? lines[0]
  if (!peeled) throw new Error(`${repo} has no tag ${tag}`)
  return peeled[0]
}

const partials = new Map()
/** A bare, blob-less clone of `repo` at `commit` for reading single files (fetched once per run). */
function partialClone(repo, commit) {
  const key = `${repo}@${commit}`
  if (!partials.has(key)) {
    const dir = tempDir()
    partials.set(key, gitFetch(dir, repo, commit, { blobs: false }).then(() => dir))
  }
  return partials.get(key)
}

/** Removes the clones partialClone made (fetchComponentFile uses them where a host serves no single files). */
export async function dropClones() {
  const dirs = await Promise.allSettled([...partials.values()])
  partials.clear()
  for (const d of dirs) if (d.status === 'fulfilled') rmSync(d.value, { recursive: true, force: true })
}

/** The licence comment at the top of a source file: the first block comment, or the leading // lines. */
export function leadingComment(text) {
  const t = text.replace(/\r\n/g, '\n').replace(/^\uFEFF/, '')
  const block = /^\s*(\/\*[\s\S]*?\*\/)/.exec(t)
  if (block) return block[1] + '\n'
  const lines = []
  for (const l of t.split('\n')) {
    if (/^\s*\/\//.test(l) || (lines.length && !l.trim())) lines.push(l)
    else break
  }
  const out = lines.join('\n').trimEnd()
  if (!out) throw new Error('no licence comment at the top of the file')
  return out + '\n'
}

/** A licence file entry as { path, comment, as }. */
export const fileSpec = (f) => (typeof f === 'string' ? { path: f } : f)

/** Where a licence file goes under licenses\<group>\components\<id>\: a name Notepad opens. */
export function shippedName(f) {
  const s = fileSpec(f)
  const name = s.as ?? s.path
  return /\.(txt|md|rst|html?)$/i.test(name) ? name : `${name}.txt`
}

/** One licence file of a component, from its repository at the pinned commit or revision. */
export async function fetchComponentFile(c, f) {
  const s = fileSpec(f)
  let data = null
  if (c.svn) data = await httpGet(`${c.svn}/!svn/bc/${c.rev}/${c.path}/${encodePath(s.path)}`, { auth: c.svnUser ? `${c.svnUser}:` : undefined })
  else {
    const raw = rawFileUrl(c.repo, c.commit, s.path)
    if (raw) {
      try {
        data = await httpGet(raw.url)
        if (raw.base64) data = Buffer.from(data.toString('ascii'), 'base64')
      } catch (err) {
        if (err.notFound) throw Object.assign(new Error(`${c.name}: ${s.path} is not in ${c.repo} at ${c.commit}`), { missing: true })
      }
    }
    // no file view on this host, or it is down: read the file through git
    if (!data) data = await git(await partialClone(c.repo, c.commit), ['show', `${c.commit}:${s.path}`], { buffer: true })
  }
  if (s.comment) data = Buffer.from(leadingComment(data.toString('utf8')))
  if (!data.length) throw new Error(`${c.name}: ${s.path} is empty`)
  return data
}

/** A tar header (ustar): regular file, mode 644, uid/gid 0, time 0. */
function tarHeader(name, size) {
  const h = Buffer.alloc(512)
  let base = name
  let prefix = ''
  if (Buffer.byteLength(name) > 100) {
    let cut = -1
    for (let k = name.indexOf('/'); k !== -1; k = name.indexOf('/', k + 1)) {
      if (Buffer.byteLength(name.slice(0, k)) <= 155 && Buffer.byteLength(name.slice(k + 1)) <= 100) {
        cut = k
        break
      }
    }
    if (cut < 0) throw new Error(`path too long for a tar header: ${name}`)
    prefix = name.slice(0, cut)
    base = name.slice(cut + 1)
  }
  h.write(base, 0)
  h.write('0000644\0', 100)
  h.write('0000000\0', 108)
  h.write('0000000\0', 116)
  h.write(`${size.toString(8).padStart(11, '0')}\0`, 124)
  h.write('00000000000\0', 136)
  h.write('        ', 148)
  h.write('0', 156)
  h.write('ustar\u000000', 257)
  h.write(prefix, 345)
  let sum = 0
  for (const b of h) sum += b
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148)
  return h
}

/** A tar of these files under `prefix/`, sorted by path: the same files always give the same bytes. */
export function tarOf(files, prefix) {
  const parts = []
  for (const f of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    parts.push(tarHeader(`${prefix}/${f.path}`, f.data.length), f.data, Buffer.alloc((512 - (f.data.length % 512)) % 512))
  }
  parts.push(Buffer.alloc(1024))
  return Buffer.concat(parts)
}

const decodeHtml = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")

/** Every file of a Subversion folder at a revision, through mod_dav_svn's listings (/!svn/bc/<rev>/...). */
async function svnFiles(c) {
  const base = `${c.svn}/!svn/bc/${c.rev}/${c.path}`
  const auth = c.svnUser ? `${c.svnUser}:` : undefined
  const paths = []
  const walk = async (rel) => {
    const html = (await httpGet(`${base}/${encodePath(rel)}`, { auth })).toString('utf8')
    for (const m of html.matchAll(/<li><a href="([^"]+)">/g)) {
      if (m[1] === '../') continue
      const name = decodeURIComponent(decodeHtml(m[1]))
      const bare = name.replace(/\/$/, '')
      if (!bare || bare === '.' || bare === '..' || /[/\\]/.test(bare)) throw new Error(`${c.name}: odd name in the listing of ${rel || '/'}: ${name}`)
      if (name.endsWith('/')) await walk(rel + name)
      else paths.push(rel + name)
    }
  }
  await walk('')
  if (!paths.length) throw new Error(`${c.name}: ${base} lists no files`)
  return pool(paths, 8, async (path) => ({ path, data: await httpGet(`${base}/${encodePath(path)}`, { auth }) }))
}

async function digest(file, { gunzip = false } = {}) {
  const hash = createHash('sha256')
  let size = 0
  const sink = new Writable({
    write(chunk, _enc, cb) {
      hash.update(chunk)
      size += chunk.length
      cb()
    }
  })
  await pipeline(createReadStream(file), ...(gunzip ? [createGunzip()] : []), sink)
  return { size, sha256: hash.digest('hex') }
}

const short = (commit) => String(commit).slice(0, 12)

/** The file name of a component's source tar in the zip. */
export const sourceFileName = (c) => `${c.id}-${c.svn ? `r${c.rev}` : short(c.commit)}.tar.gz`

/** Makes the source tar of a component (git archive, or the Subversion files); returns its path, size and SHA-256. */
async function makeSourceTar(c, work) {
  const prefix = sourceFileName(c).replace(/\.tar\.gz$/, '')
  const tar = join(work, `${prefix}.tar`)
  if (c.svn) writeFileSync(tar, tarOf(await svnFiles(c), prefix))
  else {
    const dir = join(work, `${prefix}.git`)
    const commit = await gitFetch(dir, c.repo, c.ref ?? c.commit)
    if (commit !== c.commit) throw new Error(`${c.name}: ${c.ref ?? c.commit} is ${commit} in ${c.repo}, the lock says ${c.commit}`)
    await git(dir, ['archive', '--format=tar', `--prefix=${prefix}/`, '-o', tar, commit])
    rmSync(dir, { recursive: true, force: true })
  }
  return { tar, ...(await digest(tar)) }
}

async function gzipInto(src, dest) {
  mkdirSync(dirname(dest), { recursive: true })
  const tmp = `${dest}.tmp`
  await pipeline(createReadStream(src), createGzip({ level: 9 }), createWriteStream(tmp))
  renameSync(tmp, dest)
}

async function downloadTo(url, dest) {
  mkdirSync(dirname(dest), { recursive: true })
  const tmp = `${dest}.tmp`
  await retry(async () => {
    const res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(30 * 60_000) })
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} for ${url}`)
    await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp))
  })
  return tmp
}

/* ---------------------------------------------------------------------------------- */
/* Rust crates (librsvg, rav1e and the Rust standard library)                          */
/* ---------------------------------------------------------------------------------- */

// librsvg and rav1e are Rust code, and so is the Rust standard library both carry: Cargo builds
// them with crates from crates.io. resolveCrates() works out which crates Cargo compiles for the
// Windows build, from the component's own Cargo.toml and Cargo.lock at the pinned commit and the
// Cargo.toml inside each crate's .crate archive; the lock records each with its version, its
// Cargo.lock checksum (the SHA-256 of the .crate) and its licence. collect-licenses.mjs ships the
// licence files from those archives, and the zip carries the archives of the MPL-2.0 ones.

/**
 * The target FFmpeg-Builds compiles the crates for, as `rustc --print cfg --target
 * x86_64-pc-windows-gnu` (Rust 1.99) prints it: Cargo picks the [target.'cfg(...)'] dependencies
 * of every manifest with exactly these values (debug_assertions included, as Cargo does).
 */
export const RUST_TARGET = {
  triple: 'x86_64-pc-windows-gnu',
  cfg: [
    'debug_assertions', 'panic="unwind"', 'target_abi=""', 'target_arch="x86_64"', 'target_endian="little"', 'target_env="gnu"', 'target_family="windows"',
    'target_feature="cmpxchg16b"', 'target_feature="fxsr"', 'target_feature="sse"', 'target_feature="sse2"', 'target_feature="sse3"',
    ...['128', '16', '32', '64', '8', 'ptr'].flatMap((n) => [`target_has_atomic="${n}"`, `target_has_atomic_primitive_alignment="${n}"`]),
    'target_os="windows"', 'target_pointer_width="64"', 'target_vendor="pc"', 'windows'
  ]
}

/** A TOML document as plain objects: what Cargo.toml and Cargo.lock use (dates stay strings). */
export function parseToml(text) {
  const s = String(text).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  let i = 0
  const fail = (msg) => {
    throw new Error(`TOML line ${s.slice(0, i).split('\n').length}: ${msg}`)
  }
  const blanks = () => {
    while (s[i] === ' ' || s[i] === '\t') i++
  }
  // blanks, comments and line ends (between table entries and inside arrays)
  const space = () => {
    for (;;) {
      blanks()
      if (s[i] === '#') while (i < s.length && s[i] !== '\n') i++
      if (s[i] !== '\n') return
      i++
    }
  }
  const lineEnd = () => {
    blanks()
    if (s[i] === '#') while (i < s.length && s[i] !== '\n') i++
    if (i < s.length && s[i] !== '\n') fail(`unexpected ${JSON.stringify(s[i])}`)
  }
  const ESC = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\x1b', '"': '"', '\\': '\\' }
  const basic = (multi) => {
    i += multi ? 3 : 1
    if (multi && s[i] === '\n') i++
    let out = ''
    for (;;) {
      if (i >= s.length) fail('unterminated string')
      if (multi ? s.startsWith('"""', i) : s[i] === '"') {
        if (!multi) {
          i++
          return out
        }
        let n = 3
        while (s[i + n] === '"' && n < 5) n++
        i += n
        return out + '"'.repeat(n - 3)
      }
      const ch = s[i]
      if (ch === '\n' && !multi) fail('line end in a string')
      if (ch !== '\\') {
        out += ch
        i++
        continue
      }
      const next = s[i + 1]
      if (multi && /[ \t\n]/.test(next) && /^\\[ \t]*\n/.test(s.slice(i, i + 64))) {
        // a backslash at the end of a line drops the line end and the blanks after it
        i++
        while (/[ \t\n]/.test(s[i] ?? '')) i++
        continue
      }
      if (next === 'u' || next === 'U') {
        const hex = s.slice(i + 2, i + (next === 'u' ? 6 : 10))
        if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length !== (next === 'u' ? 4 : 8)) fail('bad \\u escape')
        out += String.fromCodePoint(parseInt(hex, 16))
        i += 2 + hex.length
        continue
      }
      if (!(next in ESC)) fail(`bad escape \\${next}`)
      out += ESC[next]
      i += 2
    }
  }
  const literal = (multi) => {
    i += multi ? 3 : 1
    if (multi && s[i] === '\n') i++
    const end = s.indexOf(multi ? "'''" : "'", i)
    if (end < 0) fail('unterminated string')
    let out = s.slice(i, end)
    if (!multi && out.includes('\n')) fail('line end in a string')
    i = end + (multi ? 3 : 1)
    for (let n = 0; multi && n < 2 && s[i] === "'"; n++, i++) out += "'"
    return out
  }
  const string = () => (s.startsWith('"""', i) ? basic(true) : s[i] === '"' ? basic(false) : s.startsWith("'''", i) ? literal(true) : literal(false))
  const keyPart = () => {
    blanks()
    if (s[i] === '"') return basic(false)
    if (s[i] === "'") return literal(false)
    const m = /^[A-Za-z0-9_-]+/.exec(s.slice(i, i + 256))
    if (!m) fail('a key expected')
    i += m[0].length
    return m[0]
  }
  const key = () => {
    const parts = [keyPart()]
    for (blanks(); s[i] === '.'; blanks()) {
      i++
      parts.push(keyPart())
    }
    return parts
  }
  const put = (table, keys, v) => {
    let t = table
    for (const k of keys.slice(0, -1)) {
      if (t[k] === undefined) t[k] = {}
      if (typeof t[k] !== 'object' || Array.isArray(t[k])) fail(`${keys.join('.')} is not a table`)
      t = t[k]
    }
    if (Object.hasOwn(t, keys.at(-1))) fail(`${keys.join('.')} is set twice`)
    t[keys.at(-1)] = v
  }
  const value = () => {
    blanks()
    if (s[i] === '"' || s[i] === "'") return string()
    if (s[i] === '[') {
      i++
      const list = []
      for (;;) {
        space()
        if (s[i] === ']') break
        list.push(value())
        space()
        if (s[i] === ',') i++
        else if (s[i] !== ']') fail(', or ] expected')
      }
      i++
      return list
    }
    if (s[i] === '{') {
      i++
      const obj = {}
      for (;;) {
        space()
        if (s[i] === '}') break
        const k = key()
        blanks()
        if (s[i] !== '=') fail('= expected')
        i++
        put(obj, k, value())
        space()
        if (s[i] === ',') i++
        else if (s[i] !== '}') fail(', or } expected')
      }
      i++
      return obj
    }
    const raw = /^[^\s,\]}#]+/.exec(s.slice(i, i + 256))?.[0]
    if (!raw) fail('a value expected')
    i += raw.length
    if (raw === 'true' || raw === 'false') return raw === 'true'
    if (/^[+-]?(?:0x[0-9a-fA-F_]+|0o[0-7_]+|0b[01_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)$/.test(raw)) return Number(raw.replace(/_/g, '').replace(/^\+/, ''))
    if (/^[+-]?(?:inf|nan)$/.test(raw)) return raw.endsWith('nan') ? NaN : raw.startsWith('-') ? -Infinity : Infinity
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw) && /^ \d{2}:\d{2}/.test(s.slice(i, i + 6))) {
      const time = /^ [\d:.]+(?:Z|[+-]\d{2}:\d{2})?/i.exec(s.slice(i, i + 64))[0]
      i += time.length
      return raw + time
    }
    if (/^\d{4}-\d{2}-\d{2}|^\d{2}:\d{2}/.test(raw)) return raw
    fail(`cannot read the value ${raw}`)
  }
  const root = {}
  let table = root
  for (space(); i < s.length; space()) {
    if (s[i] === '[') {
      const many = s[i + 1] === '['
      i += many ? 2 : 1
      const keys = key()
      blanks()
      if (!s.startsWith(many ? ']]' : ']', i)) fail('] expected')
      i += many ? 2 : 1
      table = root
      keys.forEach((k, n) => {
        if (many && n === keys.length - 1) {
          if (table[k] === undefined) table[k] = []
          if (!Array.isArray(table[k])) fail(`${keys.join('.')} is not an array of tables`)
          table[k].push({})
          table = table[k].at(-1)
          return
        }
        if (table[k] === undefined) table[k] = {}
        const next = Array.isArray(table[k]) ? table[k].at(-1) : table[k]
        if (typeof next !== 'object' || next === null) fail(`${keys.join('.')} is not a table`)
        table = next
      })
    } else {
      const keys = key()
      blanks()
      if (s[i] !== '=') fail('= expected')
      i++
      put(table, keys, value())
    }
    lineEnd()
  }
  return root
}

/** Cargo.lock (format 3 or 4): its packages, each with `deps`, the packages it depends on. */
export function parseCargoLock(text) {
  const doc = parseToml(text)
  if (!(doc.version >= 3)) throw new Error('Cargo.lock: format 3 or newer expected')
  const packages = (doc.package ?? []).map((p) => ({ name: p.name, version: p.version, source: p.source ?? null, checksum: p.checksum ?? null, dependencies: p.dependencies ?? [] }))
  for (const p of packages) {
    // "name", "name version" or "name version (source)": as much as tells the package apart
    p.deps = p.dependencies.map((d) => {
      const m = /^(\S+)(?: (\S+))?(?: \((.+)\))?$/.exec(d)
      const hits = packages.filter((q) => m && q.name === m[1] && (!m[2] || q.version === m[2]) && (!m[3] || q.source === m[3]))
      if (hits.length !== 1) throw new Error(`Cargo.lock: ${p.name} ${p.version} depends on "${d}", which names ${hits.length} packages`)
      return hits[0]
    })
  }
  return packages
}

const versionParts = (v) => {
  const m = /^(\d+|[*xX])(?:\.(\d+|[*xX]))?(?:\.(\d+|[*xX]))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(v).trim())
  const n = (x) => (x === undefined || /^[*xX]$/.test(x) ? null : Number(x))
  return m ? [n(m[1]), n(m[2]), n(m[3]), m[4] ?? ''] : null
}
const comparePre = (a, b) => {
  if (a === b) return 0
  if (!a || !b) return a ? -1 : 1
  const pa = a.split('.')
  const pb = b.split('.')
  for (let k = 0; k < Math.max(pa.length, pb.length); k++) {
    if (pa[k] === undefined || pb[k] === undefined) return pa[k] === undefined ? -1 : 1
    const na = /^\d+$/.test(pa[k])
    const nb = /^\d+$/.test(pb[k])
    if (na && nb && Number(pa[k]) !== Number(pb[k])) return Number(pa[k]) < Number(pb[k]) ? -1 : 1
    if (na !== nb) return na ? -1 : 1
    if (pa[k] !== pb[k]) return pa[k] < pb[k] ? -1 : 1
  }
  return 0
}
const compareVersions = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || comparePre(a[3], b[3])

/** Whether a version meets a Cargo version requirement ("0.3", "^1.2", "~0.4.1", "=2.0.0", ">=1, <3", "1.*", "*"). */
export function semverMatches(req, version) {
  const v = versionParts(version)
  if (!v || v.slice(0, 3).includes(null)) return false
  return String(req)
    .split(',')
    .every((part) => {
      const m = /^\s*(\^|~|=|>=|<=|>|<)?\s*(\S+)\s*$/.exec(part)
      const r = m && versionParts(m[2])
      if (!r) return false
      if (r[0] === null) return true
      const op = m[1] ?? (/[*xX]/.test(m[2]) ? '~' : '^')
      const [major, minor, patch, pre] = r
      // a pre-release only meets a requirement that names a pre-release of the same version
      if (v[3] && !(pre && v[0] === major && v[1] === minor && v[2] === patch)) return false
      const low = compareVersions(v, [major, minor ?? 0, patch ?? 0, pre])
      const below = (upper) => compareVersions(v, [...upper, '']) < 0
      const next = minor === null ? [major + 1, 0, 0] : patch === null ? [major, minor + 1, 0] : null
      switch (op) {
        case '=':
          return next ? low >= 0 && below(next) : low === 0
        case '>':
          return next ? !below(next) : low > 0
        case '>=':
          return low >= 0
        case '<':
          return low < 0
        case '<=':
          return next ? below(next) : low <= 0
        case '~':
          return low >= 0 && below(minor === null ? [major + 1, 0, 0] : [major, minor + 1, 0])
        default:
          return low >= 0 && below(major > 0 || minor === null ? [major + 1, 0, 0] : minor > 0 || patch === null ? [0, minor + 1, 0] : [0, 0, patch + 1])
      }
    })
}

/** Whether a [target.<spec>] table of a manifest applies to the target: a cfg(...) expression or a target name. */
export function targetMatches(spec, target = RUST_TARGET) {
  const s = String(spec).trim()
  if (!s.startsWith('cfg(')) return s === target.triple
  const set = new Set(target.cfg)
  let i = 4
  const fail = () => {
    throw new Error(`cannot read the target ${spec}`)
  }
  const blanks = () => {
    while (/\s/.test(s[i] ?? '')) i++
  }
  const expr = () => {
    blanks()
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i))?.[0]
    if (!id) fail()
    i += id.length
    blanks()
    if (s[i] === '(' && /^(all|any|not)$/.test(id)) {
      i++
      const parts = []
      for (blanks(); s[i] !== ')'; blanks()) {
        parts.push(expr())
        blanks()
        if (s[i] === ',') i++
        else if (s[i] !== ')') fail()
      }
      i++
      if (id === 'not' && parts.length !== 1) fail()
      return id === 'not' ? !parts[0] : id === 'all' ? parts.every(Boolean) : parts.some(Boolean)
    }
    if (s[i] !== '=') return set.has(id)
    i++
    blanks()
    const str = /^"([^"\\]*)"/.exec(s.slice(i))
    if (!str) fail()
    i += str[0].length
    return set.has(`${id}="${str[1]}"`)
  }
  const result = expr()
  blanks()
  if (s[i] !== ')' || i !== s.length - 1) fail()
  return result
}

/** The files of a tar (ustar, with GNU long names and pax paths): [{ path, data }] for the regular files. */
export function untar(buf) {
  const out = []
  let longName = null
  for (let i = 0; i + 512 <= buf.length; ) {
    const h = buf.subarray(i, i + 512)
    if (h.every((b) => b === 0)) break
    const field = (at, len) => h.subarray(at, at + len).toString('utf8').replace(/\0[\s\S]*$/, '')
    const size = parseInt(field(124, 12).trim() || '0', 8)
    if (!Number.isFinite(size)) throw new Error('tar: bad size field')
    const type = h[156] ? String.fromCharCode(h[156]) : '0'
    let path = field(0, 100)
    if (field(257, 5) === 'ustar' && field(345, 155)) path = `${field(345, 155)}/${path}`
    const data = buf.subarray(i + 512, i + 512 + size)
    i += 512 + Math.ceil(size / 512) * 512
    if (type === 'L') longName = data.toString('utf8').replace(/\0[\s\S]*$/, '')
    else if (type === 'x') {
      // pax records: "<length> <key>=<value>\n"
      const text = data.toString('utf8')
      for (let k = 0; k < text.length; ) {
        const len = parseInt(text.slice(k), 10)
        if (!(len > 0)) break
        const rec = /^\d+ ([^=]+)=([\s\S]*)\n$/.exec(text.slice(k, k + len))
        if (rec?.[1] === 'path') longName = rec[2]
        k += len
      }
    } else if (type !== 'g') {
      if (longName !== null) path = longName
      longName = null
      if (type === '0' || type === '7') out.push({ path, data })
    }
  }
  return out
}

/** Where crates.io serves a crate's .crate archive. */
export const crateUrl = (name, version) => `https://static.crates.io/crates/${name}/${name}-${version}.crate`

/** The cache of .crate archives (the zip takes the MPL-2.0 ones from here: folder ffmpeg\crates\). */
const crateCache = join(cacheDir, 'ffmpeg', 'crates')
const crateMemo = new Map()

/**
 * The files of a crate's .crate archive (a gzip-compressed tar), as a Map from the path under
 * <name>-<version>/ to the bytes. The archive comes from the cache or from static.crates.io and is
 * used only when its SHA-256 is the checksum Cargo.lock records.
 */
export function crateFiles({ name, version, checksum }) {
  const key = `${name}-${version}`
  if (!crateMemo.has(key)) {
    crateMemo.set(
      key,
      (async () => {
        if (!/^[A-Za-z0-9_-]+$/.test(name) || !versionParts(version) || !HEX64.test(checksum ?? '')) throw new Error(`crate ${name} ${version}: name, version or checksum is not usable`)
        const path = join(crateCache, `${key}.crate`)
        const sha = (b) => createHash('sha256').update(b).digest('hex')
        let data = existsSync(path) ? readFileSync(path) : null
        if (!data || sha(data) !== checksum) {
          data = await httpGet(crateUrl(name, version))
          if (sha(data) !== checksum) throw new Error(`crate ${key}: ${crateUrl(name, version)} does not have the SHA-256 Cargo.lock gives (${checksum})`)
          mkdirSync(crateCache, { recursive: true })
          writeFileSync(`${path}.tmp`, data)
          renameSync(`${path}.tmp`, path)
        }
        const files = new Map()
        for (const f of untar(gunzipSync(data))) {
          if (!f.path.startsWith(`${key}/`)) throw new Error(`crate ${key}: ${f.path} is outside ${key}/`)
          files.set(f.path.slice(key.length + 1), f.data)
        }
        return { files, size: data.length }
      })()
    )
    // a failed download is tried again on the next call
    crateMemo.get(key).catch(() => crateMemo.delete(key))
  }
  return crateMemo.get(key)
}

/**
 * The licence and copyright files of a crate: every LICENSE*, COPYING*, COPYRIGHT*, NOTICE*,
 * UNLICENSE* and PATENTS* (also deeper down, where a crate carries code under another licence),
 * LICENSES\* and its license-file. A crate without such a file at its top gets its Cargo.toml,
 * which names its licence and its authors.
 */
export function crateLicenceFiles(files, manifest) {
  const named = (p) => /^(?:licen[cs]e|copying|copyright|notice|unlicense|patents)(?:[-_.][\w.-]*)?$/i.test(p.split('/').pop()) && !/\.(?:rs|toml|json|ya?ml|sh|py|c|h|png|svg|jpe?g)$/i.test(p)
  const picked = new Set([...files.keys()].filter((p) => named(p) || /^licenses\/[^/]+$/i.test(p)))
  const own = manifest.package?.['license-file']
  if (own) picked.add(posix.normalize(own))
  const text = (p) => files.has(p) && !files.get(p).includes(0)
  if (![...picked].some((p) => !p.includes('/') && text(p))) picked.add('Cargo.toml')
  return [...picked].filter(text).sort()
}

/** One file of a crate's .crate archive (crateFiles checks the archive against the Cargo.lock checksum). */
export async function crateFile(k, path) {
  const data = (await crateFiles(k)).files.get(path)
  if (!data?.length) throw new Error(`crate ${k.name}-${k.version} has no ${path}`)
  return data
}

/** A crate's licence as its Cargo.toml states it ("MIT/Apache-2.0", the old way of writing it, as an OR). */
export function crateLicence(manifest) {
  const l = manifest.package?.license
  if (typeof l === 'string' && l.trim()) return l.trim().replace(/\s*\/\s*/g, ' OR ')
  const f = manifest.package?.['license-file']
  return f ? `LicenseRef-file (${f})` : null
}

const DEP_KINDS = { dependencies: 'normal', 'dev-dependencies': 'dev', dev_dependencies: 'dev', 'build-dependencies': 'build', build_dependencies: 'build' }

/** Every dependency a manifest declares, with workspace = true filled in from the workspace and path made relative to the repository. */
export function manifestDependencies(manifest, dir, workspace) {
  const out = []
  const add = (table, target) => {
    for (const [section, kind] of Object.entries(DEP_KINDS)) {
      for (const [name, raw] of Object.entries(table?.[section] ?? {})) {
        let d = typeof raw === 'string' ? { version: raw } : { ...raw }
        if (d.workspace === true) {
          const w = workspace?.manifest.workspace?.dependencies?.[name]
          if (w === undefined) throw new Error(`${dir || '.'}/Cargo.toml: ${name} comes from the workspace, which does not declare it`)
          const base = typeof w === 'string' ? { version: w } : { ...w }
          const noDefault = (base['default-features'] ?? base.default_features) === false && (d['default-features'] ?? d.default_features) !== true
          d = { ...base, ...d, features: [...(base.features ?? []), ...(d.features ?? [])], 'default-features': !noDefault, path: base.path === undefined ? undefined : posix.join(workspace.dir, base.path) }
        } else if (d.path !== undefined) d.path = posix.join(dir, d.path)
        out.push({
          name,
          package: d.package ?? name,
          req: d.version ?? '*',
          optional: d.optional === true,
          defaultFeatures: (d['default-features'] ?? d.default_features) !== false,
          features: d.features ?? [],
          kind,
          target,
          path: d.path === undefined ? null : d.path
        })
      }
    }
  }
  add(manifest, null)
  for (const [spec, table] of Object.entries(manifest.target ?? {})) add(table, spec)
  return out
}

/**
 * The crates.io crates Cargo compiles for the target into a Rust package of a repository, as Cargo
 * resolves them: from the package's Cargo.toml with `features` (and "default" when listed), through
 * each dependency's own Cargo.toml (in its .crate archive) at the version Cargo.lock pins, with the
 * features every dependent asks for. Dev-dependencies, build-dependencies, procedural macros (they
 * run inside the compiler) and dependencies for other platforms are not compiled into the build,
 * and neither is what only they bring in. readFile(path) reads a file of the repository at the
 * pinned commit (null when there is none). Resolves to [{ name, version, checksum, licence, files }],
 * each with `size`, the size of its .crate.
 */
export async function resolveCrates({ manifestPath, features, readFile, target = RUST_TARGET, crate = crateFiles }) {
  const read = async (path) => {
    const data = await readFile(path)
    return data === null ? null : parseToml(data.toString('utf8'))
  }
  const rootDir = posix.dirname(manifestPath) === '.' ? '' : posix.dirname(manifestPath)
  const rootManifest = await read(manifestPath)
  if (!rootManifest?.package?.name) throw new Error(`${manifestPath}: no [package] there`)
  // the workspace: the nearest Cargo.toml with [workspace], from the package's folder up
  let workspace = null
  for (let d = rootDir; workspace === null; d = d.includes('/') ? posix.dirname(d) : '') {
    const m = d === rootDir ? rootManifest : await read(d ? `${d}/Cargo.toml` : 'Cargo.toml')
    if (m?.workspace) workspace = { manifest: m, dir: d }
    else if (!d) workspace = { manifest: rootManifest, dir: rootDir }
  }
  const lockPath = workspace.dir ? `${workspace.dir}/Cargo.lock` : 'Cargo.lock'
  const lockText = await readFile(lockPath)
  if (lockText === null) throw new Error(`${lockPath} is not in the repository`)
  const lock = parseCargoLock(lockText.toString('utf8'))
  // where the path packages are: the package itself, [patch] entries, and every path = "..." seen
  const dirs = new Map([[rootManifest.package.name, rootDir]])
  for (const entries of Object.values(workspace.manifest.patch ?? {})) {
    for (const [name, e] of Object.entries(entries)) if (e?.path !== undefined) dirs.set(e.package ?? name, posix.join(workspace.dir, e.path))
  }
  const nodes = new Map()
  const nodeOf = async (pkg) => {
    if (nodes.has(pkg)) return nodes.get(pkg)
    let manifest
    let files = null
    let size = null
    let dir = null
    if (pkg.source === null) {
      dir = dirs.get(pkg.name)
      if (dir === undefined) throw new Error(`${lockPath}: ${pkg.name} ${pkg.version} is a package of the repository, but no manifest says where`)
      manifest = await read(dir ? `${dir}/Cargo.toml` : 'Cargo.toml')
      if (manifest?.package?.name !== pkg.name) throw new Error(`${dir || '.'}/Cargo.toml is not the package ${pkg.name}`)
    } else {
      if (!/^registry\+https:\/\/github\.com\/rust-lang\/crates\.io-index$|^sparse\+https:\/\/index\.crates\.io\/$/.test(pkg.source)) {
        throw new Error(`${lockPath}: ${pkg.name} ${pkg.version} comes from ${pkg.source}, not from crates.io`)
      }
      ;({ files, size } = await crate(pkg))
      const toml = files.get('Cargo.toml')
      if (!toml) throw new Error(`crate ${pkg.name}-${pkg.version} has no Cargo.toml`)
      manifest = parseToml(toml.toString('utf8'))
    }
    const all = manifestDependencies(manifest, dir ?? '', dir === null ? null : workspace)
    for (const d of all) if (d.path !== null && !dirs.has(d.package)) dirs.set(d.package, d.path)
    const node = {
      pkg,
      manifest,
      files,
      size,
      procMacro: manifest.lib?.['proc-macro'] === true || manifest.lib?.proc_macro === true,
      deps: all.filter((d) => d.kind === 'normal' && (d.target === null || targetMatches(d.target, target))),
      features: new Set(),
      used: false
    }
    nodes.set(pkg, node)
    return node
  }
  // the locked package a declaration means: among the package's own Cargo.lock dependencies
  const pick = (node, d) => {
    let hits = node.pkg.deps.filter((p) => p.name === d.package)
    if (hits.length > 1) hits = hits.filter((p) => (d.path === null) === (p.source !== null) && (p.source === null || semverMatches(d.req, p.version)))
    if (hits.length !== 1) throw new Error(`${node.pkg.name} ${node.pkg.version}: Cargo.lock has ${hits.length} packages for its dependency ${d.package} ${d.req}`)
    return hits[0]
  }
  const queue = []
  const want = async (pkg, feats) => {
    const node = await nodeOf(pkg)
    const before = node.used ? node.features.size : -1
    node.used = true
    for (const f of feats) node.features.add(f)
    if (node.features.size !== before && !node.procMacro) queue.push(node)
  }
  const visit = async (node) => {
    const table = node.manifest.features ?? {}
    const optional = new Set(node.deps.filter((d) => d.optional).map((d) => d.name))
    // an optional dependency that some feature names as "dep:x" has no feature of its own
    const hidden = new Set(Object.values(table).flat().filter((e) => typeof e === 'string' && e.startsWith('dep:')).map((e) => e.slice(4)))
    const on = new Set()
    const depFeatures = new Map()
    const weak = []
    const addFeature = (dep, f) => (depFeatures.get(dep) ?? depFeatures.set(dep, new Set()).get(dep)).add(f)
    const done = new Set()
    const todo = [...node.features]
    while (todo.length) {
      const f = todo.pop()
      if (done.has(f)) continue
      done.add(f)
      if (!Object.hasOwn(table, f)) {
        if (optional.has(f) && !hidden.has(f)) on.add(f)
        continue
      }
      for (const e of table[f]) {
        if (e.startsWith('dep:')) on.add(e.slice(4))
        else if (!e.includes('/')) todo.push(e)
        else {
          const [dep, feat] = e.split('/')
          if (dep.endsWith('?')) weak.push([dep.slice(0, -1), feat])
          else {
            if (optional.has(dep)) {
              on.add(dep)
              if (!hidden.has(dep)) todo.push(dep)
            }
            addFeature(dep, feat)
          }
        }
      }
    }
    for (const [dep, feat] of weak) if (!optional.has(dep) || on.has(dep)) addFeature(dep, feat)
    for (const d of node.deps) {
      if (d.optional && !on.has(d.name)) continue
      await want(pick(node, d), [...d.features, ...(d.defaultFeatures ? ['default'] : []), ...(depFeatures.get(d.name) ?? [])])
    }
  }
  const rootPkg = lock.find((p) => p.source === null && p.name === rootManifest.package.name)
  if (!rootPkg) throw new Error(`${lockPath} does not have the package ${rootManifest.package.name}`)
  // a feature the package does not have (any more): Cargo would refuse the build
  const root = await nodeOf(rootPkg)
  for (const f of features) {
    if (f !== 'default' && !Object.hasOwn(root.manifest.features ?? {}, f) && !root.deps.some((d) => d.optional && d.name === f)) throw new Error(`${manifestPath} has no feature ${f}`)
  }
  await want(rootPkg, features)
  while (queue.length) await visit(queue.shift())
  return [...nodes.values()]
    .filter((n) => n.used && !n.procMacro && n.pkg.source !== null)
    .map((n) => ({ name: n.pkg.name, version: n.pkg.version, checksum: n.pkg.checksum, licence: crateLicence(n.manifest), files: crateLicenceFiles(n.files, n.manifest), size: n.size }))
    .sort((a, b) => a.name.localeCompare(b.name) || compareVersions(versionParts(a.version), versionParts(b.version)))
}

/* ---------------------------------------------------------------------------------- */
/* the lock                                                                            */
/* ---------------------------------------------------------------------------------- */

const HEX40 = /^[0-9a-f]{40}$/
const HEX64 = /^[0-9a-f]{64}$/

/** Reads and checks scripts/sources.lock.json. */
export function readSourcesLock(path = SOURCES_LOCK) {
  if (!existsSync(path)) throw new Error('scripts/sources.lock.json not found: run `npm run sources -- --update`')
  const lock = JSON.parse(readFileSync(path, 'utf8'))
  const fail = (msg) => {
    throw new Error(`scripts/sources.lock.json: ${msg}`)
  }
  if (lock?.lockVersion !== 1) fail('lockVersion 1 expected')
  if (!HEX40.test(lock.ffmpeg?.buildCommit ?? '')) fail('ffmpeg.buildCommit must be a full commit')
  if (!lock.ytdlp?.tag) fail('ytdlp.tag is missing')
  if (!lock.installer?.electronBuilder) fail('installer.electronBuilder is missing')
  const ids = new Set()
  const checksums = new Map()
  for (const [group, c] of allComponents(lock)) {
    const at = `${group} component ${c.id}`
    if (!/^[a-z0-9][a-z0-9.+-]*$/.test(c.id ?? '')) fail(`${at}: id must be lower case letters, digits and . + -`)
    if (c.id === 'crates') fail(`${at}: the id crates is the folder of the Rust crates`)
    if (ids.has(`${group}/${c.id}`)) fail(`${at}: id used twice`)
    ids.add(`${group}/${c.id}`)
    if (!c.name || !c.licence || !c.use || !c.repo) fail(`${at}: name, licence, use and repo are required`)
    const downloadsOnly = c.sources?.length && c.sources.every((s) => s.url) && !c.files?.length
    if (!c.svn && !downloadsOnly && !HEX40.test(c.commit ?? '')) fail(`${at}: commit must be a full commit`)
    if (c.svn && !Number.isInteger(c.rev)) fail(`${at}: rev must be a revision number`)
    for (const f of c.files ?? []) if (!fileSpec(f).path || /(^|\/)\.\.(\/|$)/.test(fileSpec(f).path)) fail(`${at}: bad licence file ${JSON.stringify(f)}`)
    for (const s of c.sources ?? []) {
      if (!/^[\w.+-]+$/.test(s.file ?? '') || !Number.isInteger(s.size) || s.size <= 0 || !HEX64.test(s.sha256 ?? '')) fail(`${at}: each source needs a file name, a size and a SHA-256`)
      if (s.url && !/^https:\/\//.test(s.url)) fail(`${at}: source url must be https`)
    }
    if (c.copyleft && !c.sources?.length) fail(`${at}: a ${c.licence} component needs its source`)
    if (c.cargo === undefined && c.crates === undefined) continue
    if (group !== 'ffmpeg' || !c.cargo?.manifest || !Array.isArray(c.cargo.features) || c.cargo.target !== RUST_TARGET.triple) fail(`${at}: cargo needs its manifest, its features and the target ${RUST_TARGET.triple}`)
    if (!Array.isArray(c.crates) || !c.crates.length) fail(`${at}: crates must list the crates it is built with`)
    for (const k of c.crates) {
      const kat = `${at}, crate ${k.name} ${k.version}`
      if (!/^[A-Za-z0-9_-]+$/.test(k.name ?? '') || !versionParts(k.version ?? '') || !HEX64.test(k.checksum ?? '') || !k.licence) fail(`${kat}: name, version, checksum and licence are required`)
      if (!k.files?.length || k.files.some((f) => typeof f !== 'string' || !f || /(^|\/)\.\.(\/|$)|^\/|\\/.test(f))) fail(`${kat}: bad licence files`)
      if ((checksums.get(`${k.name} ${k.version}`) ?? k.checksum) !== k.checksum) fail(`${kat}: another component names it with another checksum`)
      checksums.set(`${k.name} ${k.version}`, k.checksum)
      const src = k.sources ?? []
      if (copyleft(k.licence) !== (src.length > 0)) fail(`${kat}: ${src.length ? 'a crate that is not under the GPL, LGPL or MPL carries no source' : `a ${k.licence} crate needs its source`}`)
      for (const s of src) {
        if (s.url !== crateUrl(k.name, k.version) || s.file !== `${k.name}-${k.version}.crate` || s.sha256 !== k.checksum || !Number.isInteger(s.size) || s.size <= 0) {
          fail(`${kat}: its source must be its .crate on static.crates.io, with the size and the Cargo.lock checksum`)
        }
      }
    }
  }
  return lock
}

/**
 * Every source archive of the lock once: { group, c, crate, s, dir }, dir being the archive's folder
 * in the zip and under .cache\component-src (a crate's: ffmpeg/crates).
 */
export function lockSources(lock) {
  const out = new Map()
  for (const [group, c] of allComponents(lock)) {
    for (const s of c.sources ?? []) out.set(`${GROUPS[group]}/${s.file}`, { group, c, crate: null, s, dir: GROUPS[group] })
    for (const k of c.crates ?? []) for (const s of k.sources ?? []) out.set(`${GROUPS[group]}/crates/${s.file}`, { group, c, crate: k, s, dir: `${GROUPS[group]}/crates` })
  }
  return [...out.values()]
}

/** Every crate of the FFmpeg build once, sorted by name and version: { ...crate, in: [the components it is in] }. */
export function lockCrates(lock) {
  const out = new Map()
  for (const c of lock.ffmpeg.components) {
    for (const k of c.crates ?? []) {
      const key = `${k.name}-${k.version}`
      if (!out.has(key)) out.set(key, { ...k, in: [] })
      out.get(key).in.push(c)
    }
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name) || compareVersions(versionParts(a.version), versionParts(b.version)))
}

/** [group, component] for every component of the lock, ffmpeg first. */
export function allComponents(lock) {
  return [
    ...(lock.ffmpeg?.components ?? []).map((c) => ['ffmpeg', c]),
    ...(lock.ytdlp?.components ?? []).map((c) => ['ytdlp', c]),
    ...(lock.installer?.components ?? []).map((c) => ['installer', c])
  ]
}

/** Why the sources lock is not about the engines and the electron-builder release this checkout ships ([] when it is). */
export function sourcesLockProblems(sources, engines, electronBuilder) {
  const out = []
  const ff = engines.engines.ffmpeg
  const yt = engines.engines['yt-dlp']
  const again = 'run `npm run sources -- --update`'
  if (sources.ffmpeg.buildCommit !== ff.buildCommit) {
    out.push(`scripts/sources.lock.json lists the FFmpeg build of FFmpeg-Builds ${short(sources.ffmpeg.buildCommit)}, engines.lock.json pins ${short(ff.buildCommit)}: ${again}`)
  }
  if (sources.ytdlp.tag !== yt.tag) out.push(`scripts/sources.lock.json lists yt-dlp ${sources.ytdlp.tag}, engines.lock.json pins ${yt.tag}: ${again}`)
  if (electronBuilder && sources.installer.electronBuilder !== electronBuilder) {
    out.push(`scripts/sources.lock.json lists the plug-ins of electron-builder ${sources.installer.electronBuilder}, the installer is made with ${electronBuilder}: ${again}`)
  }
  return out
}

/** The --enable-* flags of FFmpeg's configure line that name a library (not the licence and build flags). */
export function libraryFlags(flags) {
  return [...new Set(flags.filter((f) => /^--enable-/.test(f) && !/^--enable-(gpl|version3|nonfree|shared|static)$/.test(f)))].sort()
}

/** What `ffmpeg -buildconf` and `-version` of resources/bin say: the compiler and the configure flags. */
export function ffmpegBuild(dir = binDir) {
  const exe = join(dir, 'ffmpeg.exe')
  if (!existsSync(exe)) throw new Error('resources/bin/ffmpeg.exe not found: run `npm run fetch-bin`')
  const run = (args) => execFileSync(exe, args, { encoding: 'utf8', windowsHide: true, timeout: 60_000 }).replace(/\r\n/g, '\n')
  const flags = run(['-hide_banner', '-buildconf'])
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('--'))
  const version = run(['-hide_banner', '-version'])
  const compiler = /^built with (.+)$/m.exec(version)?.[1] ?? null
  return { versionLine: version.split('\n')[0], compiler, gcc: /^gcc (\d+\.\d+\.\d+)\b/.exec(compiler ?? '')?.[1] ?? null, flags }
}

/* ---------------------------------------------------------------------------------- */
/* --update: the lock from scripts.d, yt-dlp's requirements and the installer          */
/* ---------------------------------------------------------------------------------- */

const repoKey = (repo) => repo.toLowerCase().replace(/\.git$/, '').replace(/\/+$/, '')

/** .gitmodules → { path: url }. */
function parseGitmodules(text) {
  const out = {}
  let path = null
  let url = null
  const flush = () => path && url && (out[path] = url)
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    if (/^\s*\[submodule\b/.test(line)) {
      flush()
      path = url = null
    }
    const m = /^\s*(path|url)\s*=\s*(.+?)\s*$/.exec(line)
    if (m?.[1] === 'path') path = m[2]
    if (m?.[1] === 'url') url = m[2]
  }
  flush()
  return out
}

/** A submodule URL relative to its superproject (../x.git) made absolute, as git does it. */
function submoduleUrl(base, url) {
  if (!url.startsWith('../') && !url.startsWith('./')) return url
  let b = base.replace(/\/+$/, '')
  let u = url
  while (u.startsWith('../') || u.startsWith('./')) {
    if (u.startsWith('./')) u = u.slice(2)
    else {
      b = b.slice(0, b.lastIndexOf('/'))
      u = u.slice(3)
    }
  }
  return `${b}/${u}`
}

/** shaderc's DEPS: { path: 'url@commit' }. */
export function parseDeps(text) {
  const vars = Object.fromEntries([...text.matchAll(/'(\w+)':\s*'([^']*)'/g)].map((m) => [m[1], m[2]]))
  const deps = {}
  for (const m of text.matchAll(/'([\w./-]+)':\s*((?:Var\('\w+'\)|'[^']*')(?:\s*\+\s*(?:Var\('\w+'\)|'[^']*'))*)/g)) {
    const value = m[2]
      .split('+')
      .map((p) => p.trim())
      .map((p) => (p.startsWith('Var(') ? vars[/Var\('(\w+)'\)/.exec(p)[1]] : p.slice(1, -1)))
      .join('')
    if (/@[0-9a-f]{40}$/.test(value)) deps[m[1]] = value
  }
  return deps
}

/** A meson .wrap file: its [wrap-file] or [wrap-git] keys. */
function parseWrap(text) {
  const out = {}
  let section = null
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const s = /^\s*\[([\w-]+)\]\s*$/.exec(line)
    if (s) {
      section = s[1]
      if (section.startsWith('wrap-')) out.kind = section
    }
    const kv = /^\s*([\w-]+)\s*=\s*(.*?)\s*$/.exec(line)
    if (kv && (section === 'wrap-file' || section === 'wrap-git')) out[kv[1]] = kv[2]
  }
  return out
}

/** Gitlinks (submodules) of a commit in a fetched repository: [{ path, commit }]. */
async function gitlinks(dir, commit) {
  const out = await git(dir, ['ls-tree', '-r', commit])
  return out
    .split('\n')
    .map((l) => /^160000 commit ([0-9a-f]{40})\t(.+)$/.exec(l))
    .filter(Boolean)
    .map((m) => ({ commit: m[1], path: m[2] }))
}

/** The component of one stage repository (or one nested part) as the lock records it. */
function component(spec, fields) {
  const c = { id: spec.id, name: spec.name, ...fields, licence: spec.licence, use: spec.use, files: spec.files }
  if (spec.crates) c.cargo = { manifest: spec.crates.manifest, features: spec.crates.features, target: RUST_TARGET.triple }
  c.copyleft = spec.source ?? copyleft(spec.licence)
  return c
}

/**
 * What a stage that builds Rust code must look like for STAGES' crates to be right: Cargo only in
 * stages STAGES knows as Rust ones, their build still saying what STAGES checked, no Cargo features
 * passed in the script itself, and `cargo update` only for named crates (returned in `updates`).
 */
export function cargoProblems(stage, known, steps = null) {
  const problems = []
  const build = stage.build ?? ''
  if (!known.crates) {
    if (steps?.crates || /\bcargo/i.test(`${stage.download ?? ''}\n${build}`)) problems.push(`${stage.rel} builds Rust code with Cargo: give it crates in STAGES (its Cargo.toml and the features its build turns on)`)
    return { problems, updates: [] }
  }
  for (const want of known.crates.build ?? []) if (!build.includes(want)) problems.push(`${stage.rel}: ffbuild_dockerbuild no longer says ${want}; check the crate features in STAGES`)
  if (/--(?:no-default-features|all-features|features)\b/.test(build)) problems.push(`${stage.rel}: ffbuild_dockerbuild passes Cargo features; put them into STAGES`)
  const updates = []
  for (const m of build.matchAll(/\bcargo update\b([^\n;&|]*)/g)) {
    const names = m[1].trim().split(/\s+/).filter((a) => a && !a.startsWith('-'))
    if (!names.length) problems.push(`${stage.rel}: ffbuild_dockerbuild runs \`cargo update\` for every crate, so Cargo.lock does not say what it builds`)
    updates.push(...names)
  }
  return { problems, updates }
}

/** Reads a file of a component's repository at its commit (null when the commit has none). */
const repoReader = (c) => async (path) => {
  try {
    return await fetchComponentFile(c, path)
  } catch (err) {
    if (err.missing) return null
    throw err
  }
}

/** The crates of a component built with Cargo, as the lock records them: the MPL ones with their .crate as source. */
async function componentCrates(c) {
  const list = await resolveCrates({ manifestPath: c.cargo.manifest, features: c.cargo.features, readFile: repoReader(c) })
  return list.map((k) => {
    // a licence file without an SPDX name may be anything, also a copyleft licence: look at it first
    if (!k.licence || k.licence.startsWith('LicenseRef-file')) throw new Error(`crate ${k.name} ${k.version} names no SPDX licence in its Cargo.toml (${k.licence ?? 'none'})`)
    const out = { name: k.name, version: k.version, checksum: k.checksum, licence: k.licence, files: k.files }
    if (copyleft(k.licence)) out.sources = [{ url: crateUrl(k.name, k.version), file: `${k.name}-${k.version}.crate`, size: k.size, sha256: k.checksum }]
    return out
  })
}

/**
 * The FFmpeg components: every enabled stage of scripts.d through STAGES, with what their download
 * steps add. Collects every problem (unknown stage, submodule, DEPS entry or wrap) instead of stopping.
 */
async function ffmpegComponents(stages, problems) {
  const byKey = new Map()
  const add = (c, stage) => {
    const key = c.svn ? `${c.svn}/${c.path}@${c.rev}` : `${repoKey(c.repo)}@${c.commit}`
    const had = byKey.get(key)
    if (had) {
      if (had.id !== c.id) problems.push(`${stage}: ${c.repo} at ${c.commit} is both ${had.id} and ${c.id} in STAGES`)
      if (!had.stages.includes(stage)) had.stages.push(stage)
      return had
    }
    c.stages = [stage]
    byKey.set(key, c)
    return c
  }
  const configure = new Set()
  const system = new Set()
  for (const s of stages) {
    for (const flag of s.configure) configure.add(flag)
    if (s.skip || !s.vars.REPO) {
      // a stage without sources (Windows' SChannel): the library is part of Windows
      for (const flag of libraryFlags(s.configure)) system.add(flag)
      continue
    }
    const known = STAGES[s.name]
    if (!known) {
      problems.push(`${s.rel} (${s.vars.REPO}) is new: add it to STAGES in scripts/collect-sources.mjs with its licence and licence files`)
      continue
    }
    let steps
    try {
      steps = downloadSteps(s)
    } catch (err) {
      problems.push(err.message)
      continue
    }
    const rust = cargoProblems(s, known, steps)
    problems.push(...rust.problems)
    for (const n of ['', '2', '3', '4']) {
      const repo = s.vars[`REPO${n}`]
      if (!repo) continue
      const spec = n === '' ? known : known.extra?.[n]
      if (spec === undefined) problems.push(`${s.rel}: SCRIPT_REPO${n} (${repo}) is not in STAGES`)
      if (!spec) continue
      const mirror = s.vars[`MIRROR${n}`]
      const fetchFrom = mirror?.startsWith('https://') ? mirror : repo
      let c
      if (spec.svn) {
        if (`${spec.svn.root}/${spec.svn.path}` !== repo) problems.push(`${s.rel}: SCRIPT_REPO is ${repo}, STAGES says ${spec.svn.root}/${spec.svn.path}`)
        const rev = Number(s.vars[`REV${n}`])
        if (!Number.isInteger(rev)) problems.push(`${s.rel}: SCRIPT_REV${n} is not a revision`)
        c = add(component(spec, { repo, svn: spec.svn.root, path: spec.svn.path, rev, ...(spec.svn.user ? { svnUser: spec.svn.user } : {}) }), s.name)
      } else {
        const ref = s.vars[`COMMIT${n}`]
        if (!ref) {
          problems.push(`${s.rel}: SCRIPT_REPO${n} has no SCRIPT_COMMIT${n}`)
          continue
        }
        const commit = HEX40.test(ref) ? ref : await tagCommit(fetchFrom, ref)
        c = add(component(spec, { repo: fetchFrom, ...(ref !== commit ? { ref } : {}), commit }), s.name)
      }
      if (n !== '') continue
      // the FFmpeg features the stage switches on
      const flags = libraryFlags(s.configure)
      if (flags.length) c.configure = [...new Set([...(c.configure ?? []), ...flags])].sort()
      if (rust.updates.length) c.cargoUpdates = rust.updates
      // what the download step adds to the stage's own clone
      if (!spec.svn) await nestedComponents(s, steps, known, c, add, problems)
    }
  }
  return { components: [...byKey.values()], configure: [...configure], system: [...system].sort() }
}

async function nestedComponents(s, steps, known, parent, add, problems) {
  const declared = { ...known.submodules, ...known.deps }
  const ignore = new Set(known.ignore ?? [])
  const used = new Set()
  if (!steps.submodules && known.submodules) problems.push(`${s.rel}: STAGES lists submodules, but the download step initialises none`)
  if (!steps.deps && known.deps) problems.push(`${s.rel}: STAGES lists DEPS entries, but the download step does not run git-sync-deps`)
  const wanted = []
  if (steps.submodules || steps.deps || steps.wraps.length) {
    const dir = await partialClone(parent.repo, parent.commit)
    if (steps.submodules) {
      const links = await gitlinks(dir, parent.commit)
      const urls = links.length ? parseGitmodules(await git(dir, ['show', `${parent.commit}:.gitmodules`])) : {}
      const inPaths = (p) => !steps.submodules.paths.length || steps.submodules.paths.some((q) => p === q || p.startsWith(`${q}/`))
      for (const l of links.filter((l) => inPaths(l.path))) {
        if (!urls[l.path]) problems.push(`${s.rel}: submodule ${l.path} has no url in .gitmodules`)
        else wanted.push({ path: l.path, repo: submoduleUrl(parent.repo, urls[l.path]), commit: l.commit, recursive: steps.submodules.recursive })
      }
    }
    if (steps.deps) {
      for (const [path, value] of Object.entries(parseDeps(await git(dir, ['show', `${parent.commit}:DEPS`])))) {
        const at = value.lastIndexOf('@')
        wanted.push({ path, repo: value.slice(0, at), commit: value.slice(at + 1), recursive: false })
      }
    }
    for (const name of steps.wraps) {
      const spec = known.wraps?.[name]
      if (!spec) {
        problems.push(`${s.rel}: the download step fetches the meson wrap ${name}, which is not in STAGES`)
        continue
      }
      const wrap = parseWrap(await git(dir, ['show', `${parent.commit}:subprojects/${name}.wrap`]))
      const gh = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/archive\/refs\/tags\/(.+)\.tar\.gz$/.exec(wrap.source_url ?? '')
      if (wrap.kind !== 'wrap-file' || !gh || !HEX64.test(wrap.source_hash ?? '')) {
        problems.push(`${s.rel}: subprojects/${name}.wrap is not a GitHub tag archive with a SHA-256`)
        continue
      }
      const repo = `https://github.com/${gh[1]}`
      const c = component(spec, { repo, ref: gh[2], commit: await tagCommit(repo, gh[2]), url: wrap.source_url, in: parent.id })
      c.wrapHash = wrap.source_hash
      if (/^[\w.+-]+$/.test(wrap.source_filename ?? '')) c.urlFile = wrap.source_filename
      add(c, s.name)
    }
  }
  for (const w of wanted) {
    if (ignore.has(w.path)) {
      used.add(w.path)
      continue
    }
    const spec = declared[w.path]
    if (!spec) {
      problems.push(`${s.rel}: the download step brings in ${w.path} (${w.repo}), which STAGES neither lists nor ignores`)
      continue
    }
    used.add(w.path)
    const c = add(component(spec, { repo: w.repo, commit: w.commit, in: parent.id }), s.name)
    if (w.recursive) {
      // its own submodules must be known too
      const dir = await partialClone(c.repo, c.commit)
      for (const l of await gitlinks(dir, c.commit)) {
        if (!(spec.ignore ?? []).includes(l.path)) problems.push(`${s.rel}: ${w.path} brings in its submodule ${l.path}, which STAGES does not list`)
      }
    }
  }
  for (const p of [...Object.keys(declared), ...ignore]) if (!used.has(p)) problems.push(`${s.rel}: STAGES names ${p}, which the download step no longer brings in`)
}

/** One `name==version` (or `name @ url`) line of a pip requirements file. */
function requirement(text, name) {
  const re = new RegExp(`^${name.replace(/[-_.]/g, '[-_.]')}\\s*(?:==\\s*([\\w.]+)|@\\s*(\\S+))`, 'im')
  const m = re.exec(text)
  return m ? { version: m[1] ?? null, url: m[2] ?? null } : null
}

/** A version string from a Windows binary's version resource (UTF-16 "FileVersion"). */
export function peVersion(file, key = 'FileVersion') {
  const buf = readFileSync(file)
  const needle = Buffer.from(`${key}\0`, 'utf16le')
  const at = buf.indexOf(needle)
  if (at < 0) return null
  let i = at + needle.length
  while (i + 1 < buf.length && buf[i] === 0 && buf[i + 1] === 0) i += 2
  let end = i
  while (end + 1 < buf.length && !(buf[end] === 0 && buf[end + 1] === 0)) end += 2
  return buf.subarray(i, end).toString('utf16le').trim() || null
}

/** yt-dlp's build: the parts its THIRD_PARTY_LICENSES.txt does not cover, and its GPL parts. */
async function ytdlpComponents(engines, allProblems) {
  const problems = []
  const yt = engines.engines['yt-dlp']
  const repo = 'https://github.com/yt-dlp/yt-dlp'
  const commit = await tagCommit(repo, yt.tag)
  const file = async (path) => (await httpGet(rawFileUrl(repo, commit, path).url)).toString('utf8')
  const pyinst = await file('bundle/requirements/win-x64-pyinstaller.txt')
  const deps = await file('bundle/requirements/curl-cffi.txt')
  const dll = Object.keys(yt.files).find((f) => /^_internal\/python3\d+\.dll$/.test(f))
  const python = dll && existsSync(join(engineDir(yt, binDir), dll)) ? peVersion(join(engineDir(yt, binDir), dll)) : null
  if (!python || !/^3\.\d+\.\d+$/.test(python)) problems.push(`the Python version of resources/bin/yt-dlp/${dll ?? '_internal/python3*.dll'} could not be read: run \`npm run fetch-bin\``)
  const wheel = requirement(pyinst, 'pyinstaller')?.url ?? ''
  const pw = /^https:\/\/github\.com\/yt-dlp\/Pyinstaller-Builds\/releases\/download\/([\w.-]+)\/pyinstaller-(\d+\.\d+\.\d+)-/.exec(wheel)
  if (!pw) problems.push(`bundle/requirements/win-x64-pyinstaller.txt of yt-dlp ${yt.tag}: no PyInstaller wheel of yt-dlp/Pyinstaller-Builds`)
  const mutagen = requirement(deps, 'mutagen')?.version
  const ejs = requirement(deps, 'yt-dlp-ejs')?.version
  if (!mutagen || !ejs) problems.push(`bundle/requirements/curl-cffi.txt of yt-dlp ${yt.tag}: no pinned mutagen or yt-dlp-ejs`)
  if (problems.length) {
    allProblems.push(...problems)
    return []
  }
  const at = async (r, tag) => ({ repo: r, ref: tag, commit: await tagCommit(r, tag) })
  const list = [
    {
      id: 'cpython', name: `Python ${python}: software it incorporates`, ...(await at('https://github.com/python/cpython', `v${python}`)),
      licence: 'PSF-2.0 AND MIT AND BSD-3-Clause AND others', use: 'linked',
      files: ['Doc/license.rst', { path: 'Modules/_hacl/Hacl_Hash_SHA2.c', comment: true, as: 'HACL-licence.txt' }]
    },
    { id: 'pyinstaller', name: `PyInstaller ${pw[2]} bootloader (yt-dlp.exe)`, ...(await at('https://github.com/pyinstaller/pyinstaller', `v${pw[2]}`)), licence: 'GPL-2.0-or-later WITH Bootloader-exception', use: 'linked', files: ['COPYING.txt'] },
    { id: 'pyinstaller-builds', name: `yt-dlp/Pyinstaller-Builds ${pw[1]} (how that PyInstaller was built)`, ...(await at('https://github.com/yt-dlp/Pyinstaller-Builds', pw[1])), licence: 'Unlicense', use: 'build scripts', files: ['LICENSE'], source: true },
    { id: 'mutagen', name: `mutagen ${mutagen}`, ...(await at('https://github.com/quodlibet/mutagen', `release-${mutagen}`)), licence: 'GPL-2.0-or-later', use: 'linked', files: ['COPYING'] },
    { id: 'yt-dlp-ejs', name: `yt-dlp-ejs ${ejs}`, ...(await at('https://github.com/yt-dlp/ejs', ejs)), licence: 'Unlicense', use: 'linked', files: ['LICENSE'] }
  ]
  return list.map((c) => ({ ...c, copyleft: c.source ?? copyleft(c.licence), source: undefined }))
}

/**
 * The installer's LGPL plug-ins in electron-builder's nsis-resources-3.4.1 bundle (README.txt lists
 * them with their licences; collect-licenses.mjs INSTALLER). nsis7z.dll 19.00 is the one in the
 * plug-in's own package, which also holds its source; the rest of its source is 7-Zip 19.00.
 * StdUtils.dll 1.14 is the tag 1.14 of its repository.
 */
const PLUGINS = {
  electronBuilder: '26.18.0',
  components: [
    {
      id: 'nsis7z', name: 'Nsis7z 19.00 (nsis7z.dll)', repo: 'https://nsis.sourceforge.io/Nsis7z_plug-in', licence: 'LGPL-2.1-or-later', use: 'installer plug-in', files: [],
      downloads: ['https://nsis.sourceforge.io/mediawiki/images/6/69/Nsis7z_19.00.7z', 'https://www.7-zip.org/a/7z1900-src.7z']
    },
    { id: 'stdutils', name: 'StdUtils 1.14 (StdUtils.dll)', repo: 'https://github.com/lordmulder/stdutils', ref: '1.14', licence: 'LGPL-2.1-or-later', use: 'installer plug-in', files: [] }
  ]
}

function electronBuilderVersion() {
  try {
    return JSON.parse(readFileSync(join(root, 'node_modules', 'app-builder-lib', 'package.json'), 'utf8')).version
  } catch {
    return null
  }
}

async function installerComponents(problems) {
  const eb = electronBuilderVersion()
  if (eb !== PLUGINS.electronBuilder) {
    problems.push(`electron-builder is ${eb ?? 'not installed'}; PLUGINS in scripts/collect-sources.mjs describes ${PLUGINS.electronBuilder}: check the installer's plug-ins again`)
    return []
  }
  const out = []
  for (const p of PLUGINS.components) {
    const c = { ...p, copyleft: copyleft(p.licence) }
    if (p.ref) c.commit = await tagCommit(p.repo, p.ref)
    out.push(c)
  }
  return out
}

/** Every licence file of every component can be fetched (and is not empty). */
async function checkFiles(list, problems) {
  await pool(
    list.flatMap((c) => (c.files ?? []).map((f) => [c, f])),
    8,
    async ([c, f]) => {
      try {
        await fetchComponentFile(c, f)
      } catch (err) {
        problems.push(`${c.id}: ${err.message}`)
      }
    }
  )
}

/**
 * The sources of the copyleft components: made (or downloaded) once, recorded with size and SHA-256,
 * and cached for `npm run sources`. An archive this script already made for the same name (which
 * carries the commit or revision) is reused.
 */
async function recordSources(group, list, log) {
  const work = tempDir()
  try {
    await pool(
      list.filter((c) => c.copyleft),
      4,
      async (c) => {
        if (c.downloads || c.url) {
          c.sources = []
          for (const url of c.downloads ?? [c.url]) {
            const file = (!c.downloads && c.urlFile) || decodeURIComponent(new URL(url).pathname.split('/').pop())
            const path = join(cacheDir, GROUPS[group], file)
            let d = existsSync(path) ? await digest(path) : null
            if (!d || (c.wrapHash && d.sha256 !== c.wrapHash)) {
              const tmp = await downloadTo(url, path)
              d = await digest(tmp)
              if (c.wrapHash && d.sha256 !== c.wrapHash) throw new Error(`${c.id}: ${url} does not match the SHA-256 in its meson wrap`)
              renameSync(tmp, path)
            }
            c.sources.push({ url, file, size: d.size, sha256: d.sha256 })
          }
        } else {
          const file = sourceFileName(c)
          const path = join(cacheDir, GROUPS[group], file)
          let d
          if (existsSync(path)) d = await digest(path, { gunzip: true })
          else {
            const t = await makeSourceTar(c, work)
            await gzipInto(t.tar, path)
            rmSync(t.tar, { force: true })
            d = t
          }
          c.sources = [{ file, size: d.size, sha256: d.sha256 }]
        }
        log(`${GROUPS[group]}/${c.id}: ${c.sources.map((s) => `${s.file} ${(s.size / 1048576).toFixed(1)} MB`).join(', ')}`)
      }
    )
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** Key order of a component in the lock. */
function tidy(c) {
  const keys = ['id', 'name', 'stages', 'in', 'repo', 'ref', 'commit', 'svn', 'path', 'rev', 'svnUser', 'url', 'licence', 'use', 'configure', 'cargo', 'files', 'copyleft', 'sources', 'crates']
  return Object.fromEntries(keys.filter((k) => c[k] !== undefined).map((k) => [k, c[k]]))
}

/** The Rust standard library component of the release `commit`, named by the release's src/version. */
async function rustStd(commit) {
  const c = { ...RUST_STD, commit }
  const version = (await fetchComponentFile(c, 'src/version')).toString('utf8').trim()
  const tagged = /^\d+\.\d+\.\d+$/.test(version) ? await tagCommit(RUST_STD.repo, version).catch(() => null) : null
  return component(RUST_STD, { repo: RUST_STD.repo, ...(tagged === commit ? { ref: version } : {}), commit })
}

async function update(log) {
  const engines = readLock()
  const ff = engines.engines.ffmpeg
  const problems = []
  const work = tempDir()
  try {
    log(`reading FFmpeg-Builds ${short(ff.buildCommit)} (${ff.buildTag})…`)
    const bare = join(work, 'builds.git')
    const commit = await gitFetch(bare, `${BUILDS_REPO}.git`, ff.buildCommit)
    const tree = join(work, 'builds')
    mkdirSync(tree)
    await git(work, ['--git-dir', bare, '--work-tree', tree, 'checkout', '-q', commit, '--', 'scripts.d'])
    const stages = buildStages(tree)
    log(`${stages.length} stages run for ${BUILD.target}-${BUILD.variant}; resolving their sources…`)
    const { components, configure, system } = await ffmpegComponents(stages, problems)
    const built = ffmpegBuild()
    const want = libraryFlags(built.flags)
    const have = libraryFlags(configure)
    const missing = want.filter((f) => !have.includes(f))
    const extra = have.filter((f) => !want.includes(f))
    if (missing.length || extra.length) problems.push(`ffmpeg -buildconf and scripts.d disagree: only in the build ${missing.join(' ') || '-'}; only in scripts.d ${extra.join(' ') || '-'}`)
    if (ff.versionLine !== built.versionLine) problems.push(`resources/bin/ffmpeg.exe is not the build engines.lock.json pins: run \`npm run fetch-bin\``)
    if (!built.gcc) problems.push(`ffmpeg -version names no gcc release (${built.compiler})`)
    else components.push(component(GCC, { repo: GCC.repo, ref: `releases/gcc-${built.gcc}`, commit: await tagCommit(GCC.repo, `releases/gcc-${built.gcc}`) }))
    const rustc = rustCommits()
    if (rustc.length !== 1) problems.push(`the FFmpeg DLLs in resources/bin name ${rustc.length} Rust releases (/rustc/<commit>/library/), one expected: run \`npm run fetch-bin\``)
    else components.push(await rustStd(rustc[0]))
    log('resolving the Rust crates…')
    for (const c of components.filter((x) => x.cargo)) {
      try {
        c.crates = await componentCrates(c)
        for (const name of c.cargoUpdates ?? []) {
          if (c.crates.some((k) => k.name === name)) problems.push(`${c.id}: its build runs \`cargo update ${name}\`, so the ${name} it compiles in is not the one Cargo.lock pins`)
        }
        log(`${c.id}: ${c.crates.length} crates`)
      } catch (err) {
        problems.push(`${c.id}: ${err.message}`)
      }
    }
    log('yt-dlp and the installer…')
    const ytdlp = await ytdlpComponents(engines, problems)
    const installer = await installerComponents(problems)
    log('checking every licence file…')
    await checkFiles([...components, ...ytdlp, ...installer], problems)
    if (problems.length) throw new Error(`the lock was not written:\n  - ${[...new Set(problems)].join('\n  - ')}`)
    log('making the source archives…')
    await recordSources('ffmpeg', components, log)
    await recordSources('ytdlp', ytdlp, log)
    await recordSources('installer', installer, log)
    const byId = (a, b) => a.id.localeCompare(b.id)
    const lock = {
      lockVersion: 1,
      comment:
        'The components inside the engines and the installer, and the sources of the copyleft ones. `npm run sources -- --update` (maintainers) rewrites it after `npm run engines:update`; review the diff. Do not edit by hand.',
      ffmpeg: {
        buildRepo: BUILDS_REPO,
        buildCommit: ff.buildCommit,
        build: `${BUILD.target}-${BUILD.variant}`,
        compiler: built.compiler,
        libraries: want,
        systemLibraries: system,
        components: components.sort(byId).map(tidy)
      },
      ytdlp: { tag: engines.engines['yt-dlp'].tag, components: ytdlp.sort(byId).map(tidy) },
      installer: { electronBuilder: PLUGINS.electronBuilder, components: installer.sort(byId).map(({ downloads, ...c }) => tidy(c)) }
    }
    writeFileSync(SOURCES_LOCK, JSON.stringify(lock, null, 2) + '\n')
    readSourcesLock()
    const n = allComponents(lock).length
    const src = lockSources(lock).map((x) => x.s)
    log(
      `wrote scripts/sources.lock.json: ${n} components, ${lockCrates(lock).length} Rust crates, ${src.length} source archives (${(src.reduce((a, s) => a + s.size, 0) / 1048576).toFixed(0)} MB unpacked)`
    )
  } finally {
    await dropClones()
    rmSync(work, { recursive: true, force: true })
  }
}

/* ---------------------------------------------------------------------------------- */
/* npm run sources: the zip                                                            */
/* ---------------------------------------------------------------------------------- */

/** BILESEN-KAYNAKLARI.txt: what the zip holds, what it does not, and what each archive in it is. */
export function indexText({ version, lock }) {
  const title = `YAKALA ${version} - BİLEŞEN KAYNAKLARI / COMPONENT SOURCES`
  const kurulum = `Yakala-${version}-Kurulum.zip`
  const lines = [
    title,
    '='.repeat(title.length),
    '',
    "Bu zip, Yakala'nın içindeki şu bileşenlerin kaynak kodunu içerir: FFmpeg'e bağlanan GPL, LGPL ve",
    "MPL lisanslı kütüphaneler (ffmpeg\\), FFmpeg'in kütüphanelerindeki MPL lisanslı Rust paketleri",
    "(ffmpeg\\crates\\), yt-dlp derlemesinin GPL lisanslı parçaları (yt-dlp\\) ve kurulum programının",
    'LGPL lisanslı eklentileri (kurulum\\). Her arşiv, kurulumdaki bileşenin derlendiği sürümün',
    "kaynağıdır; .crate dosyaları, crates.io'nun verdiği gzip ile sıkıştırılmış tar arşivleridir.",
    "Bileşenlerin tam listesi, lisansları ve adresleri Yakala'nın lisans klasöründedir",
    '(licenses\\ffmpeg\\COMPONENTS.txt, licenses\\yt-dlp\\COMPONENTS.txt, licenses\\KAYNAK-KODU.txt).',
    "Electron'un ffmpeg.dll dosyasının ve yt-dlp'nin içindeki öteki bileşenlerin kaynak kodu bu zip'te",
    'yoktur; nerede olduğu README.txt ve KAYNAK-KODU.txt dosyalarında yazar.',
    '',
    `Yakala'yı başka birine verirken bu zip'i ${kurulum} ile birlikte ver; USB bellekle`,
    'verirken de ikisini birlikte ver.',
    '',
    'This zip holds the source code of these components inside Yakala: the GPL, LGPL and MPL libraries',
    "linked into FFmpeg (ffmpeg\\), the MPL Rust crates in FFmpeg's libraries (ffmpeg\\crates\\), the",
    "GPL parts of yt-dlp's build (yt-dlp\\) and the installer's LGPL plug-ins (kurulum\\). Each archive",
    'is the source of the exact version in the installer; a .crate file is a gzip-compressed tar',
    "archive, as crates.io serves it. The full list of components with their licences and addresses is",
    "in Yakala's licence folder (licenses\\ffmpeg\\COMPONENTS.txt, licenses\\yt-dlp\\COMPONENTS.txt,",
    "licenses\\KAYNAK-KODU.txt). The sources of Electron's ffmpeg.dll and of yt-dlp's other components",
    'are not in this zip; README.txt and KAYNAK-KODU.txt say where they are.',
    '',
    `Whenever you give Yakala to someone, give this zip together with ${kurulum}, also`,
    'when you hand them over on a USB stick.',
    ''
  ]
  for (const [group, c] of allComponents(lock)) {
    if (!c.sources?.length) continue
    lines.push('-'.repeat(100), `${c.name}  (${c.licence})`)
    for (const s of c.sources) lines.push(`  ${GROUPS[group]}\\${s.file}`)
    lines.push(`  from: ${c.svn ? `${c.svn}/${c.path} r${c.rev}` : s0(c)}`)
  }
  for (const k of lockCrates(lock)) {
    if (!k.sources?.length) continue
    lines.push('-'.repeat(100), `${k.name} ${k.version}  (${k.licence}), a Rust crate in ${k.in.map((c) => c.name).join(', ')}`)
    for (const s of k.sources) lines.push(`  ${GROUPS.ffmpeg}\\crates\\${s.file}`, `  from: ${s.url}`)
  }
  return lines.join('\n') + '\n'
}

const s0 = (c) => (c.sources?.[0]?.url && !c.commit ? c.sources.map((s) => s.url).join(', ') : `${c.repo} @ ${c.commit}`)

/** Makes sure every source of the lock is in the cache and matches it; returns [{ entry, path }], entry being its path in the zip. */
async function ensureSources(lock, log) {
  const work = tempDir()
  const items = lockSources(lock).map((x) => ({ ...x, path: join(cacheDir, ...x.dir.split('/'), x.s.file) }))
  try {
    return await pool(items, 4, async ({ c, s, dir, path }) => {
      const shown = `${dir}/${s.file}`
      if (existsSync(path)) {
        const d = await digest(path, { gunzip: !s.url })
        if (d.size === s.size && d.sha256 === s.sha256) return { entry: shown, path }
      }
      log(`${shown}…`)
      if (s.url) {
        const tmp = await downloadTo(s.url, path)
        const d = await digest(tmp)
        if (d.size !== s.size || d.sha256 !== s.sha256) {
          rmSync(tmp, { force: true })
          throw new Error(`${shown}: ${s.url} is ${d.size} bytes with SHA-256 ${d.sha256}; the lock says ${s.size} bytes, ${s.sha256}`)
        }
        renameSync(tmp, path)
      } else {
        const t = await makeSourceTar(c, work)
        if (t.size !== s.size || t.sha256 !== s.sha256) {
          rmSync(t.tar, { force: true })
          throw new Error(`${shown}: the source of ${c.name} is ${t.size} bytes with SHA-256 ${t.sha256}; the lock says ${s.size} bytes, ${s.sha256}`)
        }
        await gzipInto(t.tar, path)
        rmSync(t.tar, { force: true })
      }
      return { entry: shown, path }
    })
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

async function pack(log) {
  if (process.platform !== 'win32' || !existsSync(TAR)) throw new Error(`needs Windows' tar.exe (${TAR})`)
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
  const lock = readSourcesLock()
  const stale = sourcesLockProblems(lock, readLock(), electronBuilderVersion())
  if (stale.length) throw new Error(stale.join('; '))
  const files = await ensureSources(lock, log)
  const index = join(cacheDir, 'BILESEN-KAYNAKLARI.txt')
  writeFileSync(index, '\ufeff' + indexText({ version, lock }).replace(/\n/g, '\r\n'))
  mkdirSync(outDir, { recursive: true })
  const zip = join(outDir, componentsZipName(version))
  rmSync(zip, { force: true })
  const entries = ['BILESEN-KAYNAKLARI.txt', ...files.map((f) => f.entry)]
  execFileSync(TAR, ['-a', '-c', '-f', zip, '--options', 'zip:compression=store', '-C', cacheDir, ...entries], { stdio: 'inherit', windowsHide: true })
  const names = new Set(execFileSync(TAR, ['-t', '-f', zip], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split(/\r?\n/).filter(Boolean))
  const lacking = entries.filter((e) => !names.has(e))
  if (lacking.length) throw new Error(`${componentsZipName(version)} lacks ${lacking.join(', ')}`)
  const total = files.reduce((n, f) => n + statSync(f.path).size, 0)
  log(`${zip}: ${files.length} archives, ${(statSync(zip).size / 1048576).toFixed(1)} MB (${(total / 1048576).toFixed(1)} MB of archives)`)
}

async function main() {
  const log = (...a) => console.log('[sources]', ...a)
  try {
    if (process.argv.includes('--update')) await update(log)
    else await pack(log)
  } finally {
    rmSync(join(cacheDir, '.work'), { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`[sources] ${err.message}`)
    process.exit(1)
  })
}
