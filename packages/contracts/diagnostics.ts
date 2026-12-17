import { Type, type Static } from '@sinclair/typebox'
import { stats, type Experiment } from './index.ts'

export const diagnosticInput = Type.Object(
  {
    domain: Type.Optional(Type.String({ minLength: 1, maxLength: 254 })),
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
