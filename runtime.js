import { createHash, randomUUID } from 'node:crypto'
import { access, chmod, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { Agent, get } from 'node:https'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'

const release = 'runtime-9616423'
const checksums = {
  'memora-darwin-amd64': 'a599e18955f4334490a88bc75ffb138e431df1e0bc63daec69f2d9cdbcd7efb9',
  'memora-darwin-arm64': 'efbb801ccfa90530f711e18ad4a6a0c73f6630edf8e7133be334e1399930ceb5',
  'memora-linux-amd64': '74f61f4c5b161c31a544c33c1fbafbf647e0a58f4e49e7d3e33e9e1d7170607b',
  'memora-linux-arm64': 'bb29d3171ecf53e62bf2f707e08766a0d8fdad31e6e70f34a5e32319b828b5e1',
  'memora-windows-amd64.exe': '885caf7b34878e07fbef9290e33f2b41ddd5524478b4f1661e057d738819ef27',
  'memora-windows-arm64.exe': '98b373b44aa2479b150e314f7baa6670562e5768c0df5656ee4252f22f24f790',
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
