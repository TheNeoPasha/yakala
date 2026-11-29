/**
 * Engine facade: yt-dlp (+ffmpeg/deno) for media, the multi-connection HTTP engine for files.
 *
 *   const engine = createEngine({ userDataDir, bundledBinDir, tempDir, log, nodeRuntime, netFetch, proxy })
 *   await engine.init(onStatus)   // copies/downloads binaries, never throws
 *
 * The shell passes `netFetch: createChromiumFetch(…)` (Electron's net.request on a session of its own)
 * and `proxy: () => settings.proxy`, so setup and updates of the engines go through the user's proxy,
 * else HTTPS_PROXY / HTTP_PROXY / ALL_PROXY, else the Windows proxy settings.
 *
 * At a Windows session end, when before-quit and dispose() never run, the shell calls
 * `engine.disposeSync()`: the temporary files with the video details and the browser's cookies go
 * at once.
 *
 * The logic lives in ./ytdlp/facade.ts (createEngineWith), which tests drive with a fake HttpEngine.
 */
import type { EngineOptions } from '../contracts'
import { createHttpEngine } from './http'
import { createEngineWith, type AppEngine, type EngineNetOptions } from './ytdlp/facade'

export const createEngine = (opts: EngineOptions & EngineNetOptions): AppEngine => createEngineWith(opts, { createHttpEngine })

export { createEngineWith }
export { createChromiumFetch, type ChromiumNet } from './binaries/chromium-net'
export type { AppEngine, EngineDeps, EngineNetOptions } from './ytdlp/facade'
