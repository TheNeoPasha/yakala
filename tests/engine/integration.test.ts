/**
 * Production wiring: createEngine (src/main/engine/index.ts) with the real HTTP engine from
 * ./http — a direct file is classified as 'file' and downloaded byte-identically.
 */
import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { createEngine } from '../../src/main/engine'
import { fakeLimiter, mediaItem, recorder, settings, testLog } from './helpers/engine'
import { BUNDLED_BIN, haveBinaries, makeTestMedia, ROOT, startServer } from './helpers/media'

const run = haveBinaries() ? describe : describe.skip

run('createEngine (production wiring)', () => {
  it('direct MP4 → {type:"file"} → real HTTP engine download, SHA-256 identical', async () => {
    const base = join(ROOT, 'test-output', 'engine-integration')
    rmSync(base, { recursive: true, force: true })
    const media = await makeTestMedia(join(ROOT, 'test-output', 'engine-media'))
    const server = await startServer(media.dir)
    const engine = createEngine({ userDataDir: join(base, 'user'), bundledBinDir: BUNDLED_BIN, tempDir: join(base, 'tmp'), log: testLog })
    try {
      expect((await engine.init(() => {})).state).toBe('ready')
      const r = await engine.probe({ url: server.url + media.plainMp4 }, settings())
      expect(r).toMatchObject({ type: 'file', file: { filename: 'clip.mp4', resumable: true } })
      if (r.type !== 'file') return
      const out = join(base, 'out')
      mkdirSync(out, { recursive: true })
      const item = { ...mediaItem({ url: r.file.url, kind: 'file', title: r.file.filename }, out), kind: 'file' as const }
      const res = await engine.start(item, { settings: settings(), limiter: fakeLimiter() }, recorder()).done
      const sha = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex')
      expect(sha(res.filePath)).toBe(sha(join(media.dir, 'plain', 'clip.mp4')))
    } finally {
      await engine.dispose()
      await server.close()
      rmSync(base, { recursive: true, force: true })
    }
  }, 120_000)
})
