<script setup lang="ts">
import { computed, ref } from 'vue'
import { mbps, type IperfData } from './model'
import RttChart from './RttChart.vue'
const props = defineProps<{ data: IperfData; running: boolean; raw: string }>()
const tab = ref(0),
  s = computed(() => props.data.summary),
  samples = computed(() => props.data.intervals)
const role = computed(() =>
  props.data.direction === 'forward' ? '发送' : '接收',
)
const fmt = (n: number | null | undefined) =>
  n == null ? '—' : String(+n.toFixed(3))
const metrics = computed(() => {
  const m = s.value
  return [
    ['接收平均 (Mbit/s)', mbps(m?.receivedBps)],
    ['发送平均 (Mbit/s)', mbps(m?.sentBps)],
    ...(props.data.protocol === 'udp'
      ? [
          ['接收抖动 (ms)', fmt(m?.jitterMs)],
          ['丢包率 (%)', fmt(m?.loss)],
        ]
      : [
          ['接收数据 (MB)', m ? fmt(m.receivedBytes / 1e6) : '—'],
          ['接收时长 (s)', fmt(m?.seconds)],
        ]),
  ]
})
</script>
<template>
  <section class="panel">
    <div class="ph">
      <h2>iPerf3 吞吐量</h2>
      <div class="seg">
        <button
          v-for="(x, i) in ['吞吐量曲线', '分段明细', '原始输出']"
          :key="x"
          :class="{ active: tab === i }"
          @click="tab = i"
        >
          {{ x }}
        </button>
      </div>
    </div>
    <div class="metrics">
      <div v-for="[k, v] in metrics" :key="k">
        <p class="caption">{{ k }}</p>
        <b class="val">{{ v }}</b>
      </div>
    </div>
    <template v-if="!tab">
      <RttChart
        v-if="samples.length"
        :series="[
          {
            name: '本机' + role + '速率',
            values: samples.map((x) => ({ v: x.bps / 1e6 })),
          },
          {
            name: '目标速率',
            reference: true,
            values: samples.map(() => ({ v: data.targetMbps })),
          },
        ]"
        :labels="samples.map((x) => fmt(x.end) + ' s')"
        unit="Mbit/s"
      />
      <div class="empty" v-else>
        {{ running ? '等待首个分段报告…' : '暂无有效分段' }}
      </div>
      <p class="caption padded">
        横轴为分段结束时间，实线为本机{{ role }}速率。{{
          running
            ? '测试结束后显示两端汇总。'
            : s
              ? '本次为限速测试，平均吞吐量以接收端汇总为准。'
              : '未获得完整汇总，已保留采集到的分段。'
        }}
      </p>
    </template>
    <div class="scroll" v-else-if="tab === 1">
      <table>
        <thead>
          <tr>
            <th>时间段 (s)</th>
            <th>本机{{ role }} (Mbit/s)</th>
            <th>数据量 (字节)</th>
            <template v-if="data.protocol === 'udp'"
              ><th>抖动 (ms)</th>
              <th>丢包 / 总包</th>
              <th>丢包率 (%)</th></template
            >
          </tr>
        </thead>
        <tbody>
          <tr v-for="(x, i) in samples" :key="i">
            <td>{{ fmt(x.start) }} – {{ fmt(x.end) }}</td>
            <td>{{ mbps(x.bps) }}</td>
            <td>{{ x.bytes.toLocaleString() }}</td>
            <template v-if="data.protocol === 'udp'"
              ><td>{{ fmt(x.jitterMs) }}</td>
              <td>{{ x.lost ?? '—' }} / {{ x.packets ?? '—' }}</td>
              <td>{{ fmt(x.loss) }}</td></template
            >
          </tr>
        </tbody>
      </table>
      <p class="padded caption">
        {{
          !samples.length
            ? '暂无分段。'
            : data.protocol === 'udp' && data.direction === 'forward'
              ? '正向分段由发送端报告，抖动和丢包请查看接收端汇总。'
              : '— 表示该项未报告。'
        }}
      </p>
    </div>
    <pre v-else>{{
      raw || (running ? '测量结束后可查看原始输出。' : '暂无输出')
    }}</pre>
    <div class="spread actions foot caption" v-if="s">
      <span>{{ s.version }} · {{ data.protocol.toUpperCase() }} · 单流</span
      ><span v-if="data.protocol === 'udp'"
        >接收 {{ fmt(s.receivedBytes / 1e6) }} MB · {{ fmt(s.seconds) }} 秒 ·
        丢包 / 总包 {{ s.lost ?? '—' }} / {{ s.packets ?? '—' }}</span
      ><span v-else>接收 {{ s.receivedBytes.toLocaleString() }} 字节</span>
    </div>
  </section>
</template>
<style scoped>
.foot {
  padding: 16px 22px;
  border-top: 1px solid var(--line);
}
.metrics > div:first-child .val {
  color: var(--blue);
}
</style>
