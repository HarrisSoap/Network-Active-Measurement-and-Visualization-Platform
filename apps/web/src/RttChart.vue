<script setup lang="ts">
import { watch, onMounted, onBeforeUnmount, ref } from 'vue'
import { init, use, type ECharts } from 'echarts/core'
import { LineChart } from 'echarts/charts'
import { GridComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { dark, num } from './model'
use([LineChart, GridComponent, TooltipComponent, CanvasRenderer])
export type Point = { v: number | null; lt?: boolean; text?: string }
const props = defineProps<{
  series: { name: string; reference?: boolean; values: Point[] }[]
  labels: string[]
  unit: string
  color?: string
  axisLabels?: string[]
}>()
const emit = defineEmits<{ select: [index: number] }>()
const root = ref<HTMLElement>()
let plot: ECharts, observer: ResizeObserver
function draw() {
  if (!plot) return
  const ink = dark.value ? '#b5c6e0' : '#64748b',
    grid = dark.value ? '#30415c' : '#e1e7f0'
  const colors = dark.value ? ['#77acff', '#b49aff'] : ['#2863ed', '#8159eb']
  if (props.color) colors[0] = props.color
  plot.setOption(
    {
      color: colors,
      animation: false,
      grid: {
        top: 17,
        right: props.axisLabels ? 32 : 26,
        left: 13,
        bottom: 12,
        containLabel: true,
      },
      tooltip: {
        trigger: 'axis',
        confine: true,
        renderMode: 'richText',
        formatter: (items: { dataIndex: number }[]) => {
          const index = items[0]?.dataIndex
          if (index == null) return ''
          return [
            props.labels[index],
            ...props.series.map((s) => {
              const p = s.values[index]
              return (
                s.name +
                '   ' +
                (p?.v != null
                  ? (p.lt ? '<' : '') + num(p.v) + ' ' + props.unit
                  : p?.text || '—')
              )
            }),
          ].join('\n')
        },
      },
      xAxis: {
        type: 'category',
        data: props.axisLabels ?? props.labels,
        boundaryGap: props.labels.length < 3,
        axisLine: { lineStyle: { color: grid } },
        axisTick: { show: false },
        axisLabel: { color: ink, hideOverlap: true, margin: 13 },
      },
      yAxis: {
        type: 'value',
        min: 0,
        splitNumber: 4,
        max: ({ max }: { max: number }) =>
          max ? +(max * 1.2).toFixed(3) || 1 : 1,
        splitLine: { lineStyle: { color: grid, type: 'dashed' } },
        axisLabel: { color: ink, formatter: (v: number) => num(v) },
      },
      series: props.series.map((s, j) => ({
        type: 'line',
        name: s.name,
        connectNulls: false,
        smooth: false,
        lineStyle: s.reference
          ? { width: 1.6, type: 'dashed' }
          : { width: 2.3 },
        showSymbol: !s.reference,
        areaStyle: { opacity: s.reference ? 0 : 0.07 },
        symbol: 'circle',
        showAllSymbol: true,
        data: s.values.map((p) => ({
          value: p.v,
          symbol: p.lt ? 'diamond' : 'circle',
          symbolSize: p.lt ? 10 : 7,
          itemStyle: {
            color: p.lt ? (dark.value ? '#141f33' : 'white') : colors[j],
            borderWidth: 2,
            borderColor: colors[j],
          },
        })),
      })),
    },
    true,
  )
}
onMounted(() => {
  plot = init(root.value!)
  plot.on('click', (p) => emit('select', p.dataIndex))
  observer = new ResizeObserver(() => plot.resize())
  observer.observe(root.value!)
  draw()
})
watch([props, dark], draw, { deep: true })
onBeforeUnmount(() => {
  observer.disconnect()
  plot.dispose()
})
</script>
<template>
  <div class="chart">
    <div class="legend">
      <span v-for="(s, i) in series" :key="i"
        ><i :style="{ '--c': i ? 'var(--violet)' : color || 'var(--blue)' }"></i
        >{{ s.name }}</span
      >
      <span v-if="series.some((s) => s.values.some((x) => x.lt))"
        >◇ 时延上界</span
      ><span class="push">单位 · {{ unit }}</span>
    </div>
    <div
      ref="root"
      class="eplot"
      role="img"
      :aria-label="series.map((s) => s.name).join('、') + '趋势图'"
    ></div>
  </div>
</template>
