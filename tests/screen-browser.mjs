import { chromium } from 'playwright'
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { Store, root } from '../apps/server/src/store.ts'
import { createApp } from '../apps/server/src/app.ts'

const results = resolve(root, 'test-results')
mkdirSync(results, { recursive: true })
const folder = mkdtempSync(resolve(results, 'screen-'))
console.log(folder)
const store = new Store(':memory:', [
  { id: 'local', name: '本机回环', enabled: true, ipv4: '127.0.0.1' },
  { id: 'sample', name: '教学样本', enabled: true, ipv4: '192.0.2.5' },
])
// Fixtures never enter a live queue. These only exercise dashboard aggregation and PDF layout.
for (let k = 0; k < 6; k++) {
  const count = k === 5 ? 60 : 3
  const label = k === 5 ? '长名称排版验收'.repeat(8) + '<&>' : '离线样本 ' + k
  const id = store.add(
    { targetId: 'sample', label, count, timeoutMs: 1000 },
    'fixture-' + k,
  )
  const ts = Date.now() - (6 - k) * 2000000
  store.db.prepare('UPDATE experiments SET created=? WHERE id=?').run(ts, id)
  store.db
    .prepare(
      "UPDATE tasks SET status='succeeded',started=?,finished=?,adapter=? WHERE experimentId=?",
    )
    .run(ts, ts + count * 1000, k % 2 ? 'Wi-Fi' : 'Ethernet', id)
  for (let j = 0; j < count; j++)
    store.insert(id, {
      seq: j + 1,
      ts: ts + j * 1000,
      outcome: 'reply',
      ms: k === 5 ? 121 : k + 6,
      lt: false,
      raw: 'mock',
    })
}
const { app } = createApp(store, 3184)
const url = await app.listen({ host: '127.0.0.1', port: 3184 })
let browser, p
try {
  browser = await chromium.launch({
    channel:
      process.env.NETSCOPE_BROWSER ||
      (existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe')
        ? 'chrome'
        : 'msedge'),
    headless: true,
  })
  p = await browser.newPage({
    viewport: { width: 1440, height: 990 },
    acceptDownloads: true,
  })
  p.setDefaultTimeout(12000)
  const errors = []
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  const click = (name) => p.getByText(name, { exact: true }).first().click()
  const snap = async (name) => {
    await p.waitForTimeout(360)
    await p.screenshot({ path: resolve(folder, name + '.png'), fullPage: true })
  }
  await p.goto(url)
  await click('性能大屏')
  await click('浏览模拟数据')
  await p.locator('canvas').nth(1).waitFor()
  assert.equal(await p.locator('.metric').count(), 4)
  assert.equal(await p.locator('.export').count(), 0)
  await p.getByLabel('吞吐量与质量参数').selectOption({ index: 1 })
  assert.equal(await p.getByText('有线与无线对比').count(), 0)
  const alerts = p.locator('.board > section').filter({ hasText: '异常与提示' })
  await alerts.waitFor()
  assert.ok(
    (await alerts.boundingBox()).width >=
      (await p.locator('.twins').boundingBox()).width - 2,
  )
  await snap('demo')
  await p.getByRole('button', { name: '全屏展示' }).click()
  await p.locator('.board.full').waitFor()
  await snap('full')
  await p.getByRole('button', { name: '退出全屏' }).click()
  await p.getByLabel('吞吐量与质量参数').selectOption({ index: 0 })
  await p.locator('.seg').getByText('UDP 抖动', { exact: true }).click()
  await p.locator('.seg').getByText('路由跳数', { exact: true }).click()
  await p.getByLabel('切换主题').click()
  await snap('night')
  await p.setViewportSize({ width: 390, height: 844 })
  await snap('mobile')
  assert.ok(
    await p
      .locator('.board .log')
      .evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
  )
  assert.ok(await p.evaluate(() => document.body.scrollWidth <= innerWidth))
  await p.setViewportSize({ width: 1440, height: 990 })
  await p.getByLabel('切换主题').click()
  await click('退出演示')
  await p.getByLabel('大屏目标').selectOption('sample')
  await p.getByLabel('时间范围').selectOption('24')
  await p.locator('.seg').getByText('平均 RTT', { exact: true }).click()
  await p.getByText('6 组实验', { exact: true }).waitFor()
  await p
    .locator('.log')
    .getByText(/平均 RTT 达到/)
    .waitFor()
  await p.getByLabel('时延与路径参数').selectOption({ index: 1 })
  await p.getByText('最近 5 项', { exact: true }).waitFor()
  await p.locator('.log button').first().click()
  await p.waitForURL('**/detail/6?step=ping')
  const open = p.waitForEvent('popup')
  await click('报告预览')
  const preview = await open
  await preview.locator('table').waitFor()
  assert.equal(await preview.locator('tbody tr').count(), 60)
  assert.ok((await preview.locator('h1').textContent()).endsWith('<&>'))
  await preview.close()
  const dl = p.waitForEvent('download', { timeout: 45000 })
  await click('下载 PDF')
  const pdf = await dl
  assert.equal(pdf.suggestedFilename(), 'NetScope-6.pdf')
  await pdf.saveAs(resolve(folder, 'long.pdf'))
  assert.equal(
    readFileSync(resolve(folder, 'long.pdf')).subarray(0, 4).toString(),
    '%PDF',
  )
  await click('实验记录')
  await p
    .getByRole('button', { name: /下载实验 #/ })
    .first()
    .waitFor()
  assert.equal(await p.getByRole('button', { name: /下载实验 #/ }).count(), 6)
  assert.deepEqual(errors, [])
  assert.equal(store.list(1, '', '', '', '').total, 6)
  console.log(
    'Dashboard, offline mode, profiles, alerts, mobile, PDF preview and download passed',
  )
} catch (e) {
  if (p) {
    console.log((await p.locator('body').innerText()).slice(0, 900))
    await p.screenshot({ path: resolve(folder, 'failure.png'), fullPage: true })
  }
  throw e
} finally {
  await browser?.close()
  await app.close()
}
