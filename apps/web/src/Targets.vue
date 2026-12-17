<script setup lang="ts">
import { Server, Plus, Globe } from '@lucide/vue'
import { ref } from 'vue'
import { targets, rateLimit, selected, snapshot } from './model'
import TargetDialog from './TargetDialog.vue'
import DomainDialog from './DomainDialog.vue'
const domains = ref<InstanceType<typeof DomainDialog>>()
const dlg = ref<InstanceType<typeof TargetDialog>>()
</script>
<template>
  <div class="heading">
    <h1>目标管理</h1>
    <div class="actions">
      <button class="btn" @click="domains?.open()"><Globe />添加域名</button>
      <button class="btn" @click="dlg?.open()"><Plus />添加 IP</button>
      <RouterLink class="btn primary" to="/new"><Plus />新建实验</RouterLink>
    </div>
  </div>
  <div class="stack">
    <section class="panel">
      <div class="ph">
        <h2>授权实验主机</h2>
        <span class="caption">本机 · {{ snapshot?.node }}</span>
      </div>
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th>目标别名</th>
              <th>域名 / IPv4 地址</th>
              <th>iPerf3 端口</th>
              <th>状态</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="t in targets" :key="t.id">
              <td>
                <div class="row">
                  <span class="iconbox"><Server /></span>{{ t.name }}
                </div>
              </td>
              <td>
                <div class="caption break" v-if="t.domain">{{ t.domain }}</div>
                {{ t.ipv4 }}
              </td>
              <td>
                {{ t.iperfPort ?? '未授权' }}
                <div v-if="t.iperfPort" class="caption">
                  TCP ≤ {{ rateLimit(t, 'tcp') }} · UDP ≤
                  {{ rateLimit(t, 'udp') }} Mbit/s
                </div>
              </td>
              <td>{{ t.enabled ? '已启用' : '已停用' }}</td>
              <td>
                <div class="actions">
                  <button
                    v-if="t.domain"
                    class="btn small"
                    @click="domains?.open(t)"
                  >
                    重新解析
                  </button>
                  <button class="btn small" @click="dlg?.open(t)">编辑</button
                  ><RouterLink
                    v-if="t.enabled"
                    class="textbtn"
                    @click="selected = t.id"
                    to="/new"
                    >新建实验</RouterLink
                  >
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
    <section class="panel padded stack">
      <h2>测量环境</h2>
      <div>
        iPerf3 ·
        {{ snapshot?.iperfAvailable ? '客户端可用' : '未安装或校验失败' }}
      </div>
      <p class="caption">
        127.0.0.1 自动启动一次性服务端。远端须事先启动 iPerf3 服务，并在添加目标
        时填写对应端口。
      </p>
      <div>
        系统 Ping · {{ snapshot?.platform }} ·
        {{ snapshot?.available ? '已找到可执行文件' : '工具不可用' }}
      </div>
      <div>
        路由追踪 ·
        {{ snapshot?.platform === 'win32' ? 'tracert' : 'traceroute' }} ·
        {{ snapshot?.traceAvailable ? '已找到可执行文件' : '工具不可用' }}
      </div>
      <div class="hint">
        点击“添加域名”或“添加
        IP”即可保存一台获准测量的主机，立即生效。自定义目标可编辑端口或移除。配置文件中的主机仅可修改别名和启用状态。历史记录保留测量时的名称和地址。
      </div>
    </section>
  </div>
  <DomainDialog ref="domains" />
  <TargetDialog ref="dlg" />
</template>
