import { createHash, randomUUID } from 'node:crypto'
import { access, chmod, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { Agent, get } from 'node:https'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'

const release = 'runtime-5c6bb5a'
const checksums = {
  'memora-darwin-amd64': '23fb4f7ff4ef4483784dff5ebd31e40c8f21287086a6769f859bfbc8d16a9884',
  'memora-darwin-arm64': '353c3be7bda50421963f9c218d1b129c0684a4f32699f28bac5de4f4444c63b8',
  'memora-linux-amd64': '8c0bd8135ff4e8550ab2290af746a69fb9960711a4d6d74c5389994a6881b2a6',
  'memora-linux-arm64': 'f418c487c4270e1b1d0e3d515f8ac069d6f4e4cb7157c512b660cac95aa38a69',
  'memora-windows-amd64.exe': '9cea1a389794d777bfe3e29207c1011b49e9389a4fe7f12e002641960223f7fc',
  'memora-windows-arm64.exe': '7bb3184b117da467656fac7216e61249b9bb38976e5b541269dca04c8d530336',
}

export function assetName(platform, arch) {
  const os = platform === 'win32' ? 'windows' : platform
  const cpu = arch === 'x64' ? 'amd64' : arch
  const name = 'memora-' + os + '-' + cpu + (os === 'windows' ? '.exe' : '')
  if (!Object.hasOwn(checksums, name)) throw new Error('unsupported')
  return name
}

async function installed(env) {
  if (env.MEMORA_BIN) return env.MEMORA_BIN
  const exe = process.platform === 'win32' ? 'memora.exe' : 'memora'
  for (const dir of (env.PATH || '').split(delimiter)) {
    if (!isAbsolute(dir)) continue
    const path = join(dir, exe)
    try {
      await access(path, constants.X_OK)
      if ((await stat(path)).isFile()) return path
    } catch { /* Continue through PATH. */ }
  }
}

const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const maxSize = 32 * 1024 * 1024

async function verified(path, hash) {
  try {
    if ((await stat(path)).size > maxSize) return false
    return digest(await readFile(path)) === hash
  } catch { return false }
}

// Use a private agent so proxy preferences never change the host's global dispatcher.
async function github(url, { signal }) {
  const agent = new Agent({ proxyEnv: process.env, keepAlive: false })
  for (let i = 0; i < 5; i++) {
    const response = await new Promise((resolve, reject) => {
      get(url, { signal, agent }, resolve).on('error', reject)
    })
    if (response.statusCode === 200) return response
    response.destroy()
    if (![301, 302, 303, 307, 308].includes(response.statusCode) || !response.headers.location) break
    const next = new URL(response.headers.location, url)
    if (next.protocol !== 'https:' || next.username || next.password ||
        !(next.hostname === 'github.com' || next.hostname.endsWith('.githubusercontent.com'))) break
    url = next.href
  }
  throw new Error('download')
}

export async function executable(env, { signal, progress = () => {}, download = github } = {}) {
  const local = await installed(env)
  if (local) return local
  const name = assetName(process.platform, process.arch)
  const hash = checksums[name]
  const root = env.XDG_CACHE_HOME || env.LOCALAPPDATA || join(env.HOME || homedir(), '.cache')
  if (!isAbsolute(root)) throw new Error('cache')
  const dir = join(root, 'dsh-memora', release)
  const file = join(dir, name)
  if (await verified(file, hash)) {
    await chmod(file, 0o700)
    return file
  }
  if (env.MEMORA_AUTO_DOWNLOAD === '0') throw new Error('missing')
  progress('downloading')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const timeout = AbortSignal.timeout(120000)
  const res = await download('https://github.com/ruifengc/memora/releases/download/' + release + '/' + name,
    { signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
  const chunks = []
  let size = 0
  for await (const chunk of res) {
    size += chunk.length
    if (size > maxSize) throw new Error('integrity')
    chunks.push(chunk)
  }
  const bytes = Buffer.concat(chunks)
  if (digest(bytes) !== hash) throw new Error('integrity')
  const temp = file + '.' + randomUUID()
  try {
    await writeFile(temp, bytes, { mode: 0o700, flag: 'wx' })
    try { await rename(temp, file) } catch (error) {
      // A second profile may have finished a verified install while we downloaded.
      if (!await verified(file, hash)) throw error
    }
  } finally {
    await rm(temp, { force: true })
  }
  return file
}
