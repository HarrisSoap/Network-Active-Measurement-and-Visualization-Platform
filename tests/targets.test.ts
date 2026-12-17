import test from 'node:test'
import { Queue } from '../apps/server/src/queue.ts'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { resolve } from 'node:path'
import { Store, root } from '../apps/server/src/store.ts'
import { createApp } from '../apps/server/src/app.ts'

const local = {
  id: 'loopback',
  name: '本机回环',
  ipv4: '127.0.0.1',
  enabled: true,
}
const ipv4 = '192.0.2.10'
const headers = { host: '127.0.0.1:3188', 'x-netscope': '1' }

test('自定义目标仅接受单个单播 IPv4、别名和可选端口，停用配置不能用重复地址覆盖', async () => {
  const s = new Store(':memory:', [local])
  const { app } = createApp(s, 3188)
  const url = '/api/v1/targets'
  const save = (payload: object) =>
    app.inject({ url, method: 'POST', headers, payload })
  try {
    for (const address of [
      'example.org',
      '192.0.2.1/24',
      '192.0.2.1:80',
      '0.0.0.0',
      '224.0.0.1',
      '192.0.2.255',
      '01.2.3.4',
      '::1',
      '192.0.2.256',
      '192.0.2.1\n',
    ])
      assert.equal((await save({ ipv4: address })).statusCode, 400, address)
    for (const extra of [
      { iperfPort: 0 },
      { iperfPort: 65536 },
      { iperfPort: 1023 },
      { iperfPort: '5201' },
      { id: 'local' },
      { name: 'x'.repeat(33) },
      { tcpMaxMbps: 9999 },
    ])
      assert.equal((await save({ ipv4, ...extra })).statusCode, 400)
    assert.equal(
      (
        await app.inject({
          url,
          method: 'POST',
          headers: { host: headers.host },
          payload: { ipv4 },
        })
      ).statusCode,
      403,
    )
    s.edit(local.id, local.name, false)
    assert.equal((await save({ ipv4: local.ipv4 })).statusCode, 409)
    assert.equal(
      (
        await app.inject({
          url: url + '/loopback',
          method: 'PATCH',
          headers,
          payload: { name: 'x', enabled: true, iperfPort: 5201 },
        })
      ).statusCode,
      403,
    )
    assert.equal(
      (await app.inject({ url: url + '/loopback', method: 'DELETE', headers }))
        .statusCode,
      403,
    )
    const created = await save({ ipv4 })
    assert.equal(created.statusCode, 201)
    const { id, targets } = created.json()
    assert.equal(targets[1].name, ipv4)
    assert.equal(targets[1].iperfPort, undefined)
    assert.equal((await save({ ipv4 })).statusCode, 409)
    assert.equal(s.db.prepare('SELECT COUNT(*) n FROM experiments').get()?.n, 0)
    const args = {
      targetId: id,
      label: '吞吐量',
      tool: 'iperf3',
      protocol: 'udp',
      direction: 'reverse',
      durationSec: 5,
      targetMbps: 5,
    } as const
    assert.throws(() => s.add(args, 'no-port'), /未授权/)
    s.edit(id, 'B', true, 5201)
    assert.throws(() => s.add({ ...args, targetMbps: 21 }, 'high-rate'), /速率/)
    const run = s.add(args, 'with-port')
    assert.equal(s.get(run).iperf?.port, 5201)
    assert.throws(() => s.edit(id, 'B', true, null), /未结束/)
    assert.throws(() => s.removeTarget(id), /未结束/)
  } finally {
    await app.close()
  }
})

test('自定义目标重启可用，同 IP 配置优先，移除保留测量快照和外键', async () => {
  const results = resolve(root, 'test-results')
  mkdirSync(results, { recursive: true })
  const file = resolve(
    mkdtempSync(resolve(results, 'targets-')),
    'targets.sqlite',
  )
  let s = new Store(file, [local])
  try {
    const id = s.addTarget({ ipv4, name: '实验 B', iperfPort: 5201 })
    s.db.close()
    s = new Store(file, [local])
    assert.equal(s.targets()[1].id, id)
    assert.equal(s.targets()[1].iperfPort, 5201)
    s.edit(id, '实验 B', true, null)
    assert.equal(s.targets()[1].iperfPort, undefined)
    const run = s.add(
      { targetId: id, label: '保留快照', count: 1, timeoutMs: 1000 },
      'snapshot',
    )
    await new Queue(s).cancel(run)
    assert.equal(s.get(run).status, 'cancelled')
    s.db.close()
    s = new Store(file, [
      local,
      {
        ...local,
        id: 'configured',
        ipv4,
        name: '配置主机',
        iperfPort: 6000,
        udpMaxMbps: 2,
      },
    ])
    assert.equal(s.targets().length, 2)
    assert.equal(s.targets()[1].id, 'configured')
    assert.equal(s.targets()[1].udpMaxMbps, 2)
    assert.throws(
      () =>
        s.add(
          { targetId: id, label: '已覆盖', count: 1, timeoutMs: 1000 },
          'blocked',
        ),
      /已启用/,
    )
    s.db.close()
    s = new Store(file, [local])
    s.removeTarget(id)
    assert.equal(s.targets().length, 1)
    assert.equal(s.get(run).targetName, '实验 B')
    assert.equal(s.get(run).ip, ipv4)
    assert.equal(s.db.prepare('PRAGMA foreign_key_check').all().length, 0)
    assert.notEqual(s.addTarget({ ipv4 }), id)
  } finally {
    s.db.close()
  }
})
