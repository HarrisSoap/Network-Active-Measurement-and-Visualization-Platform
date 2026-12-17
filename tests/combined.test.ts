import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { Store } from '../apps/server/src/store.ts'
import { Queue } from '../apps/server/src/queue.ts'
import { createApp } from '../apps/server/src/app.ts'
import { active, type CombinedInput } from '../packages/contracts/index.ts'
import { observations, repeatQuery } from '../apps/web/src/analysis.ts'
const local = {
  id: 'local',
  ipv4: '127.0.0.1',
  enabled: true,
  name: '回环',
  udpMaxMbps: 6,
}
const store = () =>
  new Store(':memory:', [
    { ...local },
    { ...local, id: 'remote', ipv4: '192.0.2.8' },
  ])
const group: CombinedInput = {
  targetId: 'local',
  label: '组合',
  tool: 'combined',
  ping: { count: 1, timeoutMs: 3000 },
  traceroute: { maxHops: 3, timeoutMs: 2000 },
  iperf3: {
    protocol: 'udp',
    direction: 'reverse',
    durationSec: 5,
    targetMbps: 5,
  },
}
const two = { ...group, iperf3: undefined }
const reply = {
  ms: null,
  outcome: 'timeout' as const,
  raw: 'timed out',
  lt: false,
}
async function until(fn: () => boolean) {
  for (let n = 0; n < 200 && !fn(); n++) await delay(5)
  assert.ok(fn())
}
test('组合参数按工具严格校验，单项失败仍按序继续，重试保留原实验和关联', async () => {
  const s = store(),
    calls: string[] = []
  const { app } = createApp(
    s,
    3000,
    async (_, ms) => {
      calls.push('p' + ms)
      return reply
    },
    async (_, n, ms) => {
      calls.push('t' + n + '-' + ms)
      throw Error('trace failed')
    },
    async () => {
      calls.push('i')
      return { raw: 'refused', error: 'busy', summary: null }
    },
  )
  const base = '/api/v1/experiments'
  const send = (payload?: object, suffix = '', key = 'combined-test') =>
    app.inject({
      url: base + suffix,
      method: 'POST',
      headers: {
        host: '127.0.0.1:3000',
        'x-netscope': '1',
        'idempotency-key': key,
      },
      payload,
    })
  try {
    for (const patch of [
      { ping: undefined, traceroute: undefined },
      { ping: { ...group.ping, count: 100 } },
      { traceroute: { ...group.traceroute, timeoutMs: 3000 } },
      { iperf3: { ...group.iperf3, targetMbps: 21 } },
      { iperf3: { ...group.iperf3, port: 5555 } },
      { ping: { ...group.ping, args: 'more' } },
      { ip: '127.0.0.1' },
    ])
      assert.equal((await send({ ...group, ...patch })).statusCode, 400)
    assert.equal((await send({ ...group, targetId: 'remote' })).statusCode, 403)
    assert.equal(
      (await send({ ...group, iperf3: { ...group.iperf3, targetMbps: 7 } }))
        .statusCode,
      403,
    )
    assert.equal((await send(group)).statusCode, 202)
    assert.equal((await send(group)).json().id, 1)
    assert.equal((await send(two)).statusCode, 409)
    await until(() => !active(s.get(1)))
    const r = s.get(1)
    assert.equal(r.status, 'partial')
    assert.deepEqual(calls, ['p3000', 't3-2000', 'i'])
    assert.deepEqual(
      r.tasks?.map((t) => t.status),
      ['succeeded', 'failed', 'failed'],
    )
    assert.equal(r.tasks?.[0].samples[0].raw, 'timed out')
    assert.equal(r.tasks?.[2].raw, 'refused')
    assert.equal(repeatQuery(r).traceTimeout, 2000)
    assert.equal(repeatQuery(r).timeout, 3000)
    assert.equal(s.list(1, '', '', 'partial', '', 'combined').total, 1)
    assert.equal(s.list(1, '', '', '', '', 'ping').total, 0)
    assert.equal(
      (await send(undefined, '/1/retry/ping', 'retry-ok-1')).statusCode,
      409,
    )
    const retry = () => send(undefined, '/1/retry/traceroute', 'retry-one-1')
    assert.equal((await retry()).json().retryOf, 1)
    assert.equal((await retry()).json().id, 2)
    await until(() => !active(s.get(2)))
    assert.deepEqual(calls, ['p3000', 't3-2000', 'i', 't3-2000'])
    assert.equal(s.get(1).retries?.length, 1)
    assert.equal(s.get(1).status, 'partial')
    s.allow[0].iperfPort = 9999
    assert.throws(() => s.retryInput(1, 'iperf3'), /授权/)
  } finally {
    await app.close()
  }
})
test('组合按组限制队列容量，取消只影响对应组，重复取消保持终态', async () => {
  const s = store(),
    q = new Queue(s)
  try {
    for (let i = 0; i < 10; i++) s.add(group, 'queued' + i)
    assert.equal(s.get(10).position, 10)
    assert.throws(() => s.add(two, 'eleven'), /队列已满/)
    q.cancel(1)
    q.cancel(1)
    assert.ok(
      s.get(1).tasks?.every((t) => t.status === 'cancelled' && !t.started),
    )
    assert.equal(s.get(10).position, 9)
    assert.equal(s.add(two, 'eleven'), 11)
  } finally {
    await q.close()
    s.db.close()
  }
})
test('组合中途停止保留成功项，未启动项取消，下一组继续', async () => {
  const s = store()
  let iperfCalls = 0
  const q = new Queue(
    s,
    async () => reply,
    async (_, n, w, signal) => {
      await delay(1000, undefined, { signal }).catch(() => {})
      return { reason: 'incomplete', raw: 'interrupted' }
    },
    async () => {
      iperfCalls++
      throw Error('unexpected')
    },
  )
  try {
    s.add(group, 'a')
    s.add({ targetId: 'local', label: 'ping', count: 1, timeoutMs: 1000 }, 'b')
    q.kick()
    await until(() => s.get(1).tasks?.[1].status === 'running')
    await q.cancel(1)
    await until(() => s.get(2).status === 'succeeded')
    const r = s.get(1)
    assert.equal(r.status, 'cancelled')
    assert.deepEqual(
      r.tasks?.map((t) => t.status),
      ['succeeded', 'cancelled', 'cancelled'],
    )
    assert.equal(r.tasks?.[1].raw, 'interrupted')
    assert.equal(iperfCalls, 0)
  } finally {
    await q.close()
    s.db.close()
  }
})
test('重启中断组不重放，整组授权撤销后停止后续任务', async () => {
  const s = store(),
    q = new Queue(s)
  try {
    s.add(group, 'a')
    s.add(group, 'b')
    s.db.exec(
      "UPDATE tasks SET status='succeeded' WHERE experimentId=1 AND tool='ping'; UPDATE tasks SET status='running' WHERE experimentId=1 AND tool='traceroute'",
    )
    s.allow = []
    q.recover()
    await until(() => !active(s.get(2)))
    assert.equal(s.get(1).status, 'partial')
    assert.match(s.get(1).tasks![1].error!, /INTERRUPTED/)
    assert.equal(s.get(1).tasks![2].status, 'cancelled')
    assert.deepEqual(
      s.get(2).tasks?.map((t) => t.status),
      ['failed', 'cancelled', 'cancelled'],
    )
    assert.equal(s.get(2).status, 'failed')
  } finally {
    await q.close()
    s.db.close()
  }
})
test('两项组合保留无回显与路径到达的不同结论，未选项不运行', async () => {
  const s = store(),
    q = new Queue(
      s,
      async () => reply,
      async () => ({ reason: 'reached', raw: 'reached' }),
    )
  try {
    s.add(two, 'a')
    q.kick()
    await until(() => !active(s.get(1)))
    const r = s.get(1)
    assert.equal(r.status, 'succeeded')
    assert.match(observations(r).join(' '), /不能据此判断目标离线/)
    assert.equal(r.tasks?.length, 2)
    assert.equal(s.get(1).tasks?.[1].raw, 'reached')
  } finally {
    await q.close()
    s.db.close()
  }
})

test('重复测量携带原地址和端口，旧表单提交遇到目标变化时不能入队', async () => {
  const s = store()
  const { app } = createApp(
    s,
    3000,
    async () => reply,
    async () => {
      throw Error('无需执行')
    },
    async () => {
      throw Error('无需执行')
    },
  )
  try {
    for (const expected of ['127.0.0.2:5201', '127.0.0.1:5202']) {
      const result = await app.inject({
        url: '/api/v1/experiments',
        method: 'POST',
        headers: {
          host: '127.0.0.1:3000',
          'x-netscope': '1',
          'idempotency-key': 'stale-form',
          'x-netscope-endpoint': expected,
        },
        payload: group,
      })
      assert.equal(result.statusCode, 409)
      assert.match(result.json().message, /目标地址或端口/)
    }
    assert.equal(s.db.prepare('SELECT count(*) n FROM experiments').get()?.n, 0)
    assert.equal(
      repeatQuery(s.get(s.add(group, 'repeat-with-port'))).originalEndpoint,
      '127.0.0.1:5201',
    )
    assert.equal(
      repeatQuery(s.get(s.add(two, 'repeat-no-port'))).originalEndpoint,
      '127.0.0.1',
    )
  } finally {
    await app.close()
  }
})

test('取消组合后追踪明细和汇总均只使用真实开始时间', async () => {
  const s = store()
  const { app, queue } = createApp(s, 3000)
  try {
    const id = s.add(two, 'cancel-before-start')
    await queue.cancel(id)
    const csv = async (suffix: string) => {
      const res = await app.inject({
        url: '/api/v1/experiments/' + id + '/export.csv' + suffix,
        headers: { host: '127.0.0.1:3000' },
      })
      assert.equal(res.statusCode, 200)
      return res.body.split('\n').map((row) => row.split(','))
    }
    for (const started of [null, 1700000000000]) {
      if (started !== null)
        s.db
          .prepare(
            "UPDATE tasks SET started=? WHERE experimentId=? AND tool='traceroute'",
          )
          .run(started, id)
      const expected =
        started === null
          ? '""'
          : JSON.stringify(new Date(started).toISOString())
      assert.equal((await csv(''))[2][9], expected)
      assert.equal((await csv('?view=traceroute'))[1][7], expected)
    }
  } finally {
    await app.close()
  }
})
