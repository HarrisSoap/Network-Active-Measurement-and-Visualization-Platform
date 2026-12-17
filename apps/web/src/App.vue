<script setup lang="ts">
import { watchEffect, ref } from 'vue'
import {
  Activity,
  Stethoscope,
  Server,
  LayoutDashboard,
  Monitor,
  History,
  GitCompareArrows,
  Moon,
  Sun,
  CircleHelp,
  X,
  Radio,
  RefreshCw,
} from '@lucide/vue'
import { useRoute } from 'vue-router'
import { snapshot, offline, recent, refresh, dark, active, poll } from './model'
const links = [
  ['/', '测量概览', LayoutDashboard],
  ['/screen', '性能大屏', Monitor],
  ['/history', '实验记录', History],
  ['/compare', '实验对比', GitCompareArrows],
  ['/diagnostics', '网络诊断', Stethoscope],
  ['/targets', '目标管理', Server],
] as const
const help = ref<HTMLDialogElement>()
const route = useRoute()
watchEffect(() => {
  document.documentElement.classList.toggle('dark', dark.value)
  localStorage.setItem('netscope-theme', dark.value ? 'dark' : 'light')
})
poll(refresh, () =>
  offline.value ? 3500 : recent.value.some(active) ? 950 : 4500,
)
</script>
<template>
  <header>
    <div class="shell top">
      <RouterLink class="brand" to="/"
        ><span class="logo"><Activity :size="27" /></span>NetScope</RouterLink
      >
      <nav>
        <RouterLink
          v-for="[url, name, ico] in links"
          :key="url"
          :to="url"
          :class="{
            active:
              route.path === url ||
              (url === '/history' && route.path.startsWith('/detail/')),
          }"
          ><component :is="ico" :size="17" />{{ name }}</RouterLink
        >
      </nav>
      <div class="toptools">
        <span class="demo" :class="offline ? 'warn' : 'good'"
          ><Radio :size="15" />
          {{ offline ? '服务离线' : snapshot ? '本机服务' : '连接中' }}</span
        ><i class="vline"></i>
        <button class="round" aria-label="切换主题" @click="dark = !dark">
          <Sun v-if="dark" /><Moon v-else />
        </button>
        <button class="round" aria-label="使用说明" @click="help?.showModal()">
          <CircleHelp />
        </button>
      </div>
    </div>
  </header>
  <main class="shell">
    <div v-if="offline" class="hint row warn">
      {{ offline }}<button @click="refresh"><RefreshCw />重新连接</button>
    </div>
    <RouterView
      v-if="snapshot"
      :key="
        route.path === '/diagnostics' ||
        route.path === '/new' ||
        route.path === '/compare'
          ? route.fullPath
          : route.path
      "
    />
    <div v-else-if="!offline" class="empty">正在连接本机服务…</div>
  </main>
  <dialog ref="help">
    <div class="padded stack">
      <div class="spread">
        <h2>NetScope · 网络主动测量</h2>
        <button aria-label="关闭" @click="help?.close()"><X /></button>
      </div>
      <p>
        测量从运行服务的电脑发起。127.0.0.1 只验证本机网络栈，无法反映 Wi-Fi
        或外网质量。可在新建实验或目标管理中点击“添加域名”或“添加
        IP”，保存一台获准测量的 IPv4 主机。
      </p>
      <p>
        符号 &lt;1
        表示系统只给出上界。统计区间左端包含、右端不含。图中的菱形标出上界，未应答处留空。
      </p>
      <p>
        组合实验依次执行已选的 Ping、Traceroute 和
        iPerf3。点击分项查看图表与原始输出。失败或取消的分项可单独重试。
      </p>
      <p>
        性能大屏按目标和参数展示历史趋势，异常提示只供排查。实验结束后可在详情预览和下载
        PDF 报告。报告包含源地址和路径信息，分享前请核对。
      </p>
      <p class="hint">
        iPerf3 会产生实际流量。只对获授权的服务端测速，并以接收端汇总为准。
      </p>
      <p>
        路径按 TTL
        顺序显示，星号表示未收到响应。关闭页面后服务窗口仍会继续测量。
      </p>
    </div>
  </dialog>
</template>
