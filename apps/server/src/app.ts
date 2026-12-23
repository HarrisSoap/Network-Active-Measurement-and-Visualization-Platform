import { Monitor } from './monitor.ts'
import { routeLookup } from './routeLookup.ts'
import { diagnose, services } from './diagnostics.ts'
import {
  diagnosticInput,
  type Options,
} from '../../../packages/contracts/diagnostics.ts'
import { point } from '../../../packages/contracts/insights.ts'
import { reportHtml, printReport } from './report.ts'
import { iperfAvailable, type IperfProbe } from './iperf.ts'
import Fastify from 'fastify'
import { Type, type Static } from '@sinclair/typebox'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve, extname } from 'node:path'
import { confirmAddress, resolveTarget, type LookupV4 } from './domains.ts'
import { hostname } from 'node:os'
import {
  newExperiment,
  endpoint,
  parts,
  tools,
  toolNames,
  editTarget,
  addTarget,
  resolveDomain,
  changeAddress,
  linkDomain,
  type Input,
  stats,
  hopStats,
  probeLabel,
  traceNames,
  type Experiment,
} from '../../../packages/contracts/index.ts'
import { Store, root, problem } from './store.ts'
import { Queue } from './queue.ts'
import { traceAvailable, type TraceProbe } from './trace.ts'
import { available, type Probe } from './ping.ts'

const filters = Type.Object(
  {
    page: Type.Optional(Type.String({ pattern: '^[1-9][0-9]{0,4}$' })),
    target: Type.Optional(Type.String({ maxLength: 40 })),
    q: Type.Optional(Type.String({ maxLength: 254 })),
    tool: Type.Optional(
      Type.Union([
        Type.Literal('ping'),
        Type.Literal('traceroute'),
        Type.Literal('iperf3'),
        Type.Literal('combined'),
        Type.Literal(''),
      ]),
    ),
    status: Type.Optional(Type.String({ maxLength: 20 })),
    day: Type.Optional(Type.String({ maxLength: 10 })),
  },
  { additionalProperties: false },
)
function csv(r: Experiment) {
  const encodeCsv = (rows: unknown[][]) =>
    serializeCsv(
      r.domain
        ? rows.map((row, i) => [...row, i ? r.domain : '测量域名'])
        : rows,
    )
  if (r.tasks) {
    return encodeCsv([
      [
        '实验 ID',
        '实验名称',
        '目标',
        '目标 IP',
        '组合状态',
        '工具',
        '分项状态',
        '源地址',
        '接口',
        '开始 UTC',
        '结束 UTC',
        '错误',
        'Ping 次数',
        '单次等待 (ms)',
        '已发',
        '应答',
        '平均 RTT (ms)',
        'Ping 丢包率 (%)',
        '最大跳数',
        '实际跳数',
        '未响应跳',
        '路径结果',
        '协议',
        '方向',
        '端口',
        '时长 (s)',
        '设定速率 (Mbit/s)',
        '接收平均 (bit/s)',
        '发送平均 (bit/s)',
        '抖动 (ms)',
        'UDP 丢包率 (%)',
        'UDP 丢包',
        'UDP 总包',
      ],
      ...r.tasks.map((t) => {
        const p = t.tool === 'ping' ? stats(t.samples) : null,
          tr = t.tool === 'traceroute',
          i = t.iperf,
          s = i?.summary
        return [
          r.id,
          r.label,
          r.targetName,
          r.ip,
          r.status,
          toolNames[t.tool],
          t.status,
          t.source,
          t.adapter,
          t.started ? new Date(t.started).toISOString() : null,
          t.finished ? new Date(t.finished).toISOString() : null,
          t.error,
          p ? t.count : null,
          t.timeoutMs || null,
          p?.sent,
          p?.received,
          p?.avg,
          p?.loss,
          tr ? t.maxHops : null,
          tr ? t.hops.length : null,
          tr ? t.hops.filter((h) => !h.addresses.length).length : null,
          t.traceEnd && traceNames[t.traceEnd],
          i?.protocol,
          i?.direction,
          i?.port,
          i?.durationSec,
          i?.targetMbps,
          s?.receivedBps,
          s?.sentBps,
          s?.jitterMs,
          s?.loss,
          s?.lost,
          s?.packets,
        ]
      }),
    ])
  }
  if (r.iperf) {
    const o = r.iperf,
      s = o.summary
    return encodeCsv([
      [
        '实验 ID',
        '实验名称',
        '工具',
        '目标',
        '目标 IP',
        '端口',
        '源地址',
        '接口',
        '开始 UTC',
        '状态',
        '协议',
        '方向',
        '设定时长 (s)',
        '目标速率 (Mbit/s)',
        '分段报告端',
        '起始 (s)',
        '结束 (s)',
        '分段字节',
        '分段速率 (bit/s)',
        '分段抖动 (ms)',
        '分段丢包',
        '分段总包',
        '分段丢包率 (%)',
        '发送平均 (bit/s)',
        '接收平均 (bit/s)',
        '接收字节',
        '接收时长 (s)',
        '接收抖动 (ms)',
        '丢包',
        '总包',
        '丢包率 (%)',
        '版本',
        '错误',
      ],
      ...(o.intervals.length ? o.intervals : [null]).map((x) => [
        r.id,
        r.label,
        'iPerf3',
        r.targetName,
        r.ip,
        o.port,
        r.source,
        r.adapter,
        r.started ? new Date(r.started).toISOString() : '',
        r.status,
        o.protocol.toUpperCase(),
        o.direction,
        o.durationSec,
        o.targetMbps,
        x ? (x.sender ? 'sender' : 'receiver') : '',
        x?.start,
        x?.end,
        x?.bytes,
        x?.bps,
        x?.jitterMs,
        x?.lost,
        x?.packets,
        x?.loss,
        s?.sentBps,
        s?.receivedBps,
        s?.receivedBytes,
        s?.seconds,
        s?.jitterMs,
        s?.lost,
        s?.packets,
        s?.loss,
        s?.version,
        r.error,
      ]),
    ])
  }
  if (r.tool === 'traceroute') {
    const header = [
      '实验 ID',
      '实验名称',
      '工具',
      '目标',
      '目标 IP',
      '源地址',
      '接口',
      '开始 UTC',
      '任务状态',
      '路径结果',
      '最大跳数',
      '等待 (ms)',
      'TTL',
      '响应地址集合',
      '第 1 次 (ms)',
      '第 2 次 (ms)',
      '第 3 次 (ms)',
      '平均 RTT (ms)',
      '第 1 次地址',
      '第 2 次地址',
      '第 3 次地址',
      '工具标记',
    ]
    return encodeCsv([
      header,
      ...(r.hops.length ? r.hops : [null]).map((h) => [
        r.id,
        r.label,
        'Traceroute',
        r.targetName,
        r.ip,
        r.source,
        r.adapter,
        r.started == null ? '' : new Date(r.started).toISOString(),
        r.status,
        traceNames[r.traceEnd ?? 'incomplete'],
        r.maxHops,
        r.timeoutMs,
        ...(h
          ? [
              h.ttl,
              h.addresses.join(' / ') || '*',
              ...h.probes.map(probeLabel),
              hopStats(h).avg,
              ...h.probes.map((p) => p.address),
              h.probes
                .map((p) => p.note || '')
                .join(' ')
                .trim(),
            ]
          : Array(10).fill('')),
      ]),
    ])
  }
  const a = stats(r.samples)
  const rows: unknown[][] = [
    [
      '实验ID',
      '实验名称',
      '目标',
      'IPv4',
      '源地址',
      '接口',
      '发送时间 UTC',
      '序号',
      '结果',
      '比较符',
      'RTT (ms)',
      '已发',
      '应答',
      '丢包率 (%)',
      '平均 RTT (ms)',
      '状态',
    ],
  ]
  for (const s of r.samples.length ? r.samples : [null])
    rows.push([
      r.id,
      r.label,
      r.targetName,
      r.ip,
      r.source,
      r.adapter,
      s ? new Date(s.ts).toISOString() : '',
      s?.seq,
      s?.outcome,
      s?.ms == null ? '' : s.lt ? '<' : '精确值',
      s?.ms,
      a.sent,
      a.received,
      a.loss?.toFixed(2),
      a.avg,
      r.status,
    ])
  return encodeCsv(rows)
}
function serializeCsv(rows: unknown[][]) {
  return (
    '\ufeff' +
    rows
      .map((row) =>
        row
          .map((v) => {
            const s = String(v ?? '')
            return (
              '"' +
              (/^\s*[=+\-@]/.test(s) ? "'" : '') +
              s.replaceAll('"', '""') +
              '"'
            )
          })
          .join(','),
      )
      .join('\r\n')
  )
}
export function createApp(
  store: Store,
  port: number,
  probe?: Probe,
  traceProbe?: TraceProbe,
  iperfProbe?: IperfProbe,
  resolver?: LookupV4,
  io = services,
) {
  const app = Fastify({
    bodyLimit: 4096,
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false } },
  })
  const queue = new Queue(store, probe, traceProbe, iperfProbe)
  const monitor = new Monitor(store, probe)
  const base = '/api/v1'
  const host = '127.0.0.1:' + port
  app.addHook('onRequest', async (req, res) => {
    if (req.headers.host !== host) problem(403, '只允许本机访问')
    if (
      req.headers.origin &&
      !['http://' + host, 'http://127.0.0.1:5173'].includes(req.headers.origin)
    )
      problem(403, '来源不匹配')
    if (
      !['GET', 'HEAD'].includes(req.method) &&
      req.headers['x-netscope'] !== '1'
    )
      problem(403, '请求来源无效')
    res
      .header('X-Content-Type-Options', 'nosniff')
      .header('X-Frame-Options', 'DENY')
      .header('Cache-Control', 'no-store')
  })
  app.setErrorHandler(
    (err: Error & { statusCode?: number; validation?: unknown }, req, res) => {
      const status = err.statusCode || 500
      if (status >= 500) console.error(req.id, err)
      res.code(status).send({
        message: err.validation
          ? '参数不符合要求，请检查名称及测量参数范围'
          : status >= 500
            ? '服务器异常，请检查运行日志'
            : err.message,
      })
    },
  )
  app.get(base + '/capabilities', async () => ({
    node: hostname(),
    manualTargets: true,
    domainTargets: true,
    diagnostics: true,
    monitor: true,
    platform: process.platform,
    available,
    traceAvailable: traceAvailable || !!traceProbe,
    iperfAvailable: iperfAvailable || !!iperfProbe,
    targets: store.targets(),
  }))
  app.get(base + '/monitor', async () => monitor.snapshot())
  app.post<{ Body: { enabled: boolean } }>(
    base + '/monitor',
    {
      schema: {
        body: Type.Object(
          { enabled: Type.Boolean() },
          { additionalProperties: false },
        ),
      },
    },
    async (req) => {
      monitor.setEnabled(req.body.enabled)
      return monitor.snapshot()
    },
  )
  let diagnosing = false
  app.post<{ Body: Options }>(
    base + '/diagnostics',
    { schema: { body: diagnosticInput } },
    async (req) => {
      if (diagnosing) return problem(429, '已有诊断进行中，请稍后重试')
      diagnosing = true
      try {
        return await diagnose(store, req.body, resolver, io)
      } finally {
        diagnosing = false
      }
    },
  )
  app.get(base + '/targets', async () => store.targets())
  app.post<{ Body: Static<typeof resolveDomain> }>(
    base + '/targets/resolve',
    { schema: { body: resolveDomain } },
    async (req) => resolveTarget(req.body.domain, resolver),
  )
  app.post<{ Params: { id: string }; Body: Static<typeof linkDomain> }>(
    base + '/targets/:id/domain',
    { schema: { body: linkDomain } },
    async (req) => {
      const { domain, ipv4 } = req.body
      const confirmed =
        domain === null ? null : await confirmAddress(domain, ipv4, resolver)
      store.linkDomain(req.params.id, ipv4, confirmed)
      return store.targets()
    },
  )
  app.post<{ Params: { id: string }; Body: Static<typeof changeAddress> }>(
    base + '/targets/:id/address',
    { schema: { body: changeAddress } },
    async (req) => {
      const host = store.targets().find((t) => t.id === req.params.id)
      if (!host?.domain || !host.manual)
        problem(403, '仅域名目标可重新选择地址')
      await confirmAddress(host.domain, req.body.ipv4, resolver)
      store.changeAddress(
        host.id,
        req.body.previous,
        req.body.ipv4,
        host.domain,
      )
      return store.targets()
    },
  )
  app.post<{ Body: Static<typeof addTarget> }>(
    base + '/targets',
    { schema: { body: addTarget } },
    async (req, res) => {
      const input = req.body
      if (input.domain !== undefined)
        input.domain = await confirmAddress(input.domain, input.ipv4, resolver)
      const id = store.addTarget(input)
      return res.code(201).send({ id, targets: store.targets() })
    },
  )
  app.delete<{ Params: { id: string } }>(base + '/targets/:id', async (req) => {
    store.removeTarget(req.params.id)
    return store.targets()
  })
  app.patch<{ Params: { id: string }; Body: Static<typeof editTarget> }>(
    base + '/targets/:id',
    { schema: { body: editTarget } },
    async (req) => {
      store.edit(
        req.params.id,
        req.body.name,
        req.body.enabled,
        req.body.iperfPort,
      )
      return store.targets()
    },
  )
  async function enqueue(
    input: Input,
    key: unknown,
    retryOf: number | null = null,
    expectedEndpoint?: string | string[],
  ) {
    if (typeof key !== 'string' || !/^[\w-]{8,80}$/.test(key))
      problem(400, '请求缺少唯一键')
    if (Array.isArray(expectedEndpoint)) problem(400, '目标地址参数无效')
    const plan = parts(input)
    if (
      queue.stopped ||
      (plan.ping && !available && !probe) ||
      (plan.traceroute && !traceAvailable && !traceProbe) ||
      (plan.iperf3 && !iperfAvailable && !iperfProbe)
    )
      problem(503, '测量服务不可用')
    const target = store
      .targets()
      .find((t) => t.id === input.targetId && t.enabled)
    // Preserve replay of an accepted request even if DNS has since changed.
    if (
      target?.domain &&
      !store.db.prepare('SELECT 1 FROM experiments WHERE requestKey=?').get(key)
    ) {
      await confirmAddress(target.domain, target.ipv4, resolver)
      expectedEndpoint ??= endpoint(
        target.ipv4,
        plan.iperf3 ? target.iperfPort : undefined,
      )
      const current = store.targets().find((t) => t.id === target.id)
      if (current?.ipv4 !== target.ipv4 || current.domain !== target.domain)
        problem(409, '解析期间目标已变更，请刷新后重新确认')
    }
    const id = store.add(input, key, retryOf, expectedEndpoint)
    queue.kick()
    return store.get(id)
  }
  app.post<{ Body: Input }>(
    base + '/experiments',
    { schema: { body: newExperiment } },
    async (req, res) =>
      res
        .code(202)
        .send(
          await enqueue(
            req.body,
            req.headers['idempotency-key'],
            null,
            req.headers['x-netscope-endpoint'],
          ),
        ),
  )
  app.get<{ Querystring: Static<typeof filters> }>(
    base + '/experiments',
    { schema: { querystring: filters } },
    async (req) => {
      const {
        page = 1,
        target = '',
        q = '',
        status = '',
        day = '',
        tool = '',
      } = req.query
      return store.list(Number(page), target, q.trim(), status, day, tool)
    },
  )
  type ById = { Params: { id: string } }
  const idOf = (s: string) => {
    if (!/^[1-9]\d{0,12}$/.test(s)) problem(400, '实验编号无效')
    return Number(s)
  }

  const locate = routeLookup(store, io.ownership)
  app.post<ById & { Body: { ip: string } }>(
    base + '/experiments/:id/geo',
    {
      schema: {
        body: Type.Object(
          { ip: Type.String({ maxLength: 15 }) },
          { additionalProperties: false },
        ),
      },
    },
    async (req) => locate(idOf(req.params.id), req.body.ip),
  )
  const historyQuery = Type.Object(
    {
      target: Type.String({ pattern: '^[a-zA-Z0-9_-]{1,40}$' }),
      hours: Type.Union(['24', '168', '720', '0'].map((v) => Type.Literal(v))),
      before: Type.Optional(Type.String({ pattern: '^[1-9][0-9]{0,12}$' })),
      until: Type.Optional(Type.String({ pattern: '^[0-9]{13}$' })),
    },
    { additionalProperties: false },
  )
  app.get<{ Querystring: Static<typeof historyQuery> }>(
    base + '/performance',
    { schema: { querystring: historyQuery } },
    async (req) => {
      const { target, hours, before } = req.query
      const host = store.targets().find((t) => t.id === target)
      if (!host) problem(404, '目标不存在')
      const until = Math.min(Date.now(), Number(req.query.until ?? Date.now()))
      const from = hours === '0' ? 0 : until - Number(hours) * 3600000
      const ids = store.db
        .prepare(
          'SELECT id FROM experiments WHERE targetId=? AND ip=? AND created BETWEEN ? AND ? AND id<? ORDER BY id DESC LIMIT 101',
        )
        .all(
          target,
          host.ipv4,
          from,
          until,
          Number(before ?? Number.MAX_SAFE_INTEGER),
        )
      const page = ids.slice(0, 100)
      return {
        until,
        before: ids.length > 100 ? Number(page.at(-1)!.id) : null,
        points: page.flatMap(({ id }) => {
          const r = store.get(Number(id), false)
          return (r.tasks ?? [r]).map(point)
        }),
      }
    },
  )
  function report(id: string) {
    const r = store.get(idOf(id), false)
    if (
      r.status === 'running' ||
      r.status === 'queued' ||
      r.tasks?.some((t) => t.status === 'running')
    )
      problem(409, '请在实验结束后生成报告')
    return reportHtml(r)
  }
  app.get<ById>(base + '/experiments/:id/report.html', async (req, res) => {
    const html = report(req.params.id)
    return res.type('text/html; charset=utf-8').send(html)
  })
  let printing = false
  app.post<ById>(base + '/experiments/:id/report.pdf', async (req, res) => {
    if (printing) problem(429, '已有报告正在生成，请稍后重试')
    const html = report(req.params.id)
    printing = true
    try {
      const pdf = await printReport(html)
      return res
        .header(
          'Content-Disposition',
          'attachment; filename="NetScope-' + req.params.id + '.pdf"',
        )
        .type('application/pdf')
        .send(pdf)
    } catch (e) {
      console.error('PDF generation failed', e)
      problem(
        424,
        '无法启动 PDF 打印，请检查 Chrome 或 Edge 和 Playwright，或打开报告预览后打印。',
      )
    } finally {
      printing = false
    }
  })
  app.get<ById>(base + '/experiments/:id', async (req) =>
    store.get(idOf(req.params.id)),
  )
  app.post<ById>(base + '/experiments/:id/cancel', async (req) => {
    const id = idOf(req.params.id)
    await queue.cancel(id)
    return store.get(id)
  })
  app.post<{ Params: { id: string; tool: string } }>(
    base + '/experiments/:id/retry/:tool',
    async (req, res) => {
      const id = idOf(req.params.id),
        tool = tools.find((t) => t === req.params.tool)
      if (!tool) problem(400, '未知测量工具')
      return res
        .code(202)
        .send(
          await enqueue(
            store.retryInput(id, tool),
            req.headers['idempotency-key'],
            id,
          ),
        )
    },
  )
  app.get<ById & { Querystring: { view?: string } }>(
    base + '/experiments/:id/export.csv',
    async (req, res) => {
      const run = store.get(idOf(req.params.id)),
        view = req.query.view
      const r =
        !view || view === 'summary'
          ? run
          : run.tasks?.find((t) => t.tool === view)
      if (!r) problem(404, '该分项不存在')
      return res
        .header(
          'Content-Disposition',
          'attachment; filename="NetScope-' +
            (r.tasks
              ? 'Combined'
              : r.iperf
                ? 'iPerf3'
                : r.tool === 'traceroute'
                  ? 'Traceroute'
                  : 'Ping') +
            '-' +
            r.id +
            '.csv"',
        )
        .type('text/csv; charset=utf-8')
        .send(csv(r))
    },
  )
  // Register concrete build files. No request path is used for a file read.
  const dist = resolve(root, 'apps/web/dist')
  if (existsSync(resolve(dist, 'index.html'))) {
    const mime: Record<string, string> = {
      '.html': 'text/html',
      '.css': 'text/css',
      '.js': 'text/javascript',
    }
    const files = [
      'index.html',
      ...readdirSync(resolve(dist, 'assets')).map((n) => 'assets/' + n),
    ]
    for (const f of files) {
      const type = mime[extname(f)]
      if (!type) continue
      const bytes = readFileSync(resolve(dist, f))
      app.get(f === 'index.html' ? '/' : '/' + f, async (_, res) =>
        res.type(type + '; charset=utf-8').send(bytes),
      )
    }
  }
  app.addHook('onClose', async () => {
    await Promise.all([monitor.close(), queue.close()])
    store.db.close()
  })
  return { app, queue, monitor }
}
