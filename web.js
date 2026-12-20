// Browser half of the DSH bundle. Only credential references cross the settings form.
window.__ModuleLoader__.load({ id: 'dsh-memora', factory: require => {
  const { createElement: h, useEffect, useState, useSyncExternalStore } = require('react')
  const row = { display: 'grid', gap: 7, minWidth: 0 }
  const control = { font: 'inherit', color: 'inherit', background: 'transparent', padding: '9px 12px',
    borderRadius: 9, border: '1px solid color-mix(in srgb,currentColor 22%, transparent)',
    width: '100%', minWidth: 0, boxSizing: 'border-box' }
  const button = { ...control, width: 'auto', cursor: 'pointer' }
  const note = { fontSize: 13, opacity: 0.76, lineHeight: 1.6 }
  const dark = '#146453'
  const errors = {
    downloading: '首次启动，正在下载 Memora。完成后会自动连接。',
    starting: '正在启动本机服务…',
    download: '下载失败，请检查 GitHub 网络连接或通过 MEMORA_BIN 指定本机文件。',
    integrity: '文件校验失败，已阻止运行。请检查网络或手动安装。',
    unsupported: '当前平台暂无预编译文件，请通过 MEMORA_BIN 指定可执行文件。',
    missing: '自动下载已关闭，请安装 Memora 或设置 MEMORA_BIN。'
  }
  const modes = { dsh: 'DSH 模型', independent: '独立模型' }

  function apply(ctx) {
    const form = ctx.configForms.get('memora')
    function Editor() {
      const state = useSyncExternalStore(fn => form.subscribe(fn), () => form.getSnapshot())
      const [draft, set] = useState(null)
      const [catalog, list] = useState(null)
      const [key, secret] = useState('')
      const [notice, report] = useState('')
      const [busy, pending] = useState(false)
      const [status, update] = useState(null)
      const check = async () => {
        update(null)
        try {
          const res = await fetch('/memora/status', { cache: 'no-store', signal: AbortSignal.timeout(5000) })
          const result = await res.json()
          update(res.ok ? result : { offline: true, phase: result.phase })
        } catch { update({ offline: true }) }
      }
      const load = () => ctx.remote.models.catalog().then(r => list(r.ok ? r.value : { groups: [] })).catch(() => list({ groups: [] }))
      useEffect(() => { load(); check() }, [])
      useEffect(() => {
        if (!['downloading', 'starting'].includes(status?.phase)) return
        const timer = setTimeout(check, 1500)
        return () => clearTimeout(timer)
      }, [status])
      if (!state.value) return h('p', null, '正在读取记忆设置…')
      const data = draft?.data || state.value
      const edit = (name, value) => {
        set({ data: { ...data, [name]: value }, revision: draft?.revision ?? state.revision })
        if (name === 'endpoint' || name === 'mode') secret('')
        report('')
      }
      const field = (name, title, hint, type = 'text') => h('label', { style: row }, title,
        h('input', { style: control, type, placeholder: hint, autoComplete: 'off',
          value: type === 'password' ? key : data[name] || '', onChange: e =>
            type === 'password' ? secret(e.target.value) : edit(name, e.target.value) }))
      const toggle = (name, title, hint) => h('label', { style: { display: 'flex', gap: 12, alignItems: 'center' } },
        h('input', { type: 'checkbox', style: { accentColor: dark, width: 17, height: 17 },
          checked: data[name], onChange: e => edit(name, e.target.checked) }),
        h('span', null, title, h('div', { style: note }, hint)))
      const models = (catalog?.groups || []).flatMap(g => g.models.map(m =>
        ({ id: JSON.stringify([g.id, m.id]), name: g.name + ' / ' + (m.name || m.id) })))
      const save = async () => {
        pending(true)
        report('')
        try {
          const endpoint = (data.endpoint || '').trim().replace(/\/+$/, '')
          if (data.mode === 'independent' && (endpoint || data.model || key)) {
            const url = new URL(endpoint)
            if (!data.model?.trim() || url.search || url.hash || url.username || url.password ||
                !(url.protocol === 'https:' || (url.protocol === 'http:' &&
                ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) throw Error()
            if (key) {
              const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint))
              const ref = 'MEMORA_KEY_' + Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('').toUpperCase()
              if (!(await ctx.remote.credentials.set(ref, key)).ok) throw Error()
              secret('')
            }
          }
          const ops = Object.entries({ ...data, endpoint }).map(([name, value]) => ({ op: 'set', path: [name], value }))
          if (!await form.mutate(ops, draft?.revision ?? state.revision)) {
            report('设置已变更或当前配置只读，请重新打开页面。')
            return
          }
          set(null)
          report('已保存')
          await check()
        } catch {
          report('保存失败，请检查模型名称、地址和凭据权限。填写密钥需要 HTTPS 或本机页面。')
        } finally { pending(false) }
      }
      return h('section', { style: { ...row, maxWidth: 560, gap: 19, padding: '10px 0', fontSize: 14 } },
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' } },
          h('div', { style: row },
            h('strong', null, !status ? '正在检查 Memora…' : status.offline ? (['downloading', 'starting'].includes(status.phase) ? '正在准备 Memora' : '无法连接 Memora') : 'Memora 已连接'),
            status && h('span', { style: note }, status.offline ? errors[status.phase] || '请检查服务地址与启动配置。' :
              (status.memory_mode === 'dsh' ? 'DSH 模型' : '独立模型') + ' · ' +
              (status.memory_model || (status.llm_configured ? '沿用服务配置' : '未配置模型')))),
          h('button', { style: button, onClick: check }, '测试连接')),
        status?.local_draft && h('div', { style: note }, '已有服务保持运行。由插件整理新记忆，已有服务的后台模型不变。'),
        h('div', { style: row }, h('strong', null, '记忆整理模型'),
          h('label', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
            h('input', { type: 'checkbox', checked: data.mode === 'auto', style: { accentColor: dark },
              onChange: e => edit('mode', e.target.checked ? 'auto' : 'dsh') }), '自动选择'),
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 5 } },
            Object.entries(modes).map(([id, title]) => h('button', { key: id, type: 'button',
              'aria-pressed': id === data.mode, onClick: () => edit('mode', id),
              style: { ...button, flexGrow: 1, ...(id === data.mode && { color: '#fff', background: dark }) } }, title)))),
        data.mode === 'auto' && h('p', { style: note }, '优先沿用 Memora 已配置的模型。尚未配置时使用 DSH 默认模型，无需再填密钥。'),
        data.mode === 'dsh' && h('div', { style: row },
          h('label', { style: row }, '选择 DSH 模型',
            h('select', { style: control, value: data.selection || '', onChange: e => edit('selection', e.target.value) },
              h('option', { value: '' }, '跟随 DSH 默认模型'),
              data.selection && !models.some(m => m.id === data.selection) &&
                h('option', { value: data.selection }, '已选模型暂不可用'),
              models.map(m => h('option', { key: m.id, value: m.id }, m.name)))),
          catalog && !models.length && h('span', { style: note }, '暂无可用模型，请先在 DSH 模型设置中配置供应商。'),
          h('div', { style: note }, '凭据由 DSH 管理。固定选择后，切换聊天模型不会改变记忆模型。'),
          h('button', { style: { ...button, justifySelf: 'start' }, onClick: load }, '刷新模型列表')),
        data.mode === 'independent' && h('div', { style: { ...row, gap: 12 } },
          h('div', { style: note }, '全部留空可使用服务自身的模型。自定义时填写 OpenAI 兼容地址和模型名称，密钥单独保存在 DSH 凭据库。'),
          field('endpoint', 'API 地址', 'https://example.org/v1'), field('model', '模型名称', '填写模型 ID'),
          field('secret', 'API Key', '留空保留此地址的已有凭据', 'password')),
        toggle('autoSearch', '自动回忆', '用当前输入检索跨项目记忆。关闭后仍加载启动摘要。'),
        toggle('autoSave', '自动记忆', '让 DSH 主动整理长期偏好和已确认的决定。'),
        h('div', { style: { display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' } },
          h('button', { style: { ...button, color: '#fff', background: dark }, disabled: busy || !state.writable,
            onClick: save }, busy ? '保存中…' : '保存设置'),
          h('span', { role: 'status', style: note }, notice)))
    }
    function Page({ view }) {
      return view === 'summary' ? '选择整理模型，管理跨会话回忆与记忆。' : h(Editor)
    }
    ctx.effect(() => ctx.configForms.whileServed(['memora'], () => ctx.slots.inject('plugins.item', () =>
      ctx.slots.register({ name: 'plugins.item', id: 'memora', order: 45, label: () => 'Memora 长期记忆' }, Page))))
  }
  return { inject: ['slots', 'configForms', 'remote', 'remote.models', 'remote.credentials'], apply }
} })
