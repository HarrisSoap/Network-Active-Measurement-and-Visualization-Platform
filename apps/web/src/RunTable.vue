<script setup lang="ts">
import { useRouter } from 'vue-router'
import {
  FileText,
  Layers,
  Gauge,
  Activity,
  Route,
  ChevronRight,
} from '@lucide/vue'
import {
  stats,
  active,
  printing,
  downloadReport,
  toolNames,
  traceNames,
  mbps,
  directionName,
  stamp,
  states,
  chosen,
  type Experiment,
} from './model'
defineProps<{ rows: Experiment[]; selectable?: boolean }>()
const router = useRouter()
</script>
<template>
  <div class="scroll">
    <table>
      <thead>
        <tr>
          <th v-if="selectable">对比</th>
          <th>实验名称</th>
          <th>测量目标</th>
          <th>测量工具</th>
          <th>测量结果</th>
          <th>创建时间</th>
          <th>执行状态</th>
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="r in rows"
          :key="r.id"
          data-click
          @click="router.push('/detail/' + r.id)"
        >
          <td v-if="selectable" @click.stop>
            <input
              type="checkbox"
              v-model="chosen"
              :value="r.id"
              :aria-label="'选择 ' + r.label"
              :disabled="
                (r.status !== 'succeeded' && r.status !== 'partial') ||
                (chosen.length >= 2 && !chosen.includes(r.id))
              "
            />
          </td>
          <td>
            <button class="name" @click.stop="router.push('/detail/' + r.id)">
              <span class="iconbox"
                ><Layers v-if="r.tasks" /><Route
                  v-else-if="r.tool === 'traceroute'" /><Gauge
                  v-else-if="r.iperf" /><Activity v-else /></span
              ><span class="clip" :title="r.label">{{ r.label }}</span>
            </button>
          </td>
          <td>
            {{ r.targetName }}
            <div
              v-if="r.domain && r.domain !== r.targetName"
              class="caption break"
            >
              {{ r.domain }}
            </div>
            <div class="caption">{{ r.ip }}</div>
          </td>
          <td>
            {{ toolNames[r.tool] }}
          </td>
          <td v-if="r.tasks">
            {{ r.tasks.filter((t) => t.status === 'succeeded').length }} /
            {{ r.tasks.length }} 项成功
            <div class="caption">
              {{ r.tasks.map((t) => toolNames[t.tool]).join(' · ') }}
            </div>
          </td>
          <td v-else-if="r.tool === 'traceroute'">
            {{ r.hops.length }} 跳 ·
            {{ r.traceEnd ? traceNames[r.traceEnd] : '—' }}
          </td>
          <td v-else-if="r.iperf">
            {{ r.iperf.protocol.toUpperCase() }}
            {{ directionName(r.iperf.direction) }} ·
            {{
              r.iperf.summary
                ? mbps(r.iperf.summary.receivedBps) + ' Mbit/s'
                : r.iperf.intervals.length + ' 段'
            }}
          </td>
          <td
            v-else
            :class="{
              warn: stats(r.samples).sent && !stats(r.samples).received,
            }"
          >
            {{ stats(r.samples).received }} / {{ stats(r.samples).sent }} 次应答
            · {{ stats(r.samples).avg
            }}{{ stats(r.samples).received ? ' ms' : '' }}
          </td>
          <td>{{ stamp(r.created) }}</td>
          <td>
            <span class="status" :class="r.status"
              ><i class="dot"></i
              >{{
                r.status === 'succeeded' ? '已完成' : states[r.status]
              }}</span
            >
          </td>
          <td>
            <button
              v-if="!active(r)"
              class="textbtn"
              :disabled="!!printing"
              :aria-label="'下载实验 #' + r.id + ' 的 PDF'"
              @click.stop="downloadReport(r.id)"
            >
              <FileText />{{ printing === r.id ? '生成中…' : 'PDF' }}</button
            >　<RouterLink class="textbtn" :to="'/detail/' + r.id" @click.stop
              >详情<ChevronRight
            /></RouterLink>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
  <div v-if="!rows.length" class="empty">暂无实验记录</div>
</template>
