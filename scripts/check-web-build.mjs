// Exit 1 when the Windows launcher needs to rebuild the web application.
import { existsSync, globSync, readFileSync, statSync } from 'node:fs'

const index = 'apps/web/dist/index.html'
function current() {
  if (!existsSync(index)) return false
  const built = statSync(index).mtimeMs
  const inputs = globSync([
    'apps/web/src/**/*',
    'apps/web/index.html',
    'apps/web/vite.config.ts',
    'packages/contracts/**/*.ts',
    'package-lock.json',
  ])
  if (inputs.some((file) => statSync(file).mtimeMs > built)) return false
  const html = readFileSync(index, 'utf8')
  const assets = [...html.matchAll(/(?:href|src)="(\/assets\/[^"]+)"/g)]
  return (
    assets.length > 0 &&
    assets.every(([, path]) => existsSync('apps/web/dist' + path))
  )
}
if (!current()) process.exitCode = 1
