/**
 * Entry point of Yakala.mcpb, the bundle that AI apps with MCP Bundles (Claude Desktop …) install from one
 * file. scripts/make-mcpb.mjs packs it together with a copy of mcp/yakala-mcp.mjs.
 *
 * The bridge belongs to the app: the two speak the same local API when they come from one install. So this
 * serves the bridge of the Yakala that is installed on this computer. Without one, or with one from before
 * 1.0.6 (its bridge cannot be served from outside), it serves the copy in the bundle: that copy lists its tools
 * on any computer, and a call without Yakala says where to get it.
 *
 * It runs inside the process the AI app started and uses that process's stdin and stdout. It starts no second
 * process for the bridge: not every host gives an extension real pipes that a child could inherit.
 */
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** The bridge of the installed app. The installer has no choice of folder (electron-builder.yml: oneClick, per user). */
const installed = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Programs', 'yakala', 'resources', 'mcp', 'yakala-mcp.mjs') : ''
const bundled = join(dirname(fileURLToPath(import.meta.url)), 'yakala-mcp.mjs')

/**
 * A bridge that can be served from outside; undefined for one that cannot or does not load. While Yakala updates
 * itself, its bridge is away or half written for a moment.
 */
async function load(file) {
  try {
    const bridge = await import(pathToFileURL(file).href)
    return typeof bridge.serveStdio === 'function' ? bridge : undefined
  } catch {
    return undefined
  }
}

const bridge = (installed && existsSync(installed) && (await load(installed))) || (await load(bundled))
bridge.serveStdio()
