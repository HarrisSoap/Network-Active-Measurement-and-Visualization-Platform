<script setup lang="ts">
import { ref, computed, onBeforeUnmount, watch } from 'vue'
import { Globe, Plus, Minus, LocateFixed, Pause, Play } from '@lucide/vue'
import { hopStats, probeLabel, request, type Hop } from './model'
import {
  isPublic,
  type Ownership,
} from '../../../packages/contracts/diagnostics'
import land from './land.path?raw'

const props = defineProps<{
  hops: Hop[]
  id?: number
  active: boolean
  source: string | null
}>()
const demo = props.id === undefined
const places: Record<string, Ownership> = {}
if (demo) {
  const sample: [string, string, number, number][] = [
    ['192.0.2.1', '杭州', 120.16, 30.27],
    ['192.0.2.5', '南京', 118.8, 32.06],
    ['198.51.100.7', '北京', 116.4, 39.9],
    ['198.51.100.9', '天津', 117.2, 39.1],
    ['203.0.113.1', '武汉', 114.3, 30.59],
    ['203.0.113.8', '广州', 113.26, 23.13],
  ]
  sample.forEach(
    ([ip, region, x, y], i) =>
      (places[ip] = {
        region,
        coords: [x, y],
        asn: 'AS' + (64512 + i),
        isp: '模拟运营商',
        org: '教学网络',
      }),
  )
}
const info = ref(places),
  errors = ref<Record<string, string>>({}),
  busy = ref(false)
const ips = computed(() => [
  ...new Set(
    props.hops
      .flatMap((h) => h.addresses)
      .filter((ip) => ip !== props.source && isPublic(ip)),
  ),
])
const remaining = computed(() => ips.value.filter((ip) => !info.value[ip]))
let disposed = false
onBeforeUnmount(() => {
  disposed = true
})
async function load() {
  if (demo || busy.value || props.active) return
  busy.value = true
  const queue = remaining.value.slice()
  async function worker() {
    while (!disposed && queue.length) {
      const ip = queue.shift()!
      delete errors.value[ip]
      try {
        info.value[ip] = await request<Ownership>(
          '/experiments/' + props.id + '/geo',
          'POST',
          { ip },
        )
      } catch (e) {
        errors.value[ip] = (e as Error).message
      }
    }
  }
  await Promise.all([worker(), worker(), worker()])
  busy.value = false
  if (!disposed) fit()
}
const selection = ref(''),
  mode = ref('world'),
  playing = ref(!matchMedia('(prefers-reduced-motion: reduce)').matches)
const nodes = computed(() =>
  props.hops.flatMap((h) =>
    (h.addresses.length ? h.addresses : ['']).map((ip, j) => {
      const owner = info.value[ip]
      const stats = hopStats(h, ip)
      const ms = stats.upper
      const color =
        ms == null
          ? '#94a3b8'
          : ms < 30
            ? '#11b698'
            : ms < 100
              ? '#e99326'
              : '#ed5866'
      const state = !ip
        ? '未响应'
        : !demo && ip === props.source
          ? '本机地址'
          : !demo && !isPublic(ip)
            ? '非公网地址'
            : errors.value[ip]
              ? '查询失败'
              : !owner
                ? '待查询'
                : !owner.coords
                  ? '无坐标'
                  : owner.region
      const point = owner?.coords
        ? { x: (owner.coords[0] + 180) * 100, y: (90 - owner.coords[1]) * 100 }
        : undefined
      return {
        h,
        ip,
        owner,
        state,
        point,
        color,
        stats,
        key: h.ttl + '-' + j,
        first: j === 0,
      }
    }),
  ),
)
type NodeInfo = (typeof nodes.value)[number]
const located = computed(() => nodes.value.filter((n) => n.point))
const current = computed(
  () =>
    nodes.value.find((n) => n.key === selection.value) ??
    located.value[0] ??
    nodes.value[0],
)
const box = ref({ x: 18000, y: 9000, w: 36000 })
const scale = computed(() => box.value.w / 960)
const view = computed(() =>
  [
    box.value.x - box.value.w / 2,
    box.value.y - box.value.w / 4,
    box.value.w,
    box.value.w / 2,
  ].join(' '),
)
function setView(x: number, y: number, width: number) {
  const w = Math.max(50, Math.min(width, 36000))
  box.value = {
    x: Math.max(w / 2, Math.min(36000 - w / 2, x)),
    y: Math.max(w / 4, Math.min(18000 - w / 4, y)),
    w,
  }
}
function fit() {
  mode.value = 'fit'
  const pts = located.value.map((n) => n.point!)
  if (!pts.length) return world()
  const xs = pts.map((p) => p.x),
    ys = pts.map((p) => p.y)
  const a = Math.min(...xs),
    b = Math.max(...xs),
    c = Math.min(...ys),
    d = Math.max(...ys)
  setView(
    (a + b) / 2,
    (c + d) / 2,
    Math.max(650, (b - a) * 1.35, (d - c) * 2.8),
  )
}
function world() {
  mode.value = 'world'
  setView(18000, 9000, 36000)
}
function china() {
  mode.value = 'china'
  setView(28500, 5550, 8400)
}
function zoom(f: number) {
  mode.value = ''
  setView(box.value.x, box.value.y, box.value.w * f)
}
if (demo) fit()
function select(n: NodeInfo, center = false) {
  selection.value = n.key
  if (center && n.point) {
    mode.value = ''
    setView(n.point.x, n.point.y, Math.min(box.value.w, 1800))
  }
}
const markers = computed(() => {
  const points = new Map<string, NodeInfo[]>()
  for (const n of located.value) {
    const p = n.point!,
      k = p.x + ',' + p.y
    if (!points.has(k)) points.set(k, [])
    points.get(k)!.push(n)
  }
  return [...points.values()]
    .map((group) => ({
      group,
      chosen: group.find((n) => n.key === current.value?.key) ?? group[0],
    }))
    .sort(
      (a, b) =>
        Number(a.chosen === current.value) - Number(b.chosen === current.value),
    )
})
function cycle(group: NodeInfo[]) {
  if (dragged) return
  const index = group.findIndex((n) => n.key === current.value?.key)
  select(group[(index + 1) % group.length])
}
const edges = computed(() => {
  const line = located.value.filter((n) => n.first)
  return line.slice(1).map((n, i) => {
    const prev = line[i],
      a = prev.point!,
      b = n.point!
    const gap =
      n.h.ttl !== prev.h.ttl + 1 ||
      n.h.addresses.length > 1 ||
      prev.h.addresses.length > 1
    let end = b.x
    if (end - a.x > 18000) end -= 36000
    if (end - a.x < -18000) end += 36000
    const mid = (a.x + end) / 2,
      high = (a.y + b.y) / 2 - Math.min(1600, Math.abs(a.x - end) * 0.19)
    return {
      d: ['M', a.x, a.y, 'Q', mid, high, end, b.y].join(' '),
      shift: end === b.x ? 0 : end < b.x ? 36000 : -36000,
      gap,
      color: gap ? '#96a9bc' : n.color,
    }
  })
})
const svg = ref<SVGSVGElement>()
let drag: { x: number; y: number; cx: number; cy: number } | undefined,
  dragged = false
function begin(e: PointerEvent) {
  if (e.button !== 0) return
  dragged = false
  drag = { x: e.clientX, y: e.clientY, cx: box.value.x, cy: box.value.y }
}
function pan(e: PointerEvent) {
  if (!drag || !svg.value) return
  const dx = e.clientX - drag.x,
    dy = e.clientY - drag.y
  if (Math.abs(dx) + Math.abs(dy) < 4 && !dragged) return
  dragged = true
  svg.value.setPointerCapture(e.pointerId)
  const f = box.value.w / svg.value.getBoundingClientRect().width
  mode.value = ''
  setView(drag.cx - dx * f, drag.cy - dy * f, box.value.w)
}
watch(
  () => props.hops.length,
  () => {
    selection.value = ''
  },
)
</script>
<template>
  <div class="route-map">
    <div class="spread tools">
      <div class="seg">
        <button :class="{ active: mode === 'world' }" @click="world">
          世界
        </button>
        <button :class="{ active: mode === 'china' }" @click="china">
          中国区域
        </button>
        <button
          :disabled="!located.length"
          :class="{ active: mode === 'fit' }"
          @click="fit"
        >
          适应路径
        </button>
      </div>
      <span class="caption"
        >{{ located.length }} 个地址已定位 ·
        {{ hops.filter((h) => !h.addresses.length).length }} 跳未响应</span
      >
      <button
        v-if="!demo && remaining.length"
        class="btn primary small"
        :disabled="busy || active"
        @click="load"
      >
        <Globe />{{
          busy
            ? '查询中…'
            : Object.keys(errors).length
              ? '重试失败节点'
              : '查询公网节点'
        }}（{{ remaining.length }}）
      </button>
    </div>
    <p class="hint" v-if="demo">
      离线教学演示，位置、运营商和 ASN 均为模拟数据。
    </p>
    <p class="hint" v-else-if="active">追踪结束后可查询已响应的公网节点。</p>
    <p class="hint" v-else-if="!ips.length">
      本次路径没有可定位的公网地址。回环、私网和未响应节点仅在列表显示。
      <RouterLink class="textbtn" to="/trace-demo">查看六跳演示</RouterLink>
    </p>
    <p class="caption" v-else>
      点击查询后，仅将本次已响应的公网 IP 发送至
      ipwho.is。私网与测量源不参与查询。结果在服务内缓存 24 小时。
    </p>
    <div class="layout">
      <div class="mapbox">
        <svg
          ref="svg"
          :viewBox="view"
          aria-label="路由地理位置示意图"
          @pointerdown="begin"
          @pointermove="pan"
          @pointerup="drag = undefined"
          @pointercancel="drag = undefined"
          @pointerleave="drag = undefined"
          @wheel.ctrl.prevent="zoom($event.deltaY > 0 ? 1.25 : 0.8)"
        >
          <path
            :d="land"
            fill="#254d70"
            fill-rule="evenodd"
            stroke="#467394"
            stroke-width=".65"
            vector-effect="non-scaling-stroke"
          />
          <g stroke="#88b8dc" opacity=".15">
            <path
              v-for="n in 35"
              :key="'x' + n"
              :d="'M' + n * 1000 + ' 0v18000'"
              vector-effect="non-scaling-stroke"
            />
            <path
              v-for="n in 17"
              :key="'y' + n"
              :d="'M0 ' + n * 1000 + 'h36000'"
              vector-effect="non-scaling-stroke"
            />
          </g>
          <g v-for="(e, i) in edges" :key="i" fill="none">
            <g
              v-for="offset in e.shift ? [0, e.shift] : [0]"
              :key="offset"
              :transform="'translate(' + offset + ' 0)'"
            >
              <path
                :d="e.d"
                :stroke="e.color"
                :stroke-dasharray="e.gap ? '5 5' : undefined"
                stroke-width="2.6"
                vector-effect="non-scaling-stroke"
              />
              <path
                v-if="playing && !e.gap"
                :d="e.d"
                stroke="#fff"
                stroke-width="2"
                stroke-dasharray="6 25"
                class="flow"
                vector-effect="non-scaling-stroke"
              />
            </g>
          </g>
          <g
            v-for="{ group, chosen: n } in markers"
            :key="group[0].key"
            :transform="
              'translate(' +
              n.point!.x +
              ' ' +
              n.point!.y +
              ') scale(' +
              scale +
              ')'
            "
            role="button"
            tabindex="0"
            :aria-label="'地图节点 ' + group.map((x) => x.h.ttl).join('、')"
            @click="cycle(group)"
            @keydown.enter.prevent="select(n)"
            class="pin"
          >
            <title>
              {{
                group
                  .map((x) => '第 ' + x.h.ttl + ' 跳 ' + x.ip + ' ' + x.state)
                  .join('\n')
              }}
            </title>
            <circle
              v-if="current === n"
              r="22"
              :fill="n.color"
              fill-opacity=".32"
              stroke="white"
            />
            <circle r="14" :fill="n.color" stroke="#fff" stroke-width="2" />
            <text
              y="5"
              text-anchor="middle"
              font-size="15"
              font-weight="700"
              fill="#061a32"
            >
              {{ n.h.ttl }}
            </text>
            <text
              v-if="group.length > 1"
              x="17"
              y="-12"
              font-size="14"
              fill="white"
            >
              ×{{ group.length }}
            </text>
          </g>
        </svg>
        <div class="zoom">
          <button aria-label="放大地图" @click="zoom(0.55)"><Plus /></button
          ><button aria-label="缩小地图" @click="zoom(1.8)"><Minus /></button>
          <button
            aria-label="定位所选节点"
            :disabled="!current?.point"
            @click="select(current, true)"
          >
            <LocateFixed />
          </button>
          <button
            :aria-label="playing ? '暂停动画' : '播放动画'"
            @click="playing = !playing"
          >
            <Pause v-if="playing" /><Play v-else />
          </button>
        </div>
        <div class="key">
          <span>● &lt;30 ms</span><span>● 30 至 &lt;100 ms</span
          ><span>● ≥100 ms</span><span>┄ 缺跳或多地址</span>
        </div>
      </div>
      <div class="side">
        <div v-if="current" class="detail break">
          <strong
            >第 {{ current.h.ttl }} 跳　{{ current.ip || '未响应' }}</strong
          >
          <div>
            {{ current.state }}
            <span v-if="current.owner?.coords"> · 估计位置</span>
          </div>
          <div v-if="current.owner">
            {{ current.owner.isp }} · {{ current.owner.asn }}
          </div>
          <div v-if="errors[current.ip]" class="warn">
            {{ errors[current.ip] }}
          </div>
          <div>
            平均 RTT　{{ current.stats.avg
            }}{{ current.stats.received ? ' ms' : '' }}
          </div>
          <div class="caption">
            三次探测 (ms)　{{
              current.h.probes
                .map((p) =>
                  p.address && p.address !== current.ip
                    ? '其他地址'
                    : probeLabel(p),
                )
                .join(' / ')
            }}
          </div>
        </div>
        <div class="list">
          <button
            v-for="n in nodes"
            :key="n.key"
            :class="{ selected: current === n }"
            @click="select(n, true)"
          >
            <b>{{ n.h.ttl }}</b><span
              >{{ n.ip || '未响应'
              }}<small>{{ n.ip ? n.state : '无探测回复' }}</small></span
            ><span>{{ n.stats.avg }}{{ n.stats.received ? ' ms' : '' }}</span>
          </button>
        </div>
      </div>
    </div>
    <p class="caption">
      可拖动地图，点击节点查看详情，重合节点可重复点击切换。颜色表示从测量源到该跳的平均
      RTT。多地址跳仅用首个地址示意连线，虚线不表示直连。IP
      估计位置无法还原物理线路。底图为 Natural Earth 陆地轮廓。
    </p>
  </div>
</template>
<style scoped>
.route-map {
  display: grid;
  gap: 12px;
  padding: 0 22px 18px;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
}
.tools {
  flex-wrap: wrap;
}
.layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 310px;
  gap: 14px;
}
.mapbox {
  background: #0a2039;
  position: relative;
  border-radius: 12px;
  overflow: hidden;
  align-self: start;
}
.mapbox > svg {
  width: 100%;
  aspect-ratio: 2/1;
  display: block;
  touch-action: none;
  user-select: none;
  cursor: grab;
}
.mapbox > svg:active {
  cursor: grabbing;
}
.pin {
  cursor: pointer;
}
.pin:focus-visible {
  outline: 2px solid white;
}
.flow {
  animation: move 1.8s linear infinite;
}
@keyframes move {
  to {
    stroke-dashoffset: -62;
  }
}
.zoom {
  position: absolute;
  right: 10px;
  top: 10px;
  display: grid;
  gap: 4px;
}
.zoom button {
  width: 30px;
  height: 30px;
  border-radius: 6px;
  background: #193959;
  color: white;
  border: 1px solid #537592;
}
.zoom button:disabled {
  opacity: 0.5;
}
.key {
  display: flex;
  flex-wrap: wrap;
  gap: 5px 15px;
  color: #c3d5ee;
  padding: 10px 14px;
  font-size: 12px;
}
.key span:nth-child(1) {
  color: #31d7ad;
}
.key span:nth-child(2) {
  color: #ffb95c;
}
.key span:nth-child(3) {
  color: #ff919b;
}
.side {
  display: flex;
  flex-direction: column;
  min-width: 0;
  max-height: 440px;
  border: 1px solid var(--line);
  border-radius: 12px;
  overflow: hidden;
}
.detail {
  background: var(--head);
  padding: 14px;
  display: grid;
  gap: 5px;
  font-size: 13px;
}
.list {
  overflow: auto;
  flex: 1;
  min-height: 145px;
}
.list button {
  width: 100%;
  text-align: left;
  justify-content: flex-start;
  padding: 9px 13px;
  border-top: 1px solid var(--line);
  gap: 10px;
  font-size: 13px;
}
.list b {
  width: 24px;
  color: var(--mute);
}
.list span:first-of-type {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.list small {
  display: block;
  color: var(--sub);
}
.list button:hover,
.list .selected {
  background: var(--on);
  color: var(--blue);
}
@media (max-width: 960px) {
  .layout {
    grid-template-columns: minmax(0, 1fr);
  }
  .route-map {
    padding-inline: 13px;
  }
  .side {
    max-height: 350px;
  }
  .zoom {
    right: 4px;
    top: 4px;
  }
  .zoom button {
    width: 26px;
    height: 26px;
  }
}
</style>
