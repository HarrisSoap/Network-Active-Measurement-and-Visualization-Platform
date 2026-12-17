import { observations } from '../apps/web/src/analysis.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../apps/server/src/app.ts'
import { Store } from '../apps/server/src/store.ts'
import {
  accessOf,
  point,
  byAccess,
  findings,
} from '../packages/contracts/insights.ts'
import { reportHtml } from '../apps/server/src/report.ts'
const setup = () =>
  new Store(':memory:', [
    {
      id: 'x',
      name: '实验主机',
      ipv4: '192.0.2.7',
      enabled: true,
      iperfPort: 5201,
    },
  ])
const ping = {
  targetId: 'x',
  label: '回显测量',
  count: 1,
  timeoutMs: 1000,
} as const
const headers = { host: '127.0.0.1:3185' }
function seed(s: Store, n: number) {
  const id = s.add(ping, 'sample-' + n)
  s.db
    .prepare(
      "UPDATE tasks SET status='succeeded',adapter=?,finished=? WHERE experimentId=?",
    )
    .run(n % 2 ? 'Ethernet' : 'WLAN', Date.now(), id)
  s.insert(id, {
    seq: 1,
    ts: Date.now(),
    ms: n,
    lt: false,
    outcome: 'reply',
    raw: 'DO NOT SEND RAW',
  })
  return s.get(id)
}
test('大屏跨页汇总固定目标和时间窗口，过滤旧地址与无关字段', async () => {
  const s = setup()
  const { app } = createApp(s, 3185)
  const query = (qs = '168') =>
    app.inject({ url: '/api/v1/performance?target=x&hours=' + qs, headers })
  try {
    for (let n = 1; n <= 103; n++) seed(s, n)
    s.db.exec(
      "UPDATE experiments SET ip='192.0.2.254' WHERE id=1; UPDATE experiments SET created=1 WHERE id=2",
    )
    assert.equal((await query('abc')).statusCode, 400)
    assert.equal((await query('24&before=-1')).statusCode, 400)
    const page = (await query()).json()
    assert.equal(page.points.length, 100)
    assert.equal(page.before, 4)
    assert.equal(page.points[0].rtt, 103)
    assert.ok(!JSON.stringify(page).includes('DO NOT SEND RAW'))
    const rest = (
      await query('168&before=' + page.before + '&until=' + page.until)
    ).json()
    assert.deepEqual(
      rest.points.map((p: { id: number }) => p.id),
      [3],
    )
    assert.equal(rest.before, null)
    const all = (await query('0&before=4')).json()
    assert.equal(all.points.length, 2)
  } finally {
    await app.close()
  }
})
test('接入类型和均值排除回环、虚拟接口、失败项及 RTT 上界', () => {
  const classify = (adapter: string) => accessOf('192.0.2.7', adapter, null)
  for (const a of ['Wi-Fi 2', '无线局域网', 'wlp2s0', 'WLAN'])
    assert.equal(classify(a), 'wireless')
  for (const a of ['以太网 2', 'Ethernet', 'enp3s0', 'eth0'])
    assert.equal(classify(a), 'wired')
  for (const a of ['vEthernet', 'VPN', '未知', 'Wi-Fi Virtual'])
    assert.equal(classify(a), 'other')
  assert.equal(accessOf('127.0.0.1', 'Ethernet', null), 'loop')
  const s = setup()
  try {
    const rows = [1, 2, 3, 4, 5].map((n) => point(seed(s, n)))
    rows[2].limited = true
    rows[3].access = 'loop'
    rows[4].status = 'failed'
    const result = byAccess(rows, 'rtt')
    assert.equal(result.wired.mean, 1)
    assert.equal(result.wired.excluded, 1)
    assert.equal(result.wireless.mean, 2)
    assert.equal(result.delta, 1)
    assert.equal(byAccess(rows.slice(0, 1), 'rtt').delta, null)
  } finally {
    s.db.close()
  }
})
test('异常识别按执行状态和阈值区分测量失败、无回显与限速结果', () => {
  const s = setup()
  try {
    const r = seed(s, 100)
    assert.equal(findings(r).length, 1)
    r.samples[0].lt = true
    assert.equal(findings(r).length, 0)
    Object.assign(r.samples[0], { outcome: 'timeout', lt: false, ms: null })
    assert.match(findings(r)[0].title, /未收到/)
    r.status = 'cancelled'
    assert.equal(findings(r).length, 0)
    const id = s.add(
      {
        tool: 'iperf3',
        label: 'udp',
        targetId: 'x',
        direction: 'forward',
        protocol: 'udp',
        targetMbps: 5,
        durationSec: 5,
      },
      'udp',
    )
    const u = s.get(id)
    u.status = 'succeeded'
    u.iperf!.summary = {
      receivedBps: 4e6,
      sentBps: 5e6,
      jitterMs: 19,
      loss: 0,
      seconds: 5,
      receivedBytes: 2500000,
      lost: 0,
      packets: 100,
      version: 'test',
    }
    assert.equal(findings(u).length, 0)
    Object.assign(u.iperf!.summary, {
      receivedBps: 3.9e6,
      jitterMs: 20,
      loss: 1,
    })
    assert.equal(findings(u).length, 3)
    u.status = 'failed'
    assert.equal(point(u).speed, null)
    assert.equal(findings(u)[0].kind, 'error')
  } finally {
    s.db.close()
  }
})
test('报告只导出终态记录，转义用户标签和错误信息，禁止跨站打印', async () => {
  const s = setup(),
    { app } = createApp(s, 3185)
  try {
    const id = s.add({ ...ping, label: '<script>alert(1)</script>' }, 'report')
    const url = '/api/v1/experiments/' + id + '/report.'
    assert.equal(
      (await app.inject({ url: url + 'html', headers })).statusCode,
      409,
    )
    assert.equal(
      (await app.inject({ method: 'POST', url: url + 'pdf', headers }))
        .statusCode,
      403,
    )
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: url + 'pdf',
          headers: { ...headers, 'x-netscope': '1' },
        })
      ).statusCode,
      409,
    )
    s.db
      .prepare("UPDATE tasks SET status='failed',error=? WHERE experimentId=?")
      .run('<img src=x>', id)
    const res = await app.inject({ url: url + 'html', headers })
    assert.equal(res.statusCode, 200)
    assert.ok(
      res.body.includes('&lt;script&gt;') && res.body.includes('&lt;img'),
    )
    assert.doesNotMatch(res.body, /<script|<img/)
    assert.match(reportHtml(s.get(id)), /执行失败/)
  } finally {
    await app.close()
  }
})

test('组合出口变更在详情和打印模板中都触发复核提示', () => {
  const s = setup()
  try {
    const p = { ...seed(s, 1), source: '192.0.2.9', adapter: 'Ethernet' }
    const trace = {
      ...p,
      tool: 'traceroute' as const,
      traceEnd: 'reached' as const,
      hops: [
        {
          ttl: 1,
          addresses: [p.ip],
          probes: [1, 2, 3].map((ms) => ({ ms, lt: false, address: p.ip })),
          unreachable: false,
        },
      ],
    }
    const run = { ...p, tool: 'combined' as const, tasks: [p, trace] }
    assert.match(reportHtml(run), /本次未触发预设异常规则/)
    for (const change of [{ adapter: 'WLAN' }, { source: '192.0.2.10' }]) {
      const variant = { ...run, tasks: [p, { ...trace, ...change }] }
      const warning = observations(variant).find((n) => n.includes('复核出口'))
      assert.ok(warning)
      const html = reportHtml(variant)
      assert.ok(html.includes(warning))
      assert.doesNotMatch(html, /本次未触发预设异常规则/)
    }
  } finally {
    s.db.close()
  }
})
