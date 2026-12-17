import { ref, computed, onMounted, onUnmounted } from 'vue'
import { ElMessage } from 'element-plus'
import type {
  Experiment,
  Input,
  Snapshot,
  Target,
  TargetInput,
  DomainResult,
} from '../../../packages/contracts/index.ts'
export * from '../../../packages/contracts/index.ts'
export const api = '/api/v1'
export const snapshot = ref<Snapshot>(),
  selected = ref(''),
  recent = ref<Experiment[]>([]),
  offline = ref(''),
  dark = ref(localStorage.getItem('netscope-theme') === 'dark')
export const targets = computed(() => snapshot.value?.targets || [])
export const host = computed(() =>
  targets.value.find((t) => t.id === selected.value),
)
export const chosen = ref<number[]>([])
export { states } from '../../../packages/contracts/insights.ts'
export const outcomes = {
  reply: '收到应答',
  timeout: '超时',
  unreachable: '目标不可达',
  error: '执行错误',
}
export const stamp = (ms: number) =>
  new Date(ms).toLocaleString('sv-SE').slice(5)
export const notify = (e: unknown) =>
  ElMessage.error(e instanceof Error ? e.message : String(e))
export async function request<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  key?: string,
  expectedEndpoint?: string,
): Promise<T> {
  const res = await fetch(api + path, {
    method,
    signal: AbortSignal.timeout(7000),
    headers: {
      'X-NetScope': '1',
      ...(key ? { 'Idempotency-Key': key } : {}),
      ...(expectedEndpoint ? { 'X-NetScope-Endpoint': expectedEndpoint } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = await res.json()
  if (!res.ok) throw Error(json.message || '操作未完成')
  return json
}
export const getRun = (id: number) => request<Experiment>('/experiments/' + id)
export const list = (query = '') =>
  request<{ items: Experiment[]; total: number }>('/experiments' + query)
export const submit = (input: Input, key: string, expectedEndpoint: string) =>
  request<Experiment>('/experiments', 'POST', input, key, expectedEndpoint)
export const lookupDomain = (domain: string) =>
  request<DomainResult>('/targets/resolve', 'POST', { domain })
export const linkHost = (t: Target, domain: string | null) =>
  request<Target[]>('/targets/' + t.id + '/domain', 'POST', {
    ipv4: t.ipv4,
    domain,
  })
export const changeHostAddress = (t: Target, ipv4: string) =>
  request<Target[]>('/targets/' + t.id + '/address', 'POST', {
    previous: t.ipv4,
    ipv4,
  })
export const addHost = (input: TargetInput) =>
  request<{ id: string; targets: Target[] }>('/targets', 'POST', input)
export const removeHost = (id: string) =>
  request<Target[]>('/targets/' + id, 'DELETE')
export const update = (t: Target) =>
  request<Target[]>('/targets/' + t.id, 'PATCH', {
    name: t.name,
    enabled: t.enabled,
    ...(t.manual ? { iperfPort: t.iperfPort ?? null } : {}),
  })
export async function loadMeta() {
  snapshot.value = await request<Snapshot>('/capabilities')
  if (!host.value)
    selected.value = (
      targets.value.find((t) => t.enabled) || targets.value[0]
    ).id
}
let revision = 0
export async function refresh() {
  const rev = ++revision
  try {
    if (!snapshot.value || offline.value) await loadMeta()
    const res = await list()
    if (rev === revision) {
      recent.value = res.items
      offline.value = ''
    }
  } catch {
    if (rev === revision)
      offline.value =
        '暂时无法连接本机服务，请检查启动窗口。当前保留上次读取的数据。'
  }
}
export function poll(action: () => Promise<void>, interval: () => number) {
  let end = false,
    timer: number
  async function next() {
    try {
      await action()
    } finally {
      if (!end) timer = window.setTimeout(next, interval())
    }
  }
  onMounted(next)
  onUnmounted(() => {
    end = true
    clearTimeout(timer)
  })
}

export const printing = ref<number>()
export async function downloadReport(id: number) {
  if (printing.value) return
  printing.value = id
  try {
    const res = await fetch(api + '/experiments/' + id + '/report.pdf', {
      method: 'POST',
      headers: { 'X-NetScope': '1' },
      signal: AbortSignal.timeout(55000),
    })
    if (!res.ok) throw Error((await res.json()).message || 'PDF 生成失败')
    if (!res.headers.get('content-type')?.startsWith('application/pdf'))
      throw Error('报告格式异常')
    const url = URL.createObjectURL(await res.blob()),
      a = document.createElement('a')
    a.href = url
    a.download = 'NetScope-' + id + '.pdf'
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 60000)
  } catch (e) {
    notify(e)
  } finally {
    printing.value = undefined
  }
}
