import manifest from './package.json' with { type: 'json' }
import { defineTool } from '@deepseek-ai/dsh-tools'
import { createHash } from 'node:crypto'
import { recall } from './policy.js'
import { memoryService } from './service.js'
import { Config, settings } from './model.js'
import { validId } from './client.js'

export { Config }

export const name = 'dsh-memora'
export const inject = ['tools', 'llm', 'agentDefaultModel']

const string = (description, required = false) => ({ type: 'string', description, ...(required && { required }) })
const project = string('Project ID or "" for personal.')
const ref = {
  project: { ...project, required: true },
  key: string('Stable ASCII key.', true)
}
const etag = string('Quoted etag from memora_read. Reread on 412.')
const source = string('Source label, default dsh.')
const text = string('One verified fact. Exclude secrets.', true)

const tools = {
  status: ['Check service and organizer_available.', {}],
  context: ['Startup summary and topics. Omit project for directory.', {
    project, after: string('Cursor from next URL.')
  }],
  query: ['Search across projects. Omit query for recent notes.', {
    query: string('Up to 512 UTF-8 bytes.'), project,
    limit: { type: 'integer', description: '1 to 50' }
  }],
  topic: ['Read topic synthesis and member links.', { ...ref, after: string('Previous next cursor.') }],
  read: ['Verify a hit and get its etag.', ref],
  remember: ['Integrate a fact. Check action. For local_draft specify project and use put for edits.', {
    text, project, source, occurred_at: string('Date or RFC3339.'),
    id: string('Unique retry ID per unchanged event.')
  }],
  put: ['Create, or replace with etag (clears direct original). Check duplicates first.', {
    ...ref, title: string('Concise title', true), text, source, etag
  }],
  delete: ['Explicit requests only. Deletes history and observations too.', {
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
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ...state, pluginVersion: manifest.version }))
        } catch {
          res.writeHead(503, { 'Content-Type': 'application/json' }).end(JSON.stringify({ phase: api.phase(), pluginVersion: manifest.version }))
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
        const input = operation === 'remember' ? observation(args, exec) : args
        return api[operation](input, exec.signal)
      }
    }))
  }
}
