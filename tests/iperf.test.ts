import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { createApp } from '../apps/server/src/app.ts'
import { Store } from '../apps/server/src/store.ts'
import { Queue } from '../apps/server/src/queue.ts'
import {
  parseInterval,
  parseSummary,
  type IperfProbe,
} from '../apps/server/src/iperf.ts'
import type { IperfInput } from '../packages/contracts/index.ts'

const local = { id: 'local', name: '本机', ipv4: '127.0.0.1', enabled: true }
const input: IperfInput = {
  tool: 'iperf3',
  label: '实验',
  targetId: 'local',
  durationSec: 5,
  direction: 'reverse',
  protocol: 'udp',
  targetMbps: 5,
}
const sample = {
  start: 0,
  end: 1,
  sender: false,
  bytes: 500000,
  bits_per_second: 4000000,
  packets: 500,
  lost_packets: 3,
  jitter_ms: 0.05,
}
const segment = parseInterval({ sum: sample })!
const summary = parseSummary(
  {
    sum_received: { ...sample, seconds: 5 },
    sum_sent: { bits_per_second: 4100000 },
  },
  'iperf 3',
)
async function until(done: () => boolean) {
  for (let i = 0; i < 150 && !done(); i++) await delay(5)
  assert.ok(done())
}
test('iPerf3 区分发送与接收，保留 0、缺测和小数，拒绝损坏的统计', () => {
  assert.equal(segment.loss, 0.6)
  assert.equal(summary.sentBps, 4100000)
  assert.equal(summary.receivedBps, 4000000)
  assert.equal(parseInterval({ sum: { ...sample, omitted: true } }), null)
  assert.equal(parseInterval({ sum: { ...sample, lost_percent: 0 } })?.loss, 0)
  assert.equal(
    parseInterval({ sum: { ...sample, jitter_ms: undefined } })?.jitterMs,
    null,
  )
  assert.throws(() =>
    parseInterval({ sum: { ...sample, bits_per_second: -1 } }),
  )
  assert.throws(() => parseSummary({ sum_sent: sample }, ''))
  assert.throws(() => parseSummary({ sum_received: {} }, ''))
})
test('iPerf3 参数、端口授权、幂等、分段存储、筛选与 CSV', async () => {
  const store = new Store(':memory:', [
    { ...local, udpMaxMbps: 5, tcpMaxMbps: 100 },
    { ...local, id: 'remote', ipv4: '192.0.2.2' },
  ])
  let count = 0
  const fake: IperfProbe = async (ip, o, _, append) => {
    count++
    assert.equal(ip, '127.0.0.1')
    assert.equal(o.port, 5201)
    append(segment)
    return { summary, raw: 'example' }
  }
  const { app } = createApp(store, 3000, undefined, undefined, fake)
  const headers = {
    host: '127.0.0.1:3000',
    'x-netscope': '1',
    'idempotency-key': 'test-iperf3',
  }
  const url = '/api/v1/experiments'
  const submit = (v: object) =>
    app.inject({ method: 'POST', url, headers, payload: { ...input, ...v } })
  try {
    for (const bad of [
      { targetMbps: 21 },
      { targetMbps: 0 },
      { protocol: 'tcp', targetMbps: 1001 },
      { durationSec: 31 },
      { durationSec: 4 },
      { durationSec: 5.5 },
      { direction: 'both' },
      { protocol: 'sctp' },
      { port: 80 },
      { ip: '127.0.0.1' },
      { args: 'extra' },
    ])
      assert.equal((await submit(bad)).statusCode, 400)
    assert.equal((await submit({ targetId: 'remote' })).statusCode, 403)
    assert.equal((await submit({ targetMbps: 6 })).statusCode, 403)
    assert.equal(
      (await submit({ protocol: 'tcp', targetMbps: 101 })).statusCode,
      403,
    )
    assert.equal((await submit({})).statusCode, 202)
    assert.equal((await submit({})).json().id, 1)
    assert.equal((await submit({ targetMbps: 4 })).statusCode, 409)
    await until(() => store.get(1).status === 'succeeded')
    assert.equal(count, 1)
    assert.deepEqual(store.get(1).iperf?.intervals, [segment])
    assert.deepEqual(store.get(1).iperf?.summary, summary)
    assert.equal(store.get(1).raw, 'example')
    const list = (
      await app.inject({ method: 'GET', url: url + '?tool=iperf3', headers })
    ).json()
    assert.equal(list.total, 1)
    assert.equal(list.items[0].raw, '')
    assert.equal(store.list(1, '', '', '', '', 'ping').total, 0)
    const csv = await app.inject({
      method: 'GET',
      url: url + '/1/export.csv',
      headers,
    })
    assert.match(csv.body, /receiver/)
    assert.match(csv.body, /4100000","4000000/)
  } finally {
    await app.close()
  }
})
test('iPerf3 停止保留分段，失败无伪造汇总，变更端口后排队实验不能运行', async () => {
  const store = new Store(':memory:', [{ ...local, iperfPort: 19999 }])
  let calls = 0
  const queue = new Queue(
    store,
    undefined,
    undefined,
    async (_, o, signal, append) => {
      calls++
      if (calls === 1) {
        append(segment)
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        )
        append(segment)
        return { raw: 'partial', summary: null }
      }
      return { raw: 'refused', summary: null, error: '连接失败' }
    },
  )
  try {
    for (const key of ['a', 'b', 'c']) store.add(input, key)
    queue.kick()
    await until(() => !!store.get(1).iperf?.intervals.length)
    queue.cancel(1)
    await until(() => store.get(3).status === 'failed')
    assert.equal(store.get(1).status, 'cancelled')
    assert.equal(store.get(1).iperf?.intervals.length, 1)
    assert.equal(store.get(2).error, '连接失败')
    assert.equal(store.get(2).iperf?.summary, null)
    assert.equal(store.get(2).raw, 'refused')
    store.add(input, 'd')
    store.allow[0].iperfPort = 20000
    queue.kick()
    await until(() => store.get(4).status === 'failed')
    assert.equal(calls, 3)
  } finally {
    await queue.close()
    store.db.close()
  }
})

test('iPerf3 缺失分段时间必须报错，明确忽略或合法零时长才跳过', () => {
  for (const sum of [
    {},
    { start: null, end: null },
    { start: 0 },
    { end: 1 },
    { start: '0', end: '0' },
  ])
    assert.throws(() => parseInterval({ sum }), /缺少有效数值/)
  assert.equal(parseInterval({ sum: { omitted: true } }), null)
  assert.equal(parseInterval({ sum: { ...sample, end: 0 } }), null)
  assert.throws(() => parseInterval({ sum: { ...sample, start: 2 } }), /时间/)
})
