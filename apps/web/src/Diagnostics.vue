<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { Stethoscope, Download, Globe, Activity, Network } from '@lucide/vue'
import { getRun, targets, request, type Experiment } from './model'
import {
  isPublic,
  tcpNames,
  pingEvidence,
  type Diagnostic,
} from '../../../packages/contracts/diagnostics'
const id = Number(useRoute().query.experiment)
const run = ref<Experiment>(),
  name = ref(''),
  configured = ref(false),
  compare = ref(false),
  owner = ref(false),
  tcp = ref(false)
const loading = ref(!!id),
  busy = ref(false),
  error = ref(''),
  report = ref<Diagnostic>()
const target = computed(() => {
  const r = run.value
  if (!r) return
  return targets.value.find(
    (t) =>
      t.enabled &&
      t.id === r.targetId &&
      t.ipv4 === r.ip &&
      t.domain === (r.domain ?? undefined),
  )
})
const domain = computed(() =>
  target.value ? target.value.domain : name.value.trim(),
)
const linked = computed(() => (target.value ? run.value : undefined))
const resolvedIp = ref('')
const candidates = computed(() =>
  !target.value && (owner.value || tcp.value) && !report.value?.ip
    ? (report.value?.answers[0]?.addresses.filter(isPublic) ?? [])
    : [],
)
const ping = computed(() => linked.value && pingEvidence(linked.value))
onMounted(async () => {
  if (!id) return
  try {
    run.value = await getRun(id)
    name.value = run.value.domain ?? ''
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    loading.value = false
  }
})
watch(linked, () => {
  configured.value = compare.value = owner.value = tcp.value = false
})
watch([linked, name, configured, compare, owner, tcp], () => {
  resolvedIp.value = ''
  report.value = undefined
  error.value = ''
})
async function start() {
  if (busy.value || (candidates.value.length && !resolvedIp.value)) return
  const selected = resolvedIp.value
  resolvedIp.value = ''
  const t = target.value
  busy.value = true
  report.value = undefined
  error.value = ''
  try {
    report.value = await request<Diagnostic>('/diagnostics', 'POST', {
      resolvedIp: selected || undefined,
      targetId: t?.id,
      ip: t?.ipv4,
      domain: domain.value || undefined,
      configured: configured.value,
      compare: compare.value,
      owner: owner.value,
      tcp: tcp.value,
      experiment: linked.value?.id,
    })
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
function download() {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(report.value, null, 2)], {
      type: 'application/json',
    }),
  )
  a.download = 'NetScope-diagnosis-' + report.value?.time + '.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
</script>
<template>
  <div class="heading">
    <div>
      <h1>DNS 与网络故障诊断</h1>
      <p class="caption">
        对照解析结果、历史应答与当前连接，定位需要复核的环节。
      </p>
    </div>
    <RouterLink v-if="run" class="btn" :to="'/detail/' + id"
      >返回实验 #{{ id }}</RouterLink
    ><RouterLink v-else class="btn" to="/targets">管理目标</RouterLink>
  </div>
  <div class="layout">
    <form class="panel padded stack" @submit.prevent="start">
      <h2 class="row"><Stethoscope />诊断设置</h2>
      <fieldset class="stack" :disabled="busy || loading">
        <label v-if="!target"
          >测量目标（域名）<input
            class="field"
            inputmode="url"
            autocapitalize="none"
            spellcheck="false"
            placeholder="www.example.com"
            required
            maxlength="254"
            v-model="name"
            autocomplete="off"
        /></label>
        <div v-if="linked" class="caption prior">
          <div class="break">
            {{ linked.domain || '固定 IPv4' }} · {{ linked.ip }}
          </div>
          关联实验 #{{ id }} · {{ new Date(linked.created).toLocaleString()
          }}<br /><b v-if="ping"
            >原 Ping 应答 {{ ping.received }} / {{ ping.sent }} · 超时
            {{ ping.timeout }} 次</b
          >
          <RouterLink class="row" to="/diagnostics"
            >改为手动输入域名</RouterLink
          >
        </div>
        <div v-else-if="run" class="warn">
          当前未匹配原目标，不引用历史结果。
        </div>
        <div v-if="domain || !target" class="caption">
          默认使用本机系统解析器，耗时可能包含缓存命中。
        </div>
        <label class="check" v-if="domain || !target"
          ><input type="checkbox" v-model="configured" /><span
            >对比本机配置的 DNS<small
              >直接向系统列出的前两台 DNS 服务器查询该域名。</small
            ></span
          ></label
        >
        <label class="check" v-if="domain || !target"
          ><input type="checkbox" v-model="compare" /><span
            >对比公共 DNS<small
              >将域名发往 223.5.5.5 和 119.29.29.29。内网域名请勿勾选。</small
            ></span
          ></label
        >
        <p
          class="hint"
          v-if="target && !domain && !ping?.sent && !ping?.errors"
        >
          此目标没有域名或可分析的 Ping 样本，请至少选择一项检查。
        </p>
        <label class="check"
          ><input type="checkbox" v-model="owner" /><span
            >查询 IP 归属与 ASN<small
              >仅将选定的公网 IP 发送给 ipwho.is。</small
            ></span
          ></label
        >
        <label class="check"
          ><input type="checkbox" v-model="tcp" /><span
            >验证 TCP 443<small
              >仅对获准测试的地址发起一次握手，不发送网页请求。</small
            ></span
          ></label
        >
        <div v-if="!target && (owner || tcp)" class="caption">
          仅检查本次系统解析的公网 IPv4。若有多个地址，请在解析后选择一个。
        </div>
        <fieldset v-if="candidates.length" class="stack">
          <legend>选择要检查的公网 IPv4</legend>
          <label class="check" v-for="address in candidates" :key="address">
            <input
              type="radio"
              name="resolvedIp"
              v-model="resolvedIp"
              :value="address"
              required
            />
            {{ address }}
          </label>
        </fieldset>
        <button
          class="btn primary"
          :disabled="
            busy ||
            loading ||
            (candidates.length > 0 && !resolvedIp) ||
            (!domain && !ping?.sent && !ping?.errors && !owner && !tcp)
          "
        >
          <Activity :size="17" />{{
            busy ? '正在诊断…' : candidates.length ? '继续检查' : '开始诊断'
          }}
        </button>
      </fieldset>
      <p v-if="error" class="warn" role="alert">{{ error }}</p>
    </form>
    <div aria-live="polite" class="stack results">
      <template v-if="report">
        <section class="panel padded stack">
          <div class="spread">
            <h2>诊断结论</h2>
            <button class="textbtn" @click="download">
              <Download :size="16" />导出 JSON
            </button>
          </div>
          <div class="caption break">
            {{ new Date(report.time).toLocaleString() }} · {{ report.domain }}
            {{ report.ip }}
          </div>
          <ul>
            <li v-for="note in report.notes" :key="note">{{ note }}</li>
          </ul>
        </section>
        <section class="panel padded stack" v-if="report.answers.length">
          <h2 class="row"><Globe />IPv4 解析对比</h2>
          <div class="answer" v-for="a in report.answers" :key="a.name">
            <div>
              <b>{{ a.name }}</b><small>{{ a.ms }} ms</small>
            </div>
            <div class="row ips">
              <span v-if="a.error" class="warn">{{ a.error }}</span><span
                class="ip"
                :class="{ match: address === report.ip }"
                v-for="address in a.addresses"
                :key="address"
                >{{ address }}{{ address === report.ip ? ' · 已选' : '' }}</span
              >
            </div>
          </div>
        </section>
        <section
          v-if="
            report.tcp || report.tcpNote || report.owner || report.ownerNote
          "
          class="panel padded stack"
        >
          <h2 class="row"><Network />地址与连接 · {{ report.ip }}</h2>
          <div v-if="report.tcp" class="spread">
            <b>TCP 443</b
            ><strong :class="report.tcp.state === 'connected' ? 'good' : 'warn'"
              >{{ tcpNames[report.tcp.state] }} · {{ report.tcp.ms }} ms</strong
            >
          </div>
          <p v-if="report.tcpNote">{{ report.tcpNote }}</p>
          <div v-if="report.owner" class="break">
            <b>{{ report.owner.asn }} · {{ report.owner.org }}</b>
            <p>运营商　{{ report.owner.isp }}</p>
            <p>参考地区　{{ report.owner.region }}</p>
            <small>来源 ipwho.is · 网络归属和估计位置不能证明网站身份。</small>
          </div>
          <p v-if="report.ownerNote">{{ report.ownerNote }}</p>
        </section>
      </template>
      <div v-else class="panel placeholder">
        <Globe :size="42" />
        <h2>{{ busy ? '正在收集诊断结果' : '等待诊断' }}</h2>
        <p class="caption">
          {{
            busy
              ? '各项独立检测，未响应的服务会单独标注。'
              : '检查结果仅保留在当前页面，可导出保存。不会修改目标或重新发送 Ping。'
          }}
        </p>
      </div>
    </div>
  </div>
</template>
<style scoped>
.prior {
  display: block;
}
.answer b {
  overflow-wrap: anywhere;
}
.layout {
  display: grid;
  grid-template-columns: minmax(300px, 32%) minmax(0, 1fr);
  gap: 20px;
  align-items: start;
}
fieldset {
  border: 0;
  padding: 0;
  margin: 0;
  min-width: 0;
}
form,
.results,
.answer > * {
  min-width: 0;
}
.field {
  width: 100%;
  margin-top: 6px;
}
.check {
  display: flex;
  align-items: start;
  gap: 9px;
  cursor: pointer;
}
.check input {
  accent-color: var(--blue);
  margin-top: 5px;
}
small {
  display: block;
  color: var(--sub);
  font-size: 12px;
  margin-top: 3px;
}
.placeholder {
  display: grid;
  justify-items: center;
  align-content: center;
  min-height: 320px;
  padding: 26px;
  text-align: center;
  gap: 12px;
}
.placeholder svg,
.row svg {
  color: var(--blue);
}
.answer {
  display: grid;
  grid-template-columns: 115px 1fr;
  gap: 10px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
}
.ips {
  flex-wrap: wrap;
}
.ip {
  background: var(--tint);
  border-radius: 7px;
  padding: 5px 9px;
}
.match {
  background: var(--on);
  color: var(--blue);
}
ul {
  margin: 0;
  padding-left: 20px;
}
li + li {
  margin-top: 8px;
}
li::marker {
  color: var(--blue);
}
@media (max-width: 800px) {
  .layout,
  .answer {
    grid-template-columns: minmax(0, 1fr);
  }
  .placeholder {
    min-height: 175px;
  }
}
</style>
