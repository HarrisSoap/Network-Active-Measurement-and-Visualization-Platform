import { type Point } from '../../../packages/contracts/insights.ts'
import { type Tool } from './model'

// Local visual example only. No experiment IDs, addresses or submit calls.
export function demoPoints(now: number): Point[] {
  const latency = [
    12, 14, 11, 15, 19, 26, 36, 29, 46, 25, 21, 13, 14, 11, 16, 12, 18, 21, 25,
    33, 27, 24, 20, 19,
  ]
  const rates = [
    93, 96, 94, 91, 97, 93, 86, 79, 67, 83, 91, 97, 98, 94, 90, 93, 95, 90, 84,
    71, 75, 82, 86, 89,
  ]
  const data: Point[] = []
  for (let n = 0; n < 24; n++) {
    const wireless = n % 12 >= 5 && n % 12 <= 10
    const time = now - (24 - n) * 1800000
    const lost = n === 8 ? 10 : n === 19 ? 5 : 0
    function sample(tool: Tool, profile: string): Point {
      return {
        id: -n - 1,
        created: time,
        time,
        tool,
        status: 'succeeded',
        access: wireless ? 'wireless' : 'wired',
        adapter: wireless ? 'Wi-Fi' : 'Ethernet',
        profile,
        issues: [],
        rtt: null,
        limited: false,
        avg: '—',
        loss: null,
        hops: null,
        traceEnd: null,
        speed: null,
        rate: null,
        jitter: null,
        udpLoss: null,
      }
    }
    const p = sample('ping', '20 次 · 等待 1 秒')
    p.rtt = latency[n]
    p.avg = String(p.rtt)
    p.loss = lost
    if (lost)
      p.issues.push({
        kind: 'warn',
        title: 'Ping 未应答 ' + lost / 5 + ' / 20',
        hint: '建议对照同时段负载，在相同条件下复测。',
      })
    const t = sample('traceroute', '最多 20 跳 · 等待 1 秒')
    t.hops = wireless ? 9 : 8
    t.traceEnd = 'reached'
    const i = sample('iperf3', 'TCP 正向 · 10 秒 · 100 Mbit/s · 端口 5201')
    i.speed = rates[n]
    i.rate = 100
    if (i.speed < 80)
      i.issues.push({
        kind: 'warn',
        title: '接收均值仅为目标的 ' + i.speed + '%',
        hint: '核对服务端负载、接入方式和限速配置。',
      })
    const u = sample('iperf3', 'UDP 反向 · 10 秒 · 5 Mbit/s · 端口 5201')
    u.id = -n - 101
    u.time = u.created = time + 60000
    u.rate = 5
    u.speed = 4.99 - lost / 100
    u.jitter = latency[n] / 5
    u.udpLoss = lost / 5
    if (lost)
      u.issues.push({
        kind: 'warn',
        title: 'UDP 丢包 ' + u.udpLoss + '%',
        hint: '可降低目标速率复测，排查接收端负载。',
      })
    data.push(p, t, i, u)
  }
  return data
}
