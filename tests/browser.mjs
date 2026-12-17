import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, existsSync, mkdtempSync } from 'node:fs'
import { resolve } from 'node:path'
import { Store, root } from '../apps/server/src/store.ts'
import { createApp } from '../apps/server/src/app.ts'
const results = resolve(root, 'test-results')
mkdirSync(results, { recursive: true })
const file = resolve(mkdtempSync(resolve(results, 'run-')), 'loopback.sqlite')
const allow = [
  { id: 'loopback', ipv4: '127.0.0.1', name: '本机回环', enabled: true },
]
const store = new Store(file, allow)
const { app, queue } = createApp(store, 3177)
const url = await app.listen({ host: '127.0.0.1', port: 3177 })
queue.recover()
let browser, p
const errors = []
try {
  const channel =
    process.env.NETSCOPE_BROWSER ||
    (existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe')
      ? 'chrome'
      : 'msedge')
  browser = await chromium.launch({ channel, headless: true })
  p = await browser.newPage({
    viewport: { width: 1380, height: 900 },
    acceptDownloads: true,
  })
  p.setDefaultTimeout(30000)
  p.on('pageerror', (e) => {
    console.error(e.message)
    errors.push(e.message)
  })
  p.on('console', (m) => {
    if (m.type() === 'error') console.log(m.text())
  })
  const snap = (name) =>
    p.screenshot({ path: resolve(results, name + '.png'), fullPage: true })
  const click = async (name) =>
    p.getByText(name, { exact: true }).first().click()
  await p.goto(url)
  await p.getByRole('heading', { name: '测量概览' }).waitFor()
  await snap('empty')
  const create = async (count) => {
    await click('新建实验')
    const n = p.getByRole('spinbutton')
    await n.fill(String(count))
    await n.blur()
    await click('开始测量')
    await p.locator('.status').first().waitFor()
  }
  await create(20)
  await p
    .getByText(/1 \/ 20 次已发送|2 \/ 20 次已发送/)
    .first()
    .waitFor()
  await p.reload()
  await p.locator('.status.succeeded').waitFor()
  const run = store.get(1)
  console.log(
    'ICMP',
    run.source,
    run.samples.map((s) => [s.outcome, s.ms, s.lt]),
  )
  assert.equal(run.samples.length, 20)
  assert.ok(run.samples.every((s) => s.outcome === 'reply'))
  await p.waitForSelector('canvas')
  await snap('detail')
  await click('采样明细')
  assert.equal(await p.locator('tbody tr').count(), 20)
  await click('原始输出')
  assert.match(await p.locator('pre').innerText(), /127\.0\.0\.1/)
  const download = p.waitForEvent('download')
  await click('导出 CSV')
  const csv = readFileSync(await (await download).path(), 'utf8')
  assert.equal(csv.trim().split(/\r?\n/).length, 21)
  assert.ok(csv.includes('本机回环'))
  await click('测量概览')
  await create(2)
  await p.locator('.status.succeeded').waitFor()
  await click('测量概览')
  await p.waitForSelector('canvas')
  await snap('overview')
  await create(12)
  await p
    .getByText(/1 \/ 12 次已发送|2 \/ 12 次已发送/)
    .first()
    .waitFor()
  await click('停止实验')
  await p.locator('.status.cancelled').waitFor()
  assert.ok(store.get(3).samples.length < 12)
  await click('实验记录')
  const boxes = p.locator('tbody input:enabled')
  await boxes.nth(0).check()
  await boxes.nth(1).check()
  await click('对比实验')
  await p.waitForSelector('canvas')
  await snap('compare')
  await click('目标管理')
  await click('编辑')
  await p.locator('dialog input.field').fill('回环测试')
  await click('保存修改')
  await p.locator('tbody').getByText('回环测试').waitFor()
  assert.equal(store.get(1).targetName, '本机回环')
  await click('测量概览')
  await p.setViewportSize({ width: 390, height: 844 })
  await p.waitForTimeout(350)
  await snap('mobile')
  assert.equal(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    true,
  )
  assert.deepEqual(errors, [])
  console.log(
    'Chrome: real Ping, progress, reload, CSV, cancel, compare, target snapshot, mobile OK',
  )
} catch (e) {
  if (p) {
    console.error((await p.locator('body').innerText()).slice(0, 1000))
    await p.screenshot({ path: resolve(results, 'failure.png') })
  }
  throw e
} finally {
  await browser?.close()
  await app.close()
}
const reopened = new Store(file, allow)
assert.equal(reopened.get(1).samples.length, 20)
assert.equal(reopened.get(3).status, 'cancelled')
reopened.db.close()
console.log('SQLite reopen OK')
