import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { join } from 'node:path'
import { launch, memoryService } from '../service.js'
import { Config } from '../model.js'
import { connect } from '../client.js'

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}

test('do not replace an unrecognized or protected listener', async t => {
  const server = createServer()
  const port = await listen(server)
  t.after(() => server.close())
  assert.equal(await launch({}, Config({}), null, {}, port), undefined)
})

for (const mode of ['dsh', 'independent']) {
  test('real Memora organizer via ' + mode, { skip: !process.env.TEST_MEMORA_BIN }, async t => {
    const probe = createServer()
    const port = await listen(probe)
    await new Promise(resolve => probe.close(resolve))
    const api = connect({ url: 'http://127.0.0.1:' + port })
    let response = JSON.stringify({ action: 'create', project: '', title: 'Time', text: 'Prefer UTC.' })
    let model, auth
    const provider = createServer(async (req, res) => {
      let raw = ''
      for await (const chunk of req) raw += chunk
      model = JSON.parse(raw).model
      auth = req.headers.authorization
      res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: response } }] }))
    })
    const endpoint = 'http://127.0.0.1:' + await listen(provider) + '/v1'
    t.after(() => provider.close())
    const ctx = {
      get: () => ({ resolve: async () => ({ value: 'fixture' }) }),
      llm: { async *stream(request) {
        model = request.model
        yield { type: 'text-delta', text: response }
        yield { type: 'finish', reason: { kind: 'stop' } }
      } }
    }
    const config = Config({ mode, endpoint, model: 'standalone', selection: '["fixture","small"]' })
    const owned = await launch(ctx, config, api, {
      HOME: process.env.HOME, MEMORA_BIN: process.env.TEST_MEMORA_BIN,
      MEMORA_DB: join(process.env.HOME, mode + '.db')
    }, port)
    t.after(() => owned.stop())
    const result = await api.remember({ text: 'Use UTC.', project: '' })
    assert.equal(result.action, 'created')
    assert.equal(model, mode === 'dsh' ? 'small' : 'standalone')
    assert.equal(auth, mode === 'dsh' ? undefined : 'Bearer fixture')
    assert.deepEqual((await api.topics({ project: '' })).items, [])
    response = JSON.stringify({ changes: [{ action: 'archive', reason: 'Temporary fixture', key: result.memory.key }] })
    const job = await api.dream({})
    assert.equal(job.total, 1)
    let preview
    for (let i = 0; i < 60; i++) {
      await new Promise(resolve => setTimeout(resolve, 100))
      preview = await api.dream({ action: 'get', id: job.id })
      if (preview.state !== 'running') break
    }
    assert.equal(preview.state, 'ready')
    assert.equal(preview.changes[0].before.text, 'Prefer UTC.')
    assert.equal((await api.dream({ action: 'archives' })).items.length, 0)
    await api.dream({ action: 'publish', id: job.id, approved: [0] })
    const [old] = (await api.dream({ action: 'archives' })).items
    assert.equal(old.key, result.memory.key)
    await api.dream({ action: 'restore', project: '', key: old.key, version: old.version })
    assert.equal((await api.read({ project: '', key: old.key })).text, 'Prefer UTC.')
  })
}

test('local drafts validate structure without screening the model output for keywords', async t => {
  const draft = { title: 'API key', text: '设置 max_tokens，登录需要密码' }
  const ctx = {
    on() {}, effect() {},
    llm: { async *stream() {
      yield { type: 'text-delta', text: JSON.stringify(draft) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } }
  }
  const api = memoryService(ctx, Config({ selection: '["fixture","small"]', mode: 'dsh' }),
    { MEMORA_URL: 'http://127.0.0.1:8787' })
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/status')) return Response.json({ service: 'memora', llm_configured: false })
    return Response.json(JSON.parse(options.body))
  })
  const input = { id: 'example', text: '整理配置说明', source: 'guide' }
  const result = await api.remember(input)
  assert.deepEqual(result.memory, { ...draft, source: input.source })
  draft.text = ' '
  await assert.rejects(api.remember(input), /Invalid memory draft/)
})
