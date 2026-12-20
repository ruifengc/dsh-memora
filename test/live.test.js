import test from 'node:test'
import assert from 'node:assert/strict'
import { connect } from '../client.js'

// Only use an explicitly supplied disposable Memora instance.
test('shared notes, conflict protection and deletion', { skip: !process.env.TEST_MEMORA_URL }, async () => {
  const options = { url: process.env.TEST_MEMORA_URL }
  const a = connect(options), b = connect(options)
  const ref = { project: '', key: 'test-' + crypto.randomUUID() }
  assert.equal((await a.status()).service, 'memora')
  const note = { ...ref, title: 'Exports', text: '导出采用世界时间 UTC' }
  const created = await a.put(note)
  await assert.rejects(b.put(note), /412/)
  assert.equal((await b.read(ref)).text, note.text)
  assert.ok((await b.query({ query: '世界时间' })).items.some(i => i.key === ref.key))
  const edited = await b.put({ ...note, text: 'Local time', etag: created.etag })
  await assert.rejects(a.delete({ ...ref, etag: created.etag }), /412/)
  await a.delete({ ...ref, etag: edited.etag })
  await assert.rejects(b.read(ref), /404/)
})

test('reject unsafe endpoints, paths and wildcard writes', () => {
  assert.throws(() => connect({ url: 'http://example.org' }))
  assert.throws(() => connect().read({ project: '', key: '..' }))
  assert.throws(() => connect().delete({ project: '', key: 'a', etag: '*' }))
})
