import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { resolve } from 'node:path'
import { mkdtempSync, mkdirSync, readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import {
  parseHop,
  classify,
  type TraceProbe,
} from '../apps/server/src/trace.ts'
import { createApp } from '../apps/server/src/app.ts'
import { services } from '../apps/server/src/diagnostics.ts'
import { Store, root } from '../apps/server/src/store.ts'
import { Queue } from '../apps/server/src/queue.ts'
import { pathDiff, hopStats, type Input } from '../packages/contracts/index.ts'
const allow = [{ name: '回环', id: 'local', ipv4: '127.0.0.1', enabled: true }]
const input: Input = {
  targetId: 'local',
  label: '路径',
  tool: 'traceroute',
  maxHops: 4,
  timeoutMs: 1000,
}
const first = parseHop('   1     <1 ms     *    4 ms  192.0.2.1', 'win32')!
const second = parseHop(' 2     *        *       *     请求超时。', 'win32')!
const third = parseHop(
  '3 198.51.100.1  6.412 ms 198.51.100.2 7.2 ms 8.1 ms',
  'linux',
)!
const final = parseHop(' 4    4 ms  5 ms   6 ms   127.0.0.1', 'win32')!
test('地理查询限制到本次已结束的追踪，失败可重试，成功复用缓存', async () => {
  const s = new Store(':memory:', allow)
  const id = s.add(input, 'geo')
  let calls = 0
  const { app } = createApp(
    s,
    3198,
    undefined,
    undefined,
    undefined,
    undefined,
    {
      ...services,
      ownership: async (ip: string) => {
        calls++
        assert.equal(ip, '8.8.8.8')
        if (calls === 1) throw Error('offline')
        return {
          coords: [110, 30] as [number, number],
          region: '模拟',
          isp: '',
          org: '',
          asn: '',
        }
      },
    },
  )
  const query = (ip: string) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/experiments/' + id + '/geo',
      headers: { host: '127.0.0.1:3198', 'x-netscope': '1' },
      payload: { ip },
    })
  try {
    s.appendHop(id, parseHop('1 10.0.0.1 1 ms 2 ms 3 ms', 'linux')!)
    s.appendHop(id, parseHop('2 8.8.8.8 1 ms 2 ms 3 ms', 'linux')!)
    assert.equal((await query('8.8.8.8')).statusCode, 409)
    s.db
      .prepare("UPDATE tasks SET status='succeeded' WHERE experimentId=?")
      .run(id)
    for (const ip of ['10.0.0.1', '1.1.1.1'])
      assert.equal((await query(ip)).statusCode, 400)
    assert.equal(calls, 0)
    assert.equal((await query('8.8.8.8')).statusCode, 424)
    for (let i = 0; i < 2; i++)
      assert.deepEqual((await query('8.8.8.8')).json().coords, [110, 30])
    assert.equal(calls, 2)
  } finally {
    await app.close()
  }
})
test('逐跳解析保留三列、单行地址、星号、精度上界和多地址', () => {
  assert.equal(hopStats(first).avg, '[2, 2.5)')
  assert.equal(first.probes[0].address, null)
  assert.equal(first.probes[1].ms, null)
  assert.deepEqual(second.addresses, [])
  assert.equal(hopStats(second).avg, '—')
  assert.deepEqual(third.addresses, ['198.51.100.1', '198.51.100.2'])
  assert.equal(third.probes[2].address, '198.51.100.2')
  assert.equal(parseHop(' 3 1 ms 2 ms', 'win32'), null)
  assert.equal(parseHop(' 3  *  *  * Request timed out.', 'win32')?.ttl, 3)
  assert.equal(
    parseHop(' 1  小于 1 毫秒  2 毫秒   4 毫秒 127.0.0.1', 'win32')?.probes[0]
      .lt,
    true,
  )
})
test('区分到达、达到上限、中断、明确不可达，最后一跳仍可到达', () => {
  assert.equal(
    classify([first, second, third, final], '127.0.0.1', 4),
    'reached',
  )
  assert.equal(classify([first, second], '127.0.0.1', 2), 'limit')
  assert.equal(classify([first], '127.0.0.1', 4), 'incomplete')
  assert.equal(
    classify(
      [parseHop('1 192.0.2.1 2 ms !H 2 ms !H 2 ms !H', 'linux')!],
      '127.0.0.1',
      1,
    ),
    'unreachable',
  )
})
test('按跳数对齐，地址集合顺序无关，缺测不判为路径变化', () => {
  const b = [
    { ...first, addresses: ['192.0.2.10'] },
    second,
    { ...third, addresses: [...third.addresses].reverse() },
  ]
  assert.deepEqual(
    pathDiff([first, second, third, final], b).map((d) => d.state),
    ['观测不同', '未知', '相同', '缺少一侧'],
  )
})
test('数据库升级保留旧 Ping 样本、实验 ID 和原始输出', () => {
  const results = resolve(root, 'test-results')
  mkdirSync(results, { recursive: true })
  const file = resolve(mkdtempSync(resolve(results, 'migration-')), 'v1.sqlite')
  const old = new DatabaseSync(file)
  old.exec(readFileSync(resolve(root, 'migrations/001_ping.sql'), 'utf8'))
  old.exec(`INSERT INTO targets VALUES ('local','回环','127.0.0.1',1);
 INSERT INTO experiments VALUES(1,'original','{"count":1,"timeoutMs":1000}','local','回环','127.0.0.1','v1',1);
 INSERT INTO tasks (experimentId,status) VALUES(1,'succeeded');
 INSERT INTO ping_samples VALUES(1,1,1,'reply',1,1,'original output',NULL);`)
  old.close()
  const s = new Store(file, allow)
  try {
    assert.equal(s.get(1).tool, 'ping')
    assert.equal(s.get(1).samples[0].raw, 'original output')
    assert.equal(s.add(input, 'trace'), 2)
    assert.equal(s.get(2).tool, 'traceroute')
  } finally {
    s.db.close()
  }
})
test('API 校验参数、授权目标、幂等键、追踪明细与 CSV', async () => {
  const s = new Store(':memory:', allow)
  const fake: TraceProbe = async (_ip, _max, _wait, _signal, hop) => {
    for (const h of [first, second, third, final]) hop(h)
    return { reason: 'reached', raw: 'trace output' }
  }
  const { app } = createApp(s, 3000, undefined, fake)
  try {
    const submit = (v: object) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/experiments',
        headers: {
          host: '127.0.0.1:3000',
          'x-netscope': '1',
          'idempotency-key': 'trace-key-0001',
        },
        payload: { ...input, ...v },
      })
    for (const bad of [
      { maxHops: 0 },
      { maxHops: 31 },
      { maxHops: 2.5 },
      { timeoutMs: 3000 },
      { count: 2 },
      { args: 'more' },
      { ip: '192.0.2.5' },
    ])
      assert.equal((await submit(bad)).statusCode, 400)
    assert.equal((await submit({ targetId: 'no' })).statusCode, 403)
    assert.equal((await submit({})).statusCode, 202)
    assert.equal((await submit({})).json().id, 1)
    for (let i = 0; i < 100 && s.get(1).status === 'running'; i++)
      await delay(5)
    assert.equal(s.get(1).hops.length, 4)
    assert.equal(s.get(1).raw, 'trace output')
    assert.equal(s.list(1, '', '', '', '', 'ping').total, 0)
    assert.equal(s.list(1, '', '', '', '', 'traceroute').total, 1)
    const csv = await app.inject({
      method: 'GET',
      url: '/api/v1/experiments/1/export.csv',
      headers: { host: '127.0.0.1:3000' },
    })
    assert.equal(csv.body.split('\r\n').length, 5)
    assert.ok(
      csv.body.includes('<1') &&
        csv.body.includes('198.51.100.1 / 198.51.100.2'),
    )
  } finally {
    await app.close()
  }
})
test('停止追踪保留已采集跳位，后续 Ping 正常执行', async () => {
  const s = new Store(':memory:', allow)
  const q = new Queue(
    s,
    async () => ({ ms: 1, lt: true, outcome: 'reply', raw: 'ok' }),
    async (_ip, _n, _w, signal, hop) => {
      hop(first)
      await delay(500, undefined, { signal }).catch(() => {})
      return { reason: 'incomplete', raw: 'partial output' }
    },
  )
  try {
    const a = s.add(input, 'one')
    const b = s.add(
      { targetId: 'local', count: 1, timeoutMs: 1000, label: 'Ping' },
      'two',
    )
    q.kick()
    for (let i = 0; i < 50 && !s.get(a).hops.length; i++) await delay(5)
    assert.equal(s.get(b).status, 'queued')
    q.cancel(a)
    for (let i = 0; i < 100 && s.get(b).status !== 'succeeded'; i++)
      await delay(5)
    assert.equal(s.get(a).status, 'cancelled')
    assert.equal(s.get(a).hops.length, 1)
    assert.equal(s.get(b).status, 'succeeded')
  } finally {
    await q.close()
    s.db.close()
  }
})

test('同跳的不可达标记只影响对应探测，目标的正常响应仍然有效', () => {
  const ip = '192.0.2.7'
  const mixed = parseHop('3 192.0.2.1 13 ms !H 192.0.2.7 15 ms 14 ms', 'linux')!
  assert.equal(mixed.probes[0].note, '!H')
  assert.equal(mixed.unreachable, true)
  assert.equal(classify([mixed], ip, 3), 'reached')
  const failed = parseHop(
    '3 192.0.2.7 13 ms !H 192.0.2.1 15 ms 14 ms',
    'linux',
  )!
  assert.equal(classify([failed], ip, 3), 'unreachable')
  const all = parseHop('3 192.0.2.7 13 ms !H 15 ms !X 14 ms !H', 'linux')!
  assert.equal(classify([all], ip, 3), 'unreachable')
  assert.equal(
    classify([{ ...final, unreachable: true }], '127.0.0.1', 4),
    'unreachable',
  )
})
test('中间跳出现不可达后仍有响应时按末跳判定，并保留 Windows 末尾错误', () => {
  const raw = '1 192.0.2.1 2 ms !H 2 ms 3 ms\n2 * * *'
  const hops = [parseHop(raw.split('\n')[0], 'linux')!, second]
  assert.equal(classify(hops, '127.0.0.1', 2, raw), 'limit')
  assert.equal(
    classify(
      [first],
      '127.0.0.1',
      4,
      '2 Destination host unreachable.\n\nTrace complete.',
    ),
    'unreachable',
  )
})
