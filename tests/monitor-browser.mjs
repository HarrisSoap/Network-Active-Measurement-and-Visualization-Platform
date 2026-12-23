import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs'
import { resolve } from 'node:path'
import { Store, root } from '../apps/server/src/store.ts'
import { createApp } from '../apps/server/src/app.ts'
import { parseHop } from '../apps/server/src/trace.ts'
mkdirSync(resolve(root, 'test-results'), { recursive: true })
const dir = mkdtempSync(resolve(root, 'test-results', 'monitor-'))
const live = process.argv.includes('--live')
let sample = 0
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
          : {
              outcome: 'reply',
              ms: ip === '223.5.5.5' ? [8, 11, 17][sample++ % 3] : 20,
              lt: false,
              raw: '',
            },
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
  const route = p.locator('section[aria-label="路由路径"]')
  p.setDefaultTimeout(8000)
  await panel.getByText(/最近一轮/).waitFor({ timeout: 22000 })
  assert.equal(await panel.locator('.station').count(), 4)
  console.log(dir, JSON.stringify(monitor.snapshot().rounds))
  await panel.locator('.station').first().click()
  const stats = p.locator('.cards .stat')
  const values = () =>
    stats
      .locator('.number')
      .evaluateAll((els) => els.map((el) => el.firstChild.textContent.trim()))
  if (!live) {
    assert.deepEqual(await values(), ['12', '0.0', '8', '17'])
    assert.match(await stats.first().innerText(), /223\.5\.5\.5/)
    await panel.locator('.station').nth(1).click()
    assert.deepEqual(await values(), ['20', '0.0', '20', '20'])
    assert.match(await route.innerText(), /119\.29\.29\.29/)
    await panel.locator('.station').nth(1).click()
    assert.match(await stats.first().innerText(), /暂无测量/)
    await panel.locator('.station').first().click()
  }
  await panel.getByRole('button', { name: '探测丢包率' }).click()
  await panel.locator('canvas').waitFor()
  await p.screenshot({ path: resolve(dir, 'desktop.png') })
  await panel.getByRole('button', { name: '暂停监测' }).click()
  await panel.getByText('已暂停').waitFor()
  await p.reload()
  await panel.getByText('已暂停').waitFor()
  await p.setViewportSize({ width: 375, height: 850 })
  await panel.locator('.station').last().click()
  if (!live) {
    assert.deepEqual(await values(), ['—', '100.0', '—', '—'])
    assert.match(await stats.first().innerText(), /8\.8\.8\.8/)
  }
  await p.screenshot({ path: resolve(dir, 'mobile.png') })
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  )
  assert.equal(monitor.snapshot().rounds.length, 1)
  if (!live) {
    await route.getByText('追踪路径', { exact: true }).click()
    assert.equal(await p.getByLabel('IPv4 地址').inputValue(), '8.8.8.8')
    await p.getByText('保存并选用').click()
    await p.waitForURL('**/#/new?tool=traceroute*')
    const targetId = await p.locator('#run-target').inputValue()
    assert.equal(s.targets().find((t) => t.id === targetId)?.ipv4, '8.8.8.8')
    const id = s.add(
      {
        targetId,
        tool: 'traceroute',
        label: '站点路径',
        timeoutMs: 1000,
        maxHops: 20,
      },
      'monitor-route-test',
    )
    s.appendHop(id, parseHop('1 10.0.0.1 1 ms 2 ms 3 ms', 'linux'))
    s.appendHop(id, parseHop('2 8.8.8.8 12 ms 13 ms 14 ms', 'linux'))
    s.db
      .prepare("UPDATE tasks SET status='succeeded' WHERE experimentId=?")
      .run(id)
    await p.goto(url)
    await route.locator('.node').first().waitFor()
    assert.equal(await route.locator('.node').count(), 3)
    await panel.locator('.station').first().click()
    assert.equal(await route.locator('.node').count(), 0)
    assert.match(await route.innerText(), /223\.5\.5\.5/)
    await panel.locator('.station').last().click()
    assert.equal(await route.locator('.node').count(), 3)
    assert.match(await route.innerText(), /8\.8\.8\.8/)
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    )
    await route.getByText('重新追踪').click()
    await p.waitForURL('**/#/new?tool=traceroute*')
    assert.equal(await p.locator('#run-target').inputValue(), targetId)
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await app.close()
}
