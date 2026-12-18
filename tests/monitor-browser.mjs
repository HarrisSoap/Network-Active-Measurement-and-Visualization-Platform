import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs'
import { resolve } from 'node:path'
import { Store, root } from '../apps/server/src/store.ts'
import { createApp } from '../apps/server/src/app.ts'
mkdirSync(resolve(root, 'test-results'), { recursive: true })
const dir = mkdtempSync(resolve(root, 'test-results', 'monitor-'))
const live = process.argv.includes('--live')
const s = new Store(':memory:', [
  { id: 'loopback', name: '本机回环', ipv4: '127.0.0.1', enabled: true },
])
const { app, monitor } = createApp(
  s,
  3197,
  live
    ? undefined
    : async (ip) =>
        ip === '8.8.8.8'
          ? { outcome: 'timeout', ms: null, raw: '', lt: false }
          : { outcome: 'reply', ms: 12, lt: false, raw: '' },
)
const url = await app.listen({ host: '127.0.0.1', port: 3197 })
let browser
try {
  monitor.start()
  browser = await chromium.launch({
    channel:
      process.env.NETSCOPE_BROWSER ||
      (existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe')
        ? 'chrome'
        : 'msedge'),
    headless: true,
  })
  const p = await browser.newPage({ viewport: { width: 1366, height: 870 } })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(url)
  const panel = p.locator('.monitor')
  await panel.getByText(/最近一轮/).waitFor({ timeout: 22000 })
  assert.equal(await panel.locator('.station').count(), 4)
  console.log(dir, JSON.stringify(monitor.snapshot().rounds))
  await panel.locator('.station').first().click()
  await panel.getByRole('button', { name: '探测丢包率' }).click()
  await panel.locator('canvas').waitFor()
  await p.screenshot({ path: resolve(dir, 'desktop.png') })
  await panel.getByRole('button', { name: '暂停监测' }).click()
  await panel.getByText('已暂停').waitFor()
  await p.reload()
  await panel.getByText('已暂停').waitFor()
  await p.setViewportSize({ width: 375, height: 850 })
  await panel.locator('.station').last().click()
  await p.screenshot({ path: resolve(dir, 'mobile.png') })
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  )
  assert.equal(monitor.snapshot().rounds.length, 1)
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await app.close()
}
