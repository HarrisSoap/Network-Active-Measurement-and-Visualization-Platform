<script setup lang="ts">
import { computed } from 'vue'
import RttChart from './RttChart.vue'
import { pathDiff, hopStats, type Experiment } from './model'
const props = defineProps<{ pair: Experiment[] }>()
const diffRows = computed(() =>
  pathDiff(props.pair[0].hops, props.pair[1].hops),
)
</script>
<template>
  <div class="hint panel" v-if="pair[0].ip !== pair[1].ip">
    两个目标不同，不计算路径差异。可从上方详情分别查看。
  </div>
  <template v-else>
    <section class="panel">
      <div class="ph">
        <h2>路径变化</h2>
        <span class="soft sm"
          >地址集合不同
          {{ diffRows.filter((d) => d.state === '观测不同').length }} 跳 · 未知
          {{ diffRows.filter((d) => d.state === '未知').length }} 跳</span
        >
      </div>
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th>TTL</th>
              <th>A · 响应地址</th>
              <th>B · 响应地址</th>
              <th>地址集合</th>
              <th>A · 平均 RTT (ms)</th>
              <th>B · 平均 RTT (ms)</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="d in diffRows" :key="d.ttl">
              <td>{{ d.ttl }}</td>
              <td>{{ d.x ? d.x.addresses.join(' / ') || '*' : '—' }}</td>
              <td>{{ d.y ? d.y.addresses.join(' / ') || '*' : '—' }}</td>
              <td
                :class="
                  d.state === '观测不同'
                    ? 'warn'
                    : d.state === '相同'
                      ? 'good'
                      : 'muted'
                "
              >
                {{ d.state }}
              </td>
              <td>{{ d.x ? hopStats(d.x).avg : '—' }}</td>
              <td>{{ d.y ? hopStats(d.y).avg : '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="caption padded">
        按 TTL
        对齐。星号表示未收到响应，横线表示该跳未采集。多路径或出口变化可能影响结果，地址不同不代表发生故障。
      </p>
    </section>
    <section class="panel">
      <div class="ph"><h2>逐跳 RTT 对比</h2></div>
      <RttChart
        v-if="diffRows.length"
        :labels="diffRows.map((d) => 'TTL ' + d.ttl)"
        :series="
          pair.map((r, i) => ({
            name: i ? 'B · 对照' : 'A · 基准',
            values: r.hops.map((h) => ({
              v: hopStats(h).upper,
              lt: hopStats(h).limited,
              text: '未响应',
            })),
          }))
        "
        unit="ms"
      />
    </section>
  </template>
</template>
