import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { isIPv4 } from 'node:net'
import { join } from 'node:path'
import { decode } from './ping.ts'
import type {
  Hop,
  ProbeTime,
  TraceEnd,
} from '../../../packages/contracts/index.ts'

const windows = process.platform === 'win32'
const path = windows
  ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'TRACERT.EXE')
  : process.platform === 'linux'
    ? ['/usr/bin/traceroute', '/usr/sbin/traceroute', '/bin/traceroute'].find(
        existsSync,
      )
    : undefined
export const traceAvailable = !!path && existsSync(path)
const unreachable =
  /unreachable|无法访问|无法到达|無法連線|不可达|無法到達|!([HNXPFSVAC]|\d+)/i
// Windows prints a single address after all three times. Linux may switch responders mid-line.
export function parseHop(
  line: string,
  platform: 'win32' | 'linux',
): Hop | null {
  const match = /^\s*(\d{1,2})\s+(.+?)\s*$/.exec(line)
  if (!match) return null
  const ttl = Number(match[1]),
    body = match[2]
  const addresses: string[] = [],
    probes: ProbeTime[] = []
  let address: string | null = null
  for (const token of body.matchAll(
    /\b(?:\d{1,3}\.){3}\d{1,3}\b|((?:<|小于|小於)\s*)?(\d+(?:[.,]\d+)?)\s*(?:ms|毫秒)|\*|![A-Za-z0-9-]+/gi,
  )) {
    const text = token[0]
    if (isIPv4(text)) {
      address = text
      if (!addresses.includes(text)) addresses.push(text)
    } else if (text.startsWith('!')) {
      if (probes.length) probes.at(-1)!.note = text
    } else if (text === '*') probes.push({ ms: null, lt: false, address: null })
    else if (token[2])
      probes.push({
        ms: Number(token[2].replace(',', '.')),
        lt: !!token[1],
        address: platform === 'linux' ? address : null,
      })
  }
  if (
    ttl < 1 ||
    ttl > 30 ||
    probes.length !== 3 ||
    probes.some((p) => p.ms !== null && !Number.isFinite(p.ms))
  )
    return null
  if (
    !addresses.length &&
    probes.some((p) => p.ms !== null) &&
    !unreachable.test(body)
  )
    return null
  return { ttl, addresses, probes, unreachable: unreachable.test(body) }
}
export function classify(
  hops: Hop[],
  ip: string,
  max: number,
  raw = '',
): TraceEnd {
  const last = hops.at(-1)
  // A Linux !H on one probe does not invalidate another reply from the target.
  // Windows only supplies a row-level address, so keep row errors authoritative there.
  if (
    last?.addresses.includes(ip) &&
    last.probes.some(
      (p) =>
        p.ms !== null &&
        !p.note &&
        (p.address === ip || (!p.address && !last.unreachable)),
    )
  )
    return 'reached'
  // Windows may print a terminal error without three probes. Ignore old hop errors.
  const terminal =
    raw
      .trim()
      .split(/\r?\n/)
      .filter(
        (line) =>
          line.trim() &&
          !/trace complete|跟踪完成|追踪完成|追蹤完成/i.test(line),
      )
      .at(-1) ?? ''
  if (
    last?.unreachable ||
    (unreachable.test(terminal) &&
      (!last ||
        !terminal.match(/^\s*\d+\s/) ||
        parseInt(terminal, 10) >= last.ttl))
  )
    return 'unreachable'
  return last?.ttl === max ? 'limit' : 'incomplete'
}
type TraceResult = { raw: string; reason: TraceEnd; error?: string }
export type TraceProbe = (
  ip: string,
  max: number,
  timeout: number,
  signal: AbortSignal,
  onHop: (h: Hop) => void,
) => Promise<TraceResult>
export const trace: TraceProbe = async (ip, max, timeout, signal, onHop) => {
  if (!traceAvailable || !path) throw Error('系统路由追踪工具不可用')
  if (signal.aborted) return { raw: '', reason: 'incomplete' }
  const args = windows
    ? ['-4', '-d', '-h', String(max), '-w', String(timeout), ip]
    : [
        '-4',
        '-I',
        '-n',
        '-q',
        '3',
        '-m',
        String(max),
        '-w',
        String(timeout / 1000),
        ip,
      ]
  return new Promise((resolve, reject) => {
    const proc = spawn(path, args, {
      shell: false,
      windowsHide: true,
      env: { ...process.env, LC_ALL: 'C' },
    })
    const chunks: Buffer[] = [],
      hops: Hop[] = []
    let pending = Buffer.alloc(0),
      size = 0,
      error: string | undefined
    const stop = () => {
      proc.kill('SIGKILL')
    }
    function fail(message: string) {
      error ??= message
      stop()
    }
    const deadline = setTimeout(
      () => fail('追踪进程超过执行时限'),
      max * 3 * timeout + 15000,
    )
    signal.addEventListener('abort', stop, { once: true })
    function accept(line: string) {
      if (signal.aborted || error) return
      const h = parseHop(line, windows ? 'win32' : 'linux')
      if (!h) return
      if (h.ttl !== hops.length + 1 || h.ttl > max)
        return fail('跳序不连续，请核对工具输出')
      try {
        onHop(h)
        hops.push(h)
      } catch {
        fail('保存逐跳数据失败')
      }
    }
    function collect(b: Buffer) {
      if ((size += b.length) > 1024 * 1024) return fail('追踪输出超过 1 MiB')
      chunks.push(b)
    }
    proc.stderr.on('data', collect)
    proc.stdout.on('data', (b: Buffer) => {
      collect(b)
      if (error) return
      pending = Buffer.concat([pending, b])
      let newline
      while ((newline = pending.indexOf(10)) >= 0) {
        accept(decode(pending.subarray(0, newline)))
        pending = pending.subarray(newline + 1)
      }
    })
    proc.on('error', () => {
      error = '无法启动或终止路由追踪工具'
    })
    proc.once('close', (code) => {
      clearTimeout(deadline)
      signal.removeEventListener('abort', stop)
      try {
        if (pending.length) accept(decode(pending))
        const raw = decode(Buffer.concat(chunks)).trim()
        const reason = classify(hops, ip, max, raw)
        if (!signal.aborted && !error) {
          if (
            /permission denied|not permitted|requires.*privilege|权限不足|access is denied/i.test(
              raw,
            )
          )
            error = '没有执行 ICMP 追踪的权限'
          else if (code !== 0 && reason !== 'unreachable')
            error = '系统追踪工具异常退出，请查看原始输出'
          else if (reason === 'incomplete')
            error = '未能确认追踪结果，请核对原始输出'
        }
        resolve({
          raw,
          reason: signal.aborted || error ? 'incomplete' : reason,
          error,
        })
      } catch (e) {
        reject(e)
      }
    })
  })
}
