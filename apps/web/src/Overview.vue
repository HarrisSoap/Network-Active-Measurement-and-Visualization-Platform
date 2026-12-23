<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { stations, type Round } from '../../../packages/contracts/monitor'
import { isPublic } from '../../../packages/contracts/diagnostics'
import TargetDialog from './TargetDialog.vue'
import { useRouter } from 'vue-router'
import {
  Monitor,
  Gauge,
  Plus,
  Activity,
  PackageX,
  ArrowDown,
  ArrowUp,
  ArrowRight,
  Server,
  Radio,
  Clock3,
  Network,
  ArrowUpRight,
  ChartLine,
} from '@lucide/vue'
import {
  snapshot,
  selected,
  host,
  targets,
  recent,
  active,
  stats,
  stamp,
  traceNames,
  mbps,
  directionName,
  states,
} from './model'
import TracePath from './TracePath.vue'
import RttChart from './RttChart.vue'
import RunTable from './RunTable.vue'
import MonitorPanel from './MonitorPanel.vue'
const router = useRouter(),
  metric = ref(0),
  hours = ref(24)
const rows = computed(() =>
  recent.value.filter(
    (r) =>
      r.targetId === selected.value &&
      r.ip === host.value?.ipv4 &&
      r.created > Date.now() - hours.value * 3600000,
  ),
)
const tasks = computed(() => rows.value.flatMap((r) => r.tasks ?? [r]))
const pending = computed(() => recent.value.find(active))
const completed = computed(() =>
  tasks.value.filter((r) => r.status === 'succeeded' && r.tool === 'ping'),
)
const throughput = computed(() =>
  tasks.value.find((r) => r.iperf?.summary && r.status === 'succeeded'),
)
const last = computed(() => completed.value[0])
const stationIp = ref('')
const routeDialog = ref<InstanceType<typeof TargetDialog>>()
const station = computed(() => stations.find((s) => s.ip === stationIp.value))
const traces = computed(() =>
  recent.value
    .flatMap((r) => r.tasks ?? [r])
    .filter(
      (t) =>
        t.tool === 'traceroute' &&
        t.status === 'succeeded' &&
        t.hops.length &&
        t.created > Date.now() - hours.value * 3600000,
    ),
)
const path = computed(() => {
  if (station.value) return traces.value.find((t) => t.ip === stationIp.value)
  if (host.value?.ipv4.startsWith('127.')) {
    const external = traces.value.find((t) => isPublic(t.ip))
    if (external) return external
  }
  return traces.value.find(
    (t) => t.targetId === selected.value && t.ip === host.value?.ipv4,
  )
})
const routeIp = computed(
  () =>
    stationIp.value ||
    path.value?.ip ||
    (host.value?.ipv4.startsWith('127.') ? stations[0].ip : host.value?.ipv4),
)
const routeName = computed(
  () =>
    stations.find((s) => s.ip === routeIp.value)?.name ??
    path.value?.targetName ??
    host.value?.name,
)
const routeTarget = computed(() =>
  targets.value.find((t) => t.ipv4 === routeIp.value),
)
function openTrace(id: string) {
  const target = targets.value.find((t) => t.id === id && t.enabled)
  if (target)
    router.push({
      path: '/new',
      query: {
        tool: 'traceroute',
        target: id,
        originalEndpoint: target.ipv4,
      },
    })
}
function traceRoute() {
  if (routeTarget.value) openTrace(routeTarget.value.id)
  else if (routeIp.value)
    routeDialog.value?.open(undefined, {
      ip: routeIp.value,
      name: routeName.value ?? routeIp.value,
    })
}
const latestRound = ref<Round>()
watch([selected, hours], () => {
  stationIp.value = ''
})
const reading = computed(() =>
  latestRound.value?.results.find((r) => r.ip === stationIp.value),
)
const detail = computed(() => (stationIp.value ? undefined : last.value))
const caption = computed(() => {
  if (stationIp.value) {
    const r = reading.value
    const state = !r
      ? '等待监测'
      : r.error
        ? '执行异常'
        : !r.received
          ? r.unreachable
            ? '不可达'
            : '无应答'
          : stamp(latestRound.value!.time).slice(6)
    return stationIp.value + ' · ' + state
  }
  const run = detail.value
  return run ? '最近完成 · ' + stamp(run.finished ?? run.created) : '暂无测量'
})
const cards = computed(() => {
  const s = stationIp.value
    ? (reading.value ?? stats([]))
    : stats(detail.value?.samples ?? [])
  return [
    { name: '平均时延 (RTT)', v: s.avg, icon: Activity, c: 'blue' },
    {
      name: '丢包率',
      v: s.loss == null ? '—' : s.loss.toFixed(1),
      icon: PackageX,
      c: 'orange',
    },
    { name: '最小时延', v: s.min ?? '—', icon: ArrowDown, c: 'green' },
    { name: '最大时延', v: s.max ?? '—', icon: ArrowUp, c: 'violet' },
  ]
})
const trend = computed(() =>
  completed.value
    .slice()
    .reverse()
    .map((r) => ({ r, s: stats(r.samples) })),
)
const series = computed(() => [
  {
    name: metric.value ? '探测丢包率' : '平均时延',
    values: trend.value.map(({ s }) =>
      metric.value
        ? { v: s.loss }
        : { v: s.upper, lt: s.limited, text: '未收到应答' },
    ),
  },
])
</script>
<template>
  <div class="heading">
    <div class="group">
      <h1>测量概览</h1>
      <i class="vline"></i
      ><span class="row source"><Monitor />{{ snapshot?.node }}</span>
    </div>
    <div class="actions filters">
      <label class="select"
        ><Server /><select aria-label="测量目标" v-model="selected">
          <option v-for="t in targets" :key="t.id" :value="t.id">
            {{ t.name }}
          </option>
        </select></label
      >
      <label class="select"
        ><Clock3 /><select aria-label="时间范围" v-model="hours">
          <option v-for="n in [6, 24, 72, 168]" :key="n" :value="n">
            {{ n > 24 ? '近 ' + n / 24 + ' 天' : '近 ' + n + ' 小时' }}
          </option>
        </select></label
      >
      <RouterLink class="btn" to="/new?tool=combined">组合测量</RouterLink>
      <RouterLink class="btn primary" to="/new"><Plus />新建实验</RouterLink>
    </div>
  </div>
  <div class="stack">
    <RouterLink
      v-if="pending"
      class="panel spread padded"
      :to="'/detail/' + pending.id"
      ><span class="row"
        ><Radio />{{ states[pending.status] }} · {{ pending.label }}</span
      ><span class="textbtn">查看进度 <ArrowRight /></span
    ></RouterLink>
    <MonitorPanel v-model="stationIp" @latest="latestRound = $event" />
    <div class="cards" aria-live="polite">
      <component
        :is="stationIp ? 'div' : 'button'"
        v-for="(card, i) in cards"
        :key="i"
        class="panel stat"
        :style="{ '--c': 'var(--' + card.c + ')' }"
        :disabled="!stationIp && !detail"
        @click="detail && router.push('/detail/' + detail.id + '?step=ping')"
      >
        <span class="row"
          ><span class="iconbox"><component :is="card.icon" /></span
          ><span class="soft">{{ card.name }}</span
          ><ArrowUpRight v-if="detail" class="push muted"
        /></span>
        <span class="number" :class="{ compact: card.v.length > 7 }"
          >{{ card.v
          }}<span class="unit">{{ i === 1 ? '%' : 'ms' }}</span></span
        >
        <span class="caption">{{ caption }}</span>
      </component>
    </div>
    <div class="grid">
      <section class="panel graph">
        <div class="ph">
          <h2>Ping 趋势</h2>
          <div class="seg">
            <button
              v-for="(m, i) in ['时延', '丢包率']"
              :key="m"
              :class="{ active: metric === i }"
              @click="metric = i"
            >
              {{ m }}
            </button>
          </div>
        </div>
        <RttChart
          v-if="trend.length"
          :series="series"
          :labels="trend.map((x) => stamp(x.r.created).slice(6))"
          :unit="metric ? '%' : 'ms'"
          @select="router.push('/detail/' + trend[$event].r.id + '?step=ping')"
        />
        <div v-else class="empty">
          <span class="chart-icon"><ChartLine /></span>
          <h3>此时段还没有完成的实验</h3>
          <p>完成 Ping 后，可在这里查看时延与丢包率。</p>
          <RouterLink class="textbtn" to="/new"
            >创建 Ping 实验 <ArrowRight
          /></RouterLink>
        </div>
      </section>
      <section class="panel graph" aria-label="路由路径">
        <div class="ph">
          <h2>
            {{ routeIp && isPublic(routeIp) ? '公网路由路径' : '路由路径' }}
          </h2>
          <RouterLink
            v-if="path"
            :to="'/detail/' + path.id + '?step=traceroute'"
            class="textbtn"
            >查看详情 <ArrowUpRight
          /></RouterLink>
          <RouterLink v-else class="textbtn" to="/trace-demo"
            >六跳演示 <ArrowUpRight
          /></RouterLink>
        </div>
        <div v-if="path" class="caption">
          {{ routeName }} · {{ path.ip }} · {{ stamp(path.created) }}
        </div>
        <template v-if="path"
          ><TracePath
            v-if="path.hops.length"
            :key="path.id"
            :source="path.source"
            :ip="path.ip"
            :hops="path.hops"
            :reached="path.traceEnd === 'reached'"
            compact />
          <div class="mapfooter spread actions">
            <span :class="path.traceEnd === 'reached' ? 'good' : 'warn'"
              >{{ traceNames[path.traceEnd ?? 'incomplete'] }} ·
              {{ path.hops.length }} 跳</span
            ><button
              v-if="routeTarget?.enabled"
              class="textbtn"
              @click="traceRoute"
            >
              重新追踪 <ArrowRight />
            </button></div
        ></template>
        <template v-else
          ><div class="endpoints">
            <div>
              <span class="machine"><Monitor /></span><b>本机节点</b
              ><small>{{ snapshot?.node }}</small>
            </div>
            <div class="signal"><span>待追踪</span><i></i></div>
            <div>
              <span class="machine violet"><Server /></span
              ><b>{{ routeName }}</b
              ><small>{{ routeIp }}</small>
            </div>
          </div>
          <div class="mapfooter row soft">
            <Network />{{
              routeTarget && !routeTarget.enabled
                ? '目标已停用'
                : '所选时段暂无追踪记录'
            }}
            <button
              v-if="routeIp && (!routeTarget || routeTarget.enabled)"
              class="textbtn push"
              @click="traceRoute"
            >
              追踪路径 <ArrowRight />
            </button></div
        ></template>
      </section>
    </div>
    <TargetDialog ref="routeDialog" @added="openTrace" />
    <section class="panel padded spread actions recent">
      <h2 class="row">
        <span class="iconbox"><Gauge /></span>iPerf3 吞吐量
      </h2>
      <template v-if="throughput?.iperf?.summary">
        <span class="soft"
          >{{ throughput.iperf.protocol.toUpperCase() }} ·
          {{ directionName(throughput.iperf.direction) }} ·
          {{ stamp(throughput.created) }}</span
        >
        <span
          >接收平均
          <b class="accent"
            >{{ mbps(throughput.iperf.summary.receivedBps) }} Mbit/s</b
          ></span
        >
        <RouterLink
          class="textbtn"
          :to="'/detail/' + throughput.id + '?step=iperf3'"
          >查看曲线<ArrowRight
        /></RouterLink>
      </template>
      <span v-else class="soft">{{
        host?.iperfPort
          ? '暂无吞吐量记录，可创建 TCP 或 UDP 实验。'
          : '当前目标未授权 iPerf3 端口。'
      }}</span>
      <RouterLink
        v-if="host?.enabled && host.iperfPort"
        class="textbtn"
        to="/new?tool=iperf3"
        >新建测速<ArrowRight
      /></RouterLink>
    </section>
    <section class="panel recent">
      <div class="ph">
        <h2>最近实验</h2>
        <RouterLink
          class="textbtn"
          :to="{ path: '/history', query: { target: selected } }"
          >查看全部 <ArrowRight
        /></RouterLink>
      </div>
      <RunTable :rows="rows.slice(0, 5)" />
    </section>
    <p class="caption">
      概览从最近 50
      次实验中筛选，指标和趋势仅统计已完成的实验。完整记录可在实验记录中按日期查询。
    </p>
  </div>
</template>
