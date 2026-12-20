import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { executable, assetName } from '../runtime.js'
import { launch } from '../service.js'

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'memora-install-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return { XDG_CACHE_HOME: dir, PATH: dir }
}

test('platform selection covers desktop architectures', () => {
  assert.equal(assetName('win32', 'x64'), 'memora-windows-amd64.exe')
  assert.equal(assetName('darwin', 'arm64'), 'memora-darwin-arm64')
  assert.equal(assetName('linux', 'x64'), 'memora-linux-amd64')
  assert.throws(() => assetName('linux', 'ia32'), /unsupported/)
})

test('explicit endpoints and installed executables take priority over downloading', async t => {
  const env = await fixture(t)
  const path = join(env.PATH, process.platform === 'win32' ? 'memora.exe' : 'memora')
  const options = { download() { throw new Error('unexpected download') } }
  assert.equal(await launch({}, {}, {}, { MEMORA_URL: 'http://localhost:8787' }, 8787, options), undefined)
  assert.equal(await launch({}, {}, {}, { MEMORA_AUTOSTART: '0' }, 8787, options), undefined)
  await assert.rejects(executable({ ...env, MEMORA_AUTO_DOWNLOAD: '0' }, options), /missing/)
  await writeFile(path, 'existing', { mode: 0o700 })
  assert.equal(await executable(env, options), path)
  assert.equal(await executable({ ...env, MEMORA_BIN: 'custom' }, options), 'custom')
})

test('a corrupt response never becomes an executable', async t => {
  const env = await fixture(t)
  await assert.rejects(executable(env, { download: async () => [Buffer.from('bad')] }), /integrity/)
  const files = await readdir(env.PATH, { recursive: true, withFileTypes: true })
  assert.ok(!files.some(f => f.isFile()))
})

test('verified release installs once and detects later cache corruption', {
  skip: !process.env.TEST_MEMORA_ASSET
}, async t => {
  const env = await fixture(t)
  const bytes = await readFile(process.env.TEST_MEMORA_ASSET)
  let requests = 0
  const download = async () => { requests++; return [bytes] }
  const file = await executable(env, { download })
  assert.equal(await executable(env, { download }), file)
  assert.equal(requests, 1)
  await writeFile(file, 'corrupted')
  await executable(env, { download })
  assert.equal(requests, 2)
  assert.deepEqual(await readFile(file), bytes)
})
