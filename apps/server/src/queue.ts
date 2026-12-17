import {
  rateLimit,
  active,
  type Tool,
} from '../../../packages/contracts/index.ts'
import { runIperf, type IperfProbe } from './iperf.ts'
import { setTimeout as delay } from 'node:timers/promises'
import { ping, sourceFor, type Probe } from './ping.ts'
import { trace, type TraceProbe } from './trace.ts'
import { Store } from './store.ts'
export class Queue {
  store: Store
  probe: Probe
  traceProbe: TraceProbe
  iperfProbe: IperfProbe
  current?: { id: number; ctrl: AbortController }
  private job?: Promise<void>
  stopped = false
  constructor(
    store: Store,
    probe: Probe = ping,
    traceProbe: TraceProbe = trace,
    iperfProbe: IperfProbe = runIperf,
  ) {
    this.store = store
    this.probe = probe
    this.traceProbe = traceProbe
    this.iperfProbe = iperfProbe
  }
  recover() {
    const db = this.store.db
    this.store.tx(() => {
      // A crash may occur between two steps as well as while a probe is active.
      const groups = db
        .prepare("SELECT id FROM experiment_state WHERE status='running'")
        .all()
      for (const group of groups) {
        const id = Number(group.id)
        db.prepare(
          "UPDATE tasks SET status='failed',finished=?,error='INTERRUPTED · 服务中断，请重新测量' WHERE rowid=(SELECT rowid FROM tasks WHERE experimentId=? AND status IN ('running','queued') ORDER BY status='running' DESC, rowid LIMIT 1)",
        ).run(Date.now(), id)
        this.skip(id, '服务中断，后续项目未启动')
      }
      db.prepare(
        "UPDATE tasks SET status='cancelled',finished=? WHERE status='running' AND experimentId IN (SELECT id FROM experiments WHERE cancelled=1)",
      ).run(Date.now())
    })
    this.kick()
  }
  skip(id: number, reason: string) {
    this.store.db
      .prepare(
        "UPDATE tasks SET status='cancelled',finished=?,error=? WHERE experimentId=? AND status='queued'",
      )
      .run(Date.now(), reason, id)
  }
  kick() {
    if (this.stopped || this.current) return
    const db = this.store.db
    const row = db
      .prepare(
        "SELECT experimentId,tool FROM tasks WHERE status='queued' ORDER BY experimentId, CASE tool WHEN 'ping' THEN 1 WHEN 'traceroute' THEN 2 ELSE 3 END LIMIT 1",
      )
      .get()
    if (!row) return
    const id = Number(row.experimentId),
      ctrl = new AbortController()
    db.prepare(
      "UPDATE tasks SET status='running',started=? WHERE experimentId=? AND tool=? AND status='queued'",
    ).run(Date.now(), id, String(row.tool))
    this.current = { id, ctrl }
    this.job = this.run(id, row.tool as Tool, ctrl.signal)
      .catch((e) => {
        if (ctrl.signal.aborted) return this.store.finish(id, 'cancelled')
        this.store.finish(
          id,
          'failed',
          e instanceof Error ? e.message : '执行失败',
        )
      })
      .then(() => {
        this.current = undefined
        this.kick()
      })
      .catch((e) => {
        this.stopped = true
        console.error('数据库写入失败，队列已暂停', e)
      })
  }
  async run(id: number, tool: Tool, signal: AbortSignal) {
    const r = this.store.task(id, tool)
    if (
      !this.store
        .targets()
        .some(
          (t) =>
            t.enabled &&
            t.id === r.targetId &&
            t.ipv4 === r.ip &&
            (r.tool !== 'iperf3' ||
              (r.iperf &&
                t.iperfPort === r.iperf.port &&
                r.iperf.targetMbps <= rateLimit(t, r.iperf.protocol))),
        )
    ) {
      this.skip(id, '授权目标已变更，未启动')
      throw Error('授权目标已变更')
    }
    const { source, adapter } = await sourceFor(r.ip)
    this.store.db
      .prepare(
        'UPDATE tasks SET source=?,adapter=? WHERE experimentId=? AND tool=?',
      )
      .run(source, adapter, id, tool)
    if (signal.aborted) return this.store.finish(id, 'cancelled')
    if (r.tool === 'iperf3') {
      let seq = 0
      const result = await this.iperfProbe(r.ip, r.iperf!, signal, (x) => {
        if (!signal.aborted) this.store.appendInterval(id, ++seq, x)
      })
      this.store.tx(() => {
        const error =
          result.error ?? (!result.summary || !seq ? '测量数据不完整' : null)
        this.store.saveIperf(
          id,
          signal.aborted || error ? null : result.summary,
          result.raw,
        )
        this.store.finish(
          id,
          signal.aborted ? 'cancelled' : error ? 'failed' : 'succeeded',
          signal.aborted ? null : error,
        )
      })
      return
    }
    if (r.tool === 'traceroute') {
      const result = await this.traceProbe(
        r.ip,
        r.maxHops,
        r.timeoutMs,
        signal,
        (h) => {
          if (!signal.aborted) this.store.appendHop(id, h)
        },
      )
      this.store.tx(() => {
        this.store.traceResult(id, result.reason, result.raw)
        this.store.finish(
          id,
          signal.aborted ? 'cancelled' : result.error ? 'failed' : 'succeeded',
          result.error ?? null,
        )
      })
      return
    }
    for (let seq = 1; seq <= r.count && !signal.aborted; seq++) {
      const start = performance.now(),
        ts = Date.now()
      const result = await this.probe(r.ip, r.timeoutMs, signal)
      if (!result || signal.aborted) break
      this.store.insert(id, { ...result, ts, seq })
      if (result.outcome === 'error') throw Error(result.error || '执行失败')
      if (seq < r.count)
        await delay(
          Math.max(0, 1000 - (performance.now() - start)),
          undefined,
          { signal },
        ).catch(() => {})
    }
    this.store.finish(id, signal.aborted ? 'cancelled' : 'succeeded')
  }
  cancel(id: number) {
    if (!active(this.store.get(id, false))) return
    this.store.tx(() => {
      this.store.db
        .prepare('UPDATE experiments SET cancelled=1 WHERE id=?')
        .run(id)
      this.skip(id, '已取消，未启动')
    })
    if (this.current?.id === id) {
      this.current.ctrl.abort()
      return this.job
    }
  }
  async close() {
    this.stopped = true
    if (this.current) this.cancel(this.current.id)
    await this.job
  }
}
