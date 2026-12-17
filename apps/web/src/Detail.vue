<script setup lang="ts">
import { ref } from 'vue'
import { useRoute } from 'vue-router'
import TaskResult from './TaskResult.vue'
import CombinedResult from './CombinedResult.vue'
import { repeatQuery } from './analysis'
import { ArrowLeft, Square, FileText, Download, RotateCcw } from '@lucide/vue'
import {
  active,
  printing,
  downloadReport,
  getRun,
  request,
  refresh,
  api,
  notify,
  states,
  poll,
  type Experiment,
} from './model'
const stopping = ref(false)
const id = Number(useRoute().params.id),
  r = ref<Experiment>(),
  error = ref('')
let seq = 0
poll(
  async () => {
    if (
      r.value &&
      !active(r.value) &&
      !r.value.retries?.some(
        (x) => x.status === 'queued' || x.status === 'running',
      )
    )
      return
    const token = ++seq
    try {
      const data = await getRun(id)
      if (token !== seq) return
      r.value = data
      error.value = ''
      if (!active(data)) await refresh()
    } catch (e) {
      error.value = (e as Error).message
    }
  },
  () => (error.value ? 3000 : 750),
)
async function stop() {
  if (stopping.value) return
  stopping.value = true
  try {
    ++seq
    r.value = await request<Experiment>(
      '/experiments/' + id + '/cancel',
      'POST',
    )
    ++seq
    await refresh()
  } catch (e) {
    notify(e)
  } finally {
    stopping.value = false
  }
}
</script>
<template>
  <p v-if="error" class="hint warn">{{ error }}</p>
  <div v-if="r">
    <div class="heading">
      <div class="row">
        <RouterLink class="round" to="/history" aria-label="返回实验记录"
          ><ArrowLeft
        /></RouterLink>
        <h1 class="break">{{ r.label }}</h1>
        <span class="status" :class="r.status"
          ><i class="dot"></i>{{ states[r.status] }}</span
        >
      </div>
      <div class="actions">
        <button
          v-if="active(r)"
          class="btn danger"
          @click="stop"
          :disabled="stopping"
        >
          <Square />{{ stopping ? '正在停止…' : '停止实验' }}
        </button>
        <template v-else
          ><a
            class="btn"
            :href="api + '/experiments/' + id + '/report.html'"
            target="_blank"
            rel="noopener"
            ><FileText />报告预览</a
          ><button
            class="btn"
            :disabled="!!printing"
            @click="downloadReport(id)"
          >
            <Download />{{ printing === id ? '生成中…' : '下载 PDF' }}</button
          ><a
            class="btn"
            :href="api + '/experiments/' + id + '/export.csv'"
            download
            ><Download />{{ r.tasks ? '导出汇总 CSV' : '导出 CSV' }}</a
          >
          <RouterLink
            class="btn primary"
            :to="{
              path: '/new',
              query: repeatQuery(r),
            }"
            ><RotateCcw />再次测量</RouterLink
          ></template
        >
      </div>
    </div>
    <div class="stack">
      <p v-if="r.domain" class="hint break">
        本次测量地址　{{ r.domain }} → {{ r.ip }}
      </p>
      <RouterLink v-if="r.retryOf" class="textbtn" :to="'/detail/' + r.retryOf"
        >返回原组合实验 #{{ r.retryOf }}</RouterLink
      >
      <CombinedResult v-if="r.tasks" :run="r" />
      <TaskResult v-else :r="r" />
    </div>
  </div>
</template>
