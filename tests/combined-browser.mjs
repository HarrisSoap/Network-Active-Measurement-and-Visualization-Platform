import { createServer } from 'node:net'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, existsSync, mkdtempSync } from 'node:fs'
import { resolve } from 'node:path'
import { Store, root } from '../apps/server/src/store.ts'
import { createApp } from '../apps/server/src/app.ts'
const results = resolve(root, 'test-results')
mkdirSync(results, { recursive: true })
const folder = mkdtempSync(resolve(results, 'combined-')),
  file = resolve(folder, 'combined.sqlite')
const allow = [
  {
    id: 'loopback',
    name: '本机回环',
    ipv4: '127.0.0.1',
    enabled: true,
    iperfPort: 19565,
  },
]
const store = new Store(file, allow)
const { app, queue } = createApp(store, 3181)
const url = await app.listen({ port: 3181, host: '127.0.0.1' })
queue.recover()
const blocker = createServer()
let browser, p
try {
  const channel =
    process.env.NETSCOPE_BROWSER ||
    (existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe')
      ? 'chrome'
      : 'msedge')
  browser = await chromium.launch({ channel, headless: true })
  p = await browser.newPage({
    viewport: { width: 1410, height: 860 },
    acceptDownloads: true,
  })
  p.setDefaultTimeout(18000)
  const errors = []
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.log('pageerror', e.message)
  })
  const click = async (name) =>
    p.getByText(name, { exact: true }).first().click()
  const snap = async (name) => {
    await p.waitForTimeout(300)
    await p.screenshot({ path: resolve(folder, name + '.png'), fullPage: true })
  }

  console.log(folder)

  await p.goto(url)
  await click('组合测量')
  const check = p.getByLabel('包含 iPerf3')
  await check.uncheck()
  await p.getByLabel('包含 Traceroute').uncheck()
  assert.ok(await p.getByRole('button', { name: '开始测量' }).isDisabled())
  await p.getByLabel('包含 Traceroute').check()
  await check.check()
  const fill = async (index, n) => {
    const field = p.getByRole('spinbutton').nth(index)
    await field.fill(String(n))
    await field.blur()
  }
  await fill(0, 3)
  await fill(1, 4)
  await fill(2, 5)
  await p.getByLabel('传输协议').selectOption('udp')
  await p.getByLabel('数据方向').selectOption('reverse')
  await p.evaluate(() => window.scrollTo(0, 0))
  await snap('create')
  const step = (tool) =>
    p.getByRole('button', { name: '查看 ' + tool, exact: true })
  await click('开始测量')
  await p.waitForURL('**/#/detail/1')
  await step('Ping').waitFor()
  await p.reload()
  await p
    .locator('.steps button[aria-pressed=true]')
    .filter({ hasText: 'iPerf3' })
    .waitFor()
  await p.locator('canvas').waitFor()
  assert.equal(store.get(1).status, 'running')
  await snap('progress')
  await p.locator('.heading .succeeded').waitFor()
  const r = store.get(1)
  assert.equal(r.tool, 'combined')
  assert.equal(r.tasks[0].samples.length, 3)
  assert.equal(r.tasks[1].traceEnd, 'reached')
  assert.ok(r.tasks[2].iperf.summary.receivedBps > 0)
  assert.equal(r.tasks[2].iperf.direction, 'reverse')
  assert.ok(r.tasks.every((x, i) => !i || x.started >= r.tasks[i - 1].finished))
  console.log(
    r.tasks.map((t) => [t.tool, t.status, t.finished - t.started]),
    r.tasks[2].iperf.summary,
  )
  await step('Traceroute').click()
  await p.locator('.node').nth(1).waitFor()
  await snap('trace')
  await step('iPerf3').click()
  await p.locator('canvas').waitFor()
  await snap('analysis')
  await p.goto(url + '/#/')
  await click('查看曲线')
  await p
    .locator('.steps button[aria-pressed=true]')
    .filter({ hasText: 'iPerf3' })
    .waitFor()
  await p.setViewportSize({ width: 390, height: 860 })
  await snap('mobile')
  assert.ok(await p.evaluate(() => document.body.scrollWidth <= innerWidth))
  await p.setViewportSize({ width: 1410, height: 860 })
  const download = async (name) => {
    const pending = p.waitForEvent('download')
    await click(name)
    return readFileSync(await (await pending).path(), 'utf8')
  }
  const csv = await download('导出汇总 CSV')
  assert.equal(csv.split('\r\n').length, 4)
  assert.ok(csv.includes(String(r.tasks[2].iperf.summary.receivedBps)))
  assert.match(await download('导出分项 CSV'), /分段速率/)
  await click('再次测量')
  assert.equal(await p.getByLabel('数据方向').inputValue(), 'reverse')
  assert.equal(await p.getByRole('spinbutton').first().inputValue(), '3')
  // The test owns the conflicting listener and binds it to loopback only.
  await new Promise((resolve, reject) =>
    blocker.once('error', reject).listen(19565, '127.0.0.1', resolve),
  )
  await click('开始测量')
  await p.waitForURL('**/#/detail/2')
  await p.locator('.heading .partial').waitFor()
  assert.deepEqual(
    store.get(2).tasks.map((t) => t.status),
    ['succeeded', 'succeeded', 'failed'],
  )
  await snap('partial')
  await new Promise((resolve) => blocker.close(resolve))
  await click('单独重试 iPerf3')
  await p.waitForURL('**/#/detail/3')
  await p.locator('.heading .succeeded').waitFor()
  assert.equal(store.get(3).retryOf, 2)
  await click('返回原组合实验 #2')
  await p.getByText(/重试 #3/).waitFor()
  assert.equal(store.get(2).status, 'partial')
  await p.goto(url + '/#/history')
  await p.getByLabel('测量工具').selectOption('combined')
  await p.waitForFunction(
    () => document.querySelectorAll('tbody tr').length === 2,
  )
  await snap('history')
  await p.locator('tbody input[type=checkbox]').first().check()
  await p.locator('tbody input[type=checkbox]').last().check()
  await p.locator('button').filter({ hasText: /对比/ }).last().click()
  await p.waitForURL(/#\/compare/)
  await click('交换顺序')
  await p.getByText('iPerf3 对比', { exact: true }).waitFor()
  await snap('compare')
  await p.goto(url + '/#/new?tool=combined')
  await check.uncheck()
  await click('开始测量')
  await p.waitForURL('**/#/detail/4')
  await click('停止实验')
  await p.locator('.heading .cancelled').waitFor()
  assert.deepEqual(
    store.get(4).tasks.map((t) => t.status),
    ['cancelled', 'cancelled'],
  )
  assert.deepEqual(errors, [])
} catch (e) {
  if (p) {
    await p.screenshot({ path: resolve(folder, 'failure.png'), fullPage: true })
    console.log((await p.locator('body').innerText()).slice(-650))
  }
  throw e
} finally {
  if (blocker.listening) blocker.close()
  await browser?.close()
  await app.close()
}
const reopened = new Store(file, allow)
assert.equal(reopened.get(2).retries[0].id, 3)
assert.ok(reopened.get(1).tasks[2].iperf.summary.receivedBps > 0)
reopened.db.close()
console.log('Combined browser acceptance passed')
