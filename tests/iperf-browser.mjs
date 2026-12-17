import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, existsSync, mkdtempSync } from 'node:fs'
import { resolve } from 'node:path'
import { Store, root } from '../apps/server/src/store.ts'
import { createApp } from '../apps/server/src/app.ts'
const results = resolve(root, 'test-results')
mkdirSync(results, { recursive: true })
const folder = mkdtempSync(resolve(results, 'iperf-')),
  file = resolve(folder, 'iperf.sqlite')
const allow = [
  {
    id: 'loopback',
    name: '本机回环',
    ipv4: '127.0.0.1',
    enabled: true,
    iperfPort: 19561,
  },
]
const store = new Store(file, allow)
const { app, queue } = createApp(store, 3180)
const url = await app.listen({ port: 3180, host: '127.0.0.1' })
queue.recover()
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
  p.setDefaultTimeout(12000)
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
  const run = async (protocol, direction, id) => {
    await p.goto(url + '/#/new?tool=iperf3')
    await p.getByLabel('传输协议').selectOption(protocol)
    await p.getByLabel('数据方向').selectOption(direction)
    const duration = p.getByRole('spinbutton').first()
    assert.equal(await duration.inputValue(), '10')
    await duration.fill('5')
    await duration.blur()
    if (id === 1) await snap('create')
    await click('开始测量')
    await p.waitForURL('**/#/detail/' + id)
    await p.locator('canvas,.status.failed').first().waitFor()
    let r = store.get(id)
    assert.equal(r.status, 'running', r.error || r.raw.slice(-350))
    assert.ok(r.iperf.intervals.length)
    await p.locator('.status.succeeded,.status.failed').waitFor()
    r = store.get(id)
    assert.equal(r.status, 'succeeded', r.error || r.raw.slice(-350))
    const { summary: s, intervals } = r.iperf
    console.log(
      id,
      protocol,
      direction,
      intervals.length,
      s.receivedBps,
      s.loss,
      s.jitterMs,
    )
    assert.equal(protocol, r.iperf.protocol)
    assert.equal(direction, r.iperf.direction)
    assert.ok(
      intervals.length >= 4 &&
        intervals.every((x) => x.sender === (direction === 'forward')),
    )
    assert.ok(s.receivedBps > 0 && s.sentBps > 0 && s.seconds >= 4)
    if (protocol === 'udp')
      assert.ok(s.jitterMs !== null && s.loss !== null && s.packets > 0)
    await snap(protocol + '-' + direction)
    await click('分段明细')
    assert.equal(await p.locator('tbody tr').count(), intervals.length)
    await click('原始输出')
    assert.match(await p.locator('pre').innerText(), /sum_received/)
    const download = p.waitForEvent('download')
    await click('导出 CSV')
    const csv = readFileSync(await (await download).path(), 'utf8')
    assert.ok(csv.includes(direction) && csv.includes(String(s.receivedBps)))
    assert.equal(csv.split('\r\n').length, intervals.length + 1)
    if (id === 4) {
      await p.reload()
      await p.locator('canvas').waitFor()
      await p.setViewportSize({ width: 390, height: 860 })
      await snap('mobile')
      assert.ok(await p.evaluate(() => document.body.scrollWidth <= innerWidth))
      await p.setViewportSize({ width: 1410, height: 860 })
      await click('再次测量')
      assert.equal(await p.getByLabel('数据方向').inputValue(), 'reverse')
      assert.equal(await p.getByLabel('传输协议').inputValue(), 'udp')
      await p.goto(url + '/#/history')
      await p.getByLabel('测量工具').selectOption('iperf3')
      await p.waitForFunction(
        () => document.querySelectorAll('tbody tr').length === 4,
      )
    }
  }
  await run('tcp', 'forward', 1)
  await run('tcp', 'reverse', 2)
  await run('udp', 'forward', 3)
  await run('udp', 'reverse', 4)
  await run('tcp', 'forward', 5)
  await p.goto(url + '/#/compare?a=1&b=5')
  await p.locator('canvas').waitFor()
  await click('交换顺序')
  await snap('compare')
  await p.goto(url + '/#/new?tool=iperf3')
  await click('开始测量')
  await p.waitForURL('**/#/detail/6')
  await p.locator('canvas').waitFor()
  await click('停止实验')
  await p.locator('.status.cancelled').waitFor()
  assert.equal(store.get(6).iperf.summary, null)
  await p.goto(url + '/#/compare?a=1&b=2')
  await p.getByText(/iPerf3 对比需要相同/).waitFor()
  await p.goto(url + '/#/')
  await p.getByText('查看曲线', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
} catch (e) {
  if (p) {
    await p.screenshot({ path: resolve(folder, 'failure.png') })
    console.log((await p.locator('body').innerText()).slice(-550))
  }
  throw e
} finally {
  await browser?.close()
  await app.close()
}
const reopened = new Store(file, allow)
assert.ok(reopened.get(4).iperf.summary.packets > 0)
assert.equal(reopened.get(6).status, 'cancelled')
reopened.db.close()
const { createServer } = await import('node:net')
const server = createServer()
await new Promise((resolve, reject) =>
  server.once('error', reject).listen(19561, '127.0.0.1', resolve),
)
server.close()
console.log('iPerf3 loopback browser acceptance passed')
