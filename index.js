import { defineTool } from '@deepseek-ai/dsh-tools'
import { createHash } from 'node:crypto'
import { recall, sensitive } from './policy.js'
import { memoryService } from './service.js'
import { Config, settings } from './model.js'
import { validId } from './client.js'

export { Config }

export const name = 'dsh-memora'
export const inject = ['tools', 'llm', 'agentDefaultModel']

const string = (description, required = false) => ({ type: 'string', description, ...(required && { required }) })
const project = string('Shared project ID, "" for personal. Omit for all scopes or automatic routing.')
const ref = {
  project: { ...project, required: true, description: 'Shared project ID or "" for personal.' },
  key: string('Stable ASCII identifier from Memora.', true)
}
const etag = string('Exact quoted etag from memora_read. On 412 read again and reconcile.')
const source = string('Short provenance label without private paths. Defaults to dsh.')
const text = string('One durable, verified fact or decision. Never store credentials or raw chats.', true)

const tools = {
  status: ['Check Memora availability and organizer_available before choosing remember or put.', {}],
  context: ['Get shared startup Markdown and topic routes. Omit project for directory.', {
    project, after: string('Project cursor from the next URL, without the URL prefix.')
  }],
  query: ['Search all shared notes by default. Omit query to browse recent notes.', {
    query: string('Sentence or keywords, maximum 512 UTF-8 bytes.'), project,
    limit: { type: 'integer', description: '1 to 50' }
  }],
  topic: ['Read topic synthesis and member links.', { ...ref, after: string('Previous next cursor.') }],
  read: ['Read current note and etag before relying on or editing a search hit.', ref],
  remember: ['Integrate a distilled observation via the shared model. Inspect action for skip or keep.', {
    text, project, source, occurred_at: string('Known source date or RFC3339 timestamp.'),
    id: string('Optional stable globally unique event ID for repeat imports. Never reuse for changed input.')
  }],
  put: ['Create without etag or fully replace with etag. Replacement clears direct original. Check for duplicates first.', {
    ...ref, title: string('Concise title', true), text, source, etag
  }],
  delete: ['Only on explicit user request. Permanently removes history and observations too.', {
    ...ref, etag: { ...etag, required: true }
  }]
}

function observation({ text, project, source = 'dsh', occurred_at, id }, exec) {
  // Explicit event IDs must replay with identical payloads across DSH sessions.
  const session = id === undefined ? exec.agent?.session.id : undefined
  const body = { agent: 'dsh', session, text, project, source, occurred_at }
  return { ...body, id: id ?? 'dsh-' + createHash('sha256').update(JSON.stringify(body)).digest('hex') }
}

export function apply(ctx, config = Config({})) {
  const api = memoryService(ctx, config)
  ctx.inject(['webServer'], scope => {
    scope.effect(() => scope.webServer.register({
      kind: 'exact', path: '/memora/status', auth: 'required',
      async handler(req, res, peer) {
        if (peer?.principal.kind !== 'owner') return res.writeHead(403).end()
        if (req.method !== 'GET') return res.writeHead(405).end()
        res.setHeader('Cache-Control', 'no-store')
        try {
          const state = await api.status({}, AbortSignal.timeout(2500))
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(state))
        } catch {
          res.writeHead(503, { 'Content-Type': 'application/json' }).end(JSON.stringify({ phase: api.phase() }))
        }
      }
    }))
  })
  const project = process.env.MEMORA_PROJECT
  if (project && !validId(project)) throw new Error('Invalid MEMORA_PROJECT')
  ctx.on('agent/pre-step', (step, next) => {
    const { autoSave, autoSearch } = settings(config)
    return recall(api, {
      project,
      automatic: autoSave && process.env.MEMORA_AUTO_SAVE !== '0',
      search: autoSearch && process.env.MEMORA_AUTO_SEARCH !== '0'
    })(step, next)
  })
  for (const [operation, [description, parameters]] of Object.entries(tools)) {
    ctx.tools.register(defineTool({
      name: 'memora_' + operation, host: 'independent', description, parameters,
      output: {
        schema: { type: 'object', additionalProperties: true, properties: {} },
        render: (_, result) => [{ type: 'text', text: JSON.stringify(result) }]
      },
      async execute(args, exec) {
        if (args.text && sensitive([args.text, args.title, args.source].join(" "))) {
          throw new Error("Remove credential-like content before saving.")
        }
        const input = operation === 'remember' ? observation(args, exec) : args
        return api[operation](input, exec.signal)
      }
    }))
  }
}
