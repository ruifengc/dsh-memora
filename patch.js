import { fileURLToPath } from 'node:url'

// JSON is a valid YAML patch. Generate on the host so Git never stores local paths.
const name = fileURLToPath(new URL('./index.js', import.meta.url))
console.log(JSON.stringify([{ insert: [{ id: 'memora', name }] }], null, 2))
