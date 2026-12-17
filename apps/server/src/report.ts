import {
  type Experiment,
  toolNames,
  stats,
  num,
  mbps,
  traceNames,
  probeLabel,
  hopStats,
} from '../../../packages/contracts/index.ts'
import {
  findings,
  routeWarning,
  settings,
  states,
  accessOf,
  accessNames,
} from '../../../packages/contracts/insights.ts'
import { reportStyle } from './reportStyle.ts'

const escape = (value: unknown) =>
  String(value ?? '—')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
const fmt = (n?: number | null) => (n == null ? '—' : num(n))
const stamp = (ms: number | null) =>
  ms === null ? '—' : new Date(ms).toLocaleString('sv-SE')
const colors = {
  ping: '#235ee3',
  traceroute: '#7456d8',
  iperf3: '#008676',
  combined: '#25415f',
}

function trend(t: Experiment) {
  const ip = t.iperf
  const values = ip
    ? ip.intervals.map((x) => x.bps / 1e6)
    : t.tool === 'ping'
      ? t.samples.map((x) => x.ms)
      : t.hops.map((h) => hopStats(h).upper)
  const unit = ip ? 'Mbit/s' : 'ms'
  const label = ip
    ? '本机' +
      (ip.direction === 'forward' ? '发送' : '接收') +
      '速率 · 分段序号'
    : t.tool === 'ping'
      ? 'RTT · 采样序号'
      : '各跳平均 RTT · TTL'
  if (!values.some((x) => x != null)) return '<small>暂无有效曲线数据</small>'
  const max =
    (Math.max(ip?.targetMbps ?? 0, ...values.map((x) => x ?? 0)) || 1) * 1.1
  const y = (v: number) => 55 - (v * 48) / max
  const x = (i: number) =>
    values.length === 1 ? 134 : 48 + (i * 174) / (values.length - 1)
  const series = values
    .map((v, i) => {
      if (v == null) return ''
      const previous = values[i - 1]
      return (
        (previous == null
          ? ''
          : `<line x1="${x(i - 1)}" y1="${y(previous)}" x2="${x(i)}" y2="${y(v)}" stroke="currentColor" stroke-width="1.7"/>`) +
        `<circle cx="${x(i)}" cy="${y(v)}" r="${values.length > 30 ? 1.4 : 2.7}" fill="currentColor"/>`
      )
    })
    .join('')
  return `<div class="plot"><svg viewBox="0 0 230 72" width="100%" role="img" aria-label="${label}">
 <path d="M48 7H222M48 31H222M48 55H222" stroke="#d7e3f2" stroke-dasharray="3 3"/>
 <g font-size="9" fill="#637588" text-anchor="end"><text x="43" y="11">${fmt(max)}</text><text x="43" y="58">0</text><text x="225" y="69">#${values.length}</text></g>
 ${ip ? `<path d="M48 ${y(ip.targetMbps)}H222" stroke="#cc8533" stroke-dasharray="4 3"/>` : ''}${series}</svg>
 <small>${label} · ${unit}${ip ? ' · 虚线为目标速率' : ''}</small></div>`
}
function result(t: Experiment) {
  const i = t.iperf,
    m = i?.summary
  if (i)
    return [
      mbps(m?.receivedBps) + ' Mbit/s',
      '接收平均',
      '发送平均 ' +
        mbps(m?.sentBps) +
        ' Mbit/s · 接收 ' +
        fmt(m?.receivedBytes == null ? null : m.receivedBytes / 1e6) +
        ' MB',
      i.protocol === 'udp'
        ? '抖动 ' +
          fmt(m?.jitterMs) +
          ' ms · 丢包 ' +
          fmt(m?.lost) +
          ' / ' +
          fmt(m?.packets) +
          ' (' +
          fmt(m?.loss) +
          '%)'
        : (m?.version ?? '无完整汇总'),
    ]
  if (t.tool === 'traceroute')
    return [
      (t.hops.length || '—') + ' 跳',
      '观测路径',
      t.traceEnd ? traceNames[t.traceEnd] : '无完整路径结果',
      t.hops.length
        ? '未响应 ' + t.hops.filter((h) => !h.addresses.length).length + ' 跳'
        : '未取得跳位',
    ]
  const p = stats(t.samples)
  return [
    p.avg + ' ms',
    '平均 RTT',
    '应答 ' + p.received + ' / ' + p.sent + ' · 丢包率 ' + fmt(p.loss) + '%',
    '最小 ' + p.min + ' ms · 最大 ' + p.max + ' ms',
  ]
}
function section(t: Experiment) {
  const [value, metric, line, extra] = result(t)
  return `<section style="--accent:${colors[t.tool]}">
 <div class="row"><b>${toolNames[t.tool]}</b><small>${escape(settings(t))}</small><strong>${states[t.status]}</strong></div>
 <div class="row body"><div><small>${metric}</small><h2>${escape(value)}</h2>${escape(line)}<br>${escape(extra)}</div>${trend(t)}</div>
 <small>${escape(t.source)} · ${escape(t.adapter)} · ${accessNames[accessOf(t.ip, t.adapter, t.source)]}　|　${stamp(t.started)}${t.finished && t.started ? ' · ' + fmt((t.finished - t.started) / 1000) + ' 秒' : ''}</small>
 ${t.error ? `<p class="warning">${escape(t.error)}</p>` : ''}</section>`
}
function detail(t: Experiment) {
  let head: string[], rows: unknown[][]
  if (t.iperf) {
    const udp = t.iperf.protocol === 'udp'
    head = [
      '分段 (s)',
      '本机' +
        (t.iperf.direction === 'forward' ? '发送' : '接收') +
        ' (Mbit/s)',
      '字节',
      ...(udp ? ['抖动 (ms)', '丢包 / 总包', '丢包率 (%)'] : []),
    ]
    rows = t.iperf.intervals.map((x) => [
      fmt(x.start) + ' - ' + fmt(x.end),
      mbps(x.bps),
      x.bytes,
      ...(udp
        ? [fmt(x.jitterMs), fmt(x.lost) + ' / ' + fmt(x.packets), fmt(x.loss)]
        : []),
    ])
  } else if (t.tool === 'traceroute') {
    head = [
      'TTL',
      '响应地址',
      '探测 1 (ms)',
      '探测 2 (ms)',
      '探测 3 (ms)',
      '平均 (ms)',
    ]
    rows = t.hops.map((h) => [
      h.ttl,
      h.addresses.join(' / ') || '*',
      ...h.probes.map((p) => [probeLabel(p), p.note].filter(Boolean).join(' ')),
      hopStats(h).avg,
    ])
  } else {
    head = ['序号', '本地时间', '结果', 'RTT (ms)']
    rows = t.samples.map((x) => [
      x.seq,
      stamp(x.ts),
      {
        reply: '收到应答',
        timeout: '超时',
        error: '执行错误',
        unreachable: '不可达',
      }[x.outcome],
      x.ms == null ? '—' : (x.lt ? '<' : '') + fmt(x.ms),
    ])
  }
  if (!rows.length) return ''
  return `<h3>${toolNames[t.tool]} 测量明细</h3><table><thead><tr>${head.map((x) => '<th>' + escape(x) + '</th>').join('')}</tr></thead><tbody>${rows.map((row) => '<tr>' + row.map((x) => '<td>' + escape(x) + '</td>').join('') + '</tr>').join('')}</tbody></table>`
}
export function reportHtml(r: Experiment) {
  const tasks = r.tasks ?? [r]
  const issues = tasks.flatMap((t) =>
    findings(t).map((x) => [toolNames[t.tool] + ' · ' + x.title, x.hint]),
  )
  const warning = routeWarning(r)
  if (warning) issues.unshift(['测量出口需复核', warning])
  const notes: string[] = []
  if (r.ip.startsWith('127.'))
    notes.push('回环实验仅验证本机协议栈及程序，不能代表 Wi-Fi 或互联网性能。')
  if (r.status !== 'succeeded')
    notes.push('实验未全部完成。中断项仅展示已采集的数据，缺失值以“—”表示。')
  if (
    tasks.some((t) => t.traceEnd === 'reached') &&
    tasks.some(
      (t) =>
        t.tool === 'ping' &&
        t.status === 'succeeded' &&
        !stats(t.samples).received,
    )
  )
    notes.push('尽管 Ping 未收到回显，路由追踪已到达目标，不能判定目标离线。')
  if (tasks.some((t) => t.iperf?.summary))
    notes.push('吞吐量以接收端均值为准。限速结果不代表链路最大带宽。')
  if (tasks.some((t) => t.tool !== 'iperf3'))
    notes.push(
      '小于号表示时延上界，曲线按上界绘制。星号代表未响应，缺测处断开。',
    )
  if (!issues.length && r.status === 'succeeded')
    notes.unshift('本次未触发预设异常规则，结论仅覆盖所列样本。')
  const details = tasks.map(detail).join('')
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
 <title>NetScope · 实验 #${r.id}</title><style>${reportStyle}</style></head>
 <body><main>
 <div class="mast"><span>NetScope　 /　 网络性能实验报告</span><span>NO. ${String(r.id).padStart(5, '0')}</span></div>
 <h1>${escape(r.label)}</h1>
 <div class="meta">${escape(r.targetName)}　·　${r.domain && r.domain !== r.targetName ? escape(r.domain) + ' → ' : ''}${escape(r.ip)}　 /　 ${toolNames[r.tool]}　·　${states[r.status]}${r.retryOf ? '　 /　 重试自 #' + r.retryOf : ''}<br>创建于 ${stamp(r.created)}　 /　 结束于 ${stamp(r.finished)}　·　测量节点本地时间</div>
 ${tasks.map(section).join('')}
 <h3>结果解读与排查建议</h3>
 ${issues.map(([title, hint]) => `<p class="warning"><b>${escape(title)}</b>　${escape(hint)}</p>`).join('')}
 <p class="notes">${escape(notes.join(' '))}</p>
 ${details ? `<article class="${r.tasks ? 'appendix' : ''}">${details}</article>` : ''}
 <footer>NetScope　/　#${r.id}　·　生成于 ${stamp(Date.now())}　·　包含网络地址，分享前请检查。</footer>
 </main></body></html>`
}
export async function printReport(html: string) {
  const { chromium } = await import('playwright')
  let browser
  for (const channel of ['chrome', 'msedge', undefined]) {
    try {
      browser = await chromium.launch({
        channel,
        headless: true,
        timeout: 9000,
      })
      break
    } catch {
      /* try another installed browser */
    }
  }
  if (!browser) throw Error('No local Chromium browser')
  try {
    const page = await browser.newPage({
      offline: true,
      javaScriptEnabled: false,
    })
    await page.setContent(html, { timeout: 12000 })
    return await page.pdf({
      format: 'A4',
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate:
        '<div style="width:100%;text-align:center;color:#526883;font:9px Arial">NetScope &nbsp; / &nbsp; <span class="pageNumber"></span> &nbsp; / &nbsp; <span class="totalPages"></span></div>',
      margin: { top: '14mm', bottom: '16mm', left: '15mm', right: '15mm' },
    })
  } finally {
    await browser.close()
  }
}
