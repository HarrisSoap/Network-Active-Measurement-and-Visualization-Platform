<script setup lang="ts">
import { computed, ref } from 'vue'
import { Radio, Pause, Play, ChevronDown } from '@lucide/vue'
import {
  stations,
  type MonitorSnapshot,
  type Reading,
  type Round,
} from '../../../packages/contracts/monitor'
import { poll, request, stamp } from './model'
import RttChart from './RttChart.vue'
const expanded = defineModel<string>({ required: true })
const emit = defineEmits<{ latest: [round: Round | undefined] }>()
const data = ref<MonitorSnapshot>(),
  problem = ref(''),
  busy = ref(false),
  loss = ref(false)
const latest = computed(() => data.value?.rounds.at(-1))
const nodes = computed(() =>
  stations.map((s) => ({
    ...s,
    last: latest.value?.results.find((r) => r.ip === s.ip),
  })),
)
const history = computed(
  () =>
    data.value?.rounds.map((round) => ({
      time: round.time,
      r: round.results.find((r) => r.ip === expanded.value),
    })) ?? [],
)
function state(r?: Reading) {
  if (!r) return data.value?.running ? '正在测量' : '暂无数据'
  if (r.error) return '执行异常'
  if (!r.received) return r.unreachable ? '不可达' : '无应答'
  return r.received === r.sent ? '全部应答' : '部分应答'
}
const color = (r?: Reading) =>
  !r
    ? 'var(--mute)'
    : r.error || !r.received
      ? '#d34d54'
      : r.received === r.sent
        ? 'var(--green)'
        : 'var(--orange)'
const series = computed(() => [
  {
    name: loss.value ? '探测丢包率' : '平均往返时延',
    values: history.value.map(({ r }) => ({
      v: r && !r.error ? (loss.value ? r.loss : r.upper) : null,
      lt: !loss.value && r?.limited,
      text: state(r),
    })),
  },
])
let version = 0
async function sync(toggle = false) {
  if (busy.value) return
  const id = ++version
  busy.value = toggle
  try {
    const result = await request<MonitorSnapshot>(
      '/monitor',
      toggle ? 'POST' : 'GET',
      toggle ? { enabled: !data.value?.enabled } : undefined,
    )
    if (id === version) {
      data.value = result
      emit('latest', latest.value)
      problem.value = ''
    }
  } catch (e) {
    if (id === version) problem.value = (e as Error).message
  } finally {
    if (id === version) busy.value = false
  }
}
poll(
  () => sync(),
  () =>
    data.value?.running
      ? 1200
      : Math.max(
          1200,
          Math.min(15000, (data.value?.next ?? Infinity) - Date.now() + 500),
        ),
)
</script>
<template>
  <section class="panel padded monitor" aria-label="公网自动监测">
    <div class="spread controls">
      <div class="row">
        <Radio :size="19" class="radio" />
        <h2>公网自动监测</h2>
        <span class="caption">每 10 分钟 · 每站 3 次 Ping</span>
      </div>
      <div class="actions" v-if="data">
        <span class="caption" aria-live="polite">{{
          !data.enabled
            ? '已暂停'
            : data.running
              ? '正在测量…'
              : data.next
                ? '下次 ' + stamp(data.next).slice(6)
                : '等待启动'
        }}</span>
        <button class="btn small" :disabled="busy" @click="sync(true)">
          <Pause v-if="data.enabled" /><Play v-else />{{
            data.enabled ? '暂停监测' : '恢复监测'
          }}
        </button>
      </div>
    </div>
    <p v-if="problem || data?.error" class="warn" role="alert">
      {{ problem || data?.error }}
    </p>
    <div class="stations">
      <button
        v-for="s in nodes"
        :key="s.ip"
        class="station"
        :class="{ chosen: expanded === s.ip }"
        :aria-expanded="expanded === s.ip"
        @click="expanded = expanded === s.ip ? '' : s.ip"
      >
        <span class="spread"
          ><strong>{{ s.name }}</strong
          ><span class="response" :style="{ color: color(s.last) }">{{
            state(s.last)
          }}</span></span
        >
        <span class="caption">{{ s.ip }}</span>
        <span class="rtt"
          >{{ s.last?.avg ?? '—' }} <small>ms</small
          ><ChevronDown class="push" :size="16"
        /></span>
        <span class="caption" v-if="s.last"
          >{{ s.last.received }}/{{ s.last.sent }} 应答 · 丢包
          {{
            s.last.loss == null ? '—' : Number(s.last.loss.toFixed(1)) + '%'
          }}</span
        >
      </button>
    </div>
    <div class="spread caption">
      <span
        >{{ latest ? '最近一轮 ' + stamp(latest.time) : '尚无完整记录' }} ·
        {{
          expanded
            ? '再次点击收起，恢复实验指标'
            : '点击站点查看最新指标和近 24 小时趋势'
        }}</span
      ><span>无应答也可能是 ICMP 受限。</span>
    </div>
    <div v-if="expanded" class="history">
      <div class="spread">
        <b
          >{{ stations.find((s) => s.ip === expanded)?.name }} · 近 24 小时（{{
            history.length
          }}
          轮）</b
        >
        <div class="seg">
          <button :class="{ active: !loss }" @click="loss = false">
            往返时延</button
          ><button :class="{ active: loss }" @click="loss = true">
            探测丢包率
          </button>
        </div>
      </div>
      <p class="warn" v-if="history.at(-1)?.r?.error">
        {{ history.at(-1)?.r?.error }}
      </p>
      <RttChart
        v-if="
          history.some(
            (p) => p.r && !p.r.error && (loss ? p.r.loss : p.r.upper) != null,
          )
        "
        :series="series"
        :labels="history.map((p) => stamp(p.time))"
        :axis-labels="history.map((p) => stamp(p.time).slice(6, 11))"
        :unit="loss ? '%' : 'ms'"
      />
      <p class="caption" v-else>暂无有效数据，未收到应答时不计算时延。</p>
    </div>
  </section>
</template>
<style scoped>
.monitor {
  display: grid;
  gap: 13px;
  min-width: 0;
}
.radio {
  color: var(--blue);
}
.stations {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}
.station {
  display: block;
  text-align: left;
  background: var(--head);
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 12px 16px;
  min-width: 0;
}
.station:hover,
.station.chosen {
  border-color: var(--blue);
  background: var(--on);
}
.station.chosen svg {
  transform: rotate(180deg);
}
.rtt {
  display: flex;
  align-items: baseline;
  gap: 5px;
  font-weight: 650;
  font-size: 23px;
  margin: 5px 0 0;
}
.rtt small,
.response {
  font-weight: 500;
  font-size: 12px;
}
.rtt small,
.rtt svg {
  color: var(--sub);
}
.history {
  border-top: 1px solid var(--line);
  padding-top: 14px;
  min-width: 0;
}
.history :deep(.chart) {
  height: 240px;
}
.controls,
.controls .row,
.station .spread,
.monitor > .caption,
.history .spread {
  flex-wrap: wrap;
  gap: 5px 12px;
}
@media (max-width: 930px) {
  .stations {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
}
@media (max-width: 540px) {
  .station {
    padding: 9px;
  }
  .rtt {
    font-size: 19px;
  }
  .station .caption {
    font-size: 11px;
  }
  .station .spread {
    display: grid;
    gap: 0;
  }
  .monitor {
    padding: 12px;
  }
}
</style>
