import { setTimeout as sleep } from 'node:timers/promises'
import { stats, type Sample } from '../../../packages/contracts/index.ts'
import {
  stations,
  intervalMs,
  type Reading,
  type Round,
  type MonitorSnapshot,
} from '../../../packages/contracts/monitor.ts'
import { ping, type Probe } from './ping.ts'
import type { Store } from './store.ts'

const day = 24 * 3600_000
export class Monitor {
  private store: Store
  private probe: Probe
  private enabled: boolean
  private timer?: NodeJS.Timeout
  private controller?: AbortController
  private job?: Promise<void>
  private started = false
  private next: number | null = null
  private error = ''
  constructor(store: Store, probe: Probe = ping) {
    this.store = store
    this.probe = probe
    store.db.exec(`
 CREATE TABLE IF NOT EXISTS monitor_settings(id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL);
 INSERT OR IGNORE INTO monitor_settings VALUES(1,1);
 CREATE TABLE IF NOT EXISTS monitor_rounds(id INTEGER PRIMARY KEY, time INTEGER NOT NULL, results TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS monitor_time ON monitor_rounds(time);
 `)
    this.enabled = !!store.db
      .prepare('SELECT enabled FROM monitor_settings WHERE id=1')
      .get()?.enabled
    this.prune()
  }
  private prune() {
    this.store.db
      .prepare('DELETE FROM monitor_rounds WHERE time < ?')
      .run(Date.now() - day)
  }
  snapshot(): MonitorSnapshot {
    const rounds = this.store.db
      .prepare(
        'SELECT time,results FROM monitor_rounds WHERE time >= ? ORDER BY time DESC,id DESC LIMIT 144',
      )
      .all(Date.now() - day)
      .reverse()
      .map((row) => ({
        time: Number(row.time),
        results: JSON.parse(String(row.results)),
      })) as Round[]
    return {
      enabled: this.enabled,
      running: !!this.job,
      next: this.next,
      error: this.error,
      rounds,
    }
  }
  start() {
    if (this.started) return
    this.started = true
    this.tick()
  }
  private tick() {
    if (!this.enabled || !this.started) return
    const time = Date.now()
    this.next = time + intervalMs
    this.timer = setTimeout(() => this.tick(), intervalMs)
    this.timer.unref()
    if (this.job) return
    const ctrl = (this.controller = new AbortController())
    this.error = ''
    this.job = Promise.all(stations.map((s) => this.measure(s.ip, ctrl.signal)))
      .then((results) => {
        if (ctrl.signal.aborted) return
        this.store.tx(() => {
          this.prune()
          this.store.db
            .prepare('INSERT INTO monitor_rounds(time,results) VALUES(?,?)')
            .run(time, JSON.stringify(results))
          this.store.db.exec(
            'DELETE FROM monitor_rounds WHERE id NOT IN (SELECT id FROM monitor_rounds ORDER BY time DESC,id DESC LIMIT 144)',
          )
        })
      })
      .catch(() => {
        this.error = '本轮结果保存失败，请检查数据库。'
      })
      .finally(() => {
        this.job = undefined
        this.controller = undefined
      })
  }
  private async measure(ip: string, signal: AbortSignal): Promise<Reading> {
    const samples: Sample[] = []
    let error: string | undefined
    for (let seq = 1; seq <= 3 && !signal.aborted; seq++) {
      const ts = Date.now()
      try {
        const reply = await this.probe(ip, 1000, signal)
        if (signal.aborted) break
        if (!reply || reply.outcome === 'error') {
          error = reply?.error || 'Ping 执行失败'
          break
        }
        samples.push({ ...reply, seq, ts })
        if (seq < 3)
          await sleep(Math.max(0, 1000 - (Date.now() - ts)), undefined, {
            signal,
          })
      } catch (e) {
        if (!signal.aborted)
          error = e instanceof Error ? e.message : 'Ping 执行失败'
        break
      }
    }
    const { sent, received, avg, min, max, upper, limited, loss } = stats(samples)
    return {
      ip,
      sent,
      received,
      avg,
      min,
      max,
      upper,
      limited,
      loss,
      unreachable: samples.filter((s) => s.outcome === 'unreachable').length,
      error,
    }
  }
  setEnabled(value: boolean) {
    if (this.enabled === value) return
    this.store.db
      .prepare('UPDATE monitor_settings SET enabled=? WHERE id=1')
      .run(+value)
    this.enabled = value
    if (!value) this.stopTimer()
    else if (this.job)
      void this.job.then(() => {
        if (!this.timer) this.tick()
      })
    else this.tick()
  }
  private stopTimer() {
    clearTimeout(this.timer)
    this.timer = undefined
    this.next = null
    this.controller?.abort()
  }
  async close() {
    this.started = false
    this.stopTimer()
    await this.job
  }
}
