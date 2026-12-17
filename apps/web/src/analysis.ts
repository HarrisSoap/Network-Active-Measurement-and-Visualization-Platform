import { routeWarning } from '../../../packages/contracts/insights.ts'
import {
  endpoint,
  stats,
  num,
  directionName,
  traceNames,
  toolNames,
  type Experiment,
  type Tool,
} from '../../../packages/contracts/index.ts'

export function taskOf(group: Experiment, tool: Tool) {
  return (group.tasks ?? [group]).find((t) => t.tool === tool)
}
export { settings } from '../../../packages/contracts/insights.ts'
export function repeatQuery(group: Experiment) {
  const p = taskOf(group, 'ping'),
    t = taskOf(group, 'traceroute'),
    i = taskOf(group, 'iperf3')?.iperf
  return {
    target: group.targetId,
    originalEndpoint: endpoint(group.ip, i?.port),
    label: group.label,
    tool: group.tool,
    steps: group.tasks?.map((t) => t.tool).join(','),
    maxHops: t?.maxHops,
    count: p?.count,
    timeout: p?.timeoutMs,
    traceTimeout: t?.timeoutMs,
    protocol: i?.protocol,
    direction: i?.direction,
    durationSec: i?.durationSec,
    targetMbps: i?.targetMbps,
  }
}
export function observations(group: Experiment) {
  const notes: string[] = []
  const p = taskOf(group, 'ping'),
    t = taskOf(group, 'traceroute'),
    i = taskOf(group, 'iperf3')?.iperf
  const warning = routeWarning(group)
  if (group.ip.startsWith('127.'))
    notes.push('本次为本机回环，仅反映本机协议栈与测量程序的表现。')
  if (warning) notes.push(warning)
  if (p?.status === 'succeeded') {
    const s = stats(p.samples)
    if (!s.received)
      notes.push(
        'Ping 未收到有效回显。' +
          (t?.traceEnd === 'reached' || i?.summary
            ? '其他工具仍获得了目标响应，不能据此判断目标离线。'
            : '请核对目标是否响应 ICMP。'),
      )
    else
      notes.push(
        'Ping 收到 ' +
          s.received +
          ' / ' +
          s.sent +
          ' 次应答，RTT 最小 ' +
          s.min +
          ' ms，最大 ' +
          s.max +
          ' ms。' +
          (s.limited ? '小于号表示系统报告的上界。' : ''),
      )
  }
  if (t?.status === 'succeeded' && t.traceEnd) {
    const missing = t.hops.filter((h) => !h.addresses.length).length
    notes.push(
      '追踪' +
        traceNames[t.traceEnd] +
        '，共 ' +
        t.hops.length +
        ' 跳。' +
        (missing
          ? missing + ' 跳未返回地址，不能由此计算端到端丢包率。'
          : '所有跳位均观测到响应地址。'),
    )
  }
  if (
    t?.status === 'succeeded' &&
    t.traceEnd !== 'reached' &&
    (i?.summary || (p?.status === 'succeeded' && stats(p.samples).received))
  ) {
    notes.push(
      '虽然路由追踪没有到达终点，但其他分项已获得目标响应。可核对跳数上限和未响应位置。',
    )
  }
  if (i?.summary) {
    const s = i.summary
    notes.push(
      i.protocol.toUpperCase() +
        ' ' +
        directionName(i.direction) +
        '接收均值为目标速率的 ' +
        num(s.receivedBps / 1e4 / i.targetMbps) +
        '%。限速测试无法确定最大带宽。',
    )
  }
  if (
    i?.summary?.loss != null &&
    i.protocol === 'udp' &&
    p?.status === 'succeeded'
  ) {
    const loss = stats(p.samples).loss
    if (loss != null && (loss > 0 || i.summary.loss > 0))
      notes.push(
        'Ping 未应答 ' +
          num(loss) +
          '%，UDP 接收丢包 ' +
          num(i.summary.loss) +
          '%。两者在不同时段、不同负载下采集，应分别解读。',
      )
  }
  const failed = group.tasks?.filter((t) => t.status === 'failed') ?? []
  if (failed.length)
    notes.push(
      failed.map((t) => toolNames[t.tool]).join('、') +
        ' 执行失败。已保留采样，选择对应分项可查看原因。',
    )
  return notes
}
