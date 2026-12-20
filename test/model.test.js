import test from 'node:test'
import assert from 'node:assert/strict'
import { Config, route, bridge } from '../model.js'

const defaults = { agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'chat' }) } }
test('reuse a configured service before selecting DSH, allow explicit overrides', () => {
  assert.equal(route(defaults, Config({}), true).kind, 'service')
  assert.equal(route(defaults, Config({}), false).model, 'chat')
  assert.equal(route(defaults, Config({ selection: '["p","old"]' }), false).model, 'chat')
  assert.equal(route(defaults, Config({ mode: 'dsh', selection: '["p","small"]' }), true).model, 'small')
  assert.equal(route(defaults, Config({ mode: 'independent', endpoint: 'https://example.org/v1', model: 'x' })).kind, 'independent')
  assert.throws(() => route(defaults, Config({ mode: 'independent', endpoint: 'http://example.org', model: 'x' })))
})

test('bridge authenticates requests and only returns completed text from the chosen model', async t => {
  const calls = []
  const service = await bridge({ llm: { async *stream(options) {
    calls.push(options)
    yield { type: 'reasoning-delta', text: 'private' }
    yield { type: 'text-delta', text: 'answer' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  } } }, () => ({ kind: 'dsh', provider: 'fixture', model: 'small' }))
  t.after(() => service.close())
  const post = token => fetch(service.url + '/chat/completions', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token },
    body: JSON.stringify({ messages: [{ role: 'system', content: 'organize' }, { role: 'user', content: 'input' }] })
  })
  assert.equal((await post('invalid')).status, 403)
  const answer = await (await post(service.token)).json()
  assert.equal(answer.choices[0].message.content, 'answer')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].model, 'small')
  assert.equal(calls[0].system, 'organize')
})
