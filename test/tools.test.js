import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../index.js'

export function install() {
  const tools = {}, hooks = {}
  apply({ inject() {}, effect() {}, tools: { register(t) { tools[t.name] = t } }, on(event, fn) { hooks[event] = fn } })
  return { tools, hooks }
}

test('native DSH schemas validate calls and retry IDs include session provenance', async t => {
  process.env.MEMORA_URL = 'http://127.0.0.1:8787'
  const { tools } = install()
  assert.equal(Object.keys(tools).length, 10)
  const sent = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith("/status")) return Response.json({ service: "memora", llm_configured: true })
    sent.push(JSON.parse(options.body))
    return Response.json({ action: 'keep' })
  })
  await assert.rejects(tools.memora_delete.execute({ project: '', key: 'a' }, {}), /etag/)
  const exec = { agent: { session: { id: 'demo' } } }
  const args = { text: 'Use UTC', project: 'example', agent: 'fake', original: 'ignored' }
  for (let i = 0; i < 2; i++) {
    assert.equal((await tools.memora_remember.execute(args, exec)).action, 'keep')
  }
  assert.equal(sent.length, 2)
  assert.equal(sent[0].id, sent[1].id)
  assert.equal(sent[0].agent, 'dsh')
  assert.equal(sent[0].session, 'demo')
  assert.equal(sent[0].original, undefined)
  const replay = { ...args, id: "event-1" }
  await tools.memora_remember.execute(replay, exec)
  await tools.memora_remember.execute(replay, { agent: { session: { id: "other" } } })
  assert.deepEqual(sent[2], sent[3])
})

test('put and remember forward upstream content without keyword filtering', async t => {
  process.env.MEMORA_URL = 'http://127.0.0.1:8787'
  const { tools } = install()
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/status')) return Response.json({ service: 'memora', llm_configured: true })
    requests.push(JSON.parse(options.body))
    return Response.json({})
  })
  const title = 'API key'
  const text = 'tencent-tokenhub max_tokens 需要密码 https://user@example.org'
  const source = 'jhs_token.txt'
  await tools.memora_put.execute({ project: '', key: 'guide', title, text, source }, {})
  await tools.memora_remember.execute({ project: '', text, source }, {})
  assert.deepEqual(requests[0], { title, text, source })
  assert.equal(requests[1].text, text)
  assert.equal(requests[1].source, source)
})

test('Web status reports the loaded plugin version even when Memora is offline', async t => {
  const { default: manifest } = await import('../package.json', { with: { type: 'json' } })
  process.env.MEMORA_URL = 'http://127.0.0.1:8787'
  let route
  apply({
    effect() {}, on() {}, tools: { register() {} },
    inject(_, register) {
      register({ effect: run => run(), webServer: { register(value) { route = value } } })
    }
  })
  let offline = false
  t.mock.method(globalThis, 'fetch', async () => {
    if (offline) throw new Error('offline')
    return Response.json({ service: 'memora', llm_configured: true })
  })
  const res = {
    setHeader() {},
    writeHead(code) { this.code = code; return this },
    end(data) { this.data = data && JSON.parse(data) }
  }
  for (offline of [false, true]) {
    await route.handler({ method: 'GET' }, res, { principal: { kind: 'owner' } })
    assert.equal(res.code, offline ? 503 : 200)
    assert.equal(res.data.pluginVersion, manifest.version)
  }
  await route.handler({ method: 'GET' }, res)
  assert.equal(res.code, 403)
})

test('Dream Web endpoint rejects non-owners and cross-site requests before reading data', async () => {
  let route
  apply({
    effect() {}, on() {}, tools: { register() {} },
    inject(_, register) {
      register({ effect: run => run(), webServer: { register(value) {
        if (value.path === '/memora/dream') route = value
      } } })
    }
  })
  const res = { writeHead(code) { this.code = code; return this }, end() {} }
  const owner = { principal: { kind: 'owner' } }
  const req = { method: 'POST', headers: { 'x-memora': 'dream' } }
  await route.handler(req, res, { principal: { kind: 'guest' } })
  assert.equal(res.code, 403)
  await route.handler({ ...req, headers: {} }, res, owner)
  assert.equal(res.code, 403)
  req.headers['sec-fetch-site'] = 'cross-site'
  await route.handler(req, res, owner)
  assert.equal(res.code, 403)
})

test('Dream tool previews one page and forwards only explicit approval indices', async t => {
  process.env.MEMORA_URL = 'http://127.0.0.1:8787'
  const { tools } = install()
  const id = 'a'.repeat(32)
  const sent = []
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (opts.body) sent.push(JSON.parse(opts.body))
    return Response.json({ state: 'ready', changes: Array.from({ length: 6 }, (_, i) => ({
      key: 'note' + i, before: { text: 'example' }, reason: 'duplicate',
      action: i === 4 ? 'rewrite' : 'archive',
      ...(i === 4 ? { text: 'revised', target: 'keep', evidence: { text: 'source' } } : {})
    })) })
  })
  const call = args => tools.memora_dream.execute({ id, ...args }, {})
  const page = await call({ action: 'get', offset: 4 })
  assert.deepEqual(page.changes.map(c => c.index), [4, 5])
  assert.deepEqual(page.changes[0], { index: 4, action: 'rewrite', reason: 'duplicate', project: '',
    key: 'note4', before: 'example', text: 'revised', target: 'keep', evidence: 'source' })
  assert.deepEqual(page.changes[1], { index: 5, action: 'archive', reason: 'duplicate', project: '',
    key: 'note5', before: 'example' })
  assert.deepEqual(JSON.parse(JSON.stringify(page)), page)
  await assert.rejects(call({ action: 'publish' }))
  await assert.rejects(call({ action: 'publish', approved: '[-1]' }))
  await call({ action: 'publish', approved: '[4]' })
  assert.deepEqual(sent, [{ approved: [4] }])
})

test('Dream Web endpoint lists projects for the project picker', async t => {
  process.env.MEMORA_URL = 'http://127.0.0.1:8787'
  let route
  apply({
    effect() {}, on() {}, tools: { register() {} },
    inject(_, register) {
      register({ effect: run => run(), webServer: { register(value) {
        if (value.path === '/memora/dream') route = value
      } } })
    }
  })
  const urls = []
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(String(url))
    return Response.json({ projects: [{ key: 'alpha' }, { key: 'beta' }], project_count: 2 })
  })
  const body = JSON.stringify({ action: 'projects' })
  const req = { method: 'POST', headers: { 'x-memora': 'dream' }, setEncoding() {},
    async *[Symbol.asyncIterator]() { yield body } }
  const res = { setHeader() {}, writeHead(code) { this.code = code; return this },
    end(data) { this.data = JSON.parse(data) } }
  await route.handler(req, res, { principal: { kind: 'owner' } })
  assert.equal(res.code, 200)
  assert.deepEqual(res.data.projects.map(project => project.key), ['alpha', 'beta'])
  assert.ok(urls.some(url => url.includes('/v1/context')))
})
