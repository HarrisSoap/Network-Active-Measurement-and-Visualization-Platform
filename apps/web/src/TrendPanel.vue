<script setup lang="ts">
import { computed } from 'vue'
import RttChart from './RttChart.vue'
import { stamp, dark } from './model'
import {
  type Metric,
  type Point,
  names,
  units,
} from '../../../packages/contracts/insights.ts'
const props = defineProps<{
  title: string
  list: Point[]
  options: Metric[]
  groups: string[]
  demo: boolean
}>()
const metric = defineModel<Metric>('metric', { required: true })
const profile = defineModel<string>('profile', { required: true })
const emit = defineEmits<{ select: [x: Point] }>()
const rows = computed(() =>
  props.list.filter((t) => t.status === 'succeeded').slice(-60),
)
const ticks = computed(() => {
  const list = rows.value
  const oneDay =
    list.length &&
    new Date(list[0].time).toDateString() ===
      new Date(list.at(-1)!.time).toDateString()
  return list.map((t) =>
    oneDay ? stamp(t.time).slice(-8) : stamp(t.time).slice(0, 5),
  )
})
const data = computed(() =>
  rows.value.map((t) => ({
    v: t[metric.value],
    lt: metric.value === 'rtt' && t.limited,
    text: '未报告',
  })),
)
const series = computed(() => [
  { name: names[metric.value], values: data.value },
  ...(metric.value === 'speed'
    ? [
        {
          name: '目标速率',
          values: rows.value.map((x) => ({ v: x.rate })),
          reference: true,
        },
      ]
    : []),
])
</script>
<template>
  <section class="panel trend">
    <div class="ph">
      <h2>{{ title }}</h2>
      <div class="seg">
        <button
          v-for="key in options"
          :key="key"
          :class="{ active: metric === key }"
          @click="metric = key"
        >
          {{ names[key] }}
        </button>
      </div>
    </div>
    <div class="conditions spread actions">
      <select
        v-if="groups.length"
        class="field"
        :aria-label="title + '参数'"
        v-model="profile"
      >
        <option v-for="g in groups" :key="g" :value="g">{{ g }}</option>
      </select>
      <span v-else class="caption">暂无测量参数</span>
      <span class="caption">最近 {{ rows.length }} 项</span>
    </div>
    <RttChart
      v-if="data.some((x) => x.v !== null)"
      :series="series"
      :axis-labels="ticks"
      :unit="units[metric]"
      :labels="rows.map((x) => stamp(x.time) + (demo ? '' : ' #' + x.id))"
      :color="
        ['speed', 'jitter', 'udpLoss'].includes(metric)
          ? dark
            ? '#2dd4bf'
            : '#008b81'
          : undefined
      "
      @select="emit('select', rows[$event])"
    />
    <div v-else class="empty">
      {{ list.length ? '此项暂无有效数值' : '所选范围内暂无该工具的结果' }}
    </div>
    <p class="caption foot">
      按完成时间排序{{ demo ? ' · 模拟数据' : ' · 点击数据点查看实验' }}
    </p>
  </section>
</template>
<style scoped>
.trend {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.conditions {
  margin: 0 20px 12px;
}
.conditions select {
  height: 30px;
  padding: 0 6px;
  font-size: 12px;
  background: var(--head);
  border: 0;
  max-width: 100%;
}
.trend :deep(.chart) {
  min-height: 190px;
  padding-bottom: 0;
}
.trend :deep(.eplot) {
  min-height: 154px;
}
.foot {
  padding: 0 22px 14px;
}
.seg button {
  font-size: 12px;
  padding-inline: 10px;
}
@media (max-width: 560px) {
  .seg {
    flex-wrap: wrap;
  }
  .seg button {
    padding-inline: 7px;
  }
  .conditions {
    margin-inline: 14px;
  }
}
</style>
