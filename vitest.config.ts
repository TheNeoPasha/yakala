import { resolve } from 'path'
import { configDefaults, defineConfig } from 'vitest/config'

/**
 * Each of these starts many of the real yt-dlps at once. With all of them side by side a computer is so busy that connections
 * time out. So they come after the others, and a few at a time.
 */
const WITH_YTDLP = ['tests/engine/hands-*.test.ts', 'tests/engine/*-offline.test.ts']

export default defineConfig({
  resolve: {
    alias: { '@shared': resolve(__dirname, 'src/shared') }
  },
  test: {
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Test files run in parallel with yt-dlp, local servers and browsers: 1 s polls are too tight.
    expect: { poll: { timeout: 10_000 } },
    projects: [
      {
        extends: true,
        test: { name: 'tests', include: ['tests/**/*.test.ts'], exclude: [...configDefaults.exclude, ...WITH_YTDLP], sequence: { groupOrder: 0 } }
      },
      { extends: true, test: { name: 'yt-dlp', include: WITH_YTDLP, maxWorkers: 3, sequence: { groupOrder: 1 } } }
    ]
  }
})
