import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { createApp } from '../apps/server/src/app.ts'
import { Store } from '../apps/server/src/store.ts'
import { normalizeDomain, resolveTarget } from '../apps/server/src/domains.ts'
import { active } from '../packages/contracts/index.ts'

const domain = 'lab.example.org',
  first = '192.0.2.10',
  second = '192.0.2.11'
const local = { id: 'loopback', name: '本机', enabled: true, ipv4: '127.0.0.1' }
test('DNS 域名标准化、IDN、地址去重和无效输入', async () => {
  assert.equal(normalizeDomain('  LAB.Example.org. '), domain)
  assert.equal(normalizeDomain('例子。测试'), 'xn--fsqu00a.xn--0zwm56d')
  for (const name of [
    'localhost',
    '1.2.3.4',
    '127.1',
    '0x7f000001',
    'a_b.example',
    'a..com',
    '-abc.com',
    'abc-.com',
    'a'.repeat(64) + '.com',
    'https://example.org',
    'example.org:80',
    'example.org/x',
    'user@example.org',
    'a.example --flag',
    '::1',
    '*.example.org',
  ]) {
    assert.throws(() => normalizeDomain(name), /完整域名/, name)
  }
  assert.deepEqual(
    await resolveTarget(domain, async () => [
      second,
      '::1',
      first,
      second,
      '0.0.0.0',
      '224.0.0.1',
    ]),
    { domain, addresses: [second, first] },
  )
})
test('域名不存在、仅有 IPv6、解析超时均提供明确错误', async () => {
  await assert.rejects(
    resolveTarget(domain, async () => ['::1']),
    /IPv4/,
  )
  await assert.rejects(
    resolveTarget(domain, async () => {
      throw Object.assign(Error(), { code: 'ENOTFOUND' })
    }),
    /未找到/,
  )
  await assert.rejects(
    resolveTarget(domain, () => new Promise(() => {}), 5),
    /超时/,
  )
})
test('保存及提交时复核域名，变更必须确认，旧实验及导出保留原域名和 IP', async () => {
  const s = new Store(':memory:', [local])
  let answers = [first, second]
  const calls: string[] = []
  const { app } = createApp(
    s,
    3195,
    async (ip) => {
      calls.push(ip)
      return { outcome: 'reply', ms: 8, lt: false, raw: 'fixture' }
    },
    undefined,
    undefined,
    async () => answers,
  )
  const headers = { host: '127.0.0.1:3195', 'x-netscope': '1' }
  const post = (path: string, payload: object, key = 'dns-test-one') =>
    app.inject({
      url: '/api/v1/' + path,
      method: 'POST',
      headers: { ...headers, 'idempotency-key': key },
      payload,
    })
  const get = (path: string) => app.inject({ url: '/api/v1/' + path, headers })
  try {
    assert.equal(
      (await post('targets/resolve', { domain, extra: true })).statusCode,
      400,
    )
    assert.equal(
      (await post('targets/resolve', { domain: 'http://bad.org' })).statusCode,
      400,
    )
    assert.deepEqual((await post('targets/resolve', { domain })).json(), {
      domain,
      addresses: answers,
    })
    assert.equal(
      (await post('targets', { ipv4: '192.0.2.20', domain })).statusCode,
      409,
    )
    const res = await post('targets', {
      domain: domain.toUpperCase(),
      ipv4: second,
      name: '别名',
      iperfPort: 5201,
    })
    assert.equal(res.statusCode, 201)
    const { id } = res.json()
    const ping = { targetId: id, label: '记录', count: 1, timeoutMs: 1000 }
    answers = [second, first]
    const accepted = await post('experiments', ping)
    assert.equal(accepted.statusCode, 202)
    const run = accepted.json().id
    for (let i = 0; i < 100 && active(s.get(run)); i++) await delay(10)
    assert.deepEqual(calls, [second])
    answers = [first]
    assert.equal((await post('experiments', ping)).json().id, run)
    assert.equal(
      (await post('experiments', ping, 'dns-test-two')).statusCode,
      409,
    )
    assert.equal(
      (
        await post('targets/' + id + '/address', {
          previous: first,
          ipv4: first,
        })
      ).statusCode,
      409,
    )
    assert.equal(
      (
        await post('targets/' + id + '/address', {
          previous: second,
          ipv4: first,
        })
      ).statusCode,
      200,
    )
    const target = s.targets().find((t) => t.id === id)!
    assert.equal(target.ipv4, first)
    assert.equal(target.iperfPort, undefined)
    assert.equal(s.get(run).domain, domain)
    assert.equal(s.get(run).ip, second)
    assert.equal((await get('experiments?q=' + domain)).json().total, 1)
    for (const path of ['export.csv', 'report.html']) {
      const data = await get('experiments/' + run + '/' + path)
      assert.ok(data.body.includes(domain) && data.body.includes(second))
    }
    assert.equal(s.db.prepare('SELECT count(*) n FROM experiments').get()?.n, 1)
    assert.deepEqual(calls, [second])
  } finally {
    await app.close()
  }
})
test('域名组合只在入队时解析一次并固定分项地址，不能转用已配置的地址', async () => {
  const s = new Store(':memory:', [local])
  let lookups = 0
  const calls: string[] = []
  const { app } = createApp(
    s,
    3195,
    async (ip) => {
      calls.push(ip)
      return { outcome: 'reply', ms: 1, lt: false, raw: 'mock' }
    },
    async (ip, _max, _timeout, _signal, append) => {
      calls.push(ip)
      append({
        ttl: 1,
        addresses: [ip],
        probes: [1, 2, 3].map((ms) => ({ address: ip, ms, lt: false })),
        unreachable: false,
      })
      return { reason: 'reached', raw: 'mock' }
    },
    async (ip, opts, _signal, append) => {
      calls.push(ip)
      assert.equal(opts.port, 5201)
      const udp = { lost: null, packets: null, loss: null, jitterMs: null }
      append({ start: 0, end: 1, bytes: 100, bps: 800, sender: true, ...udp })
      return {
        raw: 'mock',
        summary: {
          sentBps: 800,
          receivedBps: 800,
          receivedBytes: 500,
          seconds: 5,
          version: 'test',
          ...udp,
        },
      }
    },
    async () => (++lookups === 1 ? [first] : [second]),
  )
  try {
    const id = s.addTarget({ domain, ipv4: first, iperfPort: 5201 })
    assert.throws(() => s.changeAddress(id, first, local.ipv4), /已在目标列表/)
    const res = await app.inject({
      url: '/api/v1/experiments',
      method: 'POST',
      headers: {
        host: '127.0.0.1:3195',
        'x-netscope': '1',
        'idempotency-key': 'combined-domain',
      },
      payload: {
        targetId: id,
        label: '组合',
        tool: 'combined',
        ping: { count: 1, timeoutMs: 1000 },
        traceroute: { maxHops: 4, timeoutMs: 1000 },
        iperf3: {
          protocol: 'tcp',
          direction: 'forward',
          durationSec: 5,
          targetMbps: 1,
        },
      },
    })
    assert.equal(res.statusCode, 202)
    const run = res.json().id
    for (let i = 0; i < 100 && active(s.get(run)); i++) await delay(10)
    assert.equal(s.get(run).status, 'succeeded')
    assert.equal(lookups, 1)
    assert.deepEqual(calls, [first, first, first])
  } finally {
    await app.close()
  }
})

test('关联已有 IP 时保持别名和端口，禁止覆盖配置、地址不符及重复关联', async () => {
  const s = new Store(':memory:', [local])
  const id = s.addTarget({ ipv4: first, name: '已存目标', iperfPort: 5201 })
  const { app } = createApp(
    s,
    3195,
    undefined,
    undefined,
    undefined,
    async () => [first, local.ipv4],
  )
  const link = async (
    target: string,
    ipv4: string,
    name: string | null = domain,
  ) =>
    (
      await app.inject({
        url: '/api/v1/targets/' + target + '/domain',
        method: 'POST',
        headers: { host: '127.0.0.1:3195', 'x-netscope': '1' },
        payload: { domain: name, ipv4 },
      })
    ).statusCode
  try {
    assert.equal(await link(local.id, local.ipv4), 403)
    assert.equal(await link(id, second), 409)
    assert.equal(await link(id, first), 200)
    assert.equal(await link(id, first, 'other.example'), 409)
    assert.equal(s.targets()[1].domain, domain)
    assert.equal(await link(id, first, null), 200)
    assert.equal(s.targets()[1].domain, undefined)
    assert.equal(s.targets()[1].name, '已存目标')
    assert.equal(s.targets()[1].iperfPort, 5201)
    s.edit(id, '已存目标', false)
    assert.equal(await link(id, first), 409)
  } finally {
    await app.close()
  }
})
