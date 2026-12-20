import test from 'node:test'
import assert from 'node:assert/strict'
import { recall } from '../policy.js'

function step(input, api, options = { automatic: true, search: true }, kind = 'user') {
  const message = { source: { kind }, content: [{ type: 'text', text: input }] }
  return recall(api, options)({ signal: new AbortController().signal },
    async () => ({ kind: 'accept', messages: [message], startsRequestSeries: true }))
}

test('automatic recall searches across scopes and respects byte and context budgets', async () => {
  let query
  const result = await step('导出'.repeat(300), {
    status: async () => ({ llm_configured: true }),
    context: async () => ({ markdown: 'Index' }),
    query: async args => {
      query = args
      return { items: [{ project: 'reports', key: 'utc', excerpt: 'abc'.repeat(2000) }] }
    }
  })
  assert.equal(query.project, undefined)
  assert.equal(Buffer.byteLength(query.query), 510)
  assert.equal(result.startsRequestSeries, true)
  assert.equal(result.messages[1].source.kind, 'user')
  const note = result.messages[0].content[0].text
  assert.match(note, /Index/)
  assert.match(note, /reports/)
  assert.match(note, /memora_remember/)
  assert.ok(note.length < 2500)
})

test('skip private input and never feed injected context back into recall', async () => {
  for (const [text, kind] of [['不要记住这些'], ['password=example'], ['index', 'memora']]) {
    const result = await step(text, {}, undefined, kind)
    assert.equal(result.messages.length, 1)
  }
})

test('fail open on outage and support disabling automatic writes and search', async () => {
  const down = async () => { throw new Error('private error') }
  const api = { status: down, query: down, context: down }
  const result = await step('hello', api)
  assert.doesNotMatch(JSON.stringify(result), /private error|proactively/)
  let called = false
  api.query = () => { called = true }
  api.status = async () => ({ llm_configured: true })
  const manual = await step('hello', api, { search: false, automatic: false })
  assert.equal(called, false)
  assert.match(manual.messages[0].content[0].text, /Only write/)
})
