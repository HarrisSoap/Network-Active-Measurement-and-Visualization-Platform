import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import {
  readFileSync,
  mkdirSync,
  existsSync,
  mkdtempSync,
  writeFileSync,
} from 'node:fs'
import { resolve } from 'node:path'
import { Store, root } from '../apps/server/src/store.ts'
import { createApp } from '../apps/server/src/app.ts'

// Explicit, single-target diagnostic. Never run as part of the offline suite.
assert.equal(process.argv[2], '--google-dns', 'Run only with --google-dns')
const ip = '8.8.8.8'
const results = resolve(root, 'test-results')
mkdirSync(results, { recursive: true })
const out = mkdtempSync(resolve(results, 'external-'))
console.log('Output:', out)
const file = resolve(out, 'trace.sqlite')
const allow = [
  { id: 'diagnostic', name: 'Google Public DNS', ipv4: ip, enabled: true },
]
const db = new Store(file, allow)
const { app, queue } = createApp(db, 3179)
const url = await app.listen({ port: 3179, host: '127.0.0.1' })
queue.recover()
let browser, run
try {
  browser = await chromium.launch({
    channel: existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe')
      ? 'chrome'
      : 'msedge',
    headless: true,
  })
  const p = await browser.newPage({
    viewport: { width: 1440, height: 970 },
    acceptDownloads: true,
  })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(url + '/#/new?tool=traceroute')
  const click = (t) => p.getByText(t, { exact: true }).first().click()
  await p.getByRole('spinbutton').fill('30')
  await p.getByRole('spinbutton').blur()
  await click('开始测量')
  await p
    .locator('.status.succeeded,.status.failed')
    .waitFor({ timeout: 115000 })
  run = db.get(1)
  const save = (name, data) => writeFileSync(resolve(out, name), data)
  save('tracert.txt', run.raw)
  save('result.json', JSON.stringify(run, null, 2))
  console.log(
    'Result',
    run.status,
    run.traceEnd,
    run.adapter,
    run.hops.length,
    run.error,
  )
  assert.equal(run.ip, ip)
  assert.equal(run.tool, 'traceroute')
  assert.ok(run.source && !run.source.startsWith('127.'))
  const lines = run.raw.split(/\r?\n/).filter((l) => /^\s*\d+\s+/.test(l))
  assert.equal(lines.length, run.hops.length)
  for (const [i, h] of run.hops.entries()) {
    assert.equal(h.ttl, i + 1)
    assert.equal(h.probes.length, 3)
    assert.ok(lines[i].trim().startsWith(String(h.ttl) + ' '))
    for (const a of h.addresses) assert.ok(lines[i].includes(a))
    const values = [...lines[i].matchAll(/\*|<?\d+\s*(?:ms|毫秒)/gi)].map((m) =>
      m[0].replace(/\s*(?:ms|毫秒)/i, ''),
    )
    assert.deepEqual(
      values,
      h.probes.map((probe) =>
        probe.ms === null ? '*' : (probe.lt ? '<' : '') + probe.ms,
      ),
    )
  }
  await p.reload()
  await p.locator('.status').waitFor()
  if (run.hops.length) {
    await p.locator('.node').last().waitFor()
    assert.equal(await p.locator('.node').count(), run.hops.length + 1)
    await p.setViewportSize({
      width: Math.max(1440, (run.hops.length + 1) * 148 + 120),
      height: 970,
    })
    await p.waitForTimeout(450)
    const rail = p.locator('.rail')
    await rail.evaluate((el, n) => {
      el.style.width = (n + 1) * 148 + 'px'
      el.style.overflow = 'visible'
      el.closest('section').style.overflow = 'visible'
    }, run.hops.length)
    await p.locator('.node').nth(1).click()
    await p.waitForTimeout(350)
    await rail.screenshot({ path: resolve(out, 'path.png') })
    await p.reload()
    await p.locator('.node').last().waitFor()
    await p.setViewportSize({ width: 1440, height: 970 })
    await p.waitForTimeout(400)
    await p.screenshot({ path: resolve(out, 'detail.png'), fullPage: true })
  }
  await click('探测明细')
  assert.equal(await p.locator('tbody tr').count(), run.hops.length)
  await p.screenshot({ path: resolve(out, 'hops.png'), fullPage: true })
  await click('原始输出')
  assert.equal((await p.locator('pre').textContent()).trim(), run.raw.trim())
  const dl = p.waitForEvent('download')
  await click('导出 CSV')
  const csv = readFileSync(await (await dl).path(), 'utf8')
  save('trace.csv', csv)
  assert.equal(csv.trim().split(/\r?\n/).length, run.hops.length + 1)
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await app.close()
}
const reopened = new Store(file, allow)
assert.deepEqual(reopened.get(1).hops, run.hops)
reopened.db.close()
const visible = run.hops.filter((h) => h.addresses.length).length
const summary = {
  target: ip,
  start: new Date(run.started).toISOString(),
  end: new Date(run.finished).toISOString(),
  network: run.adapter,
  hops: run.hops.length,
  visible,
  unknown: run.hops.length - visible,
  probeCount: run.hops.length * 3,
  replyCount: run.hops.flatMap((h) => h.probes).filter((p) => p.ms != null)
    .length,
  final: run.hops.at(-1)?.probes.map((p) => p.ms),
  status: run.traceEnd,
}
writeFileSync(resolve(out, 'summary.json'), JSON.stringify(summary, null, 2))
console.log(summary)
assert.equal(run.traceEnd, 'reached')
assert.equal(run.status, 'succeeded')
assert.ok(
  visible > 1 &&
    run.hops.slice(0, -1).some((h) => h.addresses.some((a) => a !== ip)),
)
assert.ok(run.hops.at(-1).addresses.includes(ip))
console.log('Real multi-hop trace passed')
