import { getServers } from 'node:dns'
import { Resolver } from 'node:dns/promises'
import { createConnection } from 'node:net'
import { active } from '../../../packages/contracts/index.ts'
import {
  pingEvidence,
  isPublic,
  type Connection,
  type Diagnostic,
  type Options,
  type Ownership,
  type Answer,
} from '../../../packages/contracts/diagnostics.ts'
import { normalizeDomain, resolveTarget, type LookupV4 } from './domains.ts'
import { problem, type Store } from './store.ts'

const elapsed = (start: number) =>
  Math.round((performance.now() - start) * 10) / 10
async function measure(
  name: string,
  domain: string,
  lookup?: LookupV4,
): Promise<Answer> {
  const start = performance.now()
  try {
    const { addresses } = await resolveTarget(domain, lookup)
    return { name, addresses, ms: elapsed(start) }
  } catch (e) {
    return {
      name,
      addresses: [],
      ms: elapsed(start),
      error: (e as Error).message,
    }
  }
}
function publicLookup(server: string): LookupV4 {
  return async (domain) => {
    const r = new Resolver({ timeout: 2400, tries: 1 })
    r.setServers([server])
    return r.resolve4(domain)
  }
}
function connect(ip: string): Promise<Connection> {
  return new Promise((resolve) => {
    const start = performance.now()
    const socket = createConnection({ host: ip, port: 443, family: 4 })
    function done(state: Connection['state']) {
      socket.destroy()
      resolve({ state, ms: elapsed(start) })
    }
    socket.setTimeout(3000, () => done('timeout'))
    socket.once('connect', () => done('connected'))
    socket.once('error', (e: NodeJS.ErrnoException) =>
      done(
        e.code === 'ETIMEDOUT'
          ? 'timeout'
          : e.code === 'ECONNREFUSED'
            ? 'refused'
            : ['ENETUNREACH', 'EHOSTUNREACH'].includes(e.code ?? '')
              ? 'unreachable'
              : 'error',
      ),
    )
  })
}
async function ownership(ip: string): Promise<Ownership> {
  const res = await fetch('https://ipwho.is/' + ip, {
    signal: AbortSignal.timeout(3800),
    redirect: 'error',
  })
  if (!res.ok) throw Error()
  const data = (await res.json()) as {
    success: boolean
    ip: string
    country?: string
    region?: string
    city?: string
    longitude?: number
    latitude?: number
    connection?: { isp?: string; org?: string; asn?: number }
  }
  if (!data.success || data.ip !== ip || !data.connection) throw Error()
  const { org, isp, asn } = data.connection
  return {
    coords:
      typeof data.longitude === 'number' &&
      typeof data.latitude === 'number' &&
      Math.abs(data.longitude) <= 180 &&
      Math.abs(data.latitude) <= 90
        ? [data.longitude, data.latitude]
        : undefined,
    org: org || '未知',
    isp: isp || '未知',
    asn: asn ? 'AS' + asn : '未知',
    region:
      [...new Set([data.country, data.region, data.city].filter(Boolean))].join(
        ' · ',
      ) || '未知',
  }
}
export const services = {
  configured: () => getServers().slice(0, 2),
  publicLookup,
  connect,
  ownership,
}
function analyze(d: Diagnostic) {
  const [local, ...others] = d.answers
  const notes = d.notes
  if (local) {
    if (local.error)
      notes.push('系统未获得 IPv4。请检查域名拼写、校园网认证与系统 DNS。')
    else if (d.ip && !local.addresses.includes(d.ip))
      notes.push(
        '当前系统解析结果不含保存的 IP，请在目标管理中重新解析并确认地址。',
      )
    if (local.addresses.some((a) => !isPublic(a)))
      notes.push(
        '系统返回了非公网地址。内网服务可能使用此类地址，若预期访问公网，请核对 hosts 和 DNS 配置。',
      )
    const ok = others.filter((a) => !a.error)
    if (ok.length < others.length)
      notes.push(
        '部分 DNS 查询未返回可用结果，可能受到网络策略限制。失败项不参与地址对比。',
      )
    if (local.error && ok.length)
      notes.push('直接查询 DNS 有应答，建议优先核对本机解析环境。')
    if (!local.error && ok.length) {
      const shared = ok.filter((a) =>
        a.addresses.some((ip) => local.addresses.includes(ip)),
      )
      if (shared.length !== ok.length)
        notes.push(
          '系统与至少一个 DNS 服务器的地址没有交集。请核对网络归属。CDN 调度、缓存和分区解析也可能产生差异，不能据此认定 DNS 污染。',
        )
      else if (
        ok.every(
          (a) =>
            a.addresses.length === local.addresses.length &&
            a.addresses.every((ip) => local.addresses.includes(ip)),
        )
      )
        notes.push('所有成功查询的解析地址集合一致。')
      else
        notes.push(
          '各直接查询结果与系统地址有重叠，部分地址不同，可能与缓存或负载均衡有关。',
        )
    }
  }
  const p = d.ping
  if (p?.errors)
    notes.push('有 Ping 执行错误，未计入发包数。请检查原实验的原始输出。')
  if (p?.unreachable) notes.push('原实验收到不可达提示，请核对路由和网关。')
  if (p?.sent && !p.received) {
    notes.push(
      (p.timeout === p.sent
        ? '原实验所有 Ping 请求均超时。'
        : '原实验未收到 Ping 回显。') +
        (d.tcp?.state === 'connected'
          ? '当前 TCP 443 握手成功，可能存在 ICMP 限制或网络状况变化。'
          : '仅凭无应答无法区分过滤、路径故障或主机离线。建议对照网关和已知可达的目标。'),
    )
  } else if (p?.received)
    notes.push(
      p.received === p.sent
        ? '原实验已发送的 Ping 请求均收到应答。'
        : '原实验部分请求未收到应答，建议分时段复测。',
    )
  if (d.tcp?.state === 'refused')
    notes.push('连接被主动拒绝，请确认该目标是否提供 443 服务或有访问策略。')
  if (d.tcp?.state === 'timeout')
    notes.push('TCP 443 未在 3 秒内建连。可能是过滤、路径异常或服务无响应。')
  if (d.tcp?.state === 'connected')
    notes.push(
      '握手仅验证当前 IP 的 TCP 连接，未验证 TLS 证书、网站身份或网页内容。',
    )
  if (!notes.length)
    notes.push('已完成所选检查。可结合其他解析来源和历史 Ping 判断故障范围。')
}
export async function diagnose(
  store: Store,
  o: Options,
  lookup?: LookupV4,
  io = services,
) {
  const target = store.targets().find((t) => t.enabled && t.id === o.targetId)
  if (
    o.targetId &&
    (!target || target.ipv4 !== o.ip || target.domain !== o.domain)
  )
    return problem(409, '目标已变更或停用，请刷新后确认')
  if (o.resolvedIp && (target || !(o.tcp || o.owner)))
    return problem(400, '仅手动域名检查可选解析地址')
  if (!target && (o.ip || o.experiment || !o.domain))
    return problem(400, '请先选择已启用的目标')
  const domain = o.domain ? normalizeDomain(o.domain) : undefined
  if (
    !domain &&
    (o.compare || o.configured || (!o.owner && !o.tcp && !o.experiment))
  )
    return problem(400, '请选择可用的检查项')
  if (
    o.compare &&
    domain &&
    /(^|[.])(local|localhost|internal|home|lan|corp|arpa|onion)$/.test(domain)
  )
    return problem(400, '本地域名请关闭公共 DNS 对比')
  let ip = target?.ipv4
  const d: Diagnostic = { time: Date.now(), ip, domain, answers: [], notes: [] }
  if (o.experiment) {
    const r = store.get(o.experiment, false)
    if (
      active(r) ||
      r.targetId !== target?.id ||
      r.ip !== ip ||
      (r.domain ?? undefined) !== domain
    )
      return problem(409, '实验与当前目标不匹配或尚未结束')
    d.experiment = r.id
    d.ping = pingEvidence(r)
  }
  if (!domain && !o.tcp && !o.owner && !d.ping?.sent && !d.ping?.errors)
    return problem(400, '没有可分析的 Ping 样本，请选择检查项')
  if (domain) {
    const rows = [measure('系统解析', domain, lookup)]
    if (o.configured) {
      const servers = io.configured()
      if (!servers.length) d.notes.push('未发现本机配置的 DNS 服务器。')
      for (const server of servers)
        rows.push(
          measure('本机 DNS · ' + server, domain, io.publicLookup(server)),
        )
    }
    if (o.compare)
      for (const server of ['223.5.5.5', '119.29.29.29'])
        rows.push(measure(server, domain, io.publicLookup(server)))
    d.answers = await Promise.all(rows)
  }
  if (!target && (o.owner || o.tcp)) {
    const candidates = d.answers[0].addresses.filter(isPublic)
    if (o.resolvedIp && !candidates.includes(o.resolvedIp)) {
      d.notes.push('所选地址已不在系统解析的公网 IPv4 中，请重新确认后再检查。')
    } else if (!candidates.length) {
      d.notes.push('系统未解析出公网 IPv4，已跳过所选 IP 检查。')
    } else if (!o.resolvedIp && candidates.length > 1) {
      d.notes.push('系统解析出多个公网 IPv4，请选择一个地址后继续检查。')
    } else {
      ip = d.ip = o.resolvedIp ?? candidates[0]
    }
  }
  const jobs: Promise<void>[] = []
  if (ip && o.owner) {
    if (!isPublic(ip)) d.ownerNote = '非公网地址，不发送归属查询。'
    else
      jobs.push(
        io
          .ownership(ip)
          .then((v) => {
            d.owner = v
          })
          .catch(() => {
            d.ownerNote = '归属服务暂不可用或已限流，请稍后重试。'
          }),
      )
  }
  if (ip && o.tcp)
    jobs.push(
      io
        .connect(ip)
        .then((v) => {
          d.tcp = v
        })
        .catch(() => {
          d.tcpNote = '无法建立本机套接字。'
        }),
    )
  await Promise.all(jobs)
  analyze(d)
  return d
}
