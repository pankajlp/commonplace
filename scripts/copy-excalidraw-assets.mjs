import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
for (const folder of ['excalidraw-assets', 'excalidraw-assets-dev']) {
  const source = join(root, `node_modules/@excalidraw/excalidraw/dist/${folder}`)
  const target = join(root, `public/${folder}`)
  if (!existsSync(source)) throw new Error(`Excalidraw assets are missing: ${folder}. Run npm install first.`)
  rmSync(target, { recursive: true, force: true })
  mkdirSync(dirname(target), { recursive: true })
  cpSync(source, target, { recursive: true })
}
