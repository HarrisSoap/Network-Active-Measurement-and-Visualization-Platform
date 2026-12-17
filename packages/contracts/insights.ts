import {
  stats,
  num,
  traceNames,
  directionName,
  type Experiment,
  type State,
} from './index.ts'
export const states: Record<State, string> = {
  partial: '部分完成',
  queued: '排队中',
  running: '测量中',
  succeeded: '已完成',
  failed: '执行失败',
  cancelled: '已取消',
}
export function routeWarning(group: Experiment) {
  const observed = group.tasks?.filter((t) => t.source || t.adapter) ?? []
  const first = observed[0]
  if (
    observed.some(
      (t) => t.source !== first.source || t.adapter !== first.adapter,
    )
  )
    return '各项使用的源地址或网络接口不同，请复核出口，勿直接作为同一接入条件下的对照轮次。'
}
export function settings(t: Experiment) {
  const i = t.iperf
  if (i)
    return (
      i.protocol.toUpperCase() +
      ' ' +
      directionName(i.direction) +
      ' · ' +
      i.durationSec +
      ' 秒 · ' +
      i.targetMbps +
      ' Mbit/s · 端口 ' +
      i.port
    )
  return (
    (t.tool === 'ping' ? t.count + ' 次' : '最多 ' + t.maxHops + ' 跳') +
    ' · 等待 ' +
    t.timeoutMs / 1000 +
    ' 秒'
  )
}

export const accessNames = {
  wired: '有线',
  wireless: '无线',
  loop: '回环',
  other: '未识别',
}
export type Access = keyof typeof accessNames
export function accessOf(
  ip: string,
  adapter: string | null,
  source: string | null,
): Access {
  if (ip.startsWith('127.') || source?.startsWith('127.')) return 'loop'
  const a = adapter?.trim() ?? ''
  if (/virtual|vpn|vmware|vEthernet|bridge|隧道|虚拟|网桥|docker/i.test(a))
    return 'other'
  if (/^(wi-?fi\b|wireless\b|wlan\d*\b|wlp\w+|wlx\w+|无线)/i.test(a))
    return 'wireless'
  if (/^(ethernet\b|eth\d+\b|en[opsx]\w+|以太网|本地连接)/i.test(a))
    return 'wired'
  return 'other'
}
export type Finding = {
  title: string
  hint: string
  kind: 'error' | 'warn' | 'info'
}
export function findings(t: Experiment): Finding[] {
  const list: Finding[] = []
  function note(title: string, hint: string, kind: Finding['kind'] = 'warn') {
    list.push({ title, hint, kind })
  }
  if (t.status === 'failed') {
    note('任务执行失败', t.error || '请核对工具安装与实验参数。', 'error')
    return list
  }
  if (t.status !== 'succeeded') return list
  if (t.tool === 'ping') {
    const p = stats(t.samples)
    if (p.sent && !p.received)
      note(
        '未收到 Ping 回显',
        '目标可能限制 ICMP。请结合路由终点和其他工具的结果确认连通性。',
      )
    else if (p.lost)
      note(
        'Ping 未应答 ' + p.lost + ' / ' + p.sent,
        '可能受回显限速或链路波动影响。建议在相同条件下复测。',
      )
    if (!p.limited && p.upper != null && p.upper >= 100)
      note(
        '平均 RTT 达到 100 ms',
        '长距离传输或排队都可能增加时延，可与同一目标的历史低负载结果对照。',
      )
  }
  if (t.tool === 'traceroute') {
    if (t.traceEnd === 'reached' && t.hops.some((h) => h.unreachable))
      note(
        '路径中含不可达标记',
        '目标已响应，但部分探测返回不可达，请结合逐次记录解读。',
        'info',
      )
    if (t.traceEnd !== 'reached')
      note(
        t.traceEnd ? traceNames[t.traceEnd] : '路由未确认到达',
        '检查跳数上限和目标回显，路由探测受限也可能造成未到达。',
      )
    else if (t.hops.some((h) => !h.addresses.length))
      note(
        '中间跳未响应',
        '终点已到达。中间设备可能限制回包，不能据此计算端到端丢包率。',
        'info',
      )
  }
  const i = t.iperf,
    m = i?.summary
  if (i && m) {
    const ratio = m.receivedBps / 1e4 / i.targetMbps
    if (ratio < 80)
      note(
        '接收均值仅为目标的 ' + num(ratio) + '%',
        '请核对服务端负载、接入方式与限速配置，并在相同目标速率下复测。',
      )
    if (i.protocol === 'udp' && m.loss != null && m.loss > 0)
      note(
        'UDP 丢包 ' + num(m.loss) + '%',
        '可能与发送负载、接收缓冲或链路拥塞有关。可降低目标速率复测。',
      )
    if (i.protocol === 'udp' && m.jitterMs != null && m.jitterMs >= 20)
      note(
        'UDP 抖动达到 20 ms',
        '检查同时段的网络负载与无线干扰，重复采样确认波动。',
      )
  }
  return list
}
export function point(t: Experiment) {
  const ok = t.status === 'succeeded',
    p = ok && t.tool === 'ping' ? stats(t.samples) : null
  const i = t.iperf,
    m = ok ? i?.summary : null
  return {
    id: t.id,
    created: t.created,
    time: t.finished ?? t.started ?? t.created,
    tool: t.tool,
    status: t.status,
    access: accessOf(t.ip, t.adapter, t.source),
    adapter: t.adapter,
    profile: settings(t),
    issues: findings(t),
    rtt: p?.upper ?? null,
    limited: p?.limited ?? false,
    avg: p?.avg ?? '—',
    loss: p?.loss ?? null,
    hops: ok && t.tool === 'traceroute' && t.hops.length ? t.hops.length : null,
    traceEnd: t.traceEnd,
    speed: m ? m.receivedBps / 1e6 : null,
    rate: i?.targetMbps ?? null,
    jitter: i?.protocol === 'udp' ? (m?.jitterMs ?? null) : null,
    udpLoss: i?.protocol === 'udp' ? (m?.loss ?? null) : null,
  }
}
export type Point = ReturnType<typeof point>
export type HistoryPage = {
  points: Point[]
  before: number | null
  until: number
}
export const units = {
  rtt: 'ms',
  loss: '%',
  hops: '跳',
  speed: 'Mbit/s',
  jitter: 'ms',
  udpLoss: '%',
}
export const names = {
  rtt: '平均 RTT',
  loss: 'Ping 丢包率',
  hops: '路由跳数',
  speed: '接收吞吐量',
  jitter: 'UDP 抖动',
  udpLoss: 'UDP 丢包率',
}
export type Metric = keyof typeof units
export function byAccess(rows: Point[], metric: Metric) {
  // Only compare successful tasks of the same target and parameter profile.
  const group = (kind: Access) => {
    const matches = rows.filter(
      (x) => x.access === kind && x.status === 'succeeded' && x[metric] != null,
    )
    const values = matches.filter((x) => metric !== 'rtt' || !x.limited)
    return {
      n: values.length,
      excluded: matches.length - values.length,
      mean: values.length
        ? values.reduce((s, x) => s + x[metric]!, 0) / values.length
        : null,
    }
  }
  const wired = group('wired'),
    wireless = group('wireless')
  return {
    wired,
    wireless,
    delta:
      wired.mean != null && wireless.mean != null
        ? wireless.mean - wired.mean
        : null,
  }
}
