<script setup lang="ts">
import { ArrowLeft, Route } from '@lucide/vue'
import TraceResult from './TraceResult.vue'
import type { Hop } from './model'
const make = (ttl: number, ips: string[], values: (number | null)[]): Hop => ({
  ttl,
  addresses: ips,
  unreachable: false,
  probes: values.map((ms, i) => ({
    ms,
    lt: ttl === 1,
    address: ms === null ? null : ips[i % ips.length],
  })),
})
const hops = [
  make(1, ['192.0.2.1'], [1, 1, 1]),
  make(2, ['192.0.2.5'], [2.6, 2.4, 3.1]),
  make(3, [], [null, null, null]),
  make(4, ['198.51.100.7', '198.51.100.9'], [7.3, 8.1, 7.6]),
  make(5, ['203.0.113.1'], [10.2, null, 11.2]),
  make(6, ['203.0.113.8'], [12.2, 12.8, 13.1]),
]
const raw =
  '离线教学样例 · ICMP\n' +
  hops
    .map(
      (h) =>
        h.ttl +
        '   ' +
        h.probes
          .map((p) =>
            p.ms === null
              ? '*'
              : p.address + ' ' + (p.lt ? '<' : '') + p.ms + ' ms',
          )
          .join('   '),
    )
    .join('\n')
</script>
<template>
  <div class="heading">
    <div class="row">
      <RouterLink class="round" to="/" aria-label="返回概览"
        ><ArrowLeft
      /></RouterLink>
      <h1>六跳路径演示</h1>
    </div>
    <RouterLink class="btn primary" to="/new?tool=traceroute"
      ><Route />新建真实追踪</RouterLink
    >
  </div>
  <div class="stack">
    <div class="panel padded">
      <strong class="accent">离线样例</strong
      >　使用示例地址，不发包、不保存到实验记录。第 3 跳未响应，第 4
      跳有两个响应地址，第 6 跳到达目标。
    </div>
    <TraceResult
      :run="{
        source: '192.0.2.24',
        ip: '203.0.113.8',
        hops,
        traceEnd: 'reached',
        status: 'succeeded',
        raw,
      }"
    />
  </div>
</template>
