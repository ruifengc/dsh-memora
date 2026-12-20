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
  assert.equal(Object.keys(tools).length, 8)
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
