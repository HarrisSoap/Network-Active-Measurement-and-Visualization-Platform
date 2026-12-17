import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Store, root } from '../apps/server/src/store.ts'
import { createApp } from '../apps/server/src/app.ts'
import { stats } from '../packages/contracts/index.ts'

const live = process.argv.includes('--baidu')
const domain = live ? 'www.baidu.com' : 'example.test'
const count = live ? 3 : 1
const results = resolve(root, 'test-results')
mkdirSync(results, { recursive: true })
const dir = mkdtempSync(resolve(results, 'domain-'))
const file = resolve(dir, 'experiments.sqlite')
const allow = [
  { id: 'loopback', name: '本机回环', ipv4: '127.0.0.1', enabled: true },
]
const s = new Store(file, allow)
let answers = ['192.0.2.10', '192.0.2.11']
const { app } = createApp(
  s,
  3195,
  live
    ? undefined
    : async () => ({ outcome: 'reply', raw: 'mock', ms: 2, lt: false }),
  undefined,
  undefined,
  live ? undefined : async () => answers,
)
const url = await app.listen({ host: '127.0.0.1', port: 3195 })
let browser, ip
console.log(dir)
try {
  browser = await chromium.launch({
    channel:
      process.env.NETSCOPE_BROWSER ||
      (existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe')
        ? 'chrome'
        : 'msedge'),
    headless: true,
  })
  const page = await browser.newPage({ viewport: { width: 1366, height: 870 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(12000)
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click()
  const snap = (name) =>
    page.screenshot({ path: resolve(dir, name + '.png'), fullPage: true })
  await page.goto(url + '/#/new?tool=ping&count=' + count)
  await click('添加域名')
  const dialog = page.getByRole('dialog')
  const input = dialog.getByLabel('域名', { exact: true })
  if (!live) {
    await input.fill('https://example.test/abc')
    await click('解析域名')
    await dialog.getByRole('alert').waitFor()
  }
  await input.fill(domain)
  await input.press('Enter')
  const radios = dialog.getByRole('radio')
  await radios.first().waitFor()
  assert.ok(await radios.first().isChecked())
  if (!live) {
    assert.equal(await radios.count(), 2)
    await radios.last().check()
    await dialog.getByLabel('iPerf3 端口').fill('5201')
    await input.fill('other.example')
    assert.equal(await radios.count(), 0)
    await input.fill(domain)
    await click('解析域名')
    await radios.last().check()
    await dialog.getByLabel('iPerf3 端口').fill('5201')
    await dialog.getByLabel('目标别名').fill('测试站点')
  }
  ip = await dialog.locator('input[type=radio]:checked').inputValue()
  if (live)
    assert.ok(
      !/^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip),
    )
  await snap('resolution')
  await click('保存并选用')
  await dialog.waitFor({ state: 'hidden' })
  const target = s.targets()[1]
  assert.equal(target.domain, domain)
  assert.equal(target.ipv4, ip)
  assert.equal(await page.locator('#run-target').inputValue(), target.id)
  assert.equal(s.db.prepare('select count(*) n from experiments').get().n, 0)
  await snap('preview')
  await click('开始测量')
  await page.waitForURL('**/#/detail/1')
  await page
    .locator('.heading .status.succeeded,.heading .status.failed')
    .waitFor()
  const run = s.get(1)
  const summary = stats(run.samples)
  assert.equal(run.domain, domain)
  assert.equal(run.ip, ip)
  assert.equal(run.status, 'succeeded')
  assert.equal(summary.sent, count)
  assert.ok(
    (await page.locator('main').innerText()).includes(domain + ' → ' + ip),
  )
  console.log(domain, ip, run.adapter, summary)
  writeFileSync(
    resolve(dir, 'summary.json'),
    JSON.stringify({ domain, ip, adapter: run.adapter, summary }, null, 2),
  )
  await page.waitForTimeout(350)
  await snap('detail')
  if (!live) {
    await page.goto(url + '/#/targets')
    await page.reload()
    await page.setViewportSize({ width: 390, height: 844 })
    answers = ['192.0.2.12']
    await click('重新解析')
    await radios.first().waitFor()
    assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await snap('mobile')
    await click('确认更换地址')
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(s.targets()[1].ipv4, answers[0])
    assert.equal(s.targets()[1].iperfPort, undefined)
    await page.goto(url + '/#/detail/1')
    await page.getByText('再次测量', { exact: true }).click()
    await page.getByRole('alert').filter({ hasText: '已变更' }).waitFor()
    assert.equal(s.get(1).ip, '192.0.2.11')
    await page.goto(url + '/#/targets')
    await page
      .getByRole('row')
      .filter({ hasText: '测试站点' })
      .getByRole('button', { name: '编辑', exact: true })
      .click()
    await click('解除域名关联')
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(s.targets()[1].domain, undefined)
    await click('添加域名')
    await input.fill(domain)
    await click('解析域名')
    await click('关联域名并选用')
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(s.targets().length, 2)
    assert.equal(s.targets()[1].id, target.id)
    assert.equal(s.targets()[1].domain, domain)
    assert.equal(s.get(1).ip, '192.0.2.11')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await app.close()
}
const reopened = new Store(file, allow)
try {
  assert.equal(reopened.get(1).ip, ip)
  assert.equal(reopened.get(1).domain, domain)
  assert.equal(reopened.targets()[1].domain, domain)
  console.log('域名选择、测量、历史与重启核对通过')
} finally {
  reopened.db.close()
}
