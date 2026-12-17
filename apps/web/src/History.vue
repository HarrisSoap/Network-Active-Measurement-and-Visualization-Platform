<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { GitCompareArrows, Plus } from '@lucide/vue'
import {
  states,
  getRun,
  notify,
  targets,
  list,
  poll,
  chosen,
  active,
  type Experiment,
} from './model'
import RunTable from './RunTable.vue'
const route = useRoute(),
  router = useRouter()
const q = ref(''),
  tool = ref(''),
  target = ref(''),
  status = ref(''),
  day = ref(''),
  page = ref(1)
function readFilters() {
  q.value = String(route.query.q || '')
  tool.value = String(route.query.tool || '')
  target.value = String(route.query.target || '')
  status.value = String(route.query.status || '')
  day.value = String(route.query.day || '')
  page.value = Math.max(Number(route.query.page) || 1, 1)
}
readFilters()
const rows = ref<Experiment[]>([]),
  total = ref(0),
  error = ref('')
let token = 0,
  timer: number
async function load() {
  const current = ++token
  try {
    const query = {
      tool: tool.value,
      q: q.value,
      target: target.value,
      status: status.value,
      day: day.value,
      page: String(page.value),
    }
    const data = await list('?' + new URLSearchParams(query))
    if (token !== current) return
    rows.value = data.items
    total.value = data.total
    error.value = ''
  } catch (e) {
    if (token !== current) return
    error.value = (e as Error).message
  }
}
let syncing = false
watch(
  () => route.query,
  () => {
    if (route.path !== '/history') return
    clearTimeout(timer)
    syncing = true
    readFilters()
    syncing = false
    rows.value = []
    total.value = 0
    load()
  },
)
function schedule() {
  if (syncing) return
  ++token
  clearTimeout(timer)
  timer = window.setTimeout(() => {
    const next = {
      path: '/history',
      query: {
        tool: tool.value || undefined,
        q: q.value || undefined,
        target: target.value || undefined,
        status: status.value || undefined,
        day: day.value || undefined,
        page: page.value > 1 ? page.value : undefined,
      },
    }
    if (router.resolve(next).fullPath === route.fullPath) load()
    else router.replace(next)
  }, 180)
}
watch(
  [q, tool, target, status, day],
  () => {
    if (!syncing) page.value = 1
    schedule()
  },
  { flush: 'sync' },
)
watch(page, schedule, { flush: 'sync' })
onBeforeUnmount(() => clearTimeout(timer))
poll(load, () => (rows.value.some(active) ? 1200 : 5000))
async function compareSelected() {
  try {
    const [a, b] = await Promise.all(chosen.value.map(getRun))
    if (!a || !b || a.tool !== b.tool) {
      notify('请勾选同一工具的两次已完成实验')
      return
    }
    await router.push({ path: '/compare', query: { a: a.id, b: b.id } })
  } catch (e) {
    notify(e)
  }
}
function clear() {
  q.value = tool.value = target.value = status.value = day.value = ''
  page.value = 1
}
</script>
<template>
  <div class="heading">
    <h1>实验记录</h1>
    <RouterLink class="btn primary" to="/new"><Plus />新建实验</RouterLink>
  </div>
  <div class="stack">
    <div class="panel padded actions">
      <input
        v-model="q"
        type="search"
        class="field"
        placeholder="搜索名称、域名或 IP"
        maxlength="254"
        aria-label="搜索"
      />
      <select v-model="target" class="field" aria-label="目标">
        <option value="">全部目标</option>
        <option v-for="t in targets" :key="t.id" :value="t.id">
          {{ t.name }}
        </option>
      </select>
      <select v-model="tool" class="field" aria-label="测量工具">
        <option value="">全部工具</option>
        <option value="ping">Ping</option>
        <option value="traceroute">Traceroute</option>
        <option value="iperf3">iPerf3</option>
        <option value="combined">组合测量</option>
      </select>
      <select v-model="status" class="field" aria-label="状态">
        <option value="">全部状态</option>
        <option v-for="(v, k) in states" :key="k" :value="k">{{ v }}</option>
      </select>
      <input type="date" class="field" v-model="day" aria-label="日期" /><button
        class="btn"
        @click="clear"
      >
        重置
      </button>
    </div>
    <section class="panel recent">
      <div class="ph">
        <div class="actions">
          共 {{ total }} 条 · 已选 {{ chosen.length }} / 2
          <button v-if="chosen.length" class="textbtn" @click="chosen = []">
            清空
          </button>
        </div>
        <button
          class="btn primary"
          :disabled="chosen.length !== 2"
          @click="compareSelected"
        >
          <GitCompareArrows />对比实验
        </button>
      </div>
      <div v-if="error" class="hint warn">{{ error }}</div>
      <RunTable :rows="rows" selectable />
      <div class="padded spread">
        <span class="soft"
          >第 {{ page }} / {{ Math.max(1, Math.ceil(total / 50)) }} 页</span
        >
        <div class="actions">
          <button class="btn small" :disabled="page <= 1" @click="page--">
            上一页</button
          ><button
            class="btn small"
            :disabled="page * 50 >= total"
            @click="page++"
          >
            下一页
          </button>
        </div>
      </div>
    </section>
  </div>
</template>
