export function validId(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(value)
}

function path({ project, key }, kind = 'memories') {
  if (!validId(key) || (project !== '' && !validId(project))) {
    throw new Error('Invalid Memora project or key. Use "" for personal memory.')
  }
  return '/projects/' + (project || '~') + '/' + kind + '/' + key
}

function match(etag) {
  if (!/^"[a-zA-Z0-9._-]+"$/.test(etag)) throw new Error('Read the note for its quoted ETag first.')
  return { 'If-Match': etag }
}

export function connect({ url = 'http://127.0.0.1:8787', token } = {}) {
  const base = new URL(url)
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)
  if (base.protocol !== 'https:' && !(local && base.protocol === 'http:') ||
      base.username || base.password || base.search || base.hash || (!local && !token)) {
    throw new Error('Use a plain loopback service URL or HTTPS with MEMORA_TOKEN.')
  }
  async function request(route, signal, { method = 'GET', body, headers, timeout = 5000 } = {}) {
    const deadline = AbortSignal.timeout(timeout)
    try {
      const res = await fetch(base.href.replace(/\/$/, '') + '/v1' + route, {
        method, redirect: 'error', signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
        headers: {
          'Content-Type': 'application/json',
          ...(token && { Authorization: 'Bearer ' + token }), ...headers
        },
        body: JSON.stringify(body)
      })
      if (!res.ok) {
        await res.body?.cancel()
        const hint = { 412: 'Read again before merging concurrent changes.',
          503: 'Check model availability. Direct writes work without a model.' }
        throw new Error('Memora HTTP ' + res.status + ' ' + (hint[res.status] || 'Check arguments and service configuration.'))
      }
      const value = res.status === 204 ? { deleted: true } : await res.json()
      const etag = res.headers.get('etag')
      return etag ? { ...value, etag } : value
    } catch (error) {
      signal?.throwIfAborted()
      if (deadline.aborted) throw new Error('Memora timeout. Verify before retrying writes.')
      if (error instanceof SyntaxError || error instanceof TypeError) throw new Error('Memora unavailable or invalid response.')
      throw error
    }
  }
  return {
    status: (_, s) => request('/status', s),
    context: ({ project, after }, s) => request('/context?' + new URLSearchParams(
      after ? { after } : project ? { project } : {}), s),
    query: ({ query, project, limit }, s) => request('/query', s, {
      method: 'POST', body: { query, project, limit }
    }),
    topics: ({ project, after }, s) => {
      if (project !== '' && !validId(project)) throw new Error('Specify a project or "" for personal.')
      return request('/projects/' + (project || '~') + '/topics?' + new URLSearchParams({ limit: 32, ...(after && { after }) }), s)
    },
    async dream({ action = 'start', project, key, mode, id, approved, offset = 0, version }, s) {
      const post = (url, body) => request(url, s, { method: 'POST', body, timeout: 30000 })
      if (action === 'start') {
        if ((project !== undefined && project !== '' && !validId(project)) ||
            (key !== undefined && (project === undefined || !validId(key)))) throw new Error('Invalid Dream scope.')
        return post('/dream', { project, key, mode })
      }
      if (action === 'list') return { items: await request('/dream', s) }
      if (action === 'archives' && Number.isSafeInteger(offset) && offset >= 0)
        return { items: await request('/archives?offset=' + offset, s) }
      if (action === 'restore') return post('/restore', { project, key, version })
      if (!/^[a-f0-9]{32}$/.test(id)) throw new Error('Invalid Dream job ID.')
      const url = '/dream/' + id
      if (action === 'get') return request(url, s)
      if (action === 'cancel') return post(url + '/cancel', {})
      if (action === 'publish' && Array.isArray(approved) && approved.every(i => Number.isSafeInteger(i) && i >= 0))
        return post(url + '/publish', { approved })
      throw new Error('Invalid Dream request.')
    },
    topic: (a, s) => request(path(a, 'topics') + (a.after ? '?after=' + encodeURIComponent(a.after) : ''), s),
    read: (a, s) => request(path(a), s),
    put: (a, s) => request(path(a), s, {
      method: 'PUT', headers: a.etag === undefined ? { 'If-None-Match': '*' } : match(a.etag),
      body: { title: a.title, text: a.text, source: a.source || 'dsh' }
    }),
    delete: (a, s) => request(path(a), s, { method: 'DELETE', headers: match(a.etag) }),
    remember: (body, s) => request('/remember', s, { method: 'POST', body, timeout: 120000 })
  }
}
