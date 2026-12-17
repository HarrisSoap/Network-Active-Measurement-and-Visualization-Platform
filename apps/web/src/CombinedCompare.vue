<script setup lang="ts">
import { computed } from 'vue'
import {
  tools,
  states,
  toolNames,
  stats,
  num,
  traceNames,
  type Experiment,
  type Tool,
} from './model'
import { settings, taskOf } from './analysis'
import TraceCompare from './TraceCompare.vue'
const props = defineProps<{ pair: Experiment[] }>()
function condition(x?: Experiment) {
  return x
    ? settings(x) +
        ' · ' +
        (x.adapter || x.source || '接口未知') +
        ' · ' +
        states[x.status]
    : '未选择'
}
const sections = computed(() =>
  tools.flatMap((tool) => {
    const [a, b] = props.pair.map((r) => taskOf(r, tool))
    if (!a && !b) return []
    const valid = a?.status === 'succeeded' && b?.status === 'succeeded'
    const same = valid && a.ip === b.ip && settings(a) === settings(b)
    const note = !valid
      ? '缺少完整结果，仅展示已完成项。'
      : !same
        ? '目标或参数不同，仅并排展示。'
        : a.source !== b.source || a.adapter !== b.adapter
          ? '出口不同，请结合网络环境解读。'
          : ''
    return [{ tool, a, b, same, note, rows: metrics(tool, a, b, !!same) }]
  }),
)
function metrics(
  tool: Tool,
  a: Experiment | undefined,
  b: Experiment | undefined,
  same: boolean,
) {
  const rows: string[][] = []
  const [x, y] = [a, b].map((t) => (t?.status === 'succeeded' ? t : undefined))
  function add(
    label: string,
    left?: number | string | null,
    right?: number | string | null,
    unit = '',
  ) {
    const fmt = (v: typeof left) =>
      typeof v === 'number' ? num(v) : (v ?? '—')
    const d =
      same && typeof left === 'number' && typeof right === 'number'
        ? +(right - left).toFixed(3)
        : null
    rows.push([
      label,
      fmt(left),
      fmt(right),
      d == null ? '—' : (d > 0 ? '+' : '') + num(d) + unit,
    ])
  }
  if (tool === 'ping') {
    const [p, q] = [x, y].map((t) => stats(t?.samples ?? []))
    add(
      '平均 RTT (ms)',
      p.limited ? p.avg : p.upper,
      q.limited ? q.avg : q.upper,
    )
    add('Ping 丢包率 (%)', p.loss, q.loss, ' 个百分点')
  } else if (tool === 'traceroute') {
    add(
      '路径结果',
      x?.traceEnd && traceNames[x.traceEnd],
      y?.traceEnd && traceNames[y.traceEnd],
    )
    add('观测跳数', x?.hops.length, y?.hops.length)
  } else {
    const [p, q] = [x, y].map((t) => t?.iperf?.summary)
    add('接收平均 (Mbit/s)', p && p.receivedBps / 1e6, q && q.receivedBps / 1e6)
    if (a?.iperf?.protocol === 'udp' || b?.iperf?.protocol === 'udp') {
      add('UDP 抖动 (ms)', p?.jitterMs, q?.jitterMs)
      add('UDP 丢包率 (%)', p?.loss, q?.loss, ' 个百分点')
    }
  }
  return rows
}
</script>
<template>
  <div class="hint panel">
    组合实验逐项对比。仅对目标与参数一致、两侧均成功的精确数值计算 B −
    A。缺失数据及 RTT 上界不计算差值。
  </div>
  <template v-for="s in sections" :key="s.tool">
    <section class="panel">
      <div class="ph">
        <h2>{{ toolNames[s.tool] }} 对比</h2>
        <span class="warn">{{ s.note }}</span>
      </div>
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th>指标</th>
              <th>A · 基准</th>
              <th>B · 对照</th>
              <th>B − A</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>参数与状态</td>
              <td class="params">{{ condition(s.a) }}</td>
              <td class="params">{{ condition(s.b) }}</td>
              <td>—</td>
            </tr>
            <tr v-for="row in s.rows" :key="row[0]">
              <td v-for="(v, i) in row" :key="i">{{ v }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
    <TraceCompare
      v-if="s.tool === 'traceroute' && s.same && s.a && s.b"
      :pair="[s.a, s.b]"
    />
  </template>
</template>
<style scoped>
.params {
  white-space: normal;
  min-width: 180px;
  max-width: 330px;
  line-height: 1.7;
  color: var(--sub);
}
</style>
