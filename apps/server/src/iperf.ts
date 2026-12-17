import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import type {
  IperfOptions,
  Interval,
  Summary,
} from '../../../packages/contracts/index.ts'

const portable = resolve(import.meta.dirname, '../../../tools/iperf3-win64')
function verified(file: string, hex: string) {
  const path = resolve(portable, file)
  return (
    existsSync(path) &&
    createHash('sha256').update(readFileSync(path)).digest('hex') ===
      hex.toLowerCase()
  )
}
function locate() {
  if (process.platform === 'win32') {
    if (
      verified(
        'iperf3.exe',
        '5B41D8BCF410BCFBB1189806FAC6983118BA047F5149D6DBF423FF86AB591F1E',
      ) &&
      verified(
        'cygwin1.dll',
        'ED9D5379061E5DE79C3375CC62246C2142EA1C97D94F4D16BFBEA6FB1B7FC889',
      )
    )
      return resolve(portable, 'iperf3.exe')
    return undefined
  }
  return ['/usr/bin/iperf3', '/usr/local/bin/iperf3'].find(existsSync)
}
const exe = locate()
export const iperfAvailable = !!exe
let streaming: boolean | undefined
function useStreaming() {
  if (streaming === undefined) {
    const help = spawnSync(exe!, ['--help'], {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 3000,
    })
    streaming = !!help.stdout?.includes('--json-stream')
  }
  return streaming
}
function nonnegative(v: unknown) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null
}
function required(v: unknown) {
  const n = nonnegative(v)
  if (n === null) throw Error('iPerf3 输出缺少有效数值')
  return n
}
type Fields = Record<string, unknown>
function udpFields(x: Fields) {
  const lost = nonnegative(x.lost_packets),
    packets = nonnegative(x.packets)
  return {
    jitterMs: nonnegative(x.jitter_ms),
    lost,
    packets,
    loss:
      nonnegative(x.lost_percent) ??
      (lost !== null && packets ? (lost / packets) * 100 : null),
  }
}
export function parseInterval(data: { sum: Fields }): Interval | null {
  const s = data?.sum
  if (!s) throw Error('缺少分段统计')
  if (s.omitted === true) return null
  const start = required(s.start),
    end = required(s.end)
  if (end === start) return null
  if (end < start || typeof s.sender !== 'boolean')
    throw Error('分段时间或报告端无效')
  return {
    start,
    end,
    bytes: required(s.bytes),
    bps: required(s.bits_per_second),
    sender: s.sender,
    ...udpFields(s),
  }
}
export function parseSummary(
  end: { sum_received?: Fields; sum_sent?: Fields; sum?: Fields },
  version: string,
): Summary {
  const rx =
    end?.sum_received ?? (end?.sum?.sender === false ? end.sum : undefined)
  if (!rx) throw Error('未找到接收端汇总，不能使用发送速率替代')
  return {
    receivedBps: required(rx.bits_per_second),
    sentBps: nonnegative(end.sum_sent?.bits_per_second),
    receivedBytes: required(rx.bytes),
    seconds: required(rx.seconds),
    version,
    ...udpFields(rx),
  }
}
export function friendlyError(message: string) {
  if (/busy/i.test(message)) return '服务端正在执行其他测试，请稍后重试'
  if (/unable to connect|refused|timed out|no route/i.test(message))
    return '连接失败，请检查服务端、端口和网络连通性'
  if (/address already in use/i.test(message))
    return '本机回环端口已占用，请先停止冲突的服务'
  return 'iPerf3 测量失败，请查看原始输出'
}
export type IperfProbe = (
  ip: string,
  o: IperfOptions,
  signal: AbortSignal,
  append: (x: Interval) => void,
) => Promise<{ raw: string; summary: Summary | null; error?: string }>
export const runIperf: IperfProbe = async (ip, o, signal, append) => {
  if (!exe) throw Error('缺少可用的 iPerf3 程序')
  if (signal.aborted) return { raw: '', summary: null }
  const stream = useStreaming()
  const port = String(o.port)
  const args = [
    '-4',
    '-c',
    ip,
    '-p',
    port,
    '-t',
    String(o.durationSec),
    '-i',
    '1',
    '-b',
    String(o.targetMbps * 1000000),
    '--connect-timeout',
    '3000',
    ...(stream ? ['--json-stream', '--forceflush'] : ['-J']),
  ]
  if (o.protocol === 'udp') args.push('-u', '-l', '1200')
  if (o.direction === 'reverse') args.push('-R')
  const opts = {
    windowsHide: true,
    shell: false,
    env: { ...process.env, LC_ALL: 'C' },
  }
  let raw = '',
    err = '',
    error: string | undefined,
    summary: Summary | null = null,
    version = '',
    samples = 0,
    total = 0,
    closed = false
  const children = new Set<ReturnType<typeof spawn>>()
  const completions: Promise<void>[] = []
  function stop() {
    closed = true
    for (const c of children)
      if (c.exitCode === null && !c.killed) c.kill('SIGKILL')
  }
  function fail(reason: string) {
    error ??= reason
    stop()
  }
  function start(argv: string[]) {
    const child = spawn(exe!, argv, opts)
    children.add(child)
    completions.push(
      new Promise<void>((resolve) =>
        child.once('close', () => {
          children.delete(child)
          resolve()
        }),
      ),
    )
    child.once('error', () => fail('无法启动或结束 iPerf3 进程'))
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (s: string) => {
      if (accept(s)) err += s
    })
    return child
  }
  function accept(s: string) {
    if (closed) return false
    if ((total += Buffer.byteLength(s)) > 2 * 1024 * 1024) {
      fail('iPerf3 输出超过 2 MiB')
      return false
    }
    return true
  }
  const deadline = setTimeout(
    () => fail('超过测试时限，已停止测量'),
    (o.durationSec + 15) * 1000,
  )
  signal.addEventListener('abort', stop, { once: true })
  // One-use loopback server. Never launch listeners for a remote host.
  try {
    if (ip === '127.0.0.1') {
      const server = start([
        '-4',
        '-s',
        '-1',
        '-B',
        '127.0.0.1',
        '-p',
        port,
        '--idle-timeout',
        '8',
        '--forceflush',
      ])
      await new Promise<void>((resolve) => {
        let out = ''
        server.stdout.on('data', (buf) => {
          if (accept(buf.toString())) out += buf.toString()
          if (out.includes('Server listening on')) resolve()
        })
        server.once('close', () => {
          if (!out.includes('Server listening on') && !closed)
            fail(friendlyError(err + out))
          resolve()
        })
      })
    }
    if (!closed) {
      const client = start(args)
      client.stdout.setEncoding('utf8')
      let pending = ''
      function interval(data: Parameters<typeof parseInterval>[0]) {
        const x = parseInterval(data)
        if (!x) return
        if (x.sender !== (o.direction === 'forward'))
          throw Error('分段报告端与方向不匹配')
        append(x)
        samples++
      }
      function parse(s: string) {
        if (!s.trim() || closed) return
        try {
          const result = JSON.parse(s)
          if (result.error || result.event === 'error')
            return fail(friendlyError(String(result.error || result.data)))
          if (!stream || result.event === 'start') {
            const start = stream ? result.data : result.start
            version = String(start?.version ?? '')
            const test = start?.test_start
            if (
              test?.protocol?.toLowerCase() !== o.protocol ||
              !!test.reverse !== (o.direction === 'reverse')
            )
              throw Error('iPerf3 返回的协议或方向不匹配')
          }
          if (!stream) for (const i of result.intervals) interval(i)
          if (result.event === 'interval') interval(result.data)
          if (!stream || result.event === 'end')
            summary = parseSummary(stream ? result.data : result.end, version)
        } catch (e) {
          fail(
            e instanceof SyntaxError
              ? '无法解析 iPerf3 JSON 输出'
              : e instanceof Error
                ? e.message
                : '解析失败',
          )
        }
      }
      client.stdout.on('data', (chunk: string) => {
        if (!accept(chunk)) return
        raw += chunk
        if (stream) {
          const lines = (pending + chunk).split('\n')
          pending = lines.pop() || ''
          lines.forEach(parse)
        }
      })
      const code = await new Promise<number | null>((resolve) =>
        client.once('close', resolve),
      )
      parse(stream ? pending : raw)
      if (!closed && code !== 0) fail(friendlyError(err + raw))
      if (!closed && (!samples || !summary))
        fail('未获取完整的分段数据与接收端汇总')
    }
  } finally {
    clearTimeout(deadline)
    signal.removeEventListener('abort', stop)
    stop()
    await Promise.all(completions)
  }
  return {
    raw: [raw.trim(), err.trim()].filter(Boolean).join('\n'),
    summary: signal.aborted || error ? null : summary,
    error,
  }
}
