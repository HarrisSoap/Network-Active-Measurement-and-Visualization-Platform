import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, existsSync, mkdtempSync } from 'node:fs'
import { resolve } from 'node:path'
import { Store, root } from '../apps/server/src/store.ts'
import { createApp } from '../apps/server/src/app.ts'
import { parseHop } from '../apps/server/src/trace.ts'
import { services } from '../apps/server/src/diagnostics.ts'
const results = resolve(root, 'test-results')
mkdirSync(results, { recursive: true })
const file = resolve(mkdtempSync(resolve(results, 'trace-')), 'trace.sqlite')
const allow = [
  { id: 'loopback', name: '本机回环', ipv4: '127.0.0.1', enabled: true },
]
const store = new Store(file, allow)
const queries = []
const { app, queue } = createApp(
  store,
  3178,
  undefined,
  undefined,
  undefined,
  undefined,
  {
    ...services,
    async ownership(ip) {
      queries.push(ip)
      return {
        coords: [116, 40],
        region: '模拟地区',
        isp: '模拟运营商',
        org: '',
        asn: 'AS64512',
      }
    },
  },
)
const url = await app.listen({ port: 3178, host: '127.0.0.1' })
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
  p.setDefaultTimeout(6500)
  const errors = []
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.log('pageerror', e.message)
  })
  const click = async (name) =>
    p.getByText(name, { exact: true }).first().click()
  const snap = async (name) => {
    await p.waitForTimeout(300)
    await p.screenshot({
      path: resolve(results, name + '.png'),
      fullPage: true,
    })
  }
  await p.goto(url)
  await click('六跳演示')
  await p.locator('.node').nth(4).click()
  await p
    .locator('.hopinfo')
    .getByText(/198.51.100.9/)
    .first()
    .waitFor()
  await snap('trace-demo')
  await p.locator('.node').nth(3).click()
  assert.match(await p.locator('.hopinfo').innerText(), /未收到响应/)
  await click('地理地图')
  const map = p.locator('.route-map')
  await map.locator('.pin').first().waitFor()
  assert.equal(await map.locator('.pin').count(), 6)
  assert.equal(await map.locator('.list button').count(), 7)
  await map.locator('.list button').nth(2).click()
  assert.match(await map.locator('.detail').innerText(), /未响应/)
  await click('世界')
  await click('中国区域')
  await click('适应路径')
  await map.locator('.pin').first().click()
  await click('适应路径')
  await snap('route-map')
  await p.setViewportSize({ width: 390, height: 860 })
  assert.ok(await p.evaluate(() => document.body.scrollWidth <= innerWidth))
  await p.setViewportSize({ width: 1410, height: 860 })
  await click('逐跳时延')
  await p.locator('canvas').waitFor()
  await click('探测明细')
  assert.equal(await p.locator('tbody tr').count(), 6)
  await click('路径拓扑')
  await p.setViewportSize({ width: 390, height: 860 })
  await p.waitForTimeout(350)
  assert.equal(
    await p.evaluate(() => document.body.scrollWidth <= innerWidth),
    true,
  )
  await snap('trace-mobile')
  await p.setViewportSize({ width: 1410, height: 860 })
  assert.equal(store.list(1, '', '', '', '').total, 0)
  await click('新建真实追踪')
  await p.getByRole('spinbutton').fill('4')
  await p.getByRole('spinbutton').blur()
  await snap('trace-create')
  for (let i = 1; i <= 2; i++) {
    await click('开始测量')
    await p.locator('.status.succeeded').waitFor()
    const run = store.get(i)
    console.log('trace', run.status, run.traceEnd, run.hops)
    assert.equal(run.tool, 'traceroute')
    assert.equal(run.maxHops, 4)
    assert.equal(run.traceEnd, 'reached')
    assert.equal(run.hops[0].probes.length, 3)
    assert.equal(run.hops[0].addresses[0], '127.0.0.1')
    await p.reload()
    await p.locator('.node').nth(1).waitFor()
    await snap('trace-live')
    await click('地理地图')
    await map.getByText(/没有可定位的公网地址/).waitFor()
    assert.equal(await map.locator('.pin').count(), 0)
    await click('路径拓扑')
    await click('原始输出')
    assert.match(await p.locator('pre').innerText(), /127\.0\.0\.1/)
    const download = p.waitForEvent('download')
    await click('导出 CSV')
    const csv = readFileSync(await (await download).path(), 'utf8')
    assert.ok(csv.includes('Traceroute') && csv.includes('已到达目标'))
    if (i === 1) await click('再次测量')
  }
  await click('测量概览')
  await p.locator('.node').nth(1).waitFor()
  await snap('trace-overview')
  await click('实验记录')
  await p.getByLabel('测量工具').selectOption('traceroute')
  await p.waitForTimeout(500)
  await p.locator('tbody input').nth(0).check()
  await p.locator('tbody input').nth(1).check()
  await click('对比实验')
  await p.getByText('路径变化', { exact: true }).waitFor()
  await p.locator('canvas').waitFor()
  assert.ok((await p.locator('tbody').innerText()).includes('相同'))
  await snap('trace-compare')
  const id = store.add(
    {
      targetId: 'loopback',
      label: '地图接口联调',
      tool: 'traceroute',
      maxHops: 4,
      timeoutMs: 1000,
    },
    'map-test',
  )
  store.appendHop(id, parseHop('1 10.0.0.1 1 ms 2 ms 3 ms', 'linux'))
  store.appendHop(id, parseHop('2 8.8.8.8 30 ms 31 ms 32 ms', 'linux'))
  store.db
    .prepare("UPDATE tasks SET status='succeeded' WHERE experimentId=?")
    .run(id)
  await p.goto(url + '/#/detail/' + id)
  await click('地理地图')
  const query = map.getByText(/查询公网节点/)
  await query.waitFor()
  assert.deepEqual(queries, [])
  await query.click()
  await map.locator('.pin').click()
  assert.match(await map.locator('.detail').innerText(), /模拟地区/)
  assert.deepEqual(queries, ['8.8.8.8'])
  const chart = map.locator('.mapbox > svg')
  const view = await chart.getAttribute('viewBox')
  await map.getByLabel('放大地图').click()
  assert.notEqual(await chart.getAttribute('viewBox'), view)
  assert.deepEqual(errors, [])
} catch (e) {
  if (p) {
    console.log((await p.locator('body').innerText()).slice(-900))
    await p.screenshot({ path: resolve(results, 'trace-error.png') })
  }
  throw e
} finally {
  await browser?.close()
  await app.close()
}
const reopened = new Store(file, allow)
assert.equal(reopened.get(1).hops.length, 1)
assert.ok(reopened.get(2).raw.includes('127.0.0.1'))
reopened.db.close()
console.log('Traceroute E2E OK')
