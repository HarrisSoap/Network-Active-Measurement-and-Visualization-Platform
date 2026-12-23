import { active } from '../../../packages/contracts/index.ts'
import {
  isPublic,
  type Ownership,
} from '../../../packages/contracts/diagnostics.ts'
import { problem, type Store } from './store.ts'

export function routeLookup(
  store: Store,
  lookup: (ip: string) => Promise<Ownership>,
) {
  const cached = new Map<string, { until: number; info: Ownership }>()
  const pending = new Map<string, Promise<Ownership>>()
  return async (id: number, ip: string) => {
    const run = store.get(id, false)
    const trace = (run.tasks ?? [run]).find((t) => t.tool === 'traceroute')
    if (!trace || active(trace)) return problem(409, '请选择已结束的路由追踪')
    if (
      ip === trace.source ||
      !isPublic(ip) ||
      !trace.hops.some((h) => h.addresses.includes(ip))
    )
      return problem(400, '仅支持该实验实际响应的公网地址')
    const hit = cached.get(ip)
    if (hit && hit.until > Date.now()) return hit.info
    const existing = pending.get(ip)
    if (existing) return existing
    if (pending.size >= 6) return problem(429, '归属查询繁忙，请稍后重试')
    const job = lookup(ip)
      .then((info) => {
        if (cached.size >= 512) cached.delete(cached.keys().next().value!)
        cached.set(ip, { info, until: Date.now() + 86400000 })
        return info
      })
      .catch(() => problem(424, '归属服务暂不可用或已限流'))
      .finally(() => pending.delete(ip))
    pending.set(ip, job)
    return job
  }
}
