import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { resolve } from 'node:path'
import { Store, root } from '../apps/server/src/store.ts'
import { createApp } from '../apps/server/src/app.ts'
import { validTargetIp } from '../packages/contracts/index.ts'

const self = process.argv.includes('--self')
const ownIp = () =>
  Object.values(networkInterfaces())
    .flat()
    .find(
      (t) =>
        t &&
        !t.internal &&
        t.family === 'IPv4' &&
        validTargetIp(t.address) &&
        /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(t.address),
    )?.address
const ip = self ? ownIp() : '192.0.2.10'
assert.ok(ip, '没有可用的本机私网 IPv4')
const results = resolve(root, 'test-results')
mkdirSync(results, { recursive: true })
const dir = mkdtempSync(resolve(results, 'manual-ui-'))
const s = new Store(':memory:', [
  { id: 'loopback', name: '本机回环', ipv4: '127.0.0.1', enabled: true },
])
const { app } = createApp(
  s,
  3188,
  self
    ? undefined
    : async (address) => {
        assert.equal(address, ip)
        return { ms: 1, lt: false, outcome: 'reply', raw: 'offline fixture' }
      },
)
const url = await app.listen({ port: 3188, host: '127.0.0.1' })
let browser
try {
  browser = await chromium.launch({
    headless: true,
    channel:
      process.env.NETSCOPE_BROWSER ||
      (existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe')
        ? 'chrome'
        : 'msedge'),
  })
  const p = await browser.newPage({ viewport: { width: 1366, height: 850 } })
  p.setDefaultTimeout(9000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  const click = (name) => p.getByRole('button', { name, exact: true }).click()
  const dlg = p.getByRole('dialog')
  const address = dlg.getByLabel('IPv4 地址')
  const save = dlg.getByRole('button', { name: '保存并选用' })
  await p.goto(url + '/#/new?tool=ping&count=1')
  await click('添加 IP')
  await address.fill('127.0.0.1')
  assert.ok(await save.isDisabled())
  await address.fill('192.0.2.1/24')
  assert.ok(await save.isDisabled())
  await address.fill(ip)
  await dlg.getByLabel('目标别名').fill('自定义测试')
  const port = dlg.getByLabel('iPerf3 端口')
  await port.fill('65536')
  assert.ok(await save.isDisabled())
  await port.fill('')
  if (!self) await p.screenshot({ path: resolve(dir, 'dialog.png') })
  await save.click()
  await dlg.waitFor({ state: 'hidden' })
  assert.equal(s.targets().length, 2)
  assert.equal(await p.locator('#run-target').inputValue(), s.targets()[1].id)
  assert.equal(s.db.prepare('select count(*) n from experiments').get().n, 0)
  if (self) assert.equal(ownIp(), ip)
  await click('开始测量')
  await p.waitForURL('**/#/detail/1')
  await p.locator('.status.succeeded,.status.failed').first().waitFor()
  const run = s.get(1)
  assert.equal(run.ip, ip)
  assert.equal(run.targetId, s.targets()[1].id)
  assert.equal(
    run.samples[0]?.outcome,
    'reply',
    run.error || run.samples[0]?.outcome,
  )
  await p.goto(url + '/#/targets')
  await p.reload()
  const row = p.getByRole('row').filter({ hasText: '自定义测试' })
  const edit = () => row.getByRole('button', { name: '编辑' }).click()
  await edit()
  await port.fill('5201')
  await click('保存修改')
  await row.getByText('5201', { exact: false }).waitFor()
  await row.getByText('新建实验').click()
  await p.locator('#run-target').waitFor()
  assert.equal(await p.locator('#run-target').inputValue(), run.targetId)
  await p.goto(url + '/#/targets')
  await edit()
  await click('移除目标')
  await click('确认移除')
  await row.waitFor({ state: 'detached' })
  assert.equal(s.get(1).ip, ip)
  await p.setViewportSize({ width: 390, height: 844 })
  await click('添加 IP')
  await address.fill('192.0.2.12')
  assert.ok(await dlg.evaluate((el) => el.scrollWidth <= el.clientWidth))
  if (!self) await p.screenshot({ path: resolve(dir, 'mobile.png') })
  await click('取消')
  assert.equal(s.targets().length, 1)
  assert.deepEqual(errors, [])
  console.log(
    self ? '真实本机网卡 IPv4 收到 1 次应答' : '离线样例通过',
    '添加、自动选用、提交、刷新、编辑端口、移除、历史保留、移动端通过',
    dir,
  )
} finally {
  await browser?.close()
  await app.close()
}
