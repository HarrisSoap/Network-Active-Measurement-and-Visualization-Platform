// Local acceptance only. Run the existing independent browser suites serially.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
const root = resolve(import.meta.dirname, '..')
const results = resolve(root, 'test-results')
if (!existsSync(resolve(root, 'apps/web/dist/index.html'))) {
  console.error('请先运行启动系统.bat 完成首次构建。')
  process.exit(1)
}
mkdirSync(results, { recursive: true })
const folder = mkdtempSync(resolve(results, 'single-host-'))
const report = resolve(folder, '单机验收结果.md')
const jobs = [
  ['Ping', 'browser.mjs', '20 次回环应答、刷新、取消、对比及导出'],
  ['Traceroute', 'trace-browser.mjs', '真实回环一跳、离线六跳示例、对比及导出'],
  [
    'iPerf3',
    'iperf-browser.mjs',
    'TCP 和 UDP 各正反向、分段、接收端汇总及停止',
  ],
  [
    '组合测量',
    'combined-browser.mjs',
    '串行测量、部分完成、重试、停止、对比及导出',
  ],
]
const lines = [
  '# NetScope 单机验收结果',
  '',
  new Date().toLocaleString('zh-CN') + ' · 浏览器独立测试库',
  '',
  '真实测量使用 127.0.0.1。多跳拓扑示例为离线数据。结果仅反映本机功能，不能用于评价外部链路。',
  '',
  '| 模块 | 结果 | 核对内容 | 日志 |',
  '| --- | --- | --- | --- |',
]
console.log('本机验收只使用回环地址。结果目录', folder)
let passed = 0
for (const [title, script, scope] of jobs) {
  console.log('正在验证', title)
  const run = spawnSync(
    process.execPath,
    [resolve(import.meta.dirname, script)],
    {
      cwd: root,
      windowsHide: true,
      encoding: 'utf8',
      timeout: 180000,
      maxBuffer: 4 * 1024 * 1024,
    },
  )
  const ok = run.status === 0 && !run.error
  if (ok) passed++
  const logName = script + '.log'
  writeFileSync(
    resolve(folder, logName),
    [run.stdout, run.stderr, run.error?.message].filter(Boolean).join('\n'),
  )
  const status = ok ? '通过' : '未通过'
  lines.push(
    '| ' +
      title +
      ' | ' +
      status +
      ' | ' +
      scope +
      ' | [查看日志](' +
      logName +
      ') |',
  )
  console.log(title, status)
}
lines.push(
  '',
  '共 ' +
    jobs.length +
    ' 项，通过 ' +
    passed +
    ' 项。未通过时请查看对应日志，确认本机 ICMP 权限、浏览器、iPerf3 工具及测试端口可用。',
  '',
)
writeFileSync(report, lines.join('\n'))
console.log('已写入', report)
if (passed !== jobs.length) process.exitCode = 1
