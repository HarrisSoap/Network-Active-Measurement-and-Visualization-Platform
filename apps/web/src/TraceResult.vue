<script setup lang="ts">
import { computed, ref, defineAsyncComponent } from 'vue'
const RouteMap = defineAsyncComponent(() => import('./RouteMap.vue'))
import { hopStats, probeLabel, traceNames, type Experiment } from './model'
import TracePath from './TracePath.vue'
import RttChart from './RttChart.vue'
const props = defineProps<{
  run: Pick<
    Experiment,
    'ip' | 'source' | 'status' | 'hops' | 'traceEnd' | 'raw'
  > & { id?: number }
}>()
const active = computed(() => ['running', 'queued'].includes(props.run.status))
const tab = ref(0)
const rows = computed(() =>
  props.run.hops.map((h) => ({ ...h, stats: hopStats(h) })),
)
const missed = computed(
  () => rows.value.filter((h) => !h.stats.received).length,
)
</script>
<template>
  <section class="panel">
    <div class="ph">
      <h2>路由追踪结果</h2>
      <div class="seg">
        <button
          v-for="(name, i) in [
            '路径拓扑',
            '逐跳时延',
            '探测明细',
            '原始输出',
            '地理地图',
          ]"
          :key="i"
          @click="tab = i"
          :class="{ active: tab === i }"
        >
          {{ name }}
        </button>
      </div>
    </div>
    <div class="metrics">
      <div>
        <span class="caption">目标状态</span
        ><b class="val" :class="run.traceEnd === 'reached' ? 'good' : 'soft'">{{
          active ? '等待结果' : traceNames[run.traceEnd ?? 'incomplete']
        }}</b>
      </div>
      <div>
        <span class="caption">已探测跳数</span
        ><b class="val">{{ rows.length }}</b>
      </div>
      <div>
        <span class="caption">无应答跳数</span><b class="val">{{ missed }}</b>
      </div>
      <div>
        <span class="caption">目标 RTT (ms)</span
        ><b class="val">{{
          run.traceEnd === 'reached' && run.hops.length
            ? hopStats(run.hops.at(-1)!, run.ip).avg
            : '—'
        }}</b>
      </div>
    </div>
    <RouteMap
      v-if="tab === 4"
      :key="run.id ?? 'demo'"
      :hops="run.hops"
      :source="run.source"
      :id="run.id"
      :active="active"
    />
    <pre v-else-if="tab === 3">{{
      run.raw || (active ? '进程结束后显示完整输出' : '未取得工具输出')
    }}</pre>
    <div v-else-if="!rows.length" class="empty">
      {{ active ? '等待系统返回首跳数据…' : '没有完整的逐跳数据' }}
    </div>
    <template v-else-if="tab === 0">
      <TracePath
        :hops="run.hops"
        :source="run.source"
        :ip="run.ip"
        :reached="run.traceEnd === 'reached'"
      />
      <p class="caption padded">
        点击设备查看三次探测。虚线经过未响应跳位，连线只表示探测顺序，无法确认物理直连。
      </p>
    </template>
    <template v-else-if="tab === 1">
      <RttChart
        v-if="rows.length > missed"
        :labels="rows.map((h) => 'TTL ' + h.ttl)"
        :series="[
          {
            name: '平均 RTT',
            values: rows.map((h) => ({
              v: h.stats.upper,
              lt: h.stats.limited,
              text: '未响应',
            })),
          },
        ]"
        unit="ms"
      />
      <div v-else class="empty">所有跳均未响应</div>
      <p class="caption padded">
        每跳从测量源单独计算，两个 RTT
        之差不能代表相邻链路的时延。无响应的跳位断开显示。
      </p>
    </template>
    <template v-else>
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th>TTL</th>
              <th>响应地址</th>
              <th v-for="i in 3" :key="i">第 {{ i }} 次 (ms)</th>
              <th>平均 RTT (ms)</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="h in rows" :key="h.ttl">
              <td>{{ h.ttl }}</td>
              <td>
                {{ h.addresses.join(' / ') || '—'
                }}<span v-if="h.unreachable" class="warn"> · 含不可达标记</span>
              </td>
              <td v-for="(p, j) in h.probes" :key="j">
                {{ probeLabel(p) }} {{ p.note
                }}<span v-if="p.address" class="caption">{{ p.address }}</span>
              </td>
              <td>{{ h.stats.avg }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="caption padded">
        * 表示未应答，不计入平均值。Windows 按行返回地址，Linux
        逐次地址按工具输出展示。
      </p></template
    >
  </section>
</template>
<style scoped>
.seg {
  flex-wrap: wrap;
}
</style>
