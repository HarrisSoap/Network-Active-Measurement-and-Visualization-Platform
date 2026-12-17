import { Type, type Static } from '@sinclair/typebox'
export const targetId = Type.String({ pattern: '^[a-zA-Z0-9_-]{1,40}$' })
const pingInput = Type.Object(
  {
    targetId,
    label: Type.String({ minLength: 1, maxLength: 60, pattern: '\\S' }),
    tool: Type.Optional(Type.Literal('ping')),
    count: Type.Integer({ minimum: 1, maximum: 60 }),
    timeoutMs: Type.Union([
      Type.Literal(1000),
      Type.Literal(2000),
      Type.Literal(3000),
    ]),
  },
  { additionalProperties: false },
)
const traceInput = Type.Object(
  {
    tool: Type.Literal('traceroute'),
    targetId,
    label: pingInput.properties.label,
    maxHops: Type.Integer({ minimum: 1, maximum: 30 }),
    timeoutMs: Type.Union([Type.Literal(1000), Type.Literal(2000)]),
  },
  { additionalProperties: false },
)

const iperfFields = {
  tool: Type.Literal('iperf3'),
  targetId,
  label: pingInput.properties.label,
  direction: Type.Union([Type.Literal('forward'), Type.Literal('reverse')]),
  durationSec: Type.Integer({ minimum: 5, maximum: 30 }),
}
const iperfInput = Type.Union([
  Type.Object(
    {
      ...iperfFields,
      protocol: Type.Literal('tcp'),
      targetMbps: Type.Integer({ minimum: 1, maximum: 1000 }),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      ...iperfFields,
      protocol: Type.Literal('udp'),
      targetMbps: Type.Integer({ minimum: 1, maximum: 20 }),
    },
    { additionalProperties: false },
  ),
])
const omit = ['label', 'targetId', 'tool'] as const
const strict = { additionalProperties: false }
const combinedInput = Type.Object(
  {
    tool: Type.Literal('combined'),
    targetId,
    label: pingInput.properties.label,
    ping: Type.Optional(Type.Omit(pingInput, omit, strict)),
    traceroute: Type.Optional(Type.Omit(traceInput, omit, strict)),
    iperf3: Type.Optional(
      Type.Union([
        Type.Omit(iperfInput.anyOf[0], omit, strict),
        Type.Omit(iperfInput.anyOf[1], omit, strict),
      ]),
    ),
  },
  { ...strict, minProperties: 5 },
)
export const newExperiment = Type.Union([
  pingInput,
  traceInput,
  iperfInput,
  combinedInput,
])
export type CombinedInput = Static<typeof combinedInput>
export const tools = ['ping', 'traceroute', 'iperf3'] as const
export type Tool = (typeof tools)[number]
export const toolNames = {
  ping: 'Ping',
  traceroute: 'Traceroute',
  iperf3: 'iPerf3',
  combined: '组合测量',
}
export function parts(input: Input) {
  const group = input.tool === 'combined' ? input : null
  const p =
    input.tool === undefined || input.tool === 'ping' ? input : group?.ping
  const t = input.tool === 'traceroute' ? input : group?.traceroute
  const i = input.tool === 'iperf3' ? input : group?.iperf3
  return {
    ping: p && { count: p.count, timeoutMs: p.timeoutMs },
    traceroute: t && { maxHops: t.maxHops, timeoutMs: t.timeoutMs },
    iperf3: i && {
      protocol: i.protocol,
      direction: i.direction,
      durationSec: i.durationSec,
      targetMbps: i.targetMbps,
    },
  }
}
export type IperfInput = Static<typeof iperfInput>
export type IperfOptions = Pick<
  IperfInput,
  'protocol' | 'direction' | 'durationSec' | 'targetMbps'
> & { port: number }
export type Interval = {
  start: number
  end: number
  bps: number
  bytes: number
  sender: boolean
  jitterMs: number | null
  lost: number | null
  packets: number | null
  loss: number | null
}
export type Summary = {
  sentBps: number | null
  receivedBps: number
  receivedBytes: number
  seconds: number
  jitterMs: number | null
  lost: number | null
  packets: number | null
  loss: number | null
  version: string
}
export type IperfData = IperfOptions & {
  intervals: Interval[]
  summary: Summary | null
}
export const directionName = (d: IperfOptions['direction']) =>
  d === 'forward' ? '正向' : '反向'
export const mbps = (bps: number | null | undefined) =>
  bps == null ? '—' : String(+(bps / 1e6).toFixed(3))

// One literal IPv4 address. Keep the same unicast limits as the file-based list.
export function validTargetIp(ip: string) {
  if (typeof ip !== 'string') return false
  const octets = ip.split('.')
  return (
    octets.length === 4 &&
    octets.every((n) => /^(0|[1-9]\d{0,2})$/.test(n) && Number(n) <= 255) &&
    Number(octets[0]) > 0 &&
    Number(octets[0]) < 224 &&
    octets[3] !== '255'
  )
}
const port = Type.Integer({ minimum: 1024, maximum: 65535 })
const domain = Type.String({ minLength: 1, maxLength: 254 })
export const resolveDomain = Type.Object({ domain }, strict)
export type DomainResult = { domain: string; addresses: string[] }
export const linkDomain = Type.Object(
  {
    ipv4: Type.String({ minLength: 7, maxLength: 15 }),
    domain: Type.Union([domain, Type.Null()]),
  },
  strict,
)
export const changeAddress = Type.Object(
  {
    previous: Type.String({ minLength: 7, maxLength: 15 }),
    ipv4: Type.String({ minLength: 7, maxLength: 15 }),
  },
  strict,
)
export const addTarget = Type.Object(
  {
    ipv4: Type.String({ minLength: 7, maxLength: 15 }),
    domain: Type.Optional(domain),
    name: Type.Optional(Type.String({ maxLength: 32 })),
    iperfPort: Type.Optional(port),
  },
  strict,
)
export type TargetInput = Static<typeof addTarget>
export const editTarget = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 32, pattern: '\\S' }),
    enabled: Type.Boolean(),
    iperfPort: Type.Optional(Type.Union([port, Type.Null()])),
  },
  { additionalProperties: false },
)
export type Input = Static<typeof newExperiment>
export type Target = {
  id: string
  name: string
  ipv4: string
  enabled: boolean
  manual?: boolean
  domain?: string
  iperfPort?: number
  udpMaxMbps?: number
  tcpMaxMbps?: number
}
export function endpoint(ip: string, port?: number) {
  return port === undefined ? ip : ip + ':' + port
}
export function rateLimit(
  target: Target | undefined,
  protocol: IperfOptions['protocol'],
) {
  return protocol === 'udp'
    ? Math.min(target?.udpMaxMbps ?? 20, 20)
    : Math.min(target?.tcpMaxMbps ?? 1000, 1000)
}
export type State =
  'partial' | 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'
export type Reply = {
  outcome: 'reply' | 'timeout' | 'unreachable' | 'error'
  ms: number | null
  lt: boolean
  raw: string
  error?: string
}
export type Sample = Reply & { seq: number; ts: number }
export type ProbeTime = {
  ms: number | null
  lt: boolean
  address: string | null
  note?: string
}
export type Hop = {
  ttl: number
  addresses: string[]
  probes: ProbeTime[]
  unreachable: boolean
}
export type TraceEnd = 'reached' | 'limit' | 'unreachable' | 'incomplete'
export type Experiment = {
  tool: Tool | 'combined'
  tasks?: Experiment[]
  retryOf?: number | null
  retries?: { id: number; tool: Tool; status: State }[]
  position?: number
  iperf: IperfData | null
  targetId: string
  label: string
  timeoutMs: number
  count: number
  maxHops: number
  hops: Hop[]
  traceEnd: TraceEnd | null
  raw: string

  id: number
  targetName: string
  domain?: string | null
  ip: string
  source: string | null
  adapter: string | null
  status: State
  created: number
  started: number | null
  finished: number | null
  error: string | null
  samples: Sample[]
}
export type Snapshot = {
  targets: Target[]
  node: string
  available: boolean
  traceAvailable: boolean
  iperfAvailable: boolean
  platform: string
}
export const active = (r: Experiment) =>
  r.status === 'queued' || r.status === 'running'
export const valid = (s: Sample) => s.outcome === 'reply' && s.ms !== null
export const num = (x: number) => String(+x.toFixed(3))
export function stats(samples: Sample[]) {
  const sent = samples.filter((s) => s.outcome !== 'error').length
  const replies = samples.filter(valid),
    received = replies.length
  const lo = replies.map((s) => (s.lt ? 0 : s.ms!)),
    hi = replies.map((s) => s.ms!)
  const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length
  function range(fn: (a: number[]) => number) {
    if (!received) return '—'
    const a = fn(lo),
      b = fn(hi)
    if (a === b) return num(a)
    if (!a) return '<' + num(b)
    return '[' + num(a) + ', ' + num(b) + ')'
  }
  return {
    sent,
    received,
    lost: sent - received,
    loss: sent ? ((sent - received) / sent) * 100 : null,
    avg: range(mean),
    min: range((x) => Math.min(...x)),
    max: range((x) => Math.max(...x)),
    upper: received ? mean(hi) : null,
    limited: replies.some((x) => x.lt),
  }
}

export const traceNames: Record<TraceEnd, string> = {
  reached: '已到达目标',
  limit: '达到跳数上限',
  unreachable: '目标不可达',
  incomplete: '追踪未完成',
}
export function hopStats(h: Hop, onlyAddress?: string) {
  return stats(
    h.probes
      .filter((p) => !onlyAddress || !p.address || p.address === onlyAddress)
      .map((p, seq) => ({
        ...p,
        seq,
        ts: 0,
        raw: '',
        outcome: p.ms === null ? 'timeout' : 'reply',
      })),
  )
}
export function probeLabel(p: ProbeTime) {
  return p.ms === null ? '*' : (p.lt ? '<' : '') + num(p.ms)
}
export function pathDiff(a: Hop[], b: Hop[]) {
  const left = new Map(a.map((h) => [h.ttl, h])),
    right = new Map(b.map((h) => [h.ttl, h]))
  return [...new Set([...left.keys(), ...right.keys()])]
    .sort((x, y) => x - y)
    .map((ttl) => {
      const x = left.get(ttl),
        y = right.get(ttl)
      const state =
        !x || !y
          ? '缺少一侧'
          : !x.addresses.length || !y.addresses.length
            ? '未知'
            : [...x.addresses].sort().join(',') ===
                [...y.addresses].sort().join(',')
              ? '相同'
              : '观测不同'
      return { ttl, x, y, state }
    })
}
