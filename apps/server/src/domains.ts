import { lookup } from 'node:dns/promises'
import { domainToASCII } from 'node:url'
import { validTargetIp } from '../../../packages/contracts/index.ts'
import { problem } from './store.ts'

export type LookupV4 = (domain: string) => Promise<string[]>
const systemLookup: LookupV4 = async (domain) =>
  (await lookup(domain, { family: 4, all: true, verbatim: true })).map(
    (row) => row.address,
  )

export function normalizeDomain(input: string) {
  const name = input
    .trim()
    .replace(/[。．｡]/g, '.')
    .replace(/\.$/, '')
  const invalid = () =>
    problem(400, '请输入完整域名，例如 www.baidu.com，不含协议、路径或端口')
  if (!/^[\p{L}\p{M}\p{N}.-]+$/u.test(name)) return invalid()
  const ascii = domainToASCII(name).toLowerCase()
  const labels = ascii.split('.')
  if (
    ascii.length > 253 ||
    labels.length < 2 ||
    /^\d+$/.test(labels.at(-1)!) ||
    !labels.every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))
  )
    return invalid()
  return ascii
}

// Lookup runs on the measurement host. Never pass a DNS name to a measurement process.
export async function resolveTarget(
  input: string,
  resolve: LookupV4 = systemLookup,
  timeoutMs = 4500,
) {
  const domain = normalizeDomain(input)
  let timer: ReturnType<typeof setTimeout> | undefined
  let answers: string[]
  try {
    answers = await Promise.race([
      resolve(domain),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              Object.assign(new Error('DNS timeout'), { code: 'ETIMEOUT' }),
            ),
          timeoutMs,
        )
      }),
    ])
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code === 'ETIMEOUT' || code === 'EAI_AGAIN' || code === 'ETIMEDOUT')
      problem(504, '域名解析超时，请检查网络和 DNS 后重试')
    if (code === 'ENOTFOUND' || code === 'ENODATA')
      problem(422, '未找到该域名的 IPv4 地址，请检查拼写和网络')
    problem(502, '系统域名解析失败，请稍后重试')
  } finally {
    clearTimeout(timer)
  }
  const addresses = [...new Set(answers.filter(validTargetIp))]
  if (!addresses.length) problem(422, '该域名没有可用于测量的 IPv4 地址')
  return { domain, addresses }
}

export async function confirmAddress(
  domain: string,
  ip: string,
  resolver?: LookupV4,
) {
  const result = await resolveTarget(domain, resolver)
  if (!result.addresses.includes(ip))
    problem(
      409,
      '所选 IPv4 已不在当前 DNS 结果中，请点击“重新解析”并确认测量地址',
    )
  return result.domain
}
