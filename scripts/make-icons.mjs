// Renders resources/icon.svg into every PNG the app, installer and browser extension need.
// Usage: npm run icons
import sharp from 'sharp'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const svg = readFileSync(resolve(root, 'resources/icon.svg'))

const targets = [
  ['resources/icon.png', 512],
  ['build/icon.png', 512],
  ['resources/tray.png', 32],
  ['resources/tray@2x.png', 64],
  ['extension/icons/icon16.png', 16],
  ['extension/icons/icon32.png', 32],
  ['extension/icons/icon48.png', 48],
  ['extension/icons/icon128.png', 128]
]

for (const [rel, size] of targets) {
  const out = resolve(root, rel)
  mkdirSync(dirname(out), { recursive: true })
  await sharp(svg, { density: Math.max(72, Math.ceil((72 * size) / 512) * 4) })
    .resize(size, size)
    .png()
    .toFile(out)
  console.log('wrote', rel, size)
}
