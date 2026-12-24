import test from 'node:test'
import assert from 'node:assert/strict'
import { Store } from '../apps/server/src/store.ts'
import { createApp } from '../apps/server/src/app.ts'
import { diagnose } from '../apps/server/src/diagnostics.ts'
const local = { id: 'loopback', name: '本机', ipv4: '127.0.0.1', enabled: true }
const domain = 'example.org',
  ip = '8.8.8.8'
const options = { domain, compare: true, owner: false, tcp: false }
const io = {
  configured: () => ['192.168.1.1'],
  publicLookup: (server: string) => async () =>
    server.startsWith('223') ? [ip] : ['1.1.1.1'],
  ownership: async () => ({
    region: '地区',
    isp: '网络',
    org: '测试',
    asn: 'AS1',
  }),
  connect: async () => ({ state: 'connected' as const, ms: 4 }),
}
test('DNS 按集合分析，部分失败不误判，区分内网和异常解析', async (t) => {
  const s = new Store(':memory:', [local])
  t.after(() => s.db.close())
  const result = await diagnose(s, options, async () => [ip, ip], io)
  assert.equal(result.answers.length, 3)
  assert.match(result.notes.join(), /没有交集/)
  assert.deepEqual(result.answers[0].addresses, [ip])
  const campus = await diagnose(
    s,
    { ...options, compare: false, configured: true },
    async () => [ip],
    io,
  )
  assert.equal(campus.answers[1].name, '本机 DNS · 192.168.1.1')
  const same = await diagnose(s, options, async () => [ip], {
    ...io,
    publicLookup: () => async () => [ip],
  })
  assert.match(same.notes.join(), /一致/)
  const failed = await diagnose(
    s,
    options,
    async () => {
      throw Error()
    },
    io,
  )
  assert.match(failed.notes.join(), /直接查询 DNS 有应答/)
  const partial = await diagnose(s, options, async () => [local.ipv4], {
    ...io,
    publicLookup: () => async () => {
      throw Error()
    },
  })
  assert.match(partial.notes.join(), /非公网/)
  assert.match(partial.notes.join(), /失败项/)
  assert.doesNotMatch(partial.notes.join(), /没有交集/)
})
test('手动域名检查只使用当次系统解析的公网地址，多地址需确认，失效时不切换', async (t) => {
  const s = new Store(':memory:', [local])
  t.after(() => s.db.close())
  const calls: string[] = []
  const check = (addresses: string[], resolvedIp?: string) =>
    diagnose(
      s,
      { ...options, owner: true, tcp: true, resolvedIp },
      async () => addresses,
      {
        ...io,
        ownership: async (address) => {
          calls.push(address)
          return io.ownership()
        },
        connect: async (address) => {
          calls.push(address)
          return io.connect()
        },
      },
    )
  for (const result of [
    await check([]),
    await check([local.ipv4], local.ipv4),
    await check([ip, '1.1.1.1']),
    await check([ip], '1.1.1.1'),
  ])
    assert.equal(result.ip, undefined)
  assert.deepEqual(calls, [])
  assert.equal((await check([ip])).ip, ip)
  assert.equal((await check([ip, '1.1.1.1'], '1.1.1.1')).ip, '1.1.1.1')
  assert.deepEqual(calls, [ip, ip, '1.1.1.1', '1.1.1.1'])
  assert.equal(s.targets().length, 1)
})
test('诊断接口校验已保存目标，禁止传入端口和自定义解析器', async (t) => {
  const s = new Store(':memory:', [local])
  let calls = 0
  const targetId = s.addTarget({ domain, ipv4: ip })
  const { app } = createApp(
    s,
    3196,
    undefined,
    undefined,
    undefined,
    async () => [ip],
    {
      ...io,
      connect: async (address) => {
        assert.equal(address, ip)
        calls++
        return io.connect()
      },
      ownership: async () => {
        throw Error()
      },
    },
  )
  t.after(() => app.close())
  const post = (payload: object) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/diagnostics',
      headers: { host: '127.0.0.1:3196', 'x-netscope': '1' },
      payload,
    })
  const input = { ...options, ip, targetId, tcp: true, owner: true }
  for (const bad of [
    { port: 80 },
    { server: 'localhost' },
    { ip: '127.0.0.1' },
    { domain: 'other.example' },
    { targetId: undefined },
    { experiment: 25 },
  ])
    assert.ok((await post({ ...input, ...bad })).statusCode >= 400)
  assert.equal(calls, 0)
  const response = await post(input)
  assert.equal(response.statusCode, 200)
  assert.match(response.json().ownerNote, /暂不可用/)
  assert.equal(response.json().tcp.state, 'connected')
  s.edit(targetId, '停用', false)
  assert.equal((await post(input)).statusCode, 409)
  assert.equal(calls, 1)
})
test('默认不外发查询，回环不查归属，地址变动不改写目标', async (t) => {
  const s = new Store(':memory:', [local])
  t.after(() => s.db.close())
  const targetId = s.addTarget({ domain, ipv4: ip })
  const calls: string[] = []
  const mock = {
    ...io,
    publicLookup: () => {
      calls.push('dns')
      return async () => [ip]
    },
    ownership: async () => {
      calls.push('org')
      return io.ownership()
    },
    connect: async () => {
      calls.push('tcp')
      return io.connect()
    },
  }
  const result = await diagnose(
    s,
    { ...options, compare: false, ip, targetId },
    async () => ['1.1.1.1'],
    mock,
  )
  assert.match(result.notes.join(), /不含保存/)
  assert.equal(s.targets()[1].ipv4, ip)
  const hidden = await diagnose(
    s,
    {
      targetId: local.id,
      ip: local.ipv4,
      owner: true,
      compare: false,
      tcp: false,
    },
    undefined,
    mock,
  )
  assert.match(hidden.ownerNote!, /非公网/)
  await assert.rejects(
    diagnose(s, { ...options, domain: 'abc.local' }, undefined, mock),
  )
  assert.deepEqual(calls, [])
})
test('没有域名、Ping 样本或选定检查时不能生成空诊断', async (t) => {
  const s = new Store(':memory:', [local])
  t.after(() => s.db.close())
  const experiment = s.add(
    { targetId: local.id, label: '取消', count: 1, timeoutMs: 1000 },
    'cancelled-test',
  )
  s.db
    .prepare("UPDATE tasks SET status='cancelled' WHERE experimentId=?")
    .run(experiment)
  await assert.rejects(
    diagnose(
      s,
      {
        targetId: local.id,
        ip: local.ipv4,
        experiment,
        compare: false,
        owner: false,
        tcp: false,
      },
      undefined,
      io,
    ),
    /没有可分析/,
  )
})
