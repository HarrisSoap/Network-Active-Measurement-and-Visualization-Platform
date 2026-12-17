// Run after the combined browser test. Work on an independent copy only.
import { backup, DatabaseSync } from 'node:sqlite'
import {
  mkdirSync,
  readdirSync,
  mkdtempSync,
  existsSync,
  writeFileSync,
  statSync,
} from 'node:fs'
import { resolve } from 'node:path'
import { Store, root } from '../apps/server/src/store.ts'
import { createApp } from '../apps/server/src/app.ts'
import assert from 'node:assert/strict'
const dir = resolve(root, 'test-results')
mkdirSync(dir, { recursive: true })
const file = readdirSync(dir)
  .filter((n) => n.startsWith('combined-'))
  .map((n) => resolve(dir, n, 'combined.sqlite'))
  .filter(existsSync)
  .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
if (!file) throw Error('请先运行 npm run test:combined')
const temp = resolve(root, 'tmp/pdfs'),
  folder = process.argv.includes('--update-sample')
    ? resolve(root, 'output/pdf')
    : temp
for (const d of [temp, folder]) mkdirSync(d, { recursive: true })
const target = resolve(mkdtempSync(resolve(temp, 'sample-')), 'report.sqlite')
const db = new DatabaseSync(file, { readOnly: true })
await backup(db, target)
db.close()
const s = new Store(target)
assert.ok(
  s
    .get(1)
    .tasks?.every((t) => t.ip === '127.0.0.1' && t.status === 'succeeded'),
)
console.log(file)
const { app } = createApp(s, 3183)
try {
  for (const id of [1, 2, 3, 4]) {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/experiments/' + id + '/report.pdf',
      headers: { host: '127.0.0.1:3183', 'x-netscope': '1' },
    })
    assert.equal(
      response.statusCode,
      200,
      response.statusCode === 200 ? '' : response.body,
    )
    assert.equal(response.rawPayload.subarray(0, 4).toString(), '%PDF')
    writeFileSync(
      resolve(
        id === 1 ? folder : temp,
        id === 1 ? 'NetScope-回环组合实验报告.pdf' : 'check-' + id + '.pdf',
      ),
      response.rawPayload,
    )
  }
} finally {
  await app.close()
}
