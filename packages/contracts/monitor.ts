export const stations = [
  { name: '阿里 DNS', ip: '223.5.5.5' },
  { name: '腾讯 DNS', ip: '119.29.29.29' },
  { name: 'Cloudflare', ip: '1.1.1.1' },
  { name: 'Google DNS', ip: '8.8.8.8' },
]
export const intervalMs = 10 * 60_000
export type Reading = {
  ip: string
  sent: number
  received: number
  avg: string
  // Older stored rounds only contain the average.
  min?: string
  max?: string
  upper: number | null
  limited: boolean
  loss: number | null
  unreachable: number
  error?: string
}
export type Round = { time: number; results: Reading[] }
export type MonitorSnapshot = {
  enabled: boolean
  running: boolean
  next: number | null
  error: string
  rounds: Round[]
}
