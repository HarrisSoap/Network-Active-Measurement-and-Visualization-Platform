<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import {
  addHost,
  linkHost,
  removeHost,
  update,
  snapshot,
  targets,
  selected,
  validTargetIp,
  type Target,
} from './model'

const emit = defineEmits<{ added: [id: string] }>()
const dlg = ref<HTMLDialogElement>()
const visible = ref(false)
function confirmRemoval() {
  removing.value = true
  error.value = ''
}
const original = ref<Target>()
const ip = ref(''),
  name = ref(''),
  port = ref(''),
  enabled = ref(true)
const error = ref(''),
  busy = ref(false),
  removing = ref(false)
const duplicate = computed(
  () => !original.value && targets.value.find((t) => t.ipv4 === ip.value),
)
const showPort = computed(() => !original.value || original.value.manual)
const invalid = computed(() => {
  if (!original.value && ip.value && !validTargetIp(ip.value))
    return '请输入单个有效的单播 IPv4 地址，如 192.168.1.20。'
  if (duplicate.value)
    return duplicate.value.enabled
      ? '此 IP 已添加，请从目标列表中选择。'
      : '此 IP 已停用，请到目标管理中启用。'
  if (
    showPort.value &&
    port.value &&
    (!/^\d+$/.test(port.value) ||
      Number(port.value) < 1024 ||
      Number(port.value) > 65535)
  )
    return 'iPerf3 端口应为 1024–65535 的整数。'
  return ''
})
async function open(target?: Target, preset?: { ip: string; name: string }) {
  visible.value = true
  original.value = target
  ip.value = target?.ipv4 ?? preset?.ip ?? ''
  name.value = target?.name ?? preset?.name ?? ''
  port.value = String(target?.iperfPort ?? '')
  enabled.value = target?.enabled ?? true
  error.value = ''
  removing.value = false
  await nextTick()
  dlg.value?.showModal()
}
defineExpose({ open })
async function unlink() {
  const t = original.value
  if (!t?.domain || !snapshot.value || busy.value) return
  busy.value = true
  try {
    snapshot.value.targets = await linkHost(t, null)
    dlg.value?.close()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '解除关联失败'
  } finally {
    busy.value = false
  }
}
async function save() {
  const meta = snapshot.value
  if (!meta || busy.value || (!removing.value && (!ip.value || invalid.value)))
    return
  busy.value = true
  error.value = ''
  const t = original.value
  const iperfPort = port.value ? Number(port.value) : undefined
  try {
    if (t) {
      meta.targets = removing.value
        ? await removeHost(t.id)
        : await update({
            ...t,
            name: name.value.trim() || t.ipv4,
            enabled: enabled.value,
            iperfPort,
          })
      if (selected.value === t.id && (removing.value || !enabled.value))
        selected.value = (
          meta.targets.find((x) => x.enabled) ?? meta.targets[0]
        ).id
    } else {
      const result = await addHost({
        ipv4: ip.value,
        name: name.value.trim(),
        iperfPort,
      })
      meta.targets = result.targets
      selected.value = result.id
      emit('added', result.id)
    }
    dlg.value?.close()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '未能保存目标'
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <dialog
    ref="dlg"
    @close="visible = false"
    aria-labelledby="target-title"
    @cancel="busy && $event.preventDefault()"
  >
    <form
      v-if="visible"
      class="stack padded form"
      @submit.prevent="save"
      @input="error = ''"
    >
      <h2 id="target-title">
        {{ removing ? '移除目标' : original ? '编辑目标 · ' + ip : '添加 IP' }}
      </h2>
      <template v-if="removing">
        <p>确定从目标列表中移除 {{ ip }} 吗？已保存的实验记录仍可查看。</p>
      </template>
      <template v-else>
        <template v-if="!original">
          <p class="soft sm">
            仅添加你有权测量的单台主机。保存后会选中该目标，点击“开始测量”才会发起测试。
          </p>
          <label
            >IPv4 地址<input
              class="field"
              v-model.trim="ip"
              required
              autofocus
              inputmode="decimal"
              placeholder="例如 192.168.1.20"
              autocomplete="off"
          /></label>
        </template>
        <label
          >目标别名<input
            class="field"
            v-model="name"
            maxlength="32"
            placeholder="可选，默认使用 IP 地址"
        /></label>
        <template v-if="showPort">
          <label
            >iPerf3 端口<input
              class="field"
              v-model.trim="port"
              inputmode="numeric"
              placeholder="可选，例如 5201"
          /></label>
          <p class="hint">
            留空即可使用 Ping 和 Traceroute。仅当对端已运行获准使用的 iPerf3
            服务时填写端口。
          </p>
        </template>
        <div v-if="original?.domain" class="hint break">
          已关联 {{ original.domain }}。解除后将使用固定 IP，历史记录保留。
          <button
            type="button"
            class="textbtn"
            :disabled="busy"
            @click="unlink"
          >
            解除域名关联
          </button>
        </div>
        <label v-if="original" class="option"
          ><input type="checkbox" v-model="enabled" />启用目标</label
        >
      </template>
      <p class="warn sm" v-if="error || (!removing && invalid)" role="alert">
        {{ error || invalid }}
      </p>
      <div class="actions">
        <button
          v-if="original?.manual && !removing"
          class="textbtn warn"
          type="button"
          :disabled="busy"
          @click="confirmRemoval"
        >
          移除目标
        </button>
        <button
          class="btn push"
          type="button"
          :disabled="busy"
          @click="dlg?.close()"
        >
          取消
        </button>
        <button
          class="btn"
          :class="removing ? 'danger' : 'primary'"
          :disabled="busy || (!removing && (!ip || !!invalid))"
        >
          {{
            busy
              ? '处理中…'
              : removing
                ? '确认移除'
                : original
                  ? '保存修改'
                  : '保存并选用'
          }}
        </button>
      </div>
    </form>
  </dialog>
</template>
