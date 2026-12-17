<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Globe, RefreshCw } from '@lucide/vue'
import {
  targets,
  snapshot,
  selected,
  lookupDomain,
  changeHostAddress,
  linkHost,
  addHost,
  type Target,
  type DomainResult,
} from './model'

const emit = defineEmits<{ chosen: [id: string] }>()
const dialog = ref<HTMLDialogElement>()
const visible = ref(false)
const original = ref<Target>()
const domain = ref(''),
  name = ref(''),
  port = ref(''),
  ip = ref('')
const result = ref<DomainResult>()
const busy = ref<'resolving' | 'saving'>()
const error = ref('')
const existing = (address: string) =>
  targets.value.find((t) => t.ipv4 === address && t.id !== original.value?.id)
const duplicate = computed(() => existing(ip.value))
const canLink = computed(
  () =>
    !original.value &&
    duplicate.value?.enabled &&
    duplicate.value.manual &&
    !duplicate.value.domain,
)
const invalidPort = computed(
  () =>
    port.value !== '' &&
    (!/^\d+$/.test(port.value) ||
      Number(port.value) < 1024 ||
      Number(port.value) > 65535),
)
const changed = computed(
  () => !!original.value && ip.value !== original.value.ipv4,
)
const canSave = computed(
  () =>
    !!result.value &&
    !!ip.value &&
    !busy.value &&
    (duplicate.value
      ? !original.value && duplicate.value.enabled
      : !invalidPort.value),
)
function resetAnswers() {
  ip.value = ''
  result.value = undefined
  error.value = ''
}
watch(domain, resetAnswers, { flush: 'sync' })
watch(
  ip,
  () => {
    port.value = ''
    error.value = ''
  },
  { flush: 'sync' },
)
async function open(t?: Target) {
  visible.value = true
  original.value = t
  domain.value = t?.domain ?? ''
  name.value = ''
  resetAnswers()
  await nextTick()
  dialog.value?.showModal()
  if (t) await resolve()
}
defineExpose({ open })
async function resolve() {
  if (busy.value || !domain.value.trim()) return
  const previous = ip.value || original.value?.ipv4
  resetAnswers()
  busy.value = 'resolving'
  try {
    const answer = await lookupDomain(domain.value.trim())
    result.value = answer
    ip.value =
      previous && answer.addresses.includes(previous)
        ? previous
        : (answer.addresses.find(
            (a) =>
              existing(a)?.domain === answer.domain && existing(a)?.enabled,
          ) ??
          answer.addresses.find((a) => !existing(a) || existing(a)?.enabled) ??
          answer.addresses[0])
  } catch (e) {
    error.value = e instanceof Error ? e.message : '解析失败，请重试'
  } finally {
    busy.value = undefined
  }
}
async function save() {
  if (!result.value) {
    await resolve()
    return
  }
  if (!canSave.value || !snapshot.value) return
  busy.value = 'saving'
  error.value = ''
  try {
    let id: string
    if (original.value) {
      id = original.value.id
      if (changed.value)
        snapshot.value.targets = await changeHostAddress(
          original.value,
          ip.value,
        )
    } else if (duplicate.value) {
      id = duplicate.value.id
      if (canLink.value)
        snapshot.value.targets = await linkHost(
          duplicate.value,
          result.value.domain,
        )
    } else {
      const created = await addHost({
        domain: result.value.domain,
        ipv4: ip.value,
        name: name.value.trim(),
        iperfPort: port.value ? Number(port.value) : undefined,
      })
      snapshot.value.targets = created.targets
      id = created.id
    }
    if (!original.value || original.value.enabled) {
      selected.value = id
      emit('chosen', id)
    }
    dialog.value?.close()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败，请重试'
  } finally {
    busy.value = undefined
  }
}
</script>
<template>
  <dialog
    @close="visible = false"
    ref="dialog"
    aria-labelledby="domain-title"
    @cancel="busy && $event.preventDefault()"
  >
    <form v-if="visible" class="form padded stack" @submit.prevent="save">
      <h2 class="row" id="domain-title">
        <Globe :size="20" />{{ original ? '重新解析' : '添加域名' }}
      </h2>
      <label
        >域名
        <input
          v-model="domain"
          class="field"
          autofocus
          required
          autocomplete="off"
          autocapitalize="none"
          spellcheck="false"
          maxlength="254"
          :readonly="!!original || !!busy"
          placeholder="例如 www.baidu.com"
        />
      </label>
      <p v-if="!result" class="hint">
        只填写主机名，不含 https://、路径、端口。使用测量电脑的系统 DNS，仅解析
        IPv4。
      </p>
      <template v-else>
        <div class="stack answers">
          <div class="spread">
            <h3>选择测量地址 · {{ result.addresses.length }} 个 IPv4</h3>
            <button
              class="row textbtn"
              type="button"
              :disabled="!!busy"
              @click="resolve"
            >
              <RefreshCw :size="14" />重新解析
            </button>
          </div>
          <div class="address-list" role="radiogroup" aria-label="解析结果">
            <label
              v-for="addr in result.addresses"
              :key="addr"
              class="option address"
            >
              <input
                type="radio"
                name="resolved"
                v-model="ip"
                :value="addr"
                :disabled="!!busy"
              />
              <span>{{ addr }}</span>
              <span class="caption push">{{
                addr === original?.ipv4
                  ? '原地址'
                  : existing(addr)
                    ? existing(addr)?.enabled
                      ? '已有目标'
                      : '已停用'
                    : ''
              }}</span>
            </label>
          </div>
        </div>
        <p v-if="duplicate && canLink" class="hint break">
          此 IP 已保存为“{{
            duplicate.name
          }}”。关联域名后会保留原别名、端口和历史记录，下次测量前自动核对 DNS。
        </p>
        <p v-else-if="duplicate" class="hint break">
          {{
            duplicate.enabled
              ? original
                ? '此地址属于已有目标，请选择其他地址或直接选用已有目标。'
                : '将直接选用已有目标“' +
                  duplicate.name +
                  '”，保留其原有名称、域名和端口，不创建新记录。'
              : '该地址已停用，请先在目标管理中启用，或选择其他地址。'
          }}
        </p>
        <p v-else-if="original" class="hint break">
          {{
            changed
              ? '将从 ' +
                original.ipv4 +
                ' 改为 ' +
                ip +
                '。历史记录保持原样。新地址的 iPerf3 端口需在编辑中重新设置。'
              : '原地址仍在本次结果中，保留该地址可继续使用原设置。'
          }}
        </p>
        <template v-else>
          <label
            >目标别名<input
              v-model="name"
              maxlength="32"
              class="field"
              :disabled="!!busy"
              placeholder="可选，默认使用域名或地址"
          /></label>
          <label
            >iPerf3 端口<input
              class="field"
              v-model.trim="port"
              inputmode="numeric"
              :disabled="!!busy"
              placeholder="可选，Ping 和 Traceroute 请留空"
          /></label>
          <p class="hint">
            仅测量获授权的主机。网站通常不提供 iPerf3
            服务，确认所选地址运行测速服务后再填写端口。
          </p>
        </template>
      </template>
      <p role="alert" class="warn sm" v-if="error || invalidPort">
        {{ error || '端口应为 1024–65535 的整数' }}
      </p>
      <div class="actions">
        <button
          class="btn push"
          type="button"
          :disabled="!!busy"
          @click="dialog?.close()"
        >
          取消
        </button>
        <button
          class="btn primary"
          :disabled="!!busy || (result ? !canSave : !domain.trim())"
        >
          {{
            busy === 'resolving'
              ? '解析中…'
              : busy
                ? '保存中…'
                : !result
                  ? '解析域名'
                  : original
                    ? changed
                      ? '确认更换地址'
                      : '保留原地址'
                    : canLink
                      ? '关联域名并选用'
                      : duplicate
                        ? '选用已有目标'
                        : '保存并选用'
          }}
        </button>
      </div>
    </form>
  </dialog>
</template>
<style scoped>
.answers {
  gap: 10px;
}
.answers h3 {
  margin: 0;
}
.address-list {
  max-height: 165px;
  overflow-y: auto;
  border: 1px solid var(--line);
  border-radius: 10px;
}
.address {
  padding: 10px 12px;
  font-variant-numeric: tabular-nums;
}
.address + .address {
  border-top: 1px solid var(--line);
}
.address:has(input:checked) {
  background: var(--tint);
  color: var(--blue);
}
.address input {
  accent-color: var(--blue);
}
</style>
