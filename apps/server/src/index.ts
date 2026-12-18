import { spawn } from 'node:child_process'
import { Store } from './store.ts'
import { createApp } from './app.ts'

const port = 3000,
  host = '127.0.0.1',
  url = 'http://127.0.0.1:3000/'
function open() {
  if (
    process.platform === 'win32' &&
    process.argv.includes('--open') &&
    !process.env.NETSCOPE_NO_OPEN
  )
    spawn('explorer.exe', [url], {
      windowsHide: true,
      detached: true,
      stdio: 'ignore',
    })
      .on('error', () => console.log(url))
      .unref()
}
const checkOnly = process.argv.includes('--check')
// Check the running instance before opening and migrating the shared database.
async function checkExisting() {
  const running = (await fetch(url + 'api/v1/capabilities', {
    signal: AbortSignal.timeout(1500),
  })
    .then((r) => r.json())
    .catch(() => null)) as { targets?: unknown; monitor?: boolean } | null
  if (!Array.isArray(running?.targets)) return false
  if (!running.monitor) {
    console.error(
      '旧版 NetScope 正在运行，尚不支持自动监测。请等实验结束，在原启动窗口按 Ctrl+C，再重新启动新版。',
    )
    process.exitCode = 1
  } else {
    console.log('NetScope 已运行', url)
    if (!checkOnly) open()
  }
  return true
}
async function start() {
  if (!checkOnly && (await checkExisting())) return
  const store = new Store(checkOnly ? ':memory:' : undefined)
  const { app, queue, monitor } = createApp(store, port)
  try {
    await app.listen({ port, host })
    queue.recover()
    if (checkOnly) {
      const index = await fetch(url),
        meta = await fetch(url + 'api/v1/capabilities')
      if (!index.ok || !(await index.text()).includes('NetScope') || !meta.ok)
        throw Error('启动检查失败')
      console.log('NetScope OK · HTML + API + SQLite')
      await app.close()
    } else {
      monitor.start()
      console.log('NetScope · ' + url + '  按 Ctrl+C 停止服务')
      open()
      for (const sig of ['SIGINT', 'SIGTERM'] as const)
        process.once(sig, async () => {
          await app.close()
        })
    }
  } catch (e) {
    await app.close()
    if ((e as NodeJS.ErrnoException).code === 'EADDRINUSE') {
      if (!(await checkExisting())) {
        console.error('本地 3000 端口已占用')
        process.exitCode = 1
      }
    } else throw e
  }
}
await start()
