import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { createSocket } from 'node:dgram'
import type { Reply } from '../../../packages/contracts/index.ts'

const win = process.platform === 'win32'
export const executable = win
  ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'PING.EXE')
  : ['/usr/bin/ping', '/bin/ping'].find(existsSync)
export const available =
  !!executable &&
  existsSync(executable) &&
  (win || process.platform === 'linux')

export function decode(buf: Buffer) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    return new TextDecoder('gb18030').decode(buf)
  }
}
export function parseReply(raw: string, ip: string): Reply {
  const base = { raw, ms: null, lt: false }
  for (const line of raw.split(/\r?\n/)) {
    const time = line.match(
      /(?:time|时间|時間)\s*([=<])\s*([\d.]+)\s*(?:ms|毫秒)/i,
    )
    if (
      time &&
      /\bttl[= ]\d+/i.test(line) &&
      line.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/)?.[0] === ip &&
      Number.isFinite(+time[2])
    )
      return { raw, outcome: 'reply', ms: +time[2], lt: time[1] === '<' }
  }
  if (
    /general failure|access denied|常见故障|一般故障|permission denied|operation not permitted/i.test(
      raw,
    )
  )
    return {
      ...base,
      outcome: 'error',
      error: '系统无法发送 ICMP，请检查网络驱动与权限',
    }
  if (
    /unreachable|无法访问|无法到达|無法連線|不可达|TTL expired|Time to live exceeded|传输中过期/i.test(
      raw,
    )
  )
    return { ...base, outcome: 'unreachable' }
  if (
    /request timed out|请求超时|要求等候逾時|请求逾时|100(?:\.0+)?% packet loss/i.test(
      raw,
    )
  )
    return { ...base, outcome: 'timeout' }
  return {
    ...base,
    outcome: 'error',
    error: '无法识别 Ping 输出，请核对原始记录',
  }
}

// UDP connect only queries the OS route. No datagram is sent.
export async function sourceFor(
  ip: string,
): Promise<{ source: string | null; adapter: string | null }> {
  const s = createSocket('udp4')
  try {
    await new Promise<void>((resolve, reject) => {
      s.once('error', reject)
      s.connect(9, ip, resolve)
    })
    const source = s.address().address
    return {
      source,
      adapter:
        Object.entries(networkInterfaces()).find(([, v]) =>
          v?.some((x) => x.address === source),
        )?.[0] ?? null,
    }
  } catch {
    return { source: null, adapter: null }
  } finally {
    s.close()
  }
}
export type Probe = (
  ip: string,
  timeout: number,
  signal: AbortSignal,
) => Promise<Reply | null>
export const ping: Probe = async (ip, timeout, signal) => {
  if (signal.aborted) return null
  if (!available || !executable) throw Error('当前系统未找到支持的 Ping 工具')
  const args = win
    ? ['-4', '-n', '1', '-l', '32', '-w', String(timeout), ip]
    : ['-4', '-n', '-c', '1', '-s', '32', '-W', String(timeout / 1000), ip]
  return new Promise((resolve, reject) => {
    const proc = spawn(executable, args, {
      shell: false,
      windowsHide: true,
      env: { ...process.env, LC_ALL: 'C' },
    })
    const chunks: Buffer[] = []
    let size = 0,
      problem = ''
    function collect(data: Buffer) {
      size += data.length
      if (size > 65536) {
        problem = 'Ping 输出超过上限'
        proc.kill('SIGKILL')
      } else chunks.push(data)
    }
    proc.stdout.on('data', collect)
    proc.stderr.on('data', collect)
    const stop = () => {
      proc.kill('SIGKILL')
    }
    signal.addEventListener('abort', stop, { once: true })
    const deadline = setTimeout(() => {
      problem = 'Ping 进程超时'
      stop()
    }, timeout + 3000)
    proc.on('error', () => {
      problem = '无法启动或终止系统 Ping 进程'
    })
    proc.once('close', () => {
      clearTimeout(deadline)
      signal.removeEventListener('abort', stop)
      if (signal.aborted) return resolve(null)
      try {
        const raw = decode(Buffer.concat(chunks)).trim()
        resolve(
          problem
            ? { outcome: 'error', ms: null, lt: false, error: problem, raw }
            : parseReply(raw, ip),
        )
      } catch (e) {
        reject(e)
      }
    })
  })
}
