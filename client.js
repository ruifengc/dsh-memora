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
