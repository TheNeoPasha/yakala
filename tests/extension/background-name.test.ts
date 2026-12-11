/**
 * Every version of the extension has a new file name for its background. Chromium keeps a background by its file name:
 * after an update with the browser closed it would start the old one under the new manifest, and the extension could never
 * renew itself again (that this is so, and that the new name helps: self-update.e2e.test.ts, in a real Chromium).
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'

const EXT = resolve(__dirname, '..', '..', 'extension')
const manifest = JSON.parse(readFileSync(join(EXT, 'manifest.json'), 'utf8')) as { version: string; background: { service_worker: string; type: string } }
const name = `background-${manifest.version}.js`

it('the background’s file is called after the version: raised the version? rename the file and the entry in the manifest', () => {
  expect(manifest.background).toEqual({ service_worker: name, type: 'module' })
  expect(readdirSync(EXT).filter((f) => /^background-/.test(f))).toEqual([name])
})

it('that file only starts the code, which is in background.js', () => {
  const code = readFileSync(join(EXT, name), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .trim()
  expect(code).toBe("import './background.js'")
})
