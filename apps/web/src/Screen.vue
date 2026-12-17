<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import {
  Monitor,
  Maximize,
  Minimize,
  Wifi,
  Cable,
  Activity,
  Gauge,
  Route,
  PackageX,
  FileDown,
  SlidersHorizontal,
  ArrowUpRight,
  RefreshCw,
  ChartNoAxesCombined,
  TriangleAlert,
  CheckCircle2,
  FlaskConical,
} from '@lucide/vue'
import {
  request,
  poll,
  targets,
  selected,
  host,
  recent,
  stamp,
  toolNames,
  traceNames,
  num,
  downloadReport,
  printing,
  notify,
  type Tool,
} from './model'
import {
  names,
  units,
  accessNames,
  byAccess,
  type HistoryPage,
  type Point,
  type Metric,
} from '../../../packages/contracts/insights.ts'
import { demoPoints } from './screenDemo'
import TrendPanel from './TrendPanel.vue'
const router = useRouter()
const root = ref<HTMLElement>(),
  full = ref(false)
function onFull() {
  full.value = !!document.fullscreenElement
}
onMounted(() => document.addEventListener('fullscreenchange', onFull))
onBeforeUnmount(() => {
  document.removeEventListener('fullscreenchange', onFull)
  revision++
})
async function toggle() {
  try {
    if (full.value) await document.exitFullscreen()
    else await root.value?.requestFullscreen()
  } catch (e) {
    notify(e)
  }
}
const demo = ref(false),
  hours = ref(168),
  error = ref(''),
  loading = ref(false),
  updated = ref(0)
const points = ref<Point[]>([])
let revision = 0
async function reload() {
  const token = ++revision
  error.value = ''
  if (demo.value) {
    points.value = demoPoints(Date.now())
    updated.value = Date.now()
    loading.value = false
    return
  }
  if (!selected.value) return
  loading.value = true
  try {
    const params = new URLSearchParams({
      target: selected.value,
      hours: String(hours.value),
    })
    const items: Point[] = []
    while (true) {
      const result: HistoryPage = await request('/performance?' + params)
      if (token !== revision) return
      items.push(...result.points)
      if (!result.before) {
        updated.value = result.until
        break
      }
      params.set('before', String(result.before))
      params.set('until', String(result.until))
    }
    points.value = items.sort((a, b) => a.time - b.time || a.id - b.id)
  } catch (e) {
    if (token === revision) error.value = (e as Error).message
  } finally {
    if (token === revision) loading.value = false
  }
}
watch([selected, hours, demo], () => {
  left.value = 'rtt'
  right.value = 'speed'
  points.value = []
  updated.value = 0
  reload()
})
watch(
  () =>
    recent.value
      .map(
        (x) => x.id + x.status + (x.tasks?.map((t) => t.status).join('') || ''),
      )
      .join(','),
  () => {
    if (!demo.value && !loading.value) reload()
  },
)
poll(
  async () => {
    if (!demo.value && !loading.value) await reload()
  },
  () => 30000,
)
const left = ref<Metric>('rtt'),
  right = ref<Metric>('speed')
const profiles = ref<Record<Tool, string>>({
  ping: '',
  traceroute: '',
  iperf3: '',
})
const leftTool = computed(() => (left.value === 'hops' ? 'traceroute' : 'ping'))
function groups(t: Tool) {
  return [
    ...new Set(
      points.value
        .filter((p) => p.tool === t)
        .reverse()
        .map((p) => p.profile),
    ),
  ]
}
watch(points, () => {
  for (const t of ['ping', 'traceroute', 'iperf3'] as const) {
    const choices = groups(t)
    if (!choices.includes(profiles.value[t]))
      profiles.value[t] = choices[0] ?? ''
  }
})
const udp = computed(() => profiles.value.iperf3.startsWith('UDP'))
watch(udp, (x) => {
  if (!x) right.value = 'speed'
})
const chosen = computed(() =>
  points.value.filter(
    (p) => p.tool !== 'combined' && profiles.value[p.tool] === p.profile,
  ),
)
const ofTool = (t: Tool) => chosen.value.filter((x) => x.tool === t)
const current = (t: Tool) =>
  ofTool(t)
    .filter((x) => x.status === 'succeeded')
    .at(-1)
const cards = computed(() => {
  const p = current('ping'),
    t = current('traceroute'),
    i = current('iperf3')
  return [
    {
      name: '平均 RTT',
      value: p?.avg,
      unit: 'ms',
      icon: Activity,
      color: 'blue',
      task: p,
    },
    {
      name: 'Ping 丢包率',
      value: fmt(p?.loss),
      unit: '%',
      icon: PackageX,
      color: 'orange',
      task: p,
    },
    {
      name: '路由跳数',
      value: t?.hops,
      unit: '跳',
      icon: Route,
      color: 'violet',
      task: t,
      extra: t?.traceEnd ? traceNames[t.traceEnd] : '',
    },
    {
      name: '接收吞吐量',
      value: fmt(i?.speed),
      unit: 'Mbit/s',
      icon: Gauge,
      color: 'green',
      task: i,
      extra: i?.profile.split(' · ')[0],
    },
  ]
})
function fmt(n?: number | null) {
  return n == null ? '—' : num(n)
}
const stats = computed(() => {
  const a = points.value
  return {
    groups: new Set(a.map((x) => x.id)).size,
    done: a.filter((x) => x.status === 'succeeded').length,
    failed: a.filter((x) => x.status === 'failed').length,
    cancelled: a.filter((x) => x.status === 'cancelled').length,
    live: a.filter((x) => ['running', 'queued'].includes(x.status)).length,
  }
})
const comparisons = computed(() => {
  const metrics: Metric[] = ['rtt', 'loss', 'speed']
  if (udp.value) metrics.push('jitter', 'udpLoss')
  return metrics.map((k) => ({ k, ...byAccess(chosen.value, k) }))
})
const networks = ['wired', 'wireless'] as const
const events = computed(() =>
  points.value
    .slice()
    .reverse()
    .flatMap((task) => task.issues.map((issue) => ({ task, issue }))),
)
const latest = computed(() => {
  const pending = new Set(
    points.value
      .filter((t) => ['queued', 'running'].includes(t.status))
      .map((t) => t.id),
  )
  return points.value
    .slice()
    .reverse()
    .find((t) => !pending.has(t.id))
})
function open(t?: Point) {
  if (!t || demo.value) return
  if (full.value) void document.exitFullscreen()
  router.push({ path: '/detail/' + t.id, query: { step: t.tool } })
}
const profileLeft = computed({
  get: () => profiles.value[leftTool.value],
  set: (g: string) => (profiles.value[leftTool.value] = g),
})
</script>
<template>
  <div ref="root" class="board" :class="{ full }">
    <div class="bar spread actions">
      <div class="row">
        <span class="signalBox"><Monitor /></span>
        <h1>网络性能大屏</h1>
      </div>
      <div class="actions">
        <select
          class="field target"
          v-if="!demo"
          v-model="selected"
          aria-label="大屏目标"
        >
          <option v-for="t in targets" :value="t.id" :key="t.id">
            {{ t.name }} · {{ t.ipv4 }}
          </option>
        </select>
        <select
          v-if="!demo"
          class="field"
          v-model="hours"
          aria-label="时间范围"
        >
          <option :value="24">近 24 小时</option>
          <option :value="168">近 7 天</option>
          <option :value="720">近 30 天</option>
          <option :value="0">全部历史</option>
        </select>
        <button class="btn" @click="demo = !demo">
          <FlaskConical />{{ demo ? '退出演示' : '离线演示' }}
        </button>
        <button
          class="btn"
          @click="toggle"
          :aria-label="full ? '退出全屏' : '全屏展示'"
        >
          <Minimize v-if="full" /><Maximize v-else />
        </button>
      </div>
    </div>
    <div class="scope spread actions" :class="{ sample: demo }">
      <div class="actions">
        <strong
          ><span class="liveDot"></span
          >{{ demo ? '教学演示 · 模拟数据' : host?.name }}</strong
        >
        <span>{{ stats.groups }} 组实验</span
        ><span>{{ stats.done }} 项成功</span
        ><span>{{ stats.failed }} 项失败</span
        ><span v-if="stats.cancelled">{{ stats.cancelled }} 项已取消</span
        ><span>{{ stats.live }} 项待完成</span>
      </div>
      <div class="actions">
        <button
          v-if="!demo"
          @click="reload"
          :disabled="loading"
          aria-label="刷新大屏"
        >
          <RefreshCw :size="14" />{{
            loading
              ? '更新中'
              : updated
                ? stamp(updated).slice(-8) + ' 更新'
                : '等待更新'
          }}
        </button>
        <span v-else>不发包 · 不写入历史库</span>
        <button
          v-if="!demo && latest"
          class="export"
          @click="downloadReport(latest.id)"
          :disabled="!!printing"
        >
          <FileDown :size="16" />{{
            printing ? '正在生成' : '最新报告 #' + latest.id
          }}
        </button>
      </div>
    </div>
    <div v-if="error" class="hint warn">
      {{ error }} {{ points.length ? '当前为上次成功读取的数据。' : '' }}
    </div>
    <section class="panel blank" v-if="!points.length">
      <span class="iconbox"><ChartNoAxesCombined /></span>
      <h2>
        {{
          loading
            ? '正在读取实验记录'
            : error
              ? '无法读取数据'
              : '此目标在所选时段暂无实验'
        }}
      </h2>
      <template v-if="!loading">
        <p class="soft">
          完成测量后即可查看时延、路径和吞吐量趋势，也可以先浏览离线模拟数据。
        </p>
        <div class="actions">
          <RouterLink class="btn primary" to="/new?tool=combined"
            >新建组合实验</RouterLink
          ><button class="btn" @click="demo = true">浏览模拟数据</button>
        </div>
      </template>
    </section>
    <template v-else>
      <div class="indicators">
        <button
          class="panel metric"
          v-for="c in cards"
          :key="c.name"
          :style="{ '--tone': 'var(--' + c.color + ')' }"
          @click="open(c.task)"
          :disabled="!c.task || demo"
        >
          <div class="spread">
            <span class="row"
              ><component :is="c.icon" :size="18" />{{ c.name }}</span
            ><ArrowUpRight v-if="c.task && !demo" class="muted" :size="16" />
          </div>
          <strong
            >{{ c.value ?? '—' }} <small>{{ c.unit }}</small></strong
          >
          <div class="caption">
            {{ c.task ? stamp(c.task.time) : '暂无成功记录'
            }}<span v-if="c.task"
              >· {{ c.extra || accessNames[c.task.access] }}</span
            >
          </div>
        </button>
      </div>
      <div class="twins">
        <TrendPanel
          title="时延与路径"
          :demo="demo"
          :list="ofTool(leftTool)"
          :groups="groups(leftTool)"
          v-model:profile="profileLeft"
          v-model:metric="left"
          :options="['rtt', 'loss', 'hops']"
          @select="open"
        />
        <TrendPanel
          title="吞吐量与质量"
          :demo="demo"
          :list="ofTool('iperf3')"
          :groups="groups('iperf3')"
          v-model:profile="profiles.iperf3"
          v-model:metric="right"
          :options="udp ? ['speed', 'jitter', 'udpLoss'] : ['speed']"
          @select="open"
        />
      </div>
      <div class="twins">
        <section class="panel">
          <div class="ph">
            <h2>有线与无线对比</h2>
            <span class="caption">同参数均值 · 无线减有线</span>
          </div>
          <div class="scroll">
            <table>
              <thead>
                <tr>
                  <th>指标</th>
                  <th>
                    <span class="row"
                      ><Cable :size="16" class="accent" />有线</span
                    >
                  </th>
                  <th>
                    <span class="row"
                      ><Wifi :size="16" class="good" />无线</span
                    >
                  </th>
                  <th>差值</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="c in comparisons" :key="c.k">
                  <td>
                    {{ names[c.k] }} <small>({{ units[c.k] }})</small>
                  </td>
                  <td v-for="kind in networks" :key="kind">
                    <div class="row">
                      {{ fmt(c[kind].mean) }}
                      <small v-if="c[kind].n">{{ c[kind].n }} 项</small>
                    </div>
                    <div class="meter" v-if="c[kind].n">
                      <i
                        :class="kind"
                        :style="{
                          width:
                            (100 * (c[kind].mean ?? 0)) /
                              Math.max(
                                c.wired.mean ?? 0,
                                c.wireless.mean ?? 0,
                                0.001,
                              ) +
                            '%',
                        }"
                      ></i>
                    </div>
                  </td>
                  <td>
                    {{
                      c.delta == null
                        ? '—'
                        : (+num(c.delta) > 0 ? '+' : '') +
                          num(c.delta) +
                          (['loss', 'udpLoss'].includes(c.k) ? ' 个百分点' : '')
                    }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="caption expl">
            按接口名称推断。仅统计所选参数的成功分项，不含回环、未知接口与 RTT
            上界。缺少一侧时不计算差值。
          </p>
        </section>
        <section class="panel">
          <div class="ph">
            <h2>
              异常与提示 <small class="total">{{ events.length }}</small>
            </h2>
            <span class="caption">覆盖所选时段全部参数</span>
          </div>
          <div class="log" v-if="events.length">
            <button
              v-for="({ task, issue }, index) in events"
              :key="index"
              :disabled="demo"
              @click="open(task)"
            >
              <TriangleAlert
                v-if="issue.kind !== 'info'"
                class="warn"
                :size="17"
              /><SlidersHorizontal v-else :size="16" class="accent" />
              <div class="fill">
                <b>{{ toolNames[task.tool] }} · {{ issue.title }}</b>
                <p class="soft">{{ issue.hint }}</p>
              </div>
              <small
                >{{ stamp(task.time).slice(0, 11) }}<br />{{
                  demo ? accessNames[task.access] : '#' + task.id
                }}</small
              >
            </button>
          </div>
          <div v-else class="empty">
            <CheckCircle2 class="good" />{{
              stats.done ? '所选时段没有触发预设规则' : '暂无已完成的测量结果'
            }}
          </div>
        </section>
      </div>
      <details class="panel rules">
        <summary>统计口径与异常提示规则</summary>
        <p>
          按实验创建时间筛选。指标卡为各工具所选参数的最近成功分项，曲线按完成先后等距显示最近
          60 项。不同工具可能对应不同实验。点击分项查看原始数据。
        </p>
        <p>
          提示条件包括任务失败、Ping 未应答、精确平均 RTT ≥ 100
          ms、路径未到达或中间跳缺失、接收均值低于目标 80%、UDP 有丢包或抖动 ≥
          20 ms。阈值用于教学排查，无法单凭某条提示确认故障原因。
        </p>
        <p>
          回环结果只反映本机。接入对比按每项等权平均，横条在同一行内按较大值归一化。主机重命名、虚拟接口与路由切换可能影响分类。
        </p>
      </details>
    </template>
  </div>
</template>

<style scoped>
.board {
  display: grid;
  align-content: start;
  gap: 16px;
  grid-template-columns: minmax(0, 1fr);
  font-variant-numeric: tabular-nums;
}
.board:fullscreen,
.board.full {
  background: var(--bg);
  padding: 22px 3%;
  overflow-y: auto;
}
.bar {
  padding-bottom: 3px;
}
.bar select {
  max-width: 100%;
}
.target {
  width: min(250px, 100%);
}
.signalBox,
.blank .iconbox {
  display: grid;
  place-items: center;
  color: var(--blue);
  background: var(--on);
  border-radius: 11px;
  width: 37px;
  height: 37px;
}
.scope {
  background: linear-gradient(112deg, #122c59 0%, #1c468c 72%, #225bba);
  color: #deebff;
  border-radius: 13px;
  padding: 14px 20px;
  min-height: 59px;
  font-size: 13px;
}
.scope strong {
  display: flex;
  align-items: center;
  gap: 10px;
  color: white;
  font-size: 15px;
  overflow-wrap: anywhere;
}
.scope .actions {
  gap: 17px;
}
.liveDot {
  width: 8px;
  height: 8px;
  background: #4de2b6;
  box-shadow: 0 0 0 4px #41dcb727;
  flex-shrink: 0;
  border-radius: 50%;
}
.sample .liveDot {
  background: #ffc45d;
  box-shadow: 0 0 0 4px #ffc45d22;
}
.scope button:hover {
  color: white;
  text-decoration: underline;
}
.scope .export {
  border-radius: 8px;
  padding: 7px 11px;
  background: #ffffff1c;
  color: white;
}
.blank {
  padding: 72px 24px;
  display: grid;
  justify-items: center;
  gap: 14px;
  text-align: center;
}
.blank .iconbox {
  width: 62px;
  height: 62px;
  border-radius: 17px;
}
.blank .actions {
  justify-content: center;
}
.indicators,
.twins {
  display: grid;
  gap: 16px;
  grid-template-columns: repeat(4, minmax(0, 1fr));
}
.twins {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.metric {
  display: grid;
  align-content: center;
  justify-content: stretch;
  gap: 8px;
  padding: 18px 21px;
  text-align: left;
  white-space: normal;
}
.metric .row {
  font-size: 13px;
  font-weight: 600;
  color: var(--sub);
}
.metric .row svg {
  color: var(--tone);
}
.metric strong {
  line-height: 1.22;
  font-size: clamp(22px, 2.1vw, 34px);
  font-weight: 650;
  overflow-wrap: anywhere;
}
.metric small,
td small,
.log small,
.ph small {
  color: var(--mute);
  font-size: 12px;
  font-weight: 400;
}
.metric .caption {
  flex-wrap: wrap;
  gap: 3px;
}
.metric:disabled,
.log button:disabled {
  opacity: 1;
}
.metric:not(:disabled):hover {
  border-color: var(--tone);
}
.board td,
.board th {
  padding: 10px 16px;
  font-size: 12px;
}
.board th {
  background: var(--head);
}
.board td:nth-child(2),
.board td:nth-child(3) {
  width: 24%;
}
.meter {
  background: var(--line);
  height: 5px;
  margin-top: 6px;
  border-radius: 3px;
  overflow: hidden;
}
.meter i {
  display: block;
  height: 100%;
  border-radius: 3px;
  background: var(--blue);
}
.meter .wireless {
  background: var(--green);
}
.expl {
  padding: 13px 20px;
}
.log {
  max-height: 285px;
  overflow-y: auto;
}
.log button {
  display: flex;
  width: 100%;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 20px;
  border-top: 1px solid var(--line);
  white-space: normal;
  text-align: left;
  font-size: 13px;
  overflow-wrap: anywhere;
}
.log button:not(:disabled):hover {
  background: var(--head);
}
.log button svg {
  margin-top: 2px;
  flex-shrink: 0;
}
.log p {
  margin-top: 3px;
  font-size: 12px;
}
.log small {
  text-align: right;
}
.rules {
  padding: 15px 20px;
  color: var(--sub);
  font-size: 13px;
}
.rules summary {
  cursor: pointer;
  font-weight: 600;
}
.rules p {
  margin-top: 7px;
}
@media (max-width: 1120px) {
  .board td,
  .board th {
    padding-inline: 10px;
  }
  .metric {
    padding: 15px;
  }
  .bar > .actions {
    gap: 6px;
  }
  .target {
    max-width: 196px;
  }
}
@media (max-width: 990px) {
  .twins {
    grid-template-columns: minmax(0, 1fr);
  }
  .indicators {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .board,
  .twins,
  .indicators {
    gap: 12px;
  }
}
@media (max-width: 540px) {
  .board h1 {
    font-size: 21px;
  }
  .bar > .actions {
    width: 100%;
  }
  .bar select {
    flex: auto;
    max-width: 100%;
    min-width: 0;
  }
  .bar .target {
    width: 50%;
  }
  .scope {
    padding: 12px;
  }
  .scope .actions {
    gap: 8px;
    font-size: 12px;
  }
  .scope strong {
    width: 100%;
    font-size: 14px;
  }
  .metric {
    padding: 12px;
  }
  .metric .row {
    font-size: 12px;
    gap: 6px;
  }
  .metric strong {
    font-size: 21px;
  }
  .metric .caption {
    font-size: 11px;
  }
  .board td,
  .board th {
    padding-inline: 8px;
  }
  .blank {
    padding: 40px 15px;
  }
  .log button {
    padding: 12px;
  }
  .log small {
    max-width: 60px;
  }
}

.total {
  display: inline-block;
  margin-left: 6px;
  background: var(--on);
  color: var(--blue) !important;
  border-radius: 10px;
  padding: 2px 8px;
  vertical-align: 2px;
}
@media (max-width: 540px) {
  .board table {
    white-space: normal;
    table-layout: fixed;
  }
  .board th,
  .board td {
    font-size: 11px;
    padding: 8px 6px;
    word-break: normal;
    overflow-wrap: anywhere;
  }
  .board td small {
    display: block;
    font-size: 10px;
  }
  .board td .row {
    display: block;
  }
  .board th .row {
    gap: 3px;
  }
  .board th:first-child {
    width: 29%;
  }
  .board td:last-child {
    white-space: normal;
  }
  .board .log small {
    min-width: 72px;
    font-size: 11px;
  }
}
@media (min-width: 991px) and (max-height: 990px) {
  .board.full {
    padding: 12px 2%;
    gap: 10px;
  }
  .full .metric {
    padding: 12px 18px;
    gap: 5px;
  }
  .full .scope {
    min-height: 48px;
    padding-block: 9px;
  }
  .full .ph,
  .full :deep(.trend .ph) {
    min-height: 48px;
    padding: 10px 16px;
  }
  .full :deep(.trend .conditions) {
    margin-bottom: 5px;
  }
  .full .log {
    max-height: 225px;
  }
  .full .log button {
    padding-block: 8px;
  }
  .full td {
    padding-block: 7px;
  }
}
</style>
