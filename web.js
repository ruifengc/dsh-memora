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
  // Host routes live at the DSH root; resolve them against the page base so
  // prefix-stripping deployments (publicUrl https://host/prefix/) reach them too.
  const memoraUrl = path => new URL(path, document.baseURI)
  const errors = {
    downloading: '首次启动，正在下载 Memora。完成后会自动连接。',
    starting: '正在启动本机服务…',
    download: '下载失败，请检查 GitHub 网络连接或通过 MEMORA_BIN 指定本机文件。',
    integrity: '文件校验失败，已阻止运行。请检查网络或手动安装。',
    unsupported: '当前平台暂无预编译文件，请通过 MEMORA_BIN 指定可执行文件。',
    missing: '自动下载已关闭，请安装 Memora 或设置 MEMORA_BIN。'
  }
  const modes = { dsh: 'DSH 模型', independent: '独立模型' }

  const phases = { running: '整理中', ready: '待确认', published: '已完成', failed: '整理失败，请检查服务模型并重试', cancelled: '已取消' }
  const labels = { archive: '归档', rewrite: '改写', supersede: '由其他记忆替代' }
  const scopeName = value => value === undefined ? '全部记忆' : value || '个人记忆'
  const describe = job => scopeName(job.project) + (job.key ? ' / ' + job.key : '') + ' · ' +
    (job.mode === 'deep' ? '深度' : '增量') + ' · ' + phases[job.state]

  function Dream({ status }) {
    const [scope, setScope] = useState('all')
    const [name, setName] = useState('')
    const [key, setKey] = useState('')
    const [projects, setProjects] = useState(null)
    const [topics, setTopics] = useState([])
    const [deep, setDeep] = useState(false)
    const [job, show] = useState(null)
    const [selected, select] = useState([])
    const [history, list] = useState([])
    const [archive, display] = useState(null)
    const [busy, pending] = useState(false)
    const [error, report] = useState('')
    const project = scope === 'all' ? undefined : scope === 'personal' ? '' : name.trim()
    const invalid = scope === 'project' && !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(project)
    const request = async args => {
      const res = await fetch(memoraUrl('memora/dream'), { method: 'POST', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-Memora': 'dream' }, body: JSON.stringify(args) })
      if (!res.ok) throw Error(({ 404: '未找到记录或接口，请确认 Memora 已升级。',
        412: '已有任务运行、证据已更新或所选修改互相冲突。请查看最近任务，必要时重新整理。',
        503: '请先为 Memora 服务配置模型。', 403: '仅限 DSH 所有者操作。' })[res.status] || '请检查服务连接和整理范围。')
      return res.json()
    }
    const run = async fn => {
      pending(true)
      report('')
      try { await fn() } catch (err) { report(err.message) }
      finally { pending(false) }
    }
    const open = data => { show(data); select([]) }
    const loadJob = id => run(async () => open(await request({ action: 'get', id })))
    const readProjects = async () => {
      let after
      const items = []
      do {
        const page = await request({ action: 'projects', after })
        items.push(...(page.projects || []).map(p => p.key))
        after = page.next
      } while (after)
      return items
    }
    useEffect(() => {
      let live = true
      readProjects().then(items => { if (live) setProjects(items) },
        err => { if (live) { setProjects([]); report(err.message) } })
      return () => { live = false }
    }, [])
    useEffect(() => {
      if (busy || error || job?.state !== 'running') return
      const timer = setTimeout(() => loadJob(job.id), 2200)
      return () => clearTimeout(timer)
    }, [job, busy, error])
    const btn = (text, onClick, disabled, primary) => h('button', { type: 'button', onClick, disabled: busy || disabled,
      style: { ...button, ...(primary && { color: 'white', background: dark }), opacity: busy || disabled ? 0.55 : 1 } }, text)
    const actions = (...children) => h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } }, ...children)
    const loadTopics = () => run(async () => {
      let after
      const items = []
      do {
        const page = await request({ action: 'topics', project, after })
        items.push(...page.items)
        after = page.next
      } while (after)
      setKey('')
      setTopics(items)
      if (!items.length) report('该范围暂无主题，仍可按整个范围整理。')
    })
    const archives = offset => run(async () => display({ offset, ...await request({ action: 'archives', offset }) }))
    const start = () => run(async () => {
      list([])
      open(await request({ action: 'start', mode: deep ? 'deep' : 'incremental', project, key: key || undefined }))
    })
    const publish = () => {
      if (!window.confirm('确认发布 ' + selected.length + ' 项修改，并记录其余无建议的记忆已复查？')) return
      run(async () => {
        open(await request({ action: 'publish', id: job.id, approved: selected }))
        display(null)
        list([])
      })
    }
    const block = { ...row, padding: 12, border: control.border, borderRadius: 10, overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }
    return h('section', { style: { ...row, gap: 12, borderTop: control.border, paddingTop: 18 } },
      h('strong', null, '记忆整理 · Dream'),
      h('div', { style: note }, '由 Memora 服务的模型审查记忆。默认只检查新增、变化或到期的内容。发布前可逐条确认。'),
      !status.llm_configured && h('span', { style: note }, '当前服务未配置模型，暂时只能查看历史和管理归档。'),
      h('select', { style: control, 'aria-label': '整理范围', value: scope, onChange: e => {
        setScope(e.target.value); setKey(''); setTopics([])
      } }, ...[['all', '全部记忆（含个人和所有项目）'], ['personal', '仅个人记忆'], ['project', '指定项目']].map(([value, title]) =>
        h('option', { key: value, value }, title))),
      scope === 'project' && (projects === null ? h('span', { style: note }, '正在读取项目列表…')
        : h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
          h('select', { style: control, 'aria-label': '项目', value: name, onChange: e => {
            setName(e.target.value); setKey(''); setTopics([])
          } },
          h('option', { value: '' }, projects.length ? '选择项目' : '暂无可用项目'),
          projects.map(item => h('option', { key: item, value: item }, item))),
          btn('刷新项目', () => run(async () => { setProjects(null); setProjects(await readProjects()) })))),
      scope !== 'all' && btn('读取主题列表', loadTopics, invalid),
      topics.length > 0 && h('select', { style: control, 'aria-label': '主题', value: key, onChange: e => setKey(e.target.value) },
        h('option', { value: '' }, '全部主题及未分类记忆'),
        topics.map(t => h('option', { key: t.key, value: t.key }, t.title + ' · ' + t.key))),
      h('label', null, h('input', { type: 'checkbox', checked: deep, onChange: e => setDeep(e.target.checked) }), ' 深度整理（重新审查全部所选记忆，消耗更多 token）'),
      actions(btn('开始整理', start, !status.llm_configured || invalid || job?.state === 'running', true),
        btn('最近任务', () => run(async () => { const { items } = await request({ action: 'list' }); list(items); if (!items.length) report('暂无整理任务。') })),
        btn('查看归档', () => archives(0))),
      error && h('span', { role: 'alert', style: note }, error),
      history.map(item => h('button', { key: item.id, type: 'button', disabled: busy, style: button,
        onClick: () => loadJob(item.id) }, new Date(item.created).toLocaleString() + ' · ' + describe(item))),
      job && h('div', { style: row },
        h('strong', { role: 'status' }, describe(job) + ' · ' + job.done + ' / ' + job.total),
        job.state === 'running' && h('progress', { max: job.total, value: job.done, style: { width: '100%', accentColor: dark } }),
        !job.total && h('span', { style: note }, '没有需要复查的记忆。'),
        job.state === 'ready' && !job.changes.length && h('span', null, '没有修改建议，可确认完成本次复查。'),
        ['ready', 'published'].includes(job.state) && job.changes.map((c, i) => h('div', { key: i, style: block },
          h('label', null, h('input', { type: 'checkbox', disabled: job.state !== 'ready',
            checked: (job.state === 'ready' ? selected : job.approved || []).includes(i),
            onChange: e => select(e.target.checked ? [...selected, i] : selected.filter(n => n !== i)) }),
          ' ' + labels[c.action] + ' · ' + (c.before.project || '个人') + ' / ' + c.key),
          h('span', { style: note }, c.reason), h('div', null, '原文　' + c.before.text),
          c.text && h('div', null, '建议　' + c.text),
          c.evidence && h('div', null, '依据　' + c.target + ' · ' + c.evidence.text))),
        actions(job.state === 'ready' && btn(selected.length ? '确认发布所选项（' + selected.length + '）' : job.changes.length ? '跳过所有建议并完成复查' : '确认完成复查',
          publish, false, true),
        job.state === 'running' && error && btn('刷新进度', () => loadJob(job.id)),
        ['running', 'ready'].includes(job.state) && btn('取消整理', () => run(async () => {
          await request({ action: 'cancel', id: job.id }); open({ ...job, state: 'cancelled' }); list([])
        })))),
      archive && h('div', { style: row }, h('strong', null, '已归档记忆'),
        !archive.items.length && h('span', { style: note }, '本页暂无归档。'),
        archive.items.map(m => h('div', { key: m.version, style: block },
          h('strong', null, (m.project || '个人') + ' / ' + m.key), m.text,
          btn('恢复记忆', () => run(async () => {
            await request({ action: 'restore', project: m.project || '', key: m.key, version: m.version })
            display({ offset: archive.offset, ...await request({ action: 'archives', offset: archive.offset }) })
          })))),
        actions(archive.offset > 0 && btn('上一页', () => archives(archive.offset - 30)),
          archive.items.length === 30 && btn('下一页', () => archives(archive.offset + 30)), btn('关闭归档', () => display(null)))))
  }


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
          const res = await fetch(memoraUrl('memora/status'), { cache: 'no-store', signal: AbortSignal.timeout(5000) })
          const result = await res.json()
          update(res.ok ? result : { ...result, offline: true })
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
            status?.pluginVersion && h('span', { style: note }, '插件运行版本 v' + status.pluginVersion),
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
          h('span', { role: 'status', style: note }, notice)),
        status && !status.offline && h(Dream, { status }))
    }
    ctx.effect(() => ctx.configForms.whileServed(['memora'], () =>
      ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
        name: 'plugins.bundle.config', key: 'dsh-memora'
      }, Editor))))
  }
  return { inject: ['slots', 'configForms', 'remote', 'remote.models', 'remote.credentials'], apply }
} })
