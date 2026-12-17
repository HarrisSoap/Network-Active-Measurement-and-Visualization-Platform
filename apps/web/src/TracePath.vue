<script setup lang="ts">
import { computed, ref, watch, useId, onMounted, onBeforeUnmount } from 'vue'
import { ChevronLeft, ChevronRight, Monitor, Route } from '@lucide/vue'
import { hopStats, probeLabel, type Hop } from './model'
const props = defineProps<{
  hops: Hop[]
  source: string | null
  ip: string
  reached: boolean
  compact?: boolean
}>()
const id = 'path' + useId().replace(/[^a-z0-9]/gi, '')
const selected = ref(0)
const current = computed(() => props.hops.find((h) => h.ttl === selected.value))
const rail = ref<HTMLElement>()
const nodes = computed(() => [
  {
    ttl: 0,
    addresses: [props.source || '本机'],
    probes: [],
    unreachable: false,
  },
  ...props.hops,
])
const spacing = computed(() => (props.compact ? 92 : 148))
const width = computed(() => spacing.value * nodes.value.length)
function pos(i: number) {
  return {
    x: spacing.value * (i + 0.5),
    y: props.compact ? 90 + (i % 2 ? -18 : 18) : 117 + (i % 2 ? -26 : 26),
  }
}
function path(i: number) {
  const a = pos(i - 1),
    b = pos(i)
  return `M${a.x} ${a.y} L${b.x} ${b.y}`
}
function select(i: number, animate = true) {
  selected.value = i
  const el = rail.value
  if (!el) return
  const x = (el.scrollWidth * (i + 0.5)) / nodes.value.length
  el.scrollTo({
    left: Math.max(0, x - el.clientWidth / 2),
    behavior: animate ? 'smooth' : 'instant',
  })
}
let observer: ResizeObserver
onMounted(() => {
  select(props.hops.length, false)
  observer = new ResizeObserver(() => select(selected.value, false))
  observer.observe(rail.value!)
})
onBeforeUnmount(() => observer.disconnect())
watch(
  () => props.hops.length,
  (n, old) => {
    if (!old || selected.value === old) select(n)
  },
  { immediate: true, flush: 'post' },
)
function isEnd(i: number) {
  return (
    props.reached &&
    i === props.hops.length &&
    nodes.value[i].addresses.includes(props.ip)
  )
}
function title(i: number) {
  return !i ? '测量源' : isEnd(i) ? '目标 · ' + i + ' 跳' : '第 ' + i + ' 跳'
}
function label(h: Hop) {
  return h.addresses.length
    ? h.addresses[0] +
        (h.addresses.length > 1 ? ' +' + (h.addresses.length - 1) : '')
    : '未响应'
}
</script>
<template>
  <div class="path" :class="{ compact }">
    <div class="rail" ref="rail">
      <svg
        role="group"
        aria-label="逐跳拓扑，选择节点查看探测结果"
        :viewBox="'0 0 ' + width + ' ' + (compact ? 176 : 236)"
        :style="{
          minWidth: width + 'px',
          width: '100%',
          height: compact ? '176px' : '236px',
        }"
      >
        <defs>
          <linearGradient :id="id + 'top'" x2=".85" y2="1">
            <stop stop-color="#e4f6ff" />
            <stop offset="1" stop-color="#86beff" />
          </linearGradient>
          <linearGradient :id="id + 'display'" x2=".9" y2="1">
            <stop stop-color="#71c6ff" />
            <stop offset="1" stop-color="#2857e7" />
          </linearGradient>
        </defs>
        <g v-for="(h, i) in hops" :key="'edge' + i">
          <path
            :d="path(i + 1)"
            stroke="#458bff"
            stroke-opacity=".12"
            stroke-width="8"
          />
          <path
            :d="path(i + 1)"
            :stroke="
              !h.addresses.length || !nodes[i].addresses.length
                ? '#93a4c0'
                : '#598cfa'
            "
            :stroke-dasharray="
              !h.addresses.length || !nodes[i].addresses.length
                ? '6 5'
                : undefined
            "
            stroke-width="2.4"
          />
          <g
            :transform="
              'translate(' +
              spacing * (i + 1) +
              ' ' +
              (compact ? 90 : 117) +
              ') rotate(' +
              (i % 2 ? 20 : -20) +
              ')'
            "
          >
            <path
              d="M-4 -4 L3 0L-4 4"
              stroke="#598cfa"
              stroke-width="2.5"
              fill="none"
            />
          </g>
        </g>
        <g
          v-for="(h, i) in nodes"
          :key="'node' + i"
          :transform="'translate(' + pos(i).x + ' ' + pos(i).y + ')'"
          role="button"
          tabindex="0"
          :aria-pressed="selected === i"
          :aria-label="title(i) + ' ' + label(h)"
          @click="select(i)"
          @keydown.enter.prevent="select(i)"
          @keydown.space.prevent="select(i)"
          class="node"
        >
          <title>
            {{ title(i) }} · {{ h.addresses.join(' / ') || '未响应' }}
          </title>
          <rect x="-43" y="-60" width="86" height="115" fill="transparent" />
          <ellipse
            v-if="i === selected"
            rx="40"
            ry="23"
            fill="#3973ed12"
            stroke="var(--blue)"
            stroke-width="1.6"
          />
          <ellipse rx="30" ry="16" cy="5" fill="#4978d9" opacity=".14" />
          <g class="symbol">
            <g v-if="!i">
              <path d="M-27 0L0 -14L27 0L0 14Z" fill="#b3d5ff" />
              <path d="M-12 0L0 -6L12 0L0 6Z" fill="#6088cf" />
              <path d="M-4 -15v15l7 4v-18" fill="#608ee1" />
              <path d="M-23 -48l5 -3 45 22v30l-5 3Z" fill="#83b6ff" />
              <path
                d="M-23 -48l45 22V4l-45 -22Z"
                :fill="'url(#' + id + 'display)'"
                stroke="#2b57ad"
                stroke-linejoin="round"
                stroke-width="3"
              />
              <path
                d="M-16 -29l8 4 4-8 7 20 4-6 9 4"
                fill="none"
                stroke="white"
                stroke-width="2"
                stroke-linejoin="round"
              />
            </g>
            <g v-else-if="!h.addresses.length">
              <ellipse
                rx="24"
                ry="14"
                fill="var(--paper)"
                stroke="#96a4b9"
                stroke-dasharray="5 3"
                stroke-width="2"
              />
              <text y="7" font-size="19" fill="var(--mute)">✱</text>
            </g>
            <g v-else-if="isEnd(i)">
              <g
                v-for="y in [-11, -25, -39]"
                :key="y"
                :transform="'translate(0 ' + y + ')'"
              >
                <path d="M-24 0 L0 12 V24L-24 12Z" fill="#7763ed" />
                <path d="M24 0L0 12V24L24 12Z" fill="#513eb9" />
                <path d="M-24 0L0 -12L24 0L0 12Z" fill="#a399ff" />
                <path
                  d="M-19 8l9 4.5"
                  stroke="#d5eaff"
                  stroke-linecap="round"
                  stroke-width="2"
                />
                <circle cx="7" cy="15" r="1.6" fill="#6bffdf" />
                <circle cx="12" cy="12.5" r="1.5" fill="white" />
              </g>
            </g>
            <g v-else>
              <g
                v-for="y in [-7, -16]"
                :key="y"
                :transform="'translate(0 ' + y + ')'"
              >
                <path
                  d="M-25 0L0 13V21L-25 8Z"
                  :fill="y === -7 ? '#3178e8' : '#83b9ff'"
                />
                <path
                  d="M25 0L0 13V21L25 8Z"
                  :fill="y === -7 ? '#2652ba' : '#4b7fe1'"
                />
                <path
                  d="M-25 0L0 -13L25 0L0 13Z"
                  :fill="'url(#' + id + 'top)'"
                />
              </g>
              <path
                d="M-12 -16h24l-5 -3m5 3-5 3M0 -23v14l-5 -3m5 3 5 -3"
                fill="none"
                stroke="#2569d7"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
              <path
                d="M-18 0l9 4.5"
                stroke="#cbf5ff"
                stroke-width="2"
                stroke-linecap="round"
              />
              <circle cx="6" cy="7" r="1.7" fill="#99ffea" />
            </g>
          </g>
          <text
            y="41"
            font-size="13"
            font-weight="600"
            :fill="selected === i ? 'var(--blue)' : 'var(--ink)'"
          >
            {{ title(i) }}
          </text>
          <text v-if="!compact" y="61" font-size="12" fill="var(--sub)">
            {{ label(h) }}
          </text>
        </g>
      </svg>
    </div>
    <div class="hopinfo" v-if="!compact">
      <button
        class="round"
        title="上一节点"
        @click="select(selected - 1)"
        :disabled="selected === 0"
      >
        <ChevronLeft />
      </button>
      <div class="fill">
        <div class="row">
          <span class="iconbox"
            ><Route v-if="current" /><Monitor v-else
          /></span>
          <div class="break">
            <b>{{ title(selected) }}</b
            >　{{
              current
                ? current.addresses.join(' / ') || '未收到响应'
                : source || '本机'
            }}
            <div class="caption">
              {{
                current
                  ? current.addresses.length > 1
                    ? '同一跳观测到多个地址'
                    : '测量源到该跳的往返时间'
                  : '本机发起 ICMP 探测'
              }}
            </div>
          </div>
        </div>
      </div>
      <template v-if="current"
        ><div class="probe" v-for="(p, i) in current.probes" :key="i">
          <span>第 {{ i + 1 }} 次</span
          ><b>{{ probeLabel(p) }}{{ p.ms === null ? '' : ' ms' }}</b
          ><small v-if="p.address">{{ p.address }}</small>
        </div>
        <div class="probe">
          <span>平均 RTT</span
          ><b class="accent"
            >{{ hopStats(current).avg
            }}{{ hopStats(current).received ? ' ms' : '' }}</b
          >
        </div></template
      >
      <button
        class="round"
        title="下一节点"
        @click="select(selected + 1)"
        :disabled="selected === hops.length"
      >
        <ChevronRight />
      </button>
    </div>
    <div v-else class="caption mini" aria-live="polite">
      {{ title(selected) }} ·
      {{
        current ? current.addresses.join(' / ') || '未响应' : source || '本机'
      }}
      <span v-if="current && hopStats(current).received">
        · {{ hopStats(current).avg }} ms</span
      >
    </div>
  </div>
</template>
<style scoped>
.path {
  min-width: 0;
  margin: 0 22px 18px;
}
.rail {
  overflow: auto;
  scrollbar-width: thin;
  border-radius: 12px;
  background-color: var(--head);
  background-image:
    linear-gradient(28deg, transparent 49%, #7599f01c 50%, transparent 51%),
    linear-gradient(-28deg, transparent 49%, #7599f01c 50%, transparent 51%);
  background-size: 56px 30px;
}
.node {
  outline: none;
  cursor: pointer;
  text-anchor: middle;
}
.node:focus-visible {
  outline: none;
}
.node:focus-visible ellipse {
  stroke: var(--blue);
  stroke-width: 2;
}
.symbol {
  transition: transform 0.16s;
}
.node:hover .symbol {
  transform: translateY(-4px);
}
.hopinfo {
  display: flex;
  gap: 18px;
  align-items: center;
  padding: 20px 0 0;
  flex-wrap: wrap;
}
.hopinfo .fill {
  min-width: 190px;
}
.probe {
  display: grid;
  gap: 4px;
  min-width: 88px;
}
.probe span,
.probe small {
  color: var(--mute);
  font-size: 12px;
}
.round:disabled {
  opacity: 0.3;
}
.mini {
  padding-top: 10px;
  justify-content: center;
  flex-wrap: wrap;
}
@media (max-width: 780px) {
  .path {
    margin-inline: 14px;
  }
  .hopinfo {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 8px;
  }
  .hopinfo .fill {
    grid-column: 2/4;
    min-width: 0;
  }
  .hopinfo .round:last-child {
    grid-column: 4;
    grid-row: 1;
    justify-self: end;
  }
  .probe {
    min-width: 0;
    overflow-wrap: anywhere;
    font-size: 12px;
  }
  .hopinfo .iconbox {
    display: none;
  }
}
</style>
