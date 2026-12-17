<script setup lang="ts">
import { ref, computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  Activity,
  Route,
  Gauge,
  RotateCcw,
  Download,
  ChartLine,
  Timer,
} from '@lucide/vue'
import {
  active,
  states,
  stats,
  api,
  request,
  refresh,
  notify,
  num,
  mbps,
  toolNames,
  stamp,
  traceNames,
  type Experiment,
} from './model'
import { observations, settings, taskOf } from './analysis'
import TaskResult from './TaskResult.vue'
const props = defineProps<{ run: Experiment }>()
const router = useRouter(),
  route = useRoute()
const steps = computed(() => props.run.tasks!)
const running = computed(() => steps.value.find((t) => t.status === 'running'))
const focus = computed(
  () =>
    steps.value.find((t) => t.tool === route.query.step) ??
    running.value ??
    steps.value.find((t) => t.status === 'failed') ??
    steps.value[0],
)
const p = computed(() => taskOf(props.run, 'ping'))
const t = computed(() => taskOf(props.run, 'traceroute'))
const i = computed(() => taskOf(props.run, 'iperf3')?.iperf)
const s = computed(() => stats(p.value?.samples ?? []))
const notes = computed(() => observations(props.run))
const elapsed = computed(() =>
  props.run.started
    ? Math.max(
        0,
        ((props.run.finished ?? Date.now()) - props.run.started) / 1000,
      ).toFixed(1) + ' 秒'
    : '等待启动',
)
const busy = ref(false)
const keys = new Map<string, string>()
async function retry(task: Experiment) {
  if (busy.value) return
  busy.value = true
  const key = keys.get(task.tool) ?? crypto.randomUUID()
  keys.set(task.tool, key)
  try {
    const next = await request<Experiment>(
      '/experiments/' + task.id + '/retry/' + task.tool,
      'POST',
      undefined,
      key,
    )
    await refresh()
    await router.push('/detail/' + next.id)
  } catch (e) {
    notify(e)
  } finally {
    busy.value = false
  }
}
const fmt = (x?: number | null) => (x == null ? '—' : num(x))
const icons = {
  ping: Activity,
  traceroute: Route,
  iperf3: Gauge,
  combined: ChartLine,
}
const cards = computed(() => {
  const list = []
  if (p.value)
    list.push(
      ['平均 RTT (ms)', s.value.avg],
      ['Ping 丢包率 (%)', fmt(s.value.loss)],
    )
  if (t.value)
    list.push([
      '路径跳数',
      t.value.hops.length || '—',
      t.value.traceEnd ? traceNames[t.value.traceEnd] : states[t.value.status],
    ])
  if (i.value) {
    const m = i.value.summary
    list.push([
      '接收平均 (Mbit/s)',
      mbps(m?.receivedBps),
      i.value.protocol.toUpperCase() + ' · 目标 ' + i.value.targetMbps,
    ])
    if (i.value.protocol === 'udp')
      list.push(
        ['UDP 抖动 (ms)', fmt(m?.jitterMs)],
        ['UDP 丢包率 (%)', fmt(m?.loss)],
      )
  }
  return list
})
</script>
<template>
  <section class="panel padded stack">
    <div class="spread actions">
      <h2 class="row">
        <span class="iconbox"><ChartLine /></span>综合性能分析
      </h2>
      <span class="caption"
        >#{{ run.id }} · {{ run.targetName }} · {{ run.ip }} ·
        {{ stamp(run.created) }}</span
      >
    </div>
    <div class="summary">
      <div v-for="[name, value, caption] in cards" :key="name">
        <div class="caption">{{ name }}</div>
        <div class="val">{{ value }}</div>
        <small v-if="caption" class="soft">{{ caption }}</small>
      </div>
    </div>
    <div class="insights" v-if="notes.length">
      <p v-for="note in notes" :key="note">{{ note }}</p>
    </div>
    <p class="caption" v-if="run.status !== 'succeeded'">
      指标按已采集样本显示，缺测项以「—」表示。{{
        i && !i.summary ? 'iPerf3 成功结束后才会显示接收端汇总。' : ''
      }}
    </p>
  </section>
  <section class="panel padded stack">
    <div class="spread actions">
      <h2>测量进度</h2>
      <span class="caption"
        ><Timer />{{
          run.position ? '等待队列第 ' + run.position + ' 位' : elapsed
        }}
        · {{ steps.filter((x) => x.status === 'succeeded').length }} /
        {{ steps.length }} 项成功</span
      >
    </div>
    <div class="steps">
      <button
        v-for="(task, index) in steps"
        :key="task.tool"
        :aria-pressed="focus.tool === task.tool"
        :aria-label="'查看 ' + toolNames[task.tool]"
        @click="router.replace({ query: { step: task.tool } })"
      >
        <span class="spread actions"
          ><b class="row"
            ><component :is="icons[task.tool]" />{{ index + 1 }} ·
            {{ toolNames[task.tool] }}</b
          ><span class="status" :class="task.status"
            ><i class="dot" />{{ states[task.status] }}</span
          ></span
        >
        <small class="soft">{{ settings(task) }}</small>
      </button>
    </div>
    <div class="spread actions">
      <div class="actions">
        <b>{{ toolNames[focus.tool] }} 分项详情</b>
        <button
          v-if="running && route.query.step"
          class="textbtn"
          @click="router.replace({ query: {} })"
        >
          跟随当前任务
        </button>
        <RouterLink
          v-for="link in run.retries?.filter((x) => x.tool === focus.tool)"
          :key="link.id"
          class="textbtn"
          :to="'/detail/' + link.id"
          >重试 #{{ link.id }} · {{ states[link.status] }}</RouterLink
        >
      </div>
      <div class="actions" v-if="!active(run)">
        <a
          class="textbtn"
          download
          :href="
            api + '/experiments/' + run.id + '/export.csv?view=' + focus.tool
          "
          ><Download />导出分项 CSV</a
        >
        <button
          class="btn small"
          v-if="['failed', 'cancelled'].includes(focus.status)"
          :disabled="
            busy ||
            run.retries?.some(
              (x) =>
                x.tool === focus.tool &&
                ['running', 'queued'].includes(x.status),
            )
          "
          @click="retry(focus)"
        >
          <RotateCcw />单独重试 {{ toolNames[focus.tool] }}
        </button>
      </div>
    </div>
  </section>
  <TaskResult :key="focus.tool" :r="focus" />
</template>
<style scoped>
.summary,
.steps {
  display: grid;
  gap: 12px;
}
.summary {
  grid-template-columns: repeat(auto-fit, minmax(136px, 1fr));
  background: var(--head);
  border-radius: 12px;
  padding: 18px;
  row-gap: 17px;
}
.summary .val {
  margin: 6px 0 2px;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.insights {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr));
  gap: 8px 26px;
}
.insights p {
  font-size: 13px;
  color: var(--sub);
  line-height: 1.6;
  display: flex;
  gap: 9px;
}
.insights p:before {
  content: '';
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--blue);
  margin-top: 8px;
}
.steps {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 258px), 1fr));
}
.steps button {
  display: grid;
  justify-content: stretch;
  text-align: left;
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 14px;
  gap: 9px;
}
.steps button[aria-pressed='true'] {
  border-color: var(--blue);
  background: var(--on);
  color: var(--blue);
}
.steps button:hover {
  border-color: var(--blue);
}
@media (max-width: 530px) {
  .summary {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    padding: 12px;
  }
  .steps button {
    padding: 11px;
  }
  .summary .val {
    font-size: 18px;
  }
}
</style>
