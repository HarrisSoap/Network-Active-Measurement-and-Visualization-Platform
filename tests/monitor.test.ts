import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as flush, setTimeout as wait } from 'node:timers/promises'
import { Store } from '../apps/server/src/store.ts'
import { Monitor } from '../apps/server/src/monitor.ts'
import { createApp } from '../apps/server/src/app.ts'
import { stations } from '../packages/contracts/monitor.ts'
const store = () =>
  new Store(':memory:', [
    { id: 'loopback', name: '本机', enabled: true, ipv4: '127.0.0.1' },
  ])
test('服务启动只测一轮，每十分钟调度，暂停、恢复和关闭不重复触发', async (t) => {
  const s = store()
  t.after(() => s.db.close())
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1800000000000 })
  const calls: string[] = []
  const m = new Monitor(s, async (ip) => {
    calls.push(ip)
    throw Error('测试执行异常')
  })
  m.start()
  m.start()
  await flush()
  assert.deepEqual(
    calls,
    stations.map((x) => x.ip),
  )
  assert.equal(m.snapshot().next, Date.now() + 600000)
  assert.equal(m.snapshot().rounds[0].results[0].loss, null)
  t.mock.timers.tick(599999)
  assert.equal(calls.length, 4)
  t.mock.timers.tick(1)
  await flush()
  assert.equal(calls.length, 8)
  assert.equal(m.snapshot().rounds.length, 2)
  m.setEnabled(false)
  t.mock.timers.tick(600000)
  assert.equal(calls.length, 8)
  await m.close()
  const fresh = new Monitor(s, async (ip) => {
    calls.push(ip)
    throw Error()
  })
  fresh.start()
  assert.equal(fresh.snapshot().enabled, false)
  assert.equal(calls.length, 8)
  fresh.setEnabled(true)
  await flush()
  assert.equal(calls.length, 12)
  await fresh.close()
  t.mock.timers.tick(86400001)
  assert.equal(calls.length, 12)
  assert.equal(fresh.snapshot().rounds.length, 0)
})
test('定时 Ping 统计与实验隔离，暂停取消当前批次，接口不接受目标参数', async (t) => {
  const s = store()
  const { app, monitor } = createApp(s, 3197, async (ip) =>
    ip === stations[0].ip
      ? { outcome: 'timeout', ms: null, lt: false, raw: '' }
      : { outcome: 'reply', ms: 9, lt: false, raw: '' },
  )
  t.after(() => app.close())
  const update = (payload: object) =>
    app.inject({
      url: '/api/v1/monitor',
      method: 'POST',
      headers: { host: '127.0.0.1:3197', 'x-netscope': '1' },
      payload,
    })
  assert.equal(
    (await update({ enabled: true, ip: '127.0.0.1' })).statusCode,
    400,
  )
  monitor.start()
  await wait(100)
  assert.equal((await update({ enabled: false })).statusCode, 200)
  await flush()
  assert.equal(monitor.snapshot().rounds.length, 0)
  await update({ enabled: true })
  for (let i = 0; i < 60 && monitor.snapshot().running; i++) await wait(60)
  const [round] = monitor.snapshot().rounds
  assert.equal(round.results[0].loss, 100)
  assert.equal(round.results[0].upper, null)
  assert.equal(round.results[1].received, 3)
  assert.equal(round.results[1].avg, '9')
  assert.equal(s.db.prepare('select count(*) n from experiments').get()?.n, 0)
  assert.equal(s.targets().length, 1)
})
