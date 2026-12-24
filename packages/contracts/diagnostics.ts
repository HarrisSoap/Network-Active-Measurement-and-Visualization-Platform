import { Type, type Static } from '@sinclair/typebox'
import { stats, validTargetIp, type Experiment } from './index.ts'
export function isPublic(ip: string) {
  if (!validTargetIp(ip)) return false
  const [a, b, c] = ip.split('.').map(Number)
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 &&
      (b === 168 ||
        (b === 0 && (c === 0 || c === 2)) ||
        (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  )
}

export const diagnosticInput = Type.Object(
  {
    domain: Type.Optional(Type.String({ minLength: 1, maxLength: 254 })),
    resolvedIp: Type.Optional(Type.String({ minLength: 7, maxLength: 15 })),
    targetId: Type.Optional(Type.String({ minLength: 1, maxLength: 40 })),
    ip: Type.Optional(Type.String({ minLength: 7, maxLength: 15 })),
    experiment: Type.Optional(
      Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
    ),
    configured: Type.Optional(Type.Boolean()),
    compare: Type.Boolean(),
    owner: Type.Boolean(),
    tcp: Type.Boolean(),
  },
  { additionalProperties: false },
)
export type Options = Static<typeof diagnosticInput>
export type Answer = {
  name: string
  addresses: string[]
  ms: number
  error?: string
}
export type Ownership = {
  coords?: [number, number]
  region: string
  isp: string
  org: string
  asn: string
}
export type Connection = {
  state: 'connected' | 'timeout' | 'refused' | 'unreachable' | 'error'
  ms: number
}
export const tcpNames = {
  connected: '握手成功',
  timeout: '连接超时',
  refused: '连接被拒绝',
  unreachable: '网络或主机不可达',
  error: '连接失败',
}
export function pingEvidence(r: Experiment) {
  const p = (r.tasks ?? [r]).find((t) => t.tool === 'ping')
  if (!p) return
  const { sent, received } = stats(p.samples)
  return {
    sent,
    received,
    timeout: p.samples.filter((s) => s.outcome === 'timeout').length,
    unreachable: p.samples.filter((s) => s.outcome === 'unreachable').length,
    errors: p.samples.filter((s) => s.outcome === 'error').length,
  }
}
export type Diagnostic = {
  time: number
  domain?: string
  ip?: string
  experiment?: number
  ping?: ReturnType<typeof pingEvidence>
  answers: Answer[]
  tcp?: Connection
  tcpNote?: string
  owner?: Ownership
  ownerNote?: string
  notes: string[]
}
