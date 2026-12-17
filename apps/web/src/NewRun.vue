<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElInputNumber } from 'element-plus'
import TargetDialog from './TargetDialog.vue'
import DomainDialog from './DomainDialog.vue'
import {
  ArrowLeft,
  Globe,
  Plus,
  Activity,
  Layers,
  Route,
  Play,
  Monitor,
  Server,
  ArrowDown,
  ArrowUp,
  Gauge,
} from '@lucide/vue'
import {
  targets,
  tools,
  toolNames,
  type Tool,
  rateLimit,
  endpoint,
  selected,
  snapshot,
  submit,
  refresh,
  notify,
  type Input,
} from './model'
const domains = ref<InstanceType<typeof DomainDialog>>()
const targetDialog = ref<InstanceType<typeof TargetDialog>>()
const router = useRouter(),
  q = useRoute().query
const enabled = computed(() => targets.value.filter((t) => t.enabled))
const requested = computed(() => enabled.value.find((t) => t.id === q.target))
const blocked = computed(() => {
  const original = requested.value
  if (q.target !== undefined && !original)
    return '原目标已停用或不在当前授权清单中。'
  if (
    q.originalEndpoint !== undefined &&
    (!original ||
      endpoint(original.ipv4, q.protocol ? original.iperfPort : undefined) !==
        q.originalEndpoint)
  )
    return '原目标的 IP 地址或 iPerf3 端口已变更。'
  return ''
})
const targetId = ref(
  q.target !== undefined
    ? requested.value?.id
    : (enabled.value.find((t) => t.id === selected.value)?.id ??
        enabled.value[0]?.id),
)
const target = computed(() =>
  enabled.value.find((t) => t.id === targetId.value),
)
const label = ref(String(q.label || '')),
  count = ref(Number(q.count) || 20),
  timeout = ref<1000 | 2000 | 3000>(
    Number(q.timeout) === 2000
      ? 2000
      : Number(q.timeout) === 3000
        ? 3000
        : 1000,
  )
const tool = ref(
  q.tool === 'combined'
    ? 'combined'
    : q.tool === 'iperf3'
      ? 'iperf3'
      : q.tool === 'traceroute' ||
          (!snapshot.value?.available && snapshot.value?.traceAvailable)
        ? 'traceroute'
        : 'ping',
)
const combined = computed(() => tool.value === 'combined')
const include = ref<Tool[]>(
  tools.filter((t) => !q.steps || String(q.steps).split(',').includes(t)),
)
const available = computed(() => ({
  ping: !!snapshot.value?.available,
  traceroute: !!snapshot.value?.traceAvailable,
  iperf3: !!(snapshot.value?.iperfAvailable && target.value?.iperfPort),
}))
const steps = computed(() =>
  tools.filter((t) =>
    combined.value
      ? include.value.includes(t) && available.value[t]
      : t === tool.value,
  ),
)
const ping = computed(() => steps.value.includes('ping')),
  trace = computed(() => steps.value.includes('traceroute')),
  iperf = computed(() => steps.value.includes('iperf3'))
const protocol = ref<'tcp' | 'udp'>(q.protocol === 'udp' ? 'udp' : 'tcp')
const direction = ref<'forward' | 'reverse'>(
  q.direction === 'reverse' ? 'reverse' : 'forward',
)
const durationSec = ref(Number(q.durationSec) || 10)
const rates = ref({
  tcp: (q.protocol === 'tcp' && Number(q.targetMbps)) || 100,
  udp: (q.protocol === 'udp' && Number(q.targetMbps)) || 5,
})
const targetMbps = computed(() => rates.value[protocol.value])
const maxRate = computed(() => rateLimit(target.value, protocol.value))
watch(
  [target, protocol],
  () => {
    const p = protocol.value
    if (rates.value[p] > maxRate.value) rates.value[p] = maxRate.value
  },
  { immediate: true },
)
const maxHops = ref(Number(q.maxHops) || 20)
const traceTimeout = ref<1000 | 2000>(
  Number(q.traceTimeout || q.timeout) === 2000 ? 2000 : 1000,
)
const suggested = computed(
  () =>
    target.value?.name +
    (combined.value
      ? ' · 组合测量'
      : iperf.value
        ? ' · ' + protocol.value.toUpperCase() + ' 吞吐量'
        : trace.value
          ? ' · 路由追踪'
          : ' · Ping 测量'),
)
const canStart = computed(
  () =>
    !blocked.value &&
    !!target.value &&
    (!combined.value || steps.value.length >= 2) &&
    (!ping.value || (!!count.value && available.value.ping)) &&
    (!trace.value || (!!maxHops.value && available.value.traceroute)) &&
    (!iperf.value ||
      (available.value.iperf3 &&
        durationSec.value >= 5 &&
        durationSec.value <= 30 &&
        targetMbps.value >= 1 &&
        targetMbps.value <= maxRate.value)),
)
const estimate = computed(
  () =>
    (ping.value ? count.value || 0 : 0) +
    (iperf.value ? durationSec.value || 0 : 0),
)
const busy = ref(false)
let last = '',
  key = ''
async function run() {
  if (busy.value || !target.value || !canStart.value) return
  const common = {
    targetId: target.value.id,
    label: label.value.trim() || suggested.value,
  }
  const p = { count: count.value, timeoutMs: timeout.value }
  const t = { maxHops: maxHops.value, timeoutMs: traceTimeout.value }
  const i = {
    protocol: protocol.value,
    direction: direction.value,
    targetMbps: targetMbps.value,
    durationSec: durationSec.value,
  }
  const input: Input = combined.value
    ? {
        ...common,
        tool: 'combined',
        ping: ping.value ? p : undefined,
        traceroute: trace.value ? t : undefined,
        iperf3: iperf.value ? i : undefined,
      }
    : iperf.value
      ? { ...common, tool: 'iperf3', ...i }
      : trace.value
        ? { ...common, tool: 'traceroute', ...t }
        : { ...common, ...p }
  if (last !== JSON.stringify(input)) {
    last = JSON.stringify(input)
    key = crypto.randomUUID()
  }
  busy.value = true
  try {
    const r = await submit(
      input,
      key,
      endpoint(
        target.value.ipv4,
        iperf.value ? target.value.iperfPort : undefined,
      ),
    )
    selected.value = r.targetId
    await refresh()
    await router.push('/detail/' + r.id)
  } catch (e) {
    notify(e)
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <div class="heading">
    <div class="row">
      <RouterLink to="/" class="round"><ArrowLeft /></RouterLink>
      <h1>新建实验</h1>
    </div>
  </div>
  <section v-if="blocked" class="panel padded stack" role="alert">
    <h2>请重新确认测量目标</h2>
    <p>{{ blocked }} 为避免测错主机，已停止载入原实验。</p>
    <p v-if="q.originalEndpoint">原实验地址 · {{ q.originalEndpoint }}</p>
    <div class="actions">
      <RouterLink class="btn primary" to="/new">新建其他实验</RouterLink>
      <RouterLink class="textbtn" to="/targets">前往目标管理</RouterLink>
    </div>
  </section>
  <form v-else-if="target" class="grid form" @submit.prevent="run">
    <div class="stack">
      <section class="panel padded stack">
        <h2>实验信息</h2>
        <div class="two tools">
          <button
            type="button"
            :aria-pressed="tool === 'ping'"
            @click="tool = 'ping'"
          >
            <Activity /><span>Ping<small>时延与丢包</small></span>
          </button>
          <button
            type="button"
            :aria-pressed="tool === 'traceroute'"
            @click="tool = 'traceroute'"
          >
            <Route /><span>Traceroute<small>路由追踪与拓扑</small></span>
          </button>
          <button
            type="button"
            :aria-pressed="tool === 'iperf3'"
            @click="tool = 'iperf3'"
          >
            <Gauge /><span>iPerf3<small>网络吞吐量</small></span>
          </button>
          <button
            type="button"
            :aria-pressed="combined"
            @click="tool = 'combined'"
          >
            <Layers /><span>组合测量<small>综合性能分析</small></span>
          </button>
        </div>
        <div class="target-picker">
          <div class="spread">
            <label for="run-target">测量目标</label>
            <div class="actions">
              <button
                class="textbtn row"
                type="button"
                :disabled="busy"
                @click="domains?.open()"
              >
                <Globe :size="16" />添加域名
              </button>
              <button
                type="button"
                class="textbtn row"
                :disabled="busy"
                @click="targetDialog?.open()"
              >
                <Plus :size="16" />添加 IP
              </button>
            </div>
          </div>
          <select class="field" id="run-target" v-model="targetId">
            <option v-for="t in enabled" :key="t.id" :value="t.id">
              {{ t.name === t.ipv4 ? t.ipv4 : t.name + ' · ' + t.ipv4 }}
            </option>
          </select>
          <div v-if="target.domain" class="actions spread">
            <span class="caption break"
              >{{ target.domain }} → {{ target.ipv4 }}</span
            >
            <button
              type="button"
              class="textbtn"
              :disabled="busy"
              @click="domains?.open(target)"
            >
              重新解析
            </button>
          </div>
        </div>
        <div v-if="combined" class="choice">
          <div class="spread actions">
            <b>测量项目</b
            ><span class="caption">至少选择两项，按下列顺序执行</span>
          </div>
          <div class="actions">
            <label
              class="row"
              v-for="t in tools"
              :key="t"
              :class="{ soft: !available[t] }"
            >
              <input
                type="checkbox"
                :aria-label="'包含 ' + toolNames[t]"
                :checked="steps.includes(t)"
                :disabled="!available[t]"
                @change="
                  include = include.includes(t)
                    ? include.filter((x) => x !== t)
                    : [...include, t]
                "
              />
              {{ toolNames[t]
              }}<small v-if="!available[t]">{{
                t === 'iperf3' && !target.iperfPort
                  ? '未授权端口'
                  : '工具不可用'
              }}</small>
            </label>
          </div>
        </div>
        <label
          >实验名称<input
            v-model="label"
            maxlength="60"
            class="field"
            :placeholder="suggested"
        /></label>
      </section>
      <section v-if="ping" class="panel padded stack">
        <h2 class="row">
          <span class="iconbox"><Activity /></span>Ping 参数
        </h2>
        <div class="two">
          <label
            >探测次数（1–60）<ElInputNumber
              v-model="count"
              :min="1"
              :max="60"
              step-strictly
              size="large"
              aria-label="探测次数"
          /></label>
          <label
            >单次超时<select class="field" v-model="timeout">
              <option v-for="n in [1000, 2000, 3000]" :key="n" :value="n">
                {{ n / 1000 }} 秒
              </option>
            </select></label
          >
        </div>
        <p class="soft">IPv4 · ICMP 数据 32 字节 · 探测间隔至少 1 秒</p>
      </section>
      <section v-if="trace" class="panel padded stack">
        <h2 class="row">
          <span class="iconbox"><Route /></span>Traceroute 参数
        </h2>
        <div class="two">
          <label
            >最大跳数（1–30）<ElInputNumber
              v-model="maxHops"
              :min="1"
              :max="30"
              step-strictly
              size="large"
              aria-label="最大跳数"
          /></label>
          <label
            >单次等待时间<select class="field" v-model="traceTimeout">
              <option :value="1000">1 秒</option>
              <option :value="2000">2 秒</option>
            </select></label
          >
        </div>
        <p class="soft">IPv4 · ICMP · 每跳探测 3 次，抵达目标后提前结束</p>
      </section>

      <section v-if="iperf" class="panel padded stack">
        <h2 class="row">
          <span class="iconbox"><Gauge /></span>iPerf3 参数
        </h2>
        <div class="two">
          <label
            >传输协议<select
              class="field"
              v-model="protocol"
              aria-label="传输协议"
            >
              <option value="tcp">TCP</option>
              <option value="udp">UDP</option>
            </select></label
          >
          <label
            >数据方向<select
              class="field"
              v-model="direction"
              aria-label="数据方向"
            >
              <option value="forward">正向 · 本机发送</option>
              <option value="reverse">反向 · 本机接收</option>
            </select></label
          >
          <label
            >测试时长（5–30 秒）<ElInputNumber
              v-model="durationSec"
              :min="5"
              :max="30"
              step-strictly
              size="large"
              aria-label="测试时长"
          /></label>
          <label
            >目标速率（1–{{ maxRate }} Mbit/s）<ElInputNumber
              :key="protocol"
              v-model="rates[protocol]"
              :min="1"
              :max="maxRate"
              step-strictly
              size="large"
              aria-label="目标速率"
          /></label>
        </div>
        <p class="soft">
          单流限速测试，每秒采样。结果反映设定负载下的吞吐量，不能推断链路最大带宽。{{
            protocol === 'udp' ? 'UDP 同时记录接收端抖动与丢包率。' : ''
          }}
        </p>
      </section>
    </div>
    <aside class="panel padded stack aside">
      <h2>实验预览</h2>
      <div class="hint stack">
        <span class="row"><Monitor />{{ snapshot?.node }}</span
        ><ArrowUp v-if="iperf && direction === 'reverse'" /><ArrowDown
          v-else
        /><span class="row"
          ><Server /><span class="break"
            >{{ target.domain || target.name }} · {{ target.ipv4
            }}{{
              iperf && target.iperfPort ? ':' + target.iperfPort : ''
            }}</span
          ></span
        >
      </div>
      <template v-if="combined">
        <div class="spread">
          <b>执行顺序</b><span class="accent">{{ steps.length }} 项</span>
        </div>
        <div class="sequence">
          <div v-for="(step, index) in steps" :key="step" class="row">
            <span>{{ index + 1 }}</span><b>{{ toolNames[step] }}</b>
            <small class="soft push">{{
              step === 'ping'
                ? count + ' 次'
                : step === 'traceroute'
                  ? '最多 ' + maxHops + ' 跳'
                  : protocol.toUpperCase() + ' · ' + durationSec + ' 秒'
            }}</small>
          </div>
        </div>
        <p v-if="steps.length < 2" class="warn">请至少选择两个可用项目。</p>
        <p class="caption" v-else>
          预计约 {{ estimate }} 秒{{
            trace
              ? '，另加实际追踪时间（最多 ' +
                ((maxHops * 3 * traceTimeout) / 1000 + 15) +
                ' 秒）'
              : ''
          }}。连接与超时可能延长耗时。
        </p>
      </template>
      <template v-if="iperf">
        <div class="spread">
          <b
            >{{ combined ? 'iPerf3 · ' : '' }}{{ protocol.toUpperCase() }} ·
            {{ direction === 'forward' ? '正向' : '反向' }}</b
          >{{ durationSec || 0 }} 秒
        </div>
        <div class="spread">
          <b>预计传输量</b>约
          {{ +(((durationSec || 0) * (targetMbps || 0)) / 8).toFixed(2) }} MB
        </div>
        <p class="warn" v-if="!target.iperfPort">
          此目标未设置 iPerf3 端口。{{
            target.manual
              ? '请在目标管理中编辑端口。'
              : '请在配置文件中设置 iperfPort。'
          }}
        </p>
        <p v-else class="soft sm">
          {{
            target.ipv4 === '127.0.0.1'
              ? '将自动启动一次性本机服务端。'
              : '请确认已在目标端口启动获授权的 iPerf3 服务。'
          }}
        </p>
      </template>
      <template v-else-if="trace && !combined"
        ><div class="spread">
          <b>最多探测</b>{{ maxHops || 0 }} 跳 · {{ (maxHops || 0) * 3 }} 次
        </div>
        <div class="spread">
          <b>执行时限</b
          >{{ ((maxHops || 0) * 3 * traceTimeout) / 1000 + 15 }} 秒
        </div></template
      >
      <template v-else-if="!combined"
        ><div class="spread"><b>计划发送</b>{{ count || 0 }} 个请求</div>
        <div class="spread">
          <b>预计耗时</b>约 {{ count || 0 }}–{{
            ((count || 0) * timeout) / 1000
          }}
          秒
        </div>
      </template>
      <p class="soft sm">
        {{
          target.ipv4.startsWith('127.')
            ? '回环测试不会离开本机。'
            : '请确认这是已授权的实验主机。'
        }}
        同一时间只执行一组实验，其余自动排队。
      </p>
      <button class="btn primary" :disabled="busy || !canStart">
        <Play />{{ busy ? '提交中…' : '开始测量' }}
      </button>
      <p
        class="warn"
        v-if="
          !combined &&
          (iperf
            ? !snapshot?.iperfAvailable
            : trace
              ? !snapshot?.traceAvailable
              : !snapshot?.available)
        "
      >
        {{
          iperf
            ? '未找到可用的 iPerf3，请按项目说明安装。'
            : '未找到系统 ' + (trace ? 'Traceroute' : 'Ping') + ' 工具'
        }}
      </p>
      <RouterLink v-if="trace" class="textbtn" to="/trace-demo"
        >查看六跳演示</RouterLink
      >
    </aside>
  </form>
  <section class="panel empty" v-else>
    暂无启用的目标
    <button class="btn" @click="domains?.open()">添加域名</button>
    <button class="btn" @click="targetDialog?.open()">添加 IP</button>
    <RouterLink class="textbtn" to="/targets">前往目标管理</RouterLink>
  </section>
  <DomainDialog ref="domains" @chosen="targetId = $event" />
  <TargetDialog ref="targetDialog" @added="targetId = $event" />
</template>

<style scoped>
.target-picker {
  display: grid;
  gap: 8px;
  min-width: 0;
}
.choice {
  border-radius: 12px;
  background: var(--tint);
  padding: 15px;
  display: grid;
  gap: 14px;
}
.choice label.row {
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  margin: 0 12px 0 0;
}
.sequence {
  display: grid;
  gap: 16px;
}
.sequence .row > span {
  display: grid;
  place-items: center;
  border-radius: 50%;
  width: 24px;
  height: 24px;
  color: var(--blue);
  background: var(--on);
  font-weight: 600;
}

.tools {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 151px), 1fr));
  gap: 10px;
}
.tools button {
  padding: 12px 10px;
  justify-content: flex-start;
  border: 1px solid var(--line);
  border-radius: 12px;
  gap: 12px;
  text-align: left;
  font-weight: 600;
}
.tools button[aria-pressed='true'] {
  color: var(--blue);
  background: var(--on);
  border-color: var(--blue);
}
.tools small {
  display: block;
  color: var(--sub);
  font-weight: 400;
  font-size: 12px;
}
.tools button svg {
  width: 22px;
  height: 22px;
}
@media (max-width: 550px) {
  .tools button {
    padding: 10px;
    gap: 6px;
  }
  .tools button svg {
    width: 15px;
  }
}
</style>
