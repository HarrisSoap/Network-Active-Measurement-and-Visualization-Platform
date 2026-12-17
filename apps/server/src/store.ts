import {
  rateLimit,
  validTargetIp,
  type TargetInput,
  endpoint,
  parts,
  tools,
  active,
  type Tool,
} from '../../../packages/contracts/index.ts'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { resolve, dirname } from 'node:path'
import type {
  Target,
  IperfData,
  Interval,
  Summary,
  Experiment,
  Input,
  Sample,
  State,
  Hop,
  TraceEnd,
} from '../../../packages/contracts/index.ts'
export const root = resolve(import.meta.dirname, '../../..')
export function readTargets(): Target[] {
  const override = resolve(root, 'config/targets.local.json')
  const arr = JSON.parse(
    readFileSync(
      existsSync(override) ? override : resolve(root, 'config/targets.json'),
      'utf8',
    ),
  )
  if (!Array.isArray(arr) || !arr.length || arr.length > 50)
    throw Error('授权清单需要 1 至 50 个目标')
  const ids = new Set(),
    ips = new Set()
  for (const t of arr) {
    if (
      !t ||
      typeof t.id !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,40}$/.test(t.id) ||
      ids.has(t.id) ||
      typeof t.name !== 'string' ||
      !t.name.trim() ||
      t.name.length > 32 ||
      !validTargetIp(t.ipv4) ||
      ips.has(t.ipv4) ||
      (t.iperfPort !== undefined &&
        (!Number.isInteger(t.iperfPort) ||
          t.iperfPort < 1024 ||
          t.iperfPort > 65535))
    )
      throw Error(
        '授权清单无效，检查 ID、名称、单播 IPv4 地址与 iPerf3 端口 (1024–65535)',
      )
    for (const n of [t.udpMaxMbps, t.tcpMaxMbps]) {
      if (n !== undefined && (!Number.isSafeInteger(n) || n < 1))
        throw Error('目标的速率上限必须为正整数 Mbit/s')
    }
    ids.add(t.id)
    ips.add(t.ipv4)
  }
  return arr
}
export function problem(code: number, message: string): never {
  throw Object.assign(Error(message), { statusCode: code })
}
const fields = `SELECT e.id,e.retryOf,e.targetId,e.targetName,e.label,e.ip,e.domain,e.created, t.status,t.adapter,t.source,t.started,t.finished,t.error,
 t.tool,coalesce(json_extract(e.params,'$.ping.count'),json_extract(e.params,'$.count'),0) AS count,
 coalesce(json_extract(e.params,'$.traceroute.maxHops'),json_extract(e.params,'$.maxHops'),0) AS maxHops,
 CASE WHEN t.tool='traceroute' THEN tr.reason END AS traceEnd,
 coalesce(json_extract(e.params,'$.' || t.tool || '.timeoutMs'),json_extract(e.params,'$.timeoutMs'),0) AS timeoutMs
 FROM experiments e JOIN tasks t ON e.id=t.experimentId LEFT JOIN trace_results tr ON tr.experimentId=e.id`
export class Store {
  db: DatabaseSync
  allow: Target[]
  constructor(
    file = resolve(root, 'data/netscope.sqlite'),
    allow = readTargets(),
  ) {
    this.allow = allow
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
    this.db = new DatabaseSync(file)
    this.db.exec(
      'PRAGMA foreign_keys=ON;PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL;',
    )
    this.tx(() => {
      const version = Number(
        this.db.prepare('PRAGMA user_version').get()!.user_version,
      )
      if (version > 6) throw Error('本地数据版本高于当前程序版本')
      if (version < 1)
        this.db.exec(
          readFileSync(resolve(root, 'migrations/001_ping.sql'), 'utf8'),
        )
      if (version < 2)
        this.db.exec(
          readFileSync(resolve(root, 'migrations/002_trace.sql'), 'utf8'),
        )
      if (version < 3)
        this.db.exec(
          readFileSync(resolve(root, 'migrations/003_iperf.sql'), 'utf8'),
        )
      if (version < 4)
        this.db.exec(
          readFileSync(resolve(root, 'migrations/004_combined.sql'), 'utf8'),
        )
      if (version < 5)
        this.db.exec(
          readFileSync(
            resolve(root, 'migrations/005_manual_targets.sql'),
            'utf8',
          ),
        )
      if (version < 6)
        this.db.exec(
          readFileSync(resolve(root, 'migrations/006_domains.sql'), 'utf8'),
        )
      for (const t of allow)
        this.db
          .prepare(
            `INSERT INTO targets(id,name,ipv4) VALUES(?,?,?)
     ON CONFLICT(id) DO UPDATE SET name=excluded.name, ipv4=excluded.ipv4,enabled=1,manual=0,iperfPort=NULL,domain=NULL WHERE ipv4<>excluded.ipv4 OR manual=1`,
          )
          .run(t.id, t.name, t.ipv4)
    })
  }
  tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  targets(): Target[] {
    const configured: Target[] = this.allow.map((t) => {
      const row = this.db
        .prepare('SELECT * FROM targets WHERE id=? AND ipv4=?')
        .get(t.id, t.ipv4)
      if (!row) throw Error('目标清单变化，请重启服务')
      return {
        id: t.id,
        ipv4: t.ipv4,
        name: String(row.name),
        enabled: !!row.enabled,
        udpMaxMbps: t.udpMaxMbps,
        tcpMaxMbps: t.tcpMaxMbps,
        iperfPort: t.iperfPort ?? (t.ipv4 === '127.0.0.1' ? 5201 : undefined),
      }
    })
    // Configured targets take precedence, including disabled entries and their rate limits.
    const byIp = new Set(configured.map((t) => t.ipv4))
    const saved = this.db
      .prepare(
        'SELECT id, name, ipv4, enabled, iperfPort, domain FROM targets WHERE manual=1 ORDER BY rowid',
      )
      .all()
    for (const row of saved) {
      const ipv4 = String(row.ipv4)
      if (byIp.has(ipv4) || !validTargetIp(ipv4)) continue
      configured.push({
        id: String(row.id),
        name: String(row.name),
        ipv4,
        enabled: !!row.enabled,
        manual: true,
        domain: row.domain == null ? undefined : String(row.domain),
        iperfPort: row.iperfPort == null ? undefined : Number(row.iperfPort),
      })
    }
    return configured
  }
  addTarget(input: TargetInput) {
    if (!validTargetIp(input.ipv4))
      problem(400, '请输入单个有效的单播 IPv4 地址')
    return this.tx(() => {
      const targets = this.targets()
      const old = targets.find((t) => t.ipv4 === input.ipv4)
      if (old)
        problem(
          409,
          old.enabled
            ? '该 IP 已在目标列表中，请直接选择'
            : '该 IP 已停用，请先在目标管理中启用',
        )
      if (targets.filter((t) => t.manual).length >= 50)
        problem(409, '已保存 50 个自定义目标，请先移除不用的目标')
      const id = 'ip-' + randomUUID()
      this.db
        .prepare(
          'INSERT INTO targets(id,name,ipv4,enabled,manual,iperfPort,domain) VALUES(?,?,?,1,1,?,?)',
        )
        .run(
          id,
          input.name?.trim() ||
            (input.domain && input.domain.length <= 32
              ? input.domain
              : input.ipv4),
          input.ipv4,
          input.iperfPort ?? null,
          input.domain ?? null,
        )
      return id
    })
  }
  private editable(id: string) {
    const target = this.targets().find((t) => t.id === id)
    if (!target) problem(404, '未知目标')
    if (
      this.db
        .prepare(
          "SELECT 1 FROM experiments e JOIN tasks t ON t.experimentId=e.id WHERE e.targetId=? AND t.status IN ('queued','running')",
        )
        .get(id)
    )
      problem(409, '此目标还有未结束的测量')
    return target
  }
  edit(id: string, name: string, enabled: boolean, port?: number | null) {
    const target = this.editable(id)
    if (port !== undefined && !target.manual)
      problem(403, '此目标的端口由配置文件管理')
    this.db
      .prepare('UPDATE targets SET name=?,enabled=?,iperfPort=? WHERE id=?')
      .run(
        name.trim(),
        +enabled,
        target.manual && port === undefined
          ? (target.iperfPort ?? null)
          : (port ?? null),
        id,
      )
  }
  linkDomain(id: string, ipv4: string, domain: string | null) {
    const target = this.editable(id)
    if (!target.manual) problem(403, '文件目标不能关联域名')
    if (target.ipv4 !== ipv4) problem(409, '地址已变更，请刷新页面')
    if (domain && (!target.enabled || target.domain))
      problem(409, '目标已停用或已关联域名，请刷新页面')
    this.db.prepare('UPDATE targets SET domain=? WHERE id=?').run(domain, id)
  }
  changeAddress(
    id: string,
    previous: string,
    ipv4: string,
    expectedDomain?: string,
  ) {
    this.tx(() => {
      const target = this.editable(id)
      if (!target.manual || !target.domain)
        problem(403, '仅域名目标可重新选择地址')
      if (
        (expectedDomain && target.domain !== expectedDomain) ||
        previous !== target.ipv4
      )
        problem(409, '目标已变更，请刷新页面')
      if (ipv4 === previous) return
      if (!validTargetIp(ipv4)) problem(400, '无效的 IPv4 地址')
      if (this.targets().some((t) => t.ipv4 === ipv4))
        problem(409, '此 IP 已在目标列表中，请选择其他地址')
      // Port permission belongs to the confirmed endpoint, not every IP of a domain.
      this.db
        .prepare(
          'UPDATE targets SET ipv4=?,iperfPort=NULL,name=CASE WHEN name=ipv4 THEN ? ELSE name END WHERE id=?',
        )
        .run(ipv4, ipv4, id)
    })
  }
  removeTarget(id: string) {
    if (!this.editable(id).manual) problem(403, '配置文件中的目标只能停用')
    // Keep the target row for existing experiment foreign keys.
    this.db
      .prepare(
        'UPDATE targets SET manual=0,enabled=0,iperfPort=NULL WHERE id=?',
      )
      .run(id)
  }
  add(
    input: Input,
    key: string,
    retryOf: number | null = null,
    expectedEndpoint?: string,
  ): number {
    return this.tx(() => {
      const { targetId, label } = input
      const timeoutMs = 'timeoutMs' in input ? input.timeoutMs : undefined
      const plan = parts(input),
        settings = plan.iperf3
      const selected = tools.filter((t) => plan[t])
      if (input.tool === 'combined' && selected.length < 2)
        problem(400, '组合实验至少选择两项')
      const params = JSON.stringify({
        targetId,
        label: label.trim(),
        ...(input.tool === 'combined'
          ? { tool: input.tool, ...plan }
          : input.tool === 'iperf3'
            ? { tool: input.tool, ...settings }
            : input.tool === 'traceroute'
              ? { tool: input.tool, maxHops: input.maxHops }
              : { count: input.count }),
        timeoutMs,
      })
      const old = this.db
        .prepare('SELECT id,params,retryOf FROM experiments WHERE requestKey=?')
        .get(key)
      if (old) {
        if (old.params !== params || old.retryOf !== retryOf)
          problem(409, '请求键已被使用')
        return +String(old.id)
      }
      const host = this.targets().find((t) => t.id === targetId && t.enabled)
      if (!host) problem(403, '请选择已启用的授权目标')
      if (
        expectedEndpoint !== undefined &&
        expectedEndpoint !==
          endpoint(host.ipv4, settings ? host.iperfPort : undefined)
      )
        problem(409, '目标地址或端口已变更，请刷新页面后重新确认')
      if (settings && !host.iperfPort)
        problem(403, '目标未授权 iPerf3 服务端口')
      if (settings && settings.targetMbps > rateLimit(host, settings.protocol))
        problem(403, '超出目标授权速率')
      if (
        Number(
          this.db
            .prepare(
              "SELECT count(*) n FROM experiment_state WHERE status='queued'",
            )
            .get()?.n,
        ) >= 10
      )
        problem(429, '队列已满，请稍后重试')
      const id = Number(
        this.db
          .prepare(
            'INSERT INTO experiments(requestKey,params,targetId,targetName,ip,label,created,retryOf,domain) VALUES (?,?,?,?,?,?,?,?,?)',
          )
          .run(
            key,
            params,
            targetId,
            host.name,
            host.ipv4,
            label.trim(),
            Date.now(),
            retryOf,
            host.domain ?? null,
          ).lastInsertRowid,
      )
      for (const tool of selected)
        this.db
          .prepare(
            "INSERT INTO tasks(experimentId,status,tool) VALUES (?,'queued',?)",
          )
          .run(id, tool)
      if (settings)
        this.db
          .prepare(
            'INSERT INTO iperf_results(experimentId,settings) VALUES(?,?)',
          )
          .run(id, JSON.stringify({ ...settings, port: host.iperfPort }))
      if (plan.traceroute)
        this.db
          .prepare('INSERT INTO trace_results(experimentId) VALUES(?)')
          .run(id)
      return id
    })
  }
  samples(id: number, raw = false): Sample[] {
    return this.db
      .prepare(
        `SELECT seq,ts,outcome,ms,lt,error,${raw ? 'raw' : "'' AS raw"} FROM ping_samples WHERE experimentId=? ORDER BY seq`,
      )
      .all(id)
      .map((s) => ({ ...s, lt: !!s.lt }) as Sample)
  }

  appendHop(id: number, h: Hop) {
    this.db
      .prepare(
        'INSERT INTO trace_hops(experimentId,ttl,addresses,probes,unreachable) VALUES(?,?,?,?,?)',
      )
      .run(
        id,
        h.ttl,
        JSON.stringify(h.addresses),
        JSON.stringify(h.probes),
        +h.unreachable,
      )
  }
  traceResult(id: number, reason: TraceEnd, raw: string) {
    this.db
      .prepare('UPDATE trace_results SET reason=?,raw=? WHERE experimentId=?')
      .run(reason, raw, id)
  }
  appendInterval(id: number, seq: number, sample: Interval) {
    this.db
      .prepare(
        'INSERT INTO iperf_intervals(experimentId,seq,sample) VALUES(?,?,?)',
      )
      .run(id, seq, JSON.stringify(sample))
  }
  saveIperf(id: number, summary: Summary | null, raw: string) {
    this.db
      .prepare('UPDATE iperf_results SET summary=?,raw=? WHERE experimentId=?')
      .run(summary ? JSON.stringify(summary) : null, raw, id)
  }
  hydrate(row: Record<string, unknown>, detail = false): Experiment {
    const id = Number(row.id),
      trace = row.tool === 'traceroute'
    const hops: Hop[] = trace
      ? this.db
          .prepare('SELECT * FROM trace_hops WHERE experimentId=? ORDER BY ttl')
          .all(id)
          .map((h) => ({
            ttl: Number(h.ttl),
            addresses: JSON.parse(String(h.addresses)),
            probes: JSON.parse(String(h.probes)),
            unreachable: !!h.unreachable,
          }))
      : []
    let iperf: IperfData | null = null
    let raw =
      trace && detail
        ? String(
            this.db
              .prepare('SELECT raw FROM trace_results WHERE experimentId=?')
              .get(id)?.raw ?? '',
          )
        : ''
    if (row.tool === 'iperf3') {
      const record = this.db
        .prepare(
          `SELECT settings,summary,${detail ? 'raw' : "'' AS raw"} FROM iperf_results WHERE experimentId=?`,
        )
        .get(id)!
      raw = String(record.raw)
      iperf = {
        ...JSON.parse(String(record.settings)),
        summary: JSON.parse(String(record.summary)),
        intervals: this.db
          .prepare(
            'SELECT sample FROM iperf_intervals WHERE experimentId=? ORDER BY seq',
          )
          .all(id)
          .map((s) => JSON.parse(String(s.sample))),
      }
    }
    return {
      ...row,
      iperf,
      samples: row.tool === 'ping' ? this.samples(id, detail) : [],
      hops,
      raw,
    } as Experiment
  }
  task(id: number, tool: Tool, detail = false): Experiment {
    const row = this.db
      .prepare(fields + ' WHERE e.id=? AND t.tool=?')
      .get(id, tool)
    if (!row) problem(404, '测量任务不存在')
    return this.hydrate(row, detail)
  }
  get(id: number, detail = true): Experiment {
    const state = this.db
      .prepare('SELECT status FROM experiment_state WHERE id=?')
      .get(id)
    if (!state) problem(404, '实验不存在')
    const rows = this.db
      .prepare(
        fields +
          " WHERE e.id=? ORDER BY CASE t.tool WHEN 'ping' THEN 1 WHEN 'traceroute' THEN 2 ELSE 3 END",
      )
      .all(id)
    const tasks = rows.map((row) => this.hydrate(row, detail))
    const first = tasks[0]
    const r: Experiment =
      tasks.length === 1
        ? first
        : {
            ...first,
            tool: 'combined',
            tasks,
            status: state.status as State,
            started: first.started,
            finished: tasks.some(active)
              ? null
              : Math.max(...tasks.map((t) => t.finished ?? 0)),
            error: null,
            iperf: null,
            samples: [],
            hops: [],
            raw: '',
            traceEnd: null,
            count: 0,
            maxHops: 0,
            timeoutMs: 0,
          }
    if (detail && tasks.length > 1)
      r.retries = this.db
        .prepare(
          'SELECT e.id,t.tool,t.status FROM experiments e JOIN tasks t ON t.experimentId=e.id WHERE e.retryOf=? ORDER BY e.id DESC',
        )
        .all(id) as Experiment['retries']
    if (detail && r.status === 'queued')
      r.position = Number(
        this.db
          .prepare(
            "SELECT count(*) AS n FROM experiment_state WHERE status='queued' AND id<=?",
          )
          .get(id)!.n,
      )
    return r
  }
  retryInput(id: number, tool: Tool): Input {
    const group = this.get(id, false)
    if (!group.tasks || active(group)) problem(409, '请在组合实验结束后重试')
    const t = group.tasks.find((x) => x.tool === tool)
    if (!t || !['failed', 'cancelled'].includes(t.status))
      problem(409, '只能重试失败或取消的分项')
    const host = this.targets().find(
      (h) => h.id === group.targetId && h.ipv4 === group.ip && h.enabled,
    )
    if (!host || (t.iperf && host.iperfPort !== t.iperf.port))
      problem(403, '原目标或授权端口已变更')
    const plan = JSON.parse(
      String(
        this.db.prepare('SELECT params FROM experiments WHERE id=?').get(id)!
          .params,
      ),
    )
    return {
      targetId: group.targetId,
      label: ('重试 #' + id + ' · ' + group.label).slice(0, 60),
      tool,
      ...plan[tool],
    }
  }
  list(
    page: number,
    target: string,
    q: string,
    status: string,
    day: string,
    tool = '',
  ) {
    const query = ' FROM experiments e JOIN experiment_state t ON e.id=t.id'
    const where = ` WHERE (?='' OR t.tool=?) AND (?='' OR e.targetId=?) AND (?='' OR t.status=?) AND
  (?='' OR date(e.created/1000,'unixepoch','localtime')=?) AND
  instr(lower(e.label||' '||e.targetName||' '||e.ip||' '||coalesce(e.domain,'')),lower(?))>0`
    const args = [tool, tool, target, target, status, status, day, day, q]
    const rows = this.db
      .prepare(
        'SELECT e.id' + query + where + ' ORDER BY e.id DESC LIMIT 50 OFFSET ?',
      )
      .all(...args, (page - 1) * 50)
    const total = this.db
      .prepare('SELECT count(*) n' + query + where)
      .get(...args)!.n
    return {
      total,
      items: rows.map((row) => this.get(Number(row.id), false)),
    }
  }
  insert(id: number, s: Sample) {
    this.db
      .prepare(
        'INSERT INTO ping_samples(experimentId,seq,ts,outcome,ms,lt,raw,error) VALUES(?,?,?,?,?,?,?,?)',
      )
      .run(id, s.seq, s.ts, s.outcome, s.ms, +s.lt, s.raw, s.error ?? null)
  }
  finish(id: number, status: State, error: string | null = null) {
    this.db
      .prepare(
        "UPDATE tasks SET status=?,finished=?,error=? WHERE experimentId=? AND status='running'",
      )
      .run(status, Date.now(), error, id)
  }
}
