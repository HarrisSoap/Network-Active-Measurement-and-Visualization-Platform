import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs'
import { resolve } from 'node:path'
import { Store, root } from '../apps/server/src/store.ts'
import { createApp } from '../apps/server/src/app.ts'

mkdirSync(resolve(root, 'test-results'), { recursive: true })
const dir = mkdtempSync(resolve(root, 'test-results', 'diagnostics-'))
const s = new Store(':memory:', [
  { id: 'loopback', name: '本机回环', ipv4: '127.0.0.1', enabled: true },
])
const ip = '8.8.8.8',
  domain = 'example.org'
const targetId = s.addTarget({ domain, ipv4: ip })
const id = s.add(
  { targetId, label: '模拟超时', count: 20, timeoutMs: 1000 },
  'diag-test',
)
for (let seq = 1; seq <= 20; seq++)
  s.insert(id, {
    seq,
    ts: Date.now(),
    outcome: 'timeout',
    ms: null,
    lt: false,
    raw: 'fixture',
  })
s.db
  .prepare(
    "update tasks set status='succeeded',finished=? where experimentId=?",
  )
  .run(Date.now(), id)
const { app } = createApp(
  s,
  3196,
  undefined,
  undefined,
  undefined,
  async (name) => (name === 'multi.example' ? [ip, '1.1.1.1'] : [ip]),
  {
    configured: () => ['192.168.1.1'],
    publicLookup: (server) => async () =>
      server.startsWith('223') ? [ip] : ['1.1.1.1'],
    ownership: async () => ({
      region: '测试地区',
      isp: '模拟运营商',
      org: '示例网络',
      asn: 'AS64496',
    }),
    connect: async () => ({ state: 'connected', ms: 14 }),
  },
)
const url = await app.listen({ host: '127.0.0.1', port: 3196 })
let browser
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

  await page.goto(url + '/#/detail/1')
  await page.getByText('Ping 未收到应答').waitFor()
  await page.getByRole('link', { name: '网络故障分析' }).click()
  await page.getByText(/原 Ping 应答 0/).waitFor()
  for (const label of [
    '对比本机配置',
    '对比公共 DNS',
    '查询 IP 归属',
    '验证 TCP',
  ])
    await page.getByLabel(label).check()
  await click('开始诊断')
  await page.getByText(/握手成功 · 14/).waitFor()
  await page.getByText(/原实验所有 Ping/).waitFor()
  await page.getByText(/没有交集/).waitFor()
  await snap('desktop')
  const saved = page.waitForEvent('download')
  await click('导出 JSON')
  const output = await saved
  await output.saveAs(resolve(dir, 'result.json'))
  for (const width of [1024, 390, 360]) {
    await page.setViewportSize({ width, height: 850 })
    await snap(String(width))
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      'overflow ' + width,
    )
  }
  await page.getByRole('link', { name: '改为手动输入域名' }).click()
  const input = page.getByRole('textbox', { name: '测量目标（域名）' })
  await input.waitFor()
  assert.equal(await input.inputValue(), '')
  assert.equal(await page.locator('form select').count(), 0)
  assert.ok(await page.getByRole('button', { name: '开始诊断' }).isDisabled())
  await input.fill(' ' + domain + ' ')
  const submitted = page.waitForRequest(
    (r) => r.method() === 'POST' && r.url().endsWith('/diagnostics'),
  )
  await click('开始诊断')
  assert.deepEqual((await submitted).postDataJSON(), {
    domain,
    configured: false,
    compare: false,
    owner: false,
    tcp: false,
  })
  await page.getByText('系统解析', { exact: true }).waitFor()
  assert.equal(await page.locator('.answer').count(), 1)
  await input.fill('sample.example')
  assert.equal(await page.locator('.answer').count(), 0)
  await input.press('Enter')
  await page.getByText('系统解析', { exact: true }).waitFor()
  await page.getByLabel('查询 IP 归属').check()
  await page.getByLabel('验证 TCP').check()
  await click('开始诊断')
  await page.getByText(/握手成功 · 14/).waitFor()
  await page.getByText(/AS64496/).waitFor()
  await input.fill('multi.example')
  await click('开始诊断')
  await page.getByRole('radio', { name: '1.1.1.1' }).check()
  await click('继续检查')
  await page.getByText('地址与连接 · 1.1.1.1').waitFor()
  await page.getByText(/握手成功 · 14/).waitFor()
  assert.deepEqual(errors, [])
  console.log('诊断结果、历史应答、外部选项、移动布局和导出通过')
} finally {
  await browser?.close()
  await app.close()
}
