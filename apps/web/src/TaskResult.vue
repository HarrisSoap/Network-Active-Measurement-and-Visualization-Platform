<script setup lang="ts">
import { computed, ref } from 'vue'
import { ElProgress } from 'element-plus'
import { ArrowLeft, ArrowRight, Monitor, Server } from '@lucide/vue'
import {
  active,
  directionName,
  stats,
  outcomes,
  stamp,
  type Experiment,
} from './model'
import IperfResult from './IperfResult.vue'
import TraceResult from './TraceResult.vue'
import RttChart from './RttChart.vue'
const props = defineProps<{ r: Experiment }>()
const s = computed(() => stats(props.r.samples)),
  tab = ref(0)
</script>
<template>
  <div class="stack">
    <section class="panel padded stack">
      <div class="spread actions">
        <div class="actions">
          <span class="iconbox"><Monitor /></span>{{ r.source || '本机' }}
          <span class="soft">{{ r.adapter }}</span><ArrowLeft
            v-if="r.iperf?.direction === 'reverse'"
          /><ArrowRight v-else /><span class="iconbox"><Server /></span
          >{{ r.targetName }} · {{ r.ip
          }}{{ r.iperf ? ':' + r.iperf.port : '' }}
        </div>
        <span class="soft sm"
          >#{{ r.id }}　{{ new Date(r.created).toLocaleString() }}</span
        >
      </div>
      <div class="spread actions" v-if="r.tool === 'traceroute'">
        <span class="soft sm"
          >Traceroute · 最多 {{ r.maxHops }} 跳 · 每跳 3 次 · 单次等待
          {{ r.timeoutMs / 1000 }} 秒</span
        ><span v-if="r.status === 'running'" class="accent"
          >已采集 {{ r.hops.length }} 跳</span
        >
      </div>
      <div class="spread actions" v-else-if="r.iperf">
        <span class="soft sm"
          >iPerf3 · {{ r.iperf.protocol.toUpperCase() }} ·
          {{ directionName(r.iperf.direction) }} · {{ r.iperf.durationSec }} 秒
          · 目标 {{ r.iperf.targetMbps }} Mbit/s</span
        >
        <span class="accent" v-if="active(r)"
          >已采集 {{ r.iperf.intervals.length }} 个分段</span
        >
      </div>
      <template v-else>
        <div class="spread actions">
          <span class="soft sm"
            >Ping · {{ r.count }} 次 · 超时 {{ r.timeoutMs / 1000 }} 秒</span
          ><span>{{ s.sent }} / {{ r.count }} 次已发送</span>
        </div>
        <ElProgress
          :percentage="Math.round((100 * s.sent) / r.count)"
          :show-text="false"
          :stroke-width="5"
          color="#2863ed"
        />
      </template>
      <p v-if="r.error" class="hint warn">{{ r.error }}</p>
      <p v-else-if="r.status === 'queued'" class="hint">
        {{
          r.position
            ? `当前排在等待队列第 ${r.position} 位。`
            : '正在等待前序任务完成。'
        }}
      </p>
      <p v-else-if="r.tool === 'ping' && !s.received && s.sent" class="hint">
        尚未收到有效回显。目标可能限制 ICMP 响应。
      </p>
    </section>
    <IperfResult
      v-if="r.iperf"
      :data="r.iperf"
      :raw="r.raw"
      :running="active(r)"
    />
    <TraceResult v-else-if="r.tool === 'traceroute'" :run="r" />
    <section v-else class="panel">
      <div class="ph">
        <h2>Ping 测量结果</h2>
        <div class="seg">
          <button
            v-for="(x, i) in ['时延曲线', '采样明细', '原始输出']"
            :key="x"
            :class="{ active: tab === i }"
            @click="tab = i"
          >
            {{ x }}
          </button>
        </div>
      </div>
      <div class="metrics">
        <div
          v-for="[k, v] in [
            ['有效应答', s.received + ' / ' + s.sent],
            ['平均 RTT (ms)', s.avg],
            ['最小 / 最大 (ms)', s.min + ' / ' + s.max],
            ['丢包率', s.loss == null ? '—' : s.loss.toFixed(1) + '%'],
          ]"
          :key="k"
        >
          <p class="caption">{{ k }}</p>
          <b class="val">{{ v }}</b>
        </div>
      </div>
      <template v-if="!tab">
        <RttChart
          v-if="s.received"
          :series="[
            {
              name: '往返时延',
              values: r.samples.map((x) => ({
                v: x.ms,
                lt: x.lt,
                text: outcomes[x.outcome],
              })),
            },
          ]"
          :labels="r.samples.map((x) => '#' + x.seq)"
          unit="ms"
        />
        <div v-else class="empty">
          {{ active(r) ? '正在等待有效应答…' : '没有有效 RTT 样本' }}
        </div>
        <p class="caption padded">
          横轴为探测序号，未应答处断开。{{
            s.limited
              ? '菱形表示上界，<1 ms 样本按 [0, 1) ms 计算统计区间。'
              : ''
          }}
        </p>
      </template>
      <div v-else-if="tab === 1" class="scroll">
        <table>
          <thead>
            <tr>
              <th>序号</th>
              <th>探测时间</th>
              <th>结果</th>
              <th>RTT (ms)</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="x in r.samples" :key="x.seq">
              <td>#{{ x.seq }}</td>
              <td>{{ stamp(x.ts) }}</td>
              <td>{{ outcomes[x.outcome] }}</td>
              <td>{{ x.lt ? '&lt;' : '' }}{{ x.ms ?? '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <pre v-else>{{
        r.samples
          .map((x) => '#' + x.seq + ' · ' + stamp(x.ts) + '\n' + x.raw)
          .join('\n\n') || '暂无输出'
      }}</pre>
    </section>
  </div>
</template>
