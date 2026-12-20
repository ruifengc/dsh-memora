import { createServer } from 'node:http'
import { randomBytes, createHash } from 'node:crypto'
import { once } from 'node:events'
import { resolveCredentialRef } from '@deepseek-ai/dsh-credentials'
import z from '@deepseek-ai/schemastery'

export const Config = z.object({
  mode: z.union(['auto', 'dsh', 'independent']).default('auto').volatile(),
  selection: z.string().default('').volatile(),
  endpoint: z.string().default('').volatile(),
  model: z.string().default('').volatile(),
  autoSave: z.boolean().default(true).volatile(),
  autoSearch: z.boolean().default(true).volatile()
})

export function settings(config) {
  return Object.fromEntries(Object.entries(config).map(([k, v]) => [k, v.get()]))
}

export function route(ctx, config, configured) {
  const { mode, selection, endpoint, model } = settings(config)
  if (mode === 'independent' || (mode === 'auto' && configured)) {
    if (mode === 'auto' || !endpoint) return { kind: 'service' }
    const url = new URL(endpoint)
    if (url.username || url.password || url.search || url.hash || !model?.trim() ||
        !(url.protocol === 'https:' || (url.protocol === 'http:' &&
        ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)))) {
      throw new Error('Check the independent model name and HTTPS or loopback endpoint.')
    }
    return { kind: 'independent', endpoint: endpoint.replace(/\/+$/, ''), model }
  }
  const pinned = mode === 'dsh' && selection
  const [provider, id] = pinned ? JSON.parse(selection) : []
  const chosen = pinned ? { provider, model: id } : ctx.agentDefaultModel?.currentSelection()
  if (!chosen?.provider || !chosen.model) throw new Error('Select a DSH memory model.')
  return { kind: 'dsh', provider: chosen.provider, model: chosen.model }
}

// Bind each independent credential to one endpoint so changing URLs never forwards an old key.
export function keyRef(endpoint) {
  return 'MEMORA_KEY_' + createHash('sha256').update(endpoint).digest('hex').toUpperCase()
}

export function independentKey(ctx, endpoint) {
  return resolveCredentialRef(ctx, keyRef(endpoint))
}

export async function generate(ctx, target, messages, signal) {
  signal.throwIfAborted()
  if (target.kind === 'independent') {
    const key = await independentKey(ctx, target.endpoint)
    const res = await fetch(target.endpoint + '/chat/completions', {
      method: 'POST', redirect: 'error', signal,
      headers: { 'Content-Type': 'application/json', ...(key && { Authorization: 'Bearer ' + key }) },
      body: JSON.stringify({ model: target.model, messages, max_tokens: 2400, stream: false })
    })
    if (!res.ok) throw new Error('Independent model HTTP ' + res.status)
    const answer = (await res.json()).choices?.[0]
    if (answer?.finish_reason === 'stop' && answer.message?.content) return answer.message.content
    throw new Error('Incomplete model response.')
  }
  if (target.kind !== 'dsh') throw new Error('No model available')
  const request = {
    provider: target.provider, model: target.model, maxTokens: 2400, signal,
    system: messages.filter(m => m.role === 'system').map(m => m.content).join('\n'),
    messages: messages.filter(m => m.role === 'user').map(m =>
      ({ role: 'user', content: [{ type: 'text', text: m.content }] }))
  }
  let result = '', delta = ''
  for await (const chunk of ctx.llm.stream(request)) {
    if (chunk.type === 'text-delta') delta += chunk.text
    if (chunk.type === 'block-end' && chunk.block.type === 'text') result += chunk.block.text
    if (chunk.type === 'finish') {
      if (chunk.reason.kind === 'stop' && (result || delta)) return result || delta
      break
    }
  }
  throw new Error('Incomplete DSH memory response.')
}

// Memora uses non-streaming Chat Completions for its organizer. Only the child gets this key.
export async function bridge(ctx, select) {
  const token = randomBytes(32).toString('hex')
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions' ||
        req.headers.authorization !== 'Bearer ' + token) return res.writeHead(403).end()
    const stop = new AbortController()
    res.on('close', () => stop.abort())
    try {
      let raw = ''
      req.setEncoding('utf8')
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 1000000) return res.writeHead(413).end()
      }
      const { messages } = JSON.parse(raw)
      if (!Array.isArray(messages) || !messages.length || messages.some(m =>
        !['system', 'user'].includes(m.role) || typeof m.content !== 'string')) return res.writeHead(400).end()
      const content = await generate(ctx, select(), messages,
        AbortSignal.any([stop.signal, AbortSignal.timeout(28000)]))
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }]
      }))
    } catch {
      res.writeHead(502).end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  server.unref()
  return {
    url: 'http://127.0.0.1:' + server.address().port + '/v1', token,
    close() { server.close(); server.closeAllConnections() }
  }
}
