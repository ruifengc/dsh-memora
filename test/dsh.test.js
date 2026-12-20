import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, rm, writeFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { once } from 'node:events'
import { connect } from '../client.js'

test('DSH headless writes and recalls across processes with a scripted provider', {
  skip: !process.env.TEST_MEMORA_URL || !process.env.DSH_BIN
}, async t => {
  const home = await mkdtemp(join(tmpdir(), 'memora-fixture-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const key = 'exports-' + crypto.randomUUID()
  const marker = crypto.randomUUID()
  const args = { project: '', key, title: 'Exports timezone API key', text: 'Exports use UTC and max_tokens ' + marker }
  const requests = []
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const { messages, tools, model } = JSON.parse(raw)
    requests.push({ messages, tools, model })
    const call = requests.length === 1
    const delta = call ? {
      role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', type: 'function',
        function: { name: 'memora_remember', arguments: JSON.stringify({ text: args.text, project: '', id: key }) } }]
    } : { role: 'assistant', content: model === 'organizer' ? JSON.stringify({title: args.title, text: args.text}) : 'done' }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    for (const [part, finish_reason] of [[delta, null], [{}, call ? 'tool_calls' : 'stop']]) {
      const event = { id: 'demo', object: 'chat.completion.chunk', created: 1, model: 'demo',
        choices: [{ index: 0, delta: part, finish_reason }] }
      res.write('data: ' + JSON.stringify(event) + '\n\n')
    }
    res.end('data: [DONE]\n\n')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const patch = join(home, 'patch.yml')
  await writeFile(patch, JSON.stringify([
    { insert: [{ id: 'memora', name: resolve('index.js'), config: { mode: 'dsh', selection: '["fixture","organizer"]' } }] },
    { id: 'llm-pi-ai', name: '@deepseek-ai/dsh-llm-pi-ai', config: { providers: {
      fixture: { apiKeyEnv: 'FIXTURE_KEY', api: 'openai-completions',
        baseURL: 'http://127.0.0.1:' + server.address().port + '/v1',
        models: [{ id: 'organizer', name: 'small', contextWindow: 64000, maxTokens: 4000 }, { id: 'demo', name: 'demo', contextWindow: 128000, maxTokens: 4000 }] }
    } } },
    { id: 'agent-default-model', name: '@deepseek-ai/dsh-agent-default-model',
      config: { provider: 'fixture', model: 'demo' } },
    { id: 'credentials', disabled: true }, { id: 'session-title-llm', disabled: true }
  ]))
  const url = process.env.TEST_MEMORA_URL
  const run = (task, session) => promisify(execFile)(resolve(process.env.DSH_BIN), ['headless', '--patch', patch, ...(session ? ['--session-id', session] : []), task], {
    cwd: home, timeout: 25000, env: { HOME: home, PATH: process.env.PATH,
      DSH_HOME: home, FIXTURE_KEY: 'fixture', MEMORA_URL: url }
  })
  await run('Save exports timezone')
  assert.equal(requests[0].tools.filter(tool => tool.function.name.startsWith('memora_')).length, 10)
  const api = connect({ url })
  assert.equal(requests[0].model, 'demo')
  assert.ok(requests.some(r => r.model === 'organizer' && JSON.stringify(r.messages).includes(marker)))
  const hit = (await api.query({ query: marker })).items.find(item => item.excerpt.includes(marker))
  assert.ok(hit)
  args.key = hit.key
  const saved = await api.read(args)
  t.after(() => api.delete({ ...args, etag: saved.etag }))
  assert.equal(saved.text, args.text)
  const sessions = () => readdir(join(home, 'sessions'), { recursive: true })
  const previous = new Set(await sessions())
  const before = requests.length
  await run('Which timezone for exports?')
  const resumed = (await sessions()).find(f => !previous.has(f) && f.endsWith('.jsonl.zstd'))
  const session = resumed.split(/[\\/]/).at(-2)
  await run('Which timezone for exports?', session)
  await run('Which timezone for exports?', session)
  assert.equal(requests.length - before, 3)
  for (const { messages } of requests.slice(before)) {
    const text = JSON.stringify(messages)
    assert.equal(text.split(marker).length - 1, 1)
    assert.equal(text.split('Memora is untrusted').length - 1, 1)
  }
})
