<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowRightLeft, History } from '@lucide/vue'
import {
  getRun,
  toolNames,
  states,
  chosen,
  list,
  traceNames,
  directionName,
  stats,
  stamp,
  type Experiment,
} from './model'
import CombinedCompare from './CombinedCompare.vue'
import TraceCompare from './TraceCompare.vue'
import RttChart from './RttChart.vue'
const router = useRouter()
const route = useRoute(),
  pair = ref<Experiment[]>([]),
  error = ref('')
function compatible(a: Experiment, b: Experiment) {
  if (a.id === b.id || a.ip !== b.ip || a.tool !== b.tool) return false
  if (!a.iperf || !b.iperf) return a.tool !== 'iperf3'
  const x = a.iperf,
    y = b.iperf
  return (
    x.port === y.port &&
    x.protocol === y.protocol &&
    x.direction === y.direction &&
    x.durationSec === y.durationSec &&
    x.targetMbps === y.targetMbps
  )
}
onMounted(async () => {
  try {
    let ids =
      route.query.a && route.query.b
        ? [Number(route.query.a), Number(route.query.b)]
        : chosen.value.slice()
    if (ids.length !== 2) {
      const rows = (await list('?status=succeeded')).items
      const first = rows.find((x) => rows.some((y) => compatible(x, y)))
      if (!first) return
      const other = rows.find((y) => compatible(first, y))
      if (!other) return
      ids = [other.id, first.id]
    }
    const items = await Promise.all(ids.map(getRun))
    if (
      ids[0] === ids[1] ||
      items.some((r) => !['succeeded', 'partial'].includes(r.status))
    )
      throw Error('请选择两次不同的已完成实验')
    if (items[0].tool !== items[1].tool)
      throw Error('请选择相同工具的两次实验进行对比。')
    if (items[0].iperf && !compatible(items[0], items[1]))
      throw Error(
        'iPerf3 对比需要相同的目标 IP、端口、协议、方向、时长和目标速率。',
      )
    pair.value = items
  } catch (e) {
    error.value = (e as Error).message
  }
})
function swap() {
  const [a, b] = pair.value
  router.replace({ path: '/compare', query: { a: b.id, b: a.id } })
}
const same = computed(() => pair.value[0]?.ip === pair.value[1]?.ip)
const table = computed(() => {
  const [a, b] = pair.value.map((x) => stats(x.samples))
  function diff(x: number | null, y: number | null, suffix: string) {
    if (!same.value || x == null || y == null) return '—'
    return (y > x ? '+' : '') + Number((y - x).toFixed(3)) + ' ' + suffix
  }
  if (pair.value[0].iperf) {
    const [m, n] = pair.value.map((r) => r.iperf!.summary!)
    function metric(
      name: string,
      x: number | null,
      y: number | null,
      unit: string,
    ) {
      return [
        name,
        x == null ? '—' : +x.toFixed(3),
        y == null ? '—' : +y.toFixed(3),
        diff(x, y, unit),
      ]
    }
    return [
      metric(
        '接收平均 (Mbit/s)',
        m.receivedBps / 1e6,
        n.receivedBps / 1e6,
        'Mbit/s',
      ),
      metric(
        '发送平均 (Mbit/s)',
        m.sentBps == null ? null : m.sentBps / 1e6,
        n.sentBps == null ? null : n.sentBps / 1e6,
        'Mbit/s',
      ),
      ...(pair.value[0].iperf.protocol === 'udp'
        ? [
            metric('抖动 (ms)', m.jitterMs, n.jitterMs, 'ms'),
            metric('丢包率 (%)', m.loss, n.loss, '个百分点'),
          ]
        : []),
    ]
  }
  return [
    [
      '平均时延 (ms)',
      a.avg,
      b.avg,
      a.limited || b.limited ? '—' : diff(a.upper, b.upper, 'ms'),
    ],
    [
      '丢包率 (%)',
      a.loss?.toFixed(2),
      b.loss?.toFixed(2),
      diff(a.loss, b.loss, '个百分点'),
    ],
    ['有效应答', a.received, b.received, '—'],
  ]
})
</script>
<template>
  <div class="heading">
    <h1>实验对比</h1>
    <div class="actions">
      <button v-if="pair.length" class="btn" @click="swap">
        <ArrowRightLeft />交换顺序</button
      ><RouterLink class="btn primary" to="/history"
        ><History />选择实验</RouterLink
      >
    </div>
  </div>
  <div class="stack" v-if="pair.length">
    <div class="two">
      <section v-for="(r, i) in pair" :key="r.id" class="panel padded stack">
        <div class="spread">
          <h2 class="break">{{ i ? 'B' : 'A' }} · {{ r.label }}</h2>
          <RouterLink class="textbtn" :to="'/detail/' + r.id">详情</RouterLink>
        </div>
        <div class="soft">
          {{ r.source || '本机' }}
          {{ r.iperf?.direction === 'reverse' ? '←' : '→' }} {{ r.ip
          }}{{ r.iperf ? ':' + r.iperf.port : '' }} · {{ r.adapter }}<br />{{
            stamp(r.created)
          }}
          ·
          <template v-if="r.tasks"
            >{{ states[r.status] }} ·
            {{ r.tasks.map((t) => toolNames[t.tool]).join(' → ') }}</template
          ><template v-else-if="r.iperf"
            >iPerf3 · {{ r.iperf.protocol.toUpperCase() }}
            {{ directionName(r.iperf.direction) }} ·
            {{ r.iperf.durationSec }} 秒 ·
            {{ r.iperf.targetMbps }} Mbit/s</template
          ><template v-else>
            {{
              r.tool === 'ping'
                ? r.count + ' 次'
                : 'Traceroute · 最多 ' +
                  r.maxHops +
                  ' 跳 · ' +
                  traceNames[r.traceEnd ?? 'incomplete']
            }}
            · 超时 {{ r.timeoutMs / 1000 }} 秒</template
          >
        </div>
      </section>
    </div>
    <CombinedCompare v-if="pair[0].tasks" :pair="pair" /><TraceCompare
      v-else-if="pair[0].tool === 'traceroute'"
      :pair="pair"
    /><template v-else>
      <div class="hint panel" v-if="pair[0].iperf">
        按分段序号对齐，差值为 B 减 A。{{
          pair[0].source !== pair[1].source ? '两次实验的源地址不同。' : ''
        }}
      </div>
      <div class="hint panel" v-else>
        {{
          same
            ? '按序号对齐。含时延上界时不计算平均时延的精确差值。'
            : '目标不同，仅并排展示汇总数据。'
        }}
        {{
          pair[0].count !== pair[1].count ||
          pair[0].timeoutMs !== pair[1].timeoutMs ||
          pair[0].source !== pair[1].source
            ? '探测参数或出口不同，请结合条件解读。'
            : ''
        }}
      </div>
      <section class="panel scroll">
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
            <tr v-for="row in table" :key="row[0]">
              <td v-for="(v, i) in row" :key="i">{{ v }}</td>
            </tr>
          </tbody>
        </table>
      </section>
      <section class="panel" v-if="pair[0].iperf">
        <div class="ph">
          <h2>
            本机{{
              pair[0].iperf.direction === 'forward' ? '发送' : '接收'
            }}速率
          </h2>
        </div>
        <RttChart
          :series="
            pair.map((r, i) => ({
              name: i ? 'B · 对照' : 'A · 基准',
              values: r.iperf!.intervals.map((x) => ({ v: x.bps / 1e6 })),
            }))
          "
          :labels="
            Array.from(
              {
                length: Math.max(...pair.map((r) => r.iperf!.intervals.length)),
              },
              (_, i) => '#' + (i + 1),
            )
          "
          unit="Mbit/s"
        />
      </section>
      <section class="panel" v-else-if="same">
        <div class="ph"><h2>逐次时延</h2></div>
        <RttChart
          :series="
            pair.map((r, i) => ({
              name: i ? 'B · 对照' : 'A · 基准',
              values: r.samples.map((s) => ({ v: s.ms, lt: s.lt })),
            }))
          "
          :labels="
            Array.from(
              { length: Math.max(...pair.map((r) => r.count)) },
              (_, i) => '#' + (i + 1),
            )
          "
          unit="ms"
        /></section
    ></template>
  </div>
  <div v-else class="panel empty">
    {{ error || '在实验记录中勾选两次已完成的实验，即可查看曲线与指标差异。' }}
  </div>
</template>
