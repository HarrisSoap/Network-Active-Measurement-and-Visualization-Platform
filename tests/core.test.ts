import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { parseReply, type Probe } from '../apps/server/src/ping.ts'
import { Store } from '../apps/server/src/store.ts'
import { createApp } from '../apps/server/src/app.ts'
import { Queue } from '../apps/server/src/queue.ts'
import { stats, type Input } from '../packages/contracts/index.ts'
const ip = '127.0.0.1'
const good = parseReply('Reply from 127.0.0.1: bytes=32 time<1ms TTL=128', ip)
const missed = parseReply('请求超时。', ip)
const store = () =>
  new Store(':memory:', [
    { id: 'local', name: '本机', ipv4: ip, enabled: true },
  ])
const input: Input = {
  label: '实验一',
  targetId: 'local',
  count: 1,
  timeoutMs: 1000,
}

test('Windows 中文、英文和 Linux 输出保留 RTT 精度', () => {
  assert.equal(good.lt, true)
  assert.equal(
    parseReply('来自 127.0.0.1 的回复: 字节=32 时间=3ms TTL=128', ip).ms,
    3,
  )
  assert.equal(
    parseReply('40 bytes from 127.0.0.1: icmp_seq=1 ttl=64 time=0.031 ms', ip)
      .ms,
    0.031,
  )
  assert.equal(
    parseReply('Reply from 192.0.2.1: Destination host unreachable.', ip)
      .outcome,
    'unreachable',
  )
  assert.equal(
    parseReply('来自 192.0.2.1 的回复: 无法访问目标主机。', ip).outcome,
    'unreachable',
  )
  assert.equal(
    parseReply('1 packets transmitted, 0 received, 100% packet loss', ip)
      .outcome,
    'timeout',
  )
  assert.equal(parseReply('General failure.', ip).outcome, 'error')
  assert.equal(
    parseReply('Reply from 192.0.2.1: bytes=32 time=3ms TTL=127', ip).outcome,
    'error',
  )
})
test('上界与精确样本混合、全超时、系统错误分别统计', () => {
  const first = { ...good, ts: 1, seq: 1 }
  const s = stats([
    first,
    { ...first, ms: 3, lt: false, seq: 2 },
    { ...missed, ts: 3, seq: 3 },
  ])
  assert.equal(s.avg, '[1.5, 2)')
  assert.equal(s.min, '<1')
  assert.equal(s.max, '3')
  assert.equal(s.received, 2)
  const fail = stats([{ ...missed, ts: 1, seq: 1 }])
  assert.equal(fail.avg, '—')
  assert.equal(fail.loss, 100)
  assert.equal(stats([{ ...first, outcome: 'error', ms: null }]).loss, null)
  const regular = stats(
    Array.from({ length: 20 }, (_, i) => ({
      ...(i < 18 ? { ...good, ms: 12, lt: false } : missed),
      ts: i,
      seq: i + 1,
    })),
  )
  assert.equal(regular.avg, '12')
  assert.equal(regular.loss, 10)
})
test('API 拒绝越界、任意目标、额外参数、跨源写入，并保证幂等', async () => {
  const s = store(),
    { app } = createApp(s, 3000, async () => good)
  try {
    const submit = (body: object, origin = 'http://127.0.0.1:3000') =>
      app.inject({
        method: 'POST',
        url: '/api/v1/experiments',
        headers: {
          host: '127.0.0.1:3000',
          origin,
          'x-netscope': '1',
          'idempotency-key': 'test-12345',
        },
        payload: body,
      })
    for (const body of [
      { count: 0 },
      { count: 61 },
      { count: 1.5 },
      { timeoutMs: 0 },
      { ip: '192.0.2.1' },
      { args: 'extra' },
    ])
      assert.equal((await submit({ ...input, ...body })).statusCode, 400)
    assert.equal(
      (await submit({ ...input, targetId: 'unknown' })).statusCode,
      403,
    )
    assert.equal((await submit(input, 'https://example.org')).statusCode, 403)
    const a = await submit(input),
      b = await submit(input)
    assert.equal(a.statusCode, 202)
    assert.equal(a.json().id, b.json().id)
    assert.equal((await submit({ ...input, label: '更改' })).statusCode, 409)
    assert.equal(s.list(1, '', '', '', '').total, 1)
  } finally {
    await app.close()
  }
})
test('单消费者保持顺序，排队取消不发包，超时也能正常完成', async () => {
  const s = store()
  let count = 0,
    busy = 0,
    max = 0
  const fake: Probe = async () => {
    count++
    max = Math.max(max, ++busy)
    await delay(10)
    busy--
    return missed
  }
  const q = new Queue(s, fake)
  try {
    const a = s.add(input, 'a'),
      b = s.add(input, 'b'),
      c = s.add(input, 'c')
    q.kick()
    assert.equal(s.get(a).status, 'running')
    assert.equal(s.get(b).status, 'queued')
    assert.throws(() => s.edit('local', '别名', false))
    q.cancel(b)
    q.cancel(b)
    for (let i = 0; i < 100 && s.get(c).status !== 'succeeded'; i++)
      await delay(10)
    assert.equal(s.get(b).status, 'cancelled')
    assert.equal(s.get(c).status, 'succeeded')
    assert.equal(stats(s.get(c).samples).loss, 100)
    assert.equal(count, 2)
    assert.equal(max, 1)
    s.edit('local', '新别名', false)
    assert.equal(s.get(c).targetName, '本机')
    assert.throws(() => s.add(input, 'd'))
  } finally {
    await q.close()
    s.db.close()
  }
})
test('服务异常中断后不重放已启动的实验，后续排队任务重新核对授权', async () => {
  const s = store(),
    q = new Queue(s, async () => {
      throw Error('不应运行')
    })
  try {
    const a = s.add(input, 'a'),
      b = s.add(input, 'b')
    s.db
      .prepare("UPDATE tasks SET status='running' WHERE experimentId=?")
      .run(a)
    s.allow = []
    q.recover()
    await delay(20)
    assert.equal(s.get(a).status, 'failed')
    assert.match(s.get(b).error!, /授权/)
    assert.equal(s.get(b).samples.length, 0)
  } finally {
    await q.close()
    s.db.close()
  }
})

test('Ping 发送被拒绝优先于丢包摘要，真实全超时仍是超时', () => {
  const summary =
    '1 packets transmitted, 0 received, 100% packet loss, time 0ms'
  for (const err of ['Operation not permitted', 'Permission denied']) {
    const reply = parseReply('ping: sendmsg: ' + err + '\n' + summary, ip)
    assert.equal(reply.outcome, 'error')
    assert.match(reply.error ?? '', /权限/)
    assert.equal(stats([{ ...reply, seq: 1, ts: 0 }]).sent, 0)
  }
  assert.equal(parseReply(summary, ip).outcome, 'timeout')
  assert.equal(
    parseReply('Time to live exceeded\n' + summary, ip).outcome,
    'unreachable',
  )
})
