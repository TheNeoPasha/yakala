/**
 * A download folder that cannot be created: an unplugged USB disk or a lost network drive is named
 * as such (the code stays 'permission'); any other reason keeps its own message. A file that another
 * program has open gets the words that say so, not "something unexpected".
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHttpEngineWith } from '../../src/main/engine/http'
import { fsError } from '../../src/main/engine/http/fsops'
import { createRateLimiter } from '../../src/main/core/limiter'
import type { HttpEngine, StartContext } from '../../src/main/contracts'
import { nullLogger } from '../../src/main/util/logger'
import { makeItem, makeTempDir, recorder, removeDir, testSettings } from './helpers'

let engine: HttpEngine
let base: string

const ctx = (): StartContext => ({ settings: testSettings(), limiter: createRateLimiter(0) })

/** A drive letter this computer does not have. */
function missingDrive(): string {
  for (const letter of 'QZYXWVUTSRPONMLKJIHGF') if (!existsSync(`${letter}:\\`)) return `${letter}:`
  throw new Error('every drive letter is in use')
}

beforeAll(async () => {
  engine = createHttpEngineWith({ log: nullLogger, tempDir: '' }, { retryDelaysMs: [10], hostCapMs: 0 })
  base = await makeTempDir('folders')
})

afterAll(async () => {
  await engine.dispose()
  await removeDir(base)
})

describe('a download folder that cannot be created', () => {
  it('on a drive that is not there: says which drive', async () => {
    const drive = missingDrive()
    const task = engine.start(makeItem('http://127.0.0.1:9/klip.mp4', `${drive}\\Yakala Videoları`), ctx(), recorder().cb)
    await expect(task.done).rejects.toMatchObject({ code: 'permission', message: `The drive ${drive} is not available` })
  })

  it('for another reason (a file is in the way): keeps its own message', async () => {
    const file = join(base, 'bir dosya')
    await writeFile(file, 'x')
    const task = engine.start(makeItem('http://127.0.0.1:9/klip.mp4', join(file, 'Yakala')), ctx(), recorder().cb)
    await expect(task.done).rejects.toMatchObject({ code: 'permission', message: expect.not.stringContaining('drive') })
  })
})

it('a file that another program has open', () => {
  const e = Object.assign(new Error('EBUSY: resource busy or locked, open'), { code: 'EBUSY' })
  expect(fsError(e, 'writing the file')).toMatchObject({ code: 'permission', message: 'Another program has the file open (writing the file)' })
})
