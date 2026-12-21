import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('Web client resolves Memora host routes against the deployment base', async () => {
  const source = await readFile(new URL('../web.js', import.meta.url), 'utf8')
  assert.match(source, /new URL\(path, document\.baseURI\)/)
  assert.match(source, /memoraUrl\('memora\/dream'\)/)
  assert.match(source, /memoraUrl\('memora\/status'\)/)
  assert.doesNotMatch(source, /fetch\('\/memora\//)
})
