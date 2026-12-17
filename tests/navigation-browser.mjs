import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { Store } from '../apps/server/src/store.ts'
import { createApp } from '../apps/server/src/app.ts'
import { existsSync } from 'node:fs'
const s = new Store(':memory:', [
  { id: 'fallback', name: '备选目标', ipv4: '127.0.0.1', enabled: true },
  { id: 'original', name: '原目标', ipv4: '127.0.0.2', enabled: true },
])
function seed(targetId, label, n) {
  const id = s.add({ targetId, label, count: 1, timeoutMs: 1000 }, label)
  s.db
    .prepare(
      "UPDATE tasks SET status='succeeded',started=?,finished=? WHERE experimentId=?",
    )
    .run(Date.now() - 10000, Date.now() - 9000, id)
  s.insert(id, {
    seq: 1,
    ts: Date.now() - 9900,
    ms: n,
    lt: false,
    outcome: 'reply',
    raw: 'offline sample',
  })
  return id
}
const first = seed('original', '原目标 A 的记录', 10)
s.edit('original', '原目标 A', false)
seed('fallback', '实验 B', 9)
seed('fallback', '实验 C', 12)
seed('fallback', '实验 D', 23)
const { app } = createApp(s, 3187)
const base = await app.listen({ host: '127.0.0.1', port: 3187 })
let browser

try {
  browser = await chromium.launch({
    channel:
      process.env.NETSCOPE_BROWSER ||
      (existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe')
        ? 'chrome'
        : 'msedge'),
    headless: true,
  })
  const page = await browser.newPage()
  page.setDefaultTimeout(9000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const go = (path) => page.goto(base + '/#/' + path)
  const guarded = async (message) => {
    await page.getByRole('alert').filter({ hasText: message }).waitFor()
    assert.equal(await page.getByText('开始测量', { exact: true }).count(), 0)
  }
  await go('detail/' + first)
  await page.getByText('再次测量', { exact: true }).click()
  await guarded('原目标已停用')
  await page.getByText('新建其他实验', { exact: true }).click()
  const label = page.locator('input[maxlength="60"]')
  assert.equal(await label.inputValue(), '')
  await go('new?target=removed')
  await guarded('不在当前授权清单')
  await go('new?target=fallback&originalEndpoint=127.0.0.3')
  await guarded('已变更')
  await go(
    'new?target=fallback&tool=iperf3&protocol=tcp&originalEndpoint=127.0.0.1:5202',
  )
  await guarded('已变更')
  await go(
    'new?target=fallback&tool=iperf3&protocol=tcp&originalEndpoint=127.0.0.1:5201',
  )
  await page.locator('.form').waitFor()
  const chosen = (name) =>
    page
      .locator('.tools button[aria-pressed=true]')
      .filter({ hasText: name })
      .waitFor()
  await chosen('iPerf3')
  await go('new?tool=ping&count=1')
  await chosen('Ping')
  assert.equal(await page.getByRole('spinbutton').first().inputValue(), '1')
  await go('new?tool=iperf3')
  await chosen('iPerf3')
  await go('compare?a=2&b=3')
  const heading = (text) =>
    page.getByRole('heading', { name: text, exact: true }).waitFor()
  await heading('A · 实验 B')
  await go('compare?a=3&b=4')
  await heading('A · 实验 C')
  await heading('B · 实验 D')
  await page.goBack()
  await heading('A · 实验 B')
  await page.goForward()
  await heading('A · 实验 C')
  await page.getByRole('button', { name: '交换顺序' }).click()
  await heading('A · 实验 D')
  assert.equal(new URL(page.url()).hash, '#/compare?a=4&b=3')
  await page.reload()
  await heading('A · 实验 D')
  await go('history?tool=traceroute')
  const tool = page.getByLabel('测量工具')
  await tool.waitFor()
  assert.equal(await tool.inputValue(), 'traceroute')
  await page.getByRole('link', { name: '实验记录', exact: true }).click()
  await page.locator('tbody tr').nth(3).waitFor()
  assert.equal(await tool.inputValue(), '')
  const search = page.getByRole('searchbox')
  await search.fill('实验')
  await page.waitForURL((url) => url.hash.includes('q='))
  assert.ok(await search.evaluate((el) => el === document.activeElement))
  await search.pressSequentially(' D')
  await page.locator('tbody tr').nth(1).waitFor({ state: 'detached' })
  assert.equal(await search.inputValue(), '实验 D')
  await page.getByRole('button', { name: '重置' }).click()
  await page.locator('tbody tr').nth(3).waitFor()
  await go('history?tool=ping&page=2')
  await page.getByText(/第 2 \//).waitFor()
  assert.equal(await tool.inputValue(), 'ping')
  await page.goBack()
  await page.locator('tbody tr').nth(3).waitFor()
  assert.equal(await tool.inputValue(), '')
  assert.deepEqual(errors, [])
  assert.equal(s.db.prepare('SELECT count(*) n FROM experiments').get().n, 4)
  console.log(
    '重复目标校验、同页切换、前进后退、历史筛选与搜索通过，无测量提交',
  )
} finally {
  await browser?.close()
  await app.close()
}
