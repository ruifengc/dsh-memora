import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { connect } from './client.js'

if (!process.argv[2]) throw new Error('Pass the path to the Memora executable.')
const probe = createServer()
probe.listen(0, '127.0.0.1')
await once(probe, 'listening')
const address = '127.0.0.1:' + probe.address().port
await new Promise(resolve => probe.close(resolve))

const dir = await mkdtemp(join(tmpdir(), 'memora-check-'))
const url = 'http://' + address
const service = spawn(resolve(process.argv[2]), ['-listen', address, '-db', join(dir, 'test.db')], {
  env: { HOME: dir, PATH: process.env.PATH }, stdio: 'inherit'
})
let failed
service.on('error', error => { failed = error })
try {
  const api = connect({ url })
  for (let i = 0; i < 50; i++) {
    await sleep(100)
    if (failed) throw failed
    if (service.exitCode !== null) throw new Error('Test service exited before startup')
    if ((await api.status().catch(() => null))?.service === 'memora') break
    if (i === 49) throw new Error('Test service did not start')
  }
  const runner = spawn(process.execPath, ['--test'], {
    stdio: 'inherit', env: { HOME: dir, PATH: process.env.PATH, TEST_MEMORA_URL: url, TEST_MEMORA_BIN: resolve(process.argv[2]),
      TEST_MEMORA_ASSET: process.env.TEST_MEMORA_ASSET,
      DSH_BIN: process.env.DSH_BIN || resolve('node_modules/.bin/dsh') }
  })
  const [code] = await once(runner, 'exit')
  process.exitCode = code ?? 1
} finally {
  if (service.kill()) await once(service, 'exit')
  await rm(dir, { recursive: true, force: true })
}
