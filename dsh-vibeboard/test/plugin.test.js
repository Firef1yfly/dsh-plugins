/**
 * dsh-vibeboard 宿主半的冒烟测试：不依赖 DSH 进程。
 *
 * - 操作词汇表（dispatch）：发布 / 打开 / 刷新 / 移除、取数脚本、示例看板
 * - plugin.apply 注册的 HTTP 路由（真实 http 服务器）：同源校验、面板 API、本地 ECharts
 * - 助手工具的输出与参数 schema、内置的 `/vibeboard` 技能
 * - 与同级目录 dsh-datasource 的真实联动（源码在才跑）
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import plugin, {
  API_ROUTE,
  ECHARTS_ROUTE,
  buildToolDefinitions,
  createVibeboardService,
  dispatch,
  exportFileName,
} from '../lib/index.js'
import { ASSETS, REFRESH_INTERVALS, vibeboardHome } from '../lib/store.js'
import { SHARE_ROUTE_PREFIX } from '../lib/share.js'

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const echartsFile = join(projectRoot, 'node_modules', 'echarts', 'dist', 'echarts.min.js')
const siblingDatasource = join(projectRoot, '..', 'dsh-datasource', 'lib', 'index.js')

// ── 替身与辅助 ────────────────────────────────────────────────────────────

async function workspace() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vibeboard-'))
  return {
    dir,
    async write(relative, content) {
      const path = join(dir, relative)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, content, 'utf8')
      return path
    },
    cleanup: () => rm(dir, { recursive: true, force: true }),
  }
}

function rows(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    city: ['北京', '上海', '广州'][index % 3],
    amount: (index + 1) * 10,
  }))
}

const CONNECTIONS = [
  { id: 'c-demo', name: '示例库', kind: 'sqlite', readOnly: true, demo: true, password: 'top-secret' },
  { id: 'c-prod', name: '生产库', kind: 'postgres', readOnly: false, demo: false, password: 'hunter2' },
]

/**
 * 「数据源」插件的最小替身：只实现 dsh-vibeboard 用到的 `datasource` 服务方法。
 * `answers` 把 SQL 映射到结果表；值是 Error 时查询抛错。
 */
function fakeDatasource(home, { selected = {}, answers = {} } = {}) {
  const state = { activity: 0, calls: [] }
  return {
    home,
    state,
    calls: state.calls,
    config: { maxRows: 200 },
    ready: async () => {},
    connections: async () => CONNECTIONS.map(({ password: _password, ...rest }) => rest),
    sessionState: async (sessionId) => ({ sessionId, selectedIds: selected[sessionId] ?? [] }),
    markActivity: (delta) => {
      state.activity += delta
    },
    query: async (id, sql, options) => {
      options = options ?? {}
      state.calls.push({ id, sql, options })
      const answer = answers[sql]
      if (!answer) throw new Error(`unexpected query: ${sql}`)
      if (answer instanceof Error) throw answer
      const limit = Number.isInteger(options.limit) ? options.limit : Infinity
      return {
        columns: Object.keys(answer.rows[0] ?? {}),
        rows: answer.rows.slice(0, limit),
        rowCount: answer.rows.length,
        truncated: answer.rows.length > limit,
        elapsedMs: 1,
      }
    },
  }
}

/** 一张接了运行时与本地 ECharts 的页面。 */
const PAGE = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>销售看板</title>
  <script src="${ASSETS.echarts}"></script>
</head>
<body>
  <h1 id="title">销售看板</h1>
  <script>
    const app = DSH_VIBEBOARD;
    document.getElementById('title').textContent = app.meta.name;
    app.onData((data) => { window.__rows = data.orders.rowCount; });
  </script>
</body>
</html>`

/** Cordis 上下文替身：依赖可用时才触发 inject 回调，并记录注册结果。 */
function createContext({ provided = {}, services = {} } = {}) {
  const cleanups = []
  const routes = new Map()
  const registeredTools = []
  const registeredSkills = []
  const injected = []
  const child = {
    effect(fn) {
      const dispose = fn()
      const run = typeof dispose === 'function' ? dispose : () => {}
      cleanups.push(run)
      return run
    },
    webServer: {
      register(route) {
        const key = `${route.kind} ${route.path}`
        routes.set(key, route)
        return () => routes.delete(key)
      },
    },
    tools: {
      register(definition) {
        registeredTools.push(definition)
        return () => {}
      },
    },
    skills: {
      register(skill) {
        registeredSkills.push(skill)
        return () => {}
      },
    },
  }
  const ctx = {
    get: (name) => (Object.hasOwn(provided, name) ? provided[name] : services[name]),
    provide: (name, value) => {
      provided[name] = value
    },
    effect(fn) {
      return child.effect(fn)
    },
    inject(names, callback) {
      injected.push(names)
      // 仿照 cordis：依赖到齐才回调。替身里依赖要么已经在，要么永远不来。
      if (names.every((name) => Object.hasOwn(services, name))) callback(child)
      return child
    },
    dispose() {
      for (const run of cleanups.reverse()) run()
    },
  }
  return { ctx, routes, registeredTools, registeredSkills, injected }
}

async function serve(routes) {
  const server = createServer((req, res) => {
    const route = routes.get(`exact ${req.url.split('?')[0]}`)
    if (!route) {
      res.writeHead(404, { 'Content-Type': 'text/plain' })
      res.end('not found')
      return
    }
    Promise.resolve(route.handler(req, res)).catch((error) => {
      res.writeHead(500, { 'Content-Type': 'text/plain' })
      res.end(`handler crashed: ${error?.stack ?? error}`)
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

async function waitFor(predicate, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for condition')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

// ── 操作词汇表 ────────────────────────────────────────────────────────────

test('没有「数据源」插件：静态看板照常发布和打开，取数给出依赖提示', async () => {
  const ws = await workspace()
  try {
    const path = await ws.write(
      'pages/static.html',
      '<!doctype html><html><head><title>静态页</title></head><body><p>hi</p></body></html>',
    )
    const service = createVibeboardService({ getDatasource: () => null, dshHome: ws.dir })

    const overview = await dispatch(service, { action: 'overview' })
    assert.equal(overview.ok, true)
    assert.equal(overview.dependency.datasource, false)
    assert.equal(overview.dependency.echarts, existsSync(echartsFile))
    assert.deepEqual(overview.connections, [])
    assert.deepEqual(overview.intervals, REFRESH_INTERVALS)

    const saved = await dispatch(service, { action: 'vibeboard-save', path, refreshSeconds: 60 })
    assert.equal(saved.ok, true)
    assert.equal(saved.created, true)
    assert.equal(saved.vibeboard.name, '静态页', '名称默认取页面标题')
    assert.equal(saved.vibeboard.refreshSeconds, 60)
    assert.equal(saved.vibeboard.datasetId, null)
    assert.equal(saved.html.usesRuntime, false)

    const opened = await dispatch(service, { action: 'vibeboard-open', id: saved.vibeboard.id })
    assert.deepEqual(opened.data, {})
    assert.deepEqual(opened.errors, [])
    assert.match(opened.srcdoc, /data-dsh-vibeboard="runtime"/)
    assert.ok(existsSync(join(vibeboardHome(ws.dir), 'vibeboards.json')), '存储落在 <DSH home>/dsh-vibeboard')

    await assert.rejects(
      dispatch(service, { action: 'dataset-run', dataset: { queries: ['select 1'] } }),
      /dsh-datasource/,
    )
    await assert.rejects(dispatch(service, { action: 'nope' }), /unknown action/)
  } finally {
    await ws.cleanup()
  }
})

test('发布、重复发布（更新）、打开与刷新、移除', async () => {
  const ws = await workspace()
  try {
    await ws.write('pages/sales/index.html', PAGE)
    const ds = fakeDatasource(ws.dir, {
      selected: { s1: ['c-demo'] },
      answers: {
        'select * from orders': { rows: rows(45) },
        'select city from orders group by city': { rows: [{ city: '北京' }] },
      },
    })
    const service = createVibeboardService({ getDatasource: () => ds, dshHome: ws.dir })
    const options = { cwdOf: () => ws.dir }

    // 发布前检查：相对路径按会话工作目录解析
    const check = await dispatch(service, { action: 'vibeboard-check', path: 'pages/sales/index.html', sessionId: 's1' }, options)
    assert.equal(check.exists, true)
    assert.equal(check.path, join(ws.dir, 'pages', 'sales', 'index.html'))
    assert.equal(check.title, '销售看板')
    assert.equal(check.usesRuntime, true)
    assert.deepEqual(check.queryParams, [], "发布检查带上页面发起查询用的参数名")
    assert.equal(check.published, false)
    const missing = await dispatch(service, { action: 'vibeboard-check', path: 'pages/none.html', sessionId: 's1' }, options)
    assert.equal(missing.exists, false)
    assert.equal(missing.code, 'ENOENT')

    // 首次发布：会话选中了示例库，取数脚本不指定连接也落在它上面
    const published = await dispatch(
      service,
      {
        action: 'vibeboard-save',
        path: 'pages/sales/index.html',
        dataset: { name: '订单', queries: [{ key: 'orders', sql: 'select * from orders' }] },
        sessionId: 's1',
      },
      options,
    )
    assert.equal(published.created, true)
    assert.equal(published.vibeboard.name, '销售看板')
    assert.equal(published.vibeboard.publishedFrom.sessionId, 's1')
    assert.equal(published.vibeboard.publishedFrom.cwd, ws.dir)
    // 没指定间隔时自动配置：绑定了取数脚本就 5 分钟刷新（纯静态页面才是手动）
    assert.equal(published.vibeboard.refreshSeconds, 300)
    assert.equal(published.dataset.connectionId, 'c-demo')
    assert.equal(published.dataset.maxRows, 1000)
    const vibeboardId = published.vibeboard.id
    const datasetId = published.dataset.id

    // 打开：注入运行时 + 内联 ECharts + 带回取数结果
    const opened = await dispatch(service, { action: 'vibeboard-open', id: vibeboardId, themeMode: 'dark' }, options)
    assert.equal(opened.vibeboard.id, vibeboardId)
    assert.equal(opened.dataset.id, datasetId)
    assert.equal(opened.html.title, '销售看板')
    assert.equal(opened.data.orders.rowCount, 45)
    assert.deepEqual(opened.errors, [])
    assert.ok(opened.ranAt)
    assert.equal(opened.assets.echarts, ECHARTS_ROUTE)
    assert.match(opened.srcdoc, /data-dsh-vibeboard="echarts"/)
    assert.doesNotMatch(opened.srcdoc, /src="\/dsh-vibeboard\/echarts\.min\.js"/)
    // 注入段位置表随页面下发：页面脚本报错时用它把 iframe 行号换算回页面文件行号
    assert.ok(Array.isArray(opened.lineOffsets) && opened.lineOffsets.some((item) => item.lines > 0), '随页面下发注入段位置表')
    assert.match(opened.srcdoc, /"themeMode":"dark"/)
    assert.equal(ds.calls.at(-1).options.limit, 1000)
    assert.equal(ds.calls.at(-1).options.source, 'vibeboard')

    // 页面没变：带上 knownHash 就不再下发 srcdoc，只回新数据
    const refreshed = await dispatch(service, { action: 'vibeboard-open', id: vibeboardId, knownHash: opened.html.hash }, options)
    assert.equal(refreshed.srcdoc, null)
    assert.equal(refreshed.lineOffsets, null, '页面没变就不再下发位置表')
    assert.equal(refreshed.html.hash, opened.html.hash)
    assert.equal(refreshed.data.orders.rowCount, 45)
    assert.notEqual(refreshed.ranAt, null)

    // 页面文件改了：hash 变化，重新下发 srcdoc
    await ws.write('pages/sales/index.html', PAGE.replaceAll('销售看板', '销售看板 v2'))
    const reloaded = await dispatch(service, { action: 'vibeboard-open', id: vibeboardId, knownHash: opened.html.hash }, options)
    assert.notEqual(reloaded.html.hash, opened.html.hash)
    assert.match(reloaded.srcdoc, /销售看板 v2/)
    assert.equal(reloaded.html.title, '销售看板 v2')

    // 重复发布（不带 id）：是更新，名称 / 取数脚本保留，间隔沿用上次设置
    const updated = await dispatch(
      service,
      { action: 'vibeboard-save', path: 'pages/sales/index.html', refreshSeconds: 300, sessionId: 's1' },
      options,
    )
    assert.equal(updated.created, false)
    assert.equal(updated.vibeboard.id, vibeboardId)
    assert.equal(updated.vibeboard.name, '销售看板', '重复发布不冲掉名称')
    assert.equal(updated.vibeboard.datasetId, datasetId)
    assert.equal(updated.vibeboard.refreshSeconds, 300)
    const again = await dispatch(service, { action: 'vibeboard-save', path: 'pages/sales/index.html', sessionId: 's1' }, options)
    assert.equal(again.vibeboard.refreshSeconds, 300, '未传间隔沿用旧值')
    assert.equal(again.vibeboard.name, '销售看板')

    // 重复发布时带内联取数脚本：更新原脚本，不多出孤儿记录
    const withInline = await dispatch(
      service,
      {
        action: 'vibeboard-save',
        path: 'pages/sales/index.html',
        dataset: {
          queries: [
            { key: 'orders', sql: 'select * from orders' },
            { key: 'cities', sql: 'select city from orders group by city' },
          ],
        },
        sessionId: 's1',
      },
      options,
    )
    assert.equal(withInline.dataset.id, datasetId)
    assert.equal(withInline.dataset.name, '订单')
    assert.equal(withInline.dataset.queries.length, 2)
    const overview = await dispatch(service, { action: 'overview' })
    assert.equal(overview.vibeboards.length, 1)
    assert.equal(overview.datasets.length, 1)
    assert.equal(overview.connections[0].password, undefined, '连接信息不带密码')
    assert.equal(overview.dependency.datasource, true)

    // 改名、解绑、换绑；非法输入
    const unbound = await dispatch(service, { action: 'vibeboard-save', id: vibeboardId, datasetId: '', name: '华东销售' })
    assert.equal(unbound.vibeboard.datasetId, null)
    assert.equal(unbound.vibeboard.name, '华东销售')
    assert.equal(unbound.dataset, null)
    await assert.rejects(dispatch(service, { action: 'vibeboard-save', id: vibeboardId, datasetId: 'missing' }), /dataset not found/)
    await assert.rejects(
      dispatch(service, { action: 'vibeboard-save', id: vibeboardId, refreshSeconds: 7 }),
      /刷新间隔只支持/,
    )
    await assert.rejects(dispatch(service, { action: 'vibeboard-save', id: 'missing', name: 'x' }), /vibeboard not found/)
    await assert.rejects(
      dispatch(service, { action: 'vibeboard-save', path: 'pages/none.html', sessionId: 's1' }, options),
      /页面文件不存在/,
    )

    // 移除
    const removed = await dispatch(service, { action: 'vibeboard-remove', id: vibeboardId })
    assert.equal(removed.vibeboard.id, vibeboardId)
    await assert.rejects(dispatch(service, { action: 'vibeboard-open', id: vibeboardId }), /vibeboard not found/)
    await assert.rejects(dispatch(service, { action: 'vibeboard-remove', id: vibeboardId }), /vibeboard not found/)
  } finally {
    await ws.cleanup()
  }
})

test('取数缓存：打开不重复查库，刷新（force）才重查；改脚本自动失效；出错不缓存；共用脚本共用结果；删脚本清缓存', async () => {
  const ws = await workspace()
  try {
    await ws.write('pages/sales/index.html', PAGE)
    await ws.write('pages/second/index.html', PAGE.replaceAll('销售看板', '第二张'))
    const ds = fakeDatasource(ws.dir, {
      selected: { s1: ['c-demo'] },
      answers: {
        'select * from orders': { rows: rows(45) },
        'select city from orders group by city': { rows: [{ city: '北京' }] },
        'select * from broken': new Error('database exploded'),
      },
    })
    const service = createVibeboardService({ getDatasource: () => ds, dshHome: ws.dir })
    const options = { cwdOf: () => ws.dir }
    const calls = () => ds.calls.length
    const publish = (path, name, sql) =>
      dispatch(service, { action: 'vibeboard-save', path, name, dataset: { name: '订单', queries: [{ key: 'orders', sql }] }, sessionId: 's1' }, options)
    const first = await publish('pages/sales/index.html', '销售看板', 'select * from orders')
    const datasetId = first.dataset.id

    // 第一次打开：缓存是空的，查库
    const before = calls()
    const opened = await dispatch(service, { action: 'vibeboard-open', id: first.vibeboard.id })
    assert.equal(opened.data.orders.rowCount, 45)
    assert.equal(calls(), before + 1, '首次打开查一次库')
    assert.ok(opened.ranAt, '带回取数时刻')

    // 再打开（回到列表再进来）：不查库，数据与取数时刻都和上一次一样
    const again = await dispatch(service, { action: 'vibeboard-open', id: first.vibeboard.id })
    assert.equal(calls(), before + 1, '再次打开不查库')
    assert.equal(again.ranAt, opened.ranAt, '数据时间停在上次取数那刻')
    assert.deepEqual(again.data, opened.data)

    // 点「刷新」：一定重新取数
    const refreshed = await dispatch(service, { action: 'vibeboard-open', id: first.vibeboard.id, knownHash: opened.html.hash, force: true })
    assert.equal(calls(), before + 2, '刷新查库')
    assert.ok(Date.parse(refreshed.ranAt) >= Date.parse(opened.ranAt))

    // 改了取数脚本（多加一条查询）：缓存键跟着脚本内容变，自动重新取数
    const edited = await dispatch(
      service,
      { action: 'dataset-save', id: datasetId, name: '订单', queries: [{ key: 'orders', sql: 'select * from orders' }, { key: 'cities', sql: 'select city from orders group by city' }] },
    )
    assert.equal(edited.dataset.id, datasetId)
    const afterEdit = await dispatch(service, { action: 'vibeboard-open', id: first.vibeboard.id })
    assert.equal(calls(), before + 4, '脚本改了：两条查询都重新跑')
    assert.equal(afterEdit.data.cities.rowCount, 1)

    // 出错的结果不缓存：下次打开还会再试
    const broken = await publish('pages/second/index.html', '第二张', 'select * from broken')
    const beforeBroken = calls()
    const failed = await dispatch(service, { action: 'vibeboard-open', id: broken.vibeboard.id })
    assert.equal(failed.errors.length, 1)
    assert.equal(calls(), beforeBroken + 1)
    const failedAgain = await dispatch(service, { action: 'vibeboard-open', id: broken.vibeboard.id })
    assert.equal(failedAgain.errors.length, 1)
    assert.equal(calls(), beforeBroken + 2, '出错不缓存，再打开会重试')

    // 两张看板共用同一个脚本：只查一次库
    const shared = await dispatch(service, { action: 'vibeboard-save', id: broken.vibeboard.id, name: '第二张', datasetId }, options)
    assert.equal(shared.vibeboard.datasetId, datasetId)
    const beforeShared = calls()
    await dispatch(service, { action: 'vibeboard-open', id: broken.vibeboard.id })
    assert.equal(calls(), beforeShared, '共用脚本：用另一张看板刚才取回的结果，不查库')

    // 删脚本：缓存一起清掉（脚本被引用时不能删，先解绑）
    await dispatch(service, { action: 'vibeboard-save', id: broken.vibeboard.id, datasetId: '' })
    await dispatch(service, { action: 'vibeboard-save', id: first.vibeboard.id, datasetId: '' })
    await dispatch(service, { action: 'dataset-remove', id: datasetId })
    assert.equal(service.datasetCache.size, 0, '删脚本后缓存清空')
  } finally {
    await ws.cleanup()
  }
})

test('参数化取数脚本：传什么值就按什么值查，缓存按取值分开；占位符没声明参数不让保存', async () => {
  const ws = await workspace()
  try {
    await ws.write('pages/sales/index.html', PAGE)
    const sqlA = "select sku, n from t where sku in ('A1', 'A2')"
    const sqlB = "select sku, n from t where sku in ('B1')"
    const ds = fakeDatasource(ws.dir, {
      selected: { s1: ['c-demo'] },
      answers: {
        [sqlA]: { rows: [{ sku: 'A1', n: 3 }] },
        [sqlB]: { rows: [{ sku: 'B1', n: 9 }] },
      },
    })
    const service = createVibeboardService({ getDatasource: () => ds, dshHome: ws.dir })
    const options = { cwdOf: () => ws.dir }
    const params = [{ name: 'skus', type: 'list', label: '商品编码', default: 'A1, A2' }]
    const query = { key: 'sales', sql: 'select sku, n from t where sku in ({{skus}})' }
    const open = (id, extra = {}) => dispatch(service, { action: 'vibeboard-open', id, ...extra })

    // 占位符没声明参数：发布时就被拦下，不让存进一个跑不起来的脚本
    await assert.rejects(
      dispatch(service, { action: 'vibeboard-save', path: 'pages/sales/index.html', dataset: { name: '订单', queries: [query] }, sessionId: 's1' }, options),
      /undeclared parameter: skus/,
    )
    const published = await dispatch(
      service,
      { action: 'vibeboard-save', path: 'pages/sales/index.html', dataset: { name: '订单', queries: [query], params }, sessionId: 's1' },
      options,
    )
    assert.deepEqual(published.dataset.params, [{ name: 'skus', type: 'list', label: '商品编码', default: ['A1', 'A2'] }])

    // 不传取值：用脚本里的默认值；声明和取值都随页面初始载荷下发
    const before = ds.calls.length
    const opened = await open(published.vibeboard.id)
    assert.deepEqual(opened.params, { skus: ['A1', 'A2'] })
    assert.equal(opened.data.sales.rowCount, 1)
    assert.equal(ds.calls.at(-1).sql, sqlA, '查库的是渲染后的 SQL')
    assert.equal(ds.calls.length, before + 1)
    assert.match(opened.srcdoc, /"params":\{"skus":\["A1","A2"\]\}/, '初始载荷里带参数取值')
    assert.match(opened.srcdoc, /"params":\[\{"name":"skus","type":"list","label":"商品编码","default":\["A1","A2"\]\}\]/, 'meta.dataset 里带参数声明')

    // 取值规范化后和上次一样：走缓存，不查库
    await open(published.vibeboard.id, { params: { skus: 'A1 A2 A1' } })
    assert.equal(ds.calls.length, before + 1, '同一组取值：用缓存')
    // 换一组取值：查库，结果按取值分别缓存
    const other = await open(published.vibeboard.id, { params: { skus: ['B1'] } })
    assert.equal(ds.calls.length, before + 2)
    assert.deepEqual(other.params, { skus: ['B1'] })
    assert.equal(other.data.sales.rows[0].sku, 'B1')
    assert.equal(ds.calls.at(-1).sql, sqlB)
    await open(published.vibeboard.id, { params: { skus: 'B1' } })
    assert.equal(ds.calls.length, before + 2, '换回去的那组取值也还在缓存里')
    assert.equal(service.datasetCache.size, 2)

    // 未知参数、不合法的取值：报错，不查库
    await assert.rejects(open(published.vibeboard.id, { params: { typo: 1 } }), /unknown parameter: typo/)
    await assert.rejects(open(published.vibeboard.id, { params: 'skus=B1' }), /parameter values must be an object/)
    assert.equal(ds.calls.length, before + 2)

    // 改脚本时没动参数：沿用；显式清掉参数后，SQL 里的占位符就没主了
    const edited = await dispatch(service, { action: 'dataset-save', id: published.dataset.id, name: '订单', queries: [query] })
    assert.deepEqual(edited.dataset.params, published.dataset.params)
    await assert.rejects(
      dispatch(service, { action: 'dataset-save', id: published.dataset.id, params: [], queries: [query] }),
      /undeclared parameter: skus/,
    )

    // 导出与试跑都带上这次的取值
    const exported = await dispatch(service, { action: 'vibeboard-export', id: published.vibeboard.id, params: { skus: 'B1' } })
    assert.match(exported.html, /"params":\{"skus":\["B1"\]\}/)
    assert.equal(ds.calls.at(-1).sql, sqlB, '导出总是重新取数')
    const ran = await dispatch(service, { action: 'dataset-run', id: published.dataset.id, params: { skus: 'B1' } })
    assert.deepEqual(ran.params, { skus: ['B1'] })
    assert.deepEqual(ran.dataset.params, published.dataset.params)
    // 临时脚本也能带参数声明；占位符没声明照样拦下
    const trial = await dispatch(service, { action: 'dataset-run', dataset: { connectionId: 'c-demo', queries: [query], params }, params: { skus: 'B1' } })
    assert.deepEqual(trial.params, { skus: ['B1'] })
    await assert.rejects(
      dispatch(service, { action: 'dataset-run', dataset: { connectionId: 'c-demo', queries: [query] } }),
      /undeclared parameter: skus/,
    )
  } finally {
    await ws.cleanup()
  }
})

test('取数脚本：连接选择规则、试跑不落盘、被引用时不能删', async () => {
  const ws = await workspace()
  try {
    const ds = fakeDatasource(ws.dir, {
      selected: { s2: ['c-demo', 'c-prod'], s3: ['c-demo'] },
      answers: { 'select * from orders': { rows: rows(60) }, 'select 1': { rows: [{ n: 1 }] }, 'select * from missing_table': new Error('database exploded') },
    })
    const service = createVibeboardService({ getDatasource: () => ds, dshHome: ws.dir })
    const options = { cwdOf: () => ws.dir }

    // 会话里选了两个数据源又没指定：必须明确指定
    await assert.rejects(
      dispatch(service, { action: 'dataset-save', queries: ['select 1'], sessionId: 's2' }, options),
      /connectionId 指定/,
    )
    // 助手路径：显式指定的连接必须在会话选中的数据源里
    await assert.rejects(
      dispatch(service, { action: 'dataset-save', queries: ['select 1'], sessionId: 's3', connectionId: 'c-prod' }, { ...options, agent: true }),
      /not selected/,
    )
    // 面板路径（非助手）：只校验连接存在
    const manual = await dispatch(
      service,
      { action: 'dataset-save', queries: ['select 1'], sessionId: 's3', connectionId: 'c-prod' },
      options,
    )
    assert.equal(manual.dataset.connectionId, 'c-prod')
    assert.equal(manual.connection.password, undefined, '连接信息不带密码')

    // 会话只选了一个：自动落在它上面
    const saved = await dispatch(
      service,
      { action: 'dataset-save', queries: [{ key: 'one', sql: 'select 1' }], sessionId: 's3', maxRows: 50 },
      options,
    )
    assert.equal(saved.dataset.connectionId, 'c-demo')
    assert.equal(saved.dataset.maxRows, 50)
    assert.equal(saved.dataset.name, '未命名取数脚本')

    await assert.rejects(
      dispatch(service, { action: 'dataset-save', queries: ['select 1'], connectionId: 'missing' }),
      /connection not found/,
    )
    await assert.rejects(
      dispatch(service, { action: 'dataset-save', id: 'missing', queries: ['select 1'] }),
      /dataset not found/,
    )
    await assert.rejects(
      dispatch(service, { action: 'dataset-save', queries: ['delete from orders'], connectionId: 'c-prod' }),
      /read-only/,
    )

    // 更新：未传的字段沿用旧值
    const edited = await dispatch(service, {
      action: 'dataset-save',
      id: saved.dataset.id,
      name: '订单概览',
      queries: [{ key: 'orders', sql: 'select * from orders' }],
    })
    assert.equal(edited.dataset.id, saved.dataset.id)
    assert.equal(edited.dataset.name, '订单概览')
    assert.equal(edited.dataset.connectionId, 'c-demo')
    assert.equal(edited.dataset.maxRows, 50)

    // 运行已保存的脚本：取数上限（50）来自脚本，超出部分标记为已截断
    const ran = await dispatch(service, { action: 'dataset-run', id: saved.dataset.id })
    assert.equal(ran.dataset.id, saved.dataset.id)
    assert.equal(ran.data.orders.rowCount, 50)
    assert.equal(ran.data.orders.truncated, true)
    assert.deepEqual(ran.errors, [])
    assert.equal(ds.calls.at(-1).options.limit, 50)

    const before = await dispatch(service, { action: 'overview' })
    const trial = await dispatch(
      service,
      {
        action: 'dataset-run',
        dataset: {
          name: '草稿',
          connectionId: 'c-prod',
          queries: [
            { key: 'orders', sql: 'select * from orders' },
            { key: 'bad', sql: 'select * from missing_table' },
          ],
        },
        limit: 5,
      },
      options,
    )
    assert.equal(trial.dataset.id, null)
    assert.equal(trial.data.orders.rows.length, 5)
    assert.equal(trial.data.orders.truncated, true)
    assert.equal(trial.errors.length, 1)
    assert.match(trial.errors[0].error, /database exploded/)
    // 试跑临时脚本：不落盘；limit 生效；单条失败不拖垮其它查询
    const overview = await dispatch(service, { action: 'overview' })
    assert.equal(overview.datasets.length, before.datasets.length, '试跑不落盘')

    await assert.rejects(dispatch(service, { action: 'dataset-run', id: 'missing' }), /dataset not found/)

    // 被看板引用的取数脚本不能删；移除看板后可以
    const path = await ws.write('a.html', '<title>a</title>')
    const bound = await dispatch(service, { action: 'vibeboard-save', path, datasetId: saved.dataset.id })
    await assert.rejects(
      dispatch(service, { action: 'dataset-remove', id: saved.dataset.id }),
      (error) => /dataset is in use/.test(error.message) && error.usedBy.length === 1,
    )
    await dispatch(service, { action: 'vibeboard-remove', id: bound.vibeboard.id })
    const removed = await dispatch(service, { action: 'dataset-remove', id: saved.dataset.id })
    assert.equal(removed.dataset.id, saved.dataset.id)
  } finally {
    await ws.cleanup()
  }
})

test('示例看板：模板落盘并发布；重复创建不重复记录；没有数据源时退回静态页', async () => {
  const ws = await workspace()
  try {
    const ds = fakeDatasource(ws.dir, {
      answers: {
        "SELECT name AS table_name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name LIMIT 1": {
          rows: [{ table_name: 'orders' }],
        },
        'SELECT * FROM "orders"': { rows: rows(30) },
      },
    })
    const service = createVibeboardService({ getDatasource: () => ds, dshHome: ws.dir })

    const first = await dispatch(service, { action: 'demo-create', sessionId: 's1' }, { cwdOf: () => ws.dir })
    assert.equal(first.vibeboard.name, '示例看板')
    assert.ok(first.dataset, '示例库可用时绑定取数脚本')
    assert.equal(first.dataset.name, '示例取数脚本')
    assert.equal(first.dataset.queries[0].key, 'orders')
    assert.equal(first.vibeboard.htmlPath, join(vibeboardHome(ws.dir), 'examples', 'vibeboard-demo.html'))
    assert.equal(first.vibeboard.publishedFrom.sessionId, 's1')
    const html = await readFile(first.vibeboard.htmlPath, 'utf8')
    assert.match(html, /DSH_VIBEBOARD/)
    assert.match(html, /<title>示例看板<\/title>/)

    const opened = await dispatch(service, { action: 'vibeboard-open', id: first.vibeboard.id })
    assert.equal(opened.data.orders.rowCount, 30)
    assert.deepEqual(opened.errors, [])
    assert.match(opened.srcdoc, /data-dsh-vibeboard="echarts"/)

    // 用户改过名：重新生成示例页不能把名字冲掉
    await dispatch(service, { action: 'vibeboard-save', id: first.vibeboard.id, name: '示例看板 1' })
    const second = await dispatch(service, { action: 'demo-create' })
    assert.equal(second.vibeboard.id, first.vibeboard.id)
    assert.equal(second.dataset.id, first.dataset.id)
    assert.equal(second.vibeboard.name, '示例看板 1', '重复创建沿用用户改过的名字')
    const overview = await dispatch(service, { action: 'overview' })
    assert.equal(overview.vibeboards.length, 1)
    assert.equal(overview.datasets.length, 1)

    const bare = createVibeboardService({ getDatasource: () => null, dshHome: join(ws.dir, 'bare') })
    const plain = await dispatch(bare, { action: 'demo-create' })
    assert.equal(plain.dataset, null)
    assert.equal(plain.vibeboard.datasetId, null)
    const plainOpened = await dispatch(bare, { action: 'vibeboard-open', id: plain.vibeboard.id })
    assert.match(plainOpened.srcdoc, /示例数据/)

    // 有数据源、但没有内置示例库：示例看板不能自作主张绑到用户的真实连接上
    const realOnly = fakeDatasource(join(ws.dir, 'real'), {})
    realOnly.connections = async () => CONNECTIONS.filter((item) => !item.demo).map(({ password: _password, ...rest }) => rest)
    const unbound = await dispatch(createVibeboardService({ getDatasource: () => realOnly, dshHome: join(ws.dir, 'real') }), { action: 'demo-create' })
    assert.equal(unbound.dataset, null)
    assert.equal(unbound.vibeboard.datasetId, null)
    assert.equal(realOnly.calls.length, 0, '创建示例看板时不应查询任何真实连接')
  } finally {
    await ws.cleanup()
  }
})

// ── HTTP 路由与技能（经 plugin.apply） ─────────────────────────────────────

test('plugin.apply：注册 API 与本地 ECharts 路由，同源校验，注册 /vibeboard 技能', async (t) => {
  const ws = await workspace()
  t.after(() => ws.cleanup())
  await ws.write('pages/sales/index.html', PAGE)
  const ds = fakeDatasource(ws.dir, { answers: { 'select * from orders': { rows: rows(45) } } })

  const harness = createContext({
    provided: { datasource: ds, dshHomePath: ws.dir },
    services: {
      webServer: {},
      skills: {},
      tools: {},
      sessions: { get: () => ({ header: { cwd: ws.dir } }) },
    },
  })
  t.after(() => harness.ctx.dispose())
  plugin.apply(harness.ctx)

  assert.deepEqual(
    [...harness.routes.keys()].sort(),
    [`exact ${API_ROUTE}`, `exact ${ECHARTS_ROUTE}`, `prefix ${SHARE_ROUTE_PREFIX}`].sort(),
  )
  // 0.3.x 宿主路由默认要会话 cookie：分享页经 relay 受限通道无 cookie 回放，必须显式匿名；面板 API 保持受保护。
  assert.equal(harness.routes.get(`prefix ${SHARE_ROUTE_PREFIX}`).auth, 'anonymous', '分享页路由须声明 auth: anonymous')
  assert.equal(harness.routes.get(`exact ${API_ROUTE}`).auth, undefined, '面板 API 路由保持会话保护')
  assert.ok(harness.injected.some((names) => names.includes('tools')), '助手工具是可选依赖')
  assert.ok(harness.injected.some((names) => names.includes('skills')), '技能是可选依赖')

  // 工具走真实的 dsh-tools（devDependency）：schema 不合法时 defineTool 会抛错，
  // 这里必须等到 6 个工具全部注册完——少一个，对话里就用不了发布
  await waitFor(() => harness.registeredTools.length === 6)
  assert.deepEqual(
    harness.registeredTools.map((tool) => tool.name).sort(),
    ['vibeboard_dataset_run', 'vibeboard_dataset_save', 'vibeboard_list', 'vibeboard_publish', 'vibeboard_remove', 'vibeboard_share'],
  )
  await waitFor(() => harness.registeredSkills.length === 1)
  const [skill] = harness.registeredSkills
  assert.equal(skill.name, 'vibeboard', '技能名就是斜杠命令：/vibeboard')
  assert.match(skill.name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  assert.equal(skill.source, 'bundled')
  assert.deepEqual(skill.invocation, { modelInvocable: true, userInvocable: true })
  assert.match(skill.description, /数据看板/)
  assert.match(skill.whenToUse, /\/vibeboard/)
  assert.match(skill.content, /DSH_VIBEBOARD\.onData/)
  assert.match(skill.content, /vibeboard_publish/)
  assert.match(skill.content, /发布是自动的/, '技能要求做完页面直接发布')
  assert.doesNotMatch(skill.content, /文件卡上[^。]*「发布」按钮/, '文件卡上已经没有发布按钮')
  assert.doesNotMatch(skill.content, /^---/, '正文里不残留 frontmatter')

  const server = await serve(harness.routes)
  t.after(() => server.close())
  const post = (body, headers = {}) =>
    fetch(server.url + API_ROUTE, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }).then(async (response) => ({ status: response.status, payload: await response.json() }))

  // 探活
  const probe = await fetch(server.url + API_ROUTE)
  assert.deepEqual(await probe.json(), { ok: true, service: 'dsh-vibeboard', route: API_ROUTE })

  // 同源校验：跨源的「简单请求」不带预检就能送达，必须挡下
  const refused = await post({ action: 'ping' }, { origin: 'https://evil.example' })
  assert.equal(refused.status, 403)
  assert.equal(refused.payload.ok, false)
  const pong = await post({ action: 'ping' }, { origin: server.url })
  assert.equal(pong.status, 200)
  assert.equal(pong.payload.ok, true)
  assert.equal(pong.payload.service, 'dsh-vibeboard')
  assert.match(pong.payload.version, /^\d+\.\d+\.\d+/)

  const unknown = await post({ action: 'nope' })
  assert.equal(unknown.status, 200)
  assert.equal(unknown.payload.ok, false)
  assert.match(unknown.payload.error, /unknown action/)
  const broken = await post('{not json')
  assert.match(broken.payload.error, /invalid JSON/)

  // 相对路径按 sessionId 解析到会话工作目录（来自 ctx.get('sessions')）
  const check = await post({ action: 'vibeboard-check', path: 'pages/sales/index.html', sessionId: 'session-1' })
  assert.equal(check.payload.exists, true)
  assert.equal(check.payload.path, join(ws.dir, 'pages', 'sales', 'index.html'))

  // 会话没有选中数据源、又有两个连接：内联取数脚本必须指明 connectionId
  const published = await post({
    action: 'vibeboard-save',
    path: 'pages/sales/index.html',
    sessionId: 'session-1',
    dataset: { name: '订单', connectionId: 'c-demo', queries: [{ key: 'orders', sql: 'select * from orders' }] },
  })
  assert.equal(published.payload.created, true, published.payload.error)
  const opened = await post({ action: 'vibeboard-open', id: published.payload.vibeboard.id })
  assert.equal(opened.payload.data.orders.rowCount, 45)
  assert.match(opened.payload.srcdoc, /data-dsh-vibeboard="echarts"/)

  // 本地 ECharts：页面在沙箱 iframe 里也能加载到图表库
  const script = await fetch(server.url + ECHARTS_ROUTE)
  if (existsSync(echartsFile)) {
    assert.equal(script.status, 200)
    assert.match(script.headers.get('content-type'), /javascript/)
    const text = await script.text()
    assert.ok(text.length > 500_000)
    assert.match(text, /echarts/)
  } else {
    t.diagnostic('echarts 尚未安装，按「依赖缺失」分支校验')
    assert.equal(script.status, 404)
    await script.text()
  }
  const head = await fetch(server.url + ECHARTS_ROUTE, { method: 'HEAD' })
  assert.equal(head.status, script.status)
  assert.equal(await head.text(), '')
  const wrongMethod = await fetch(server.url + ECHARTS_ROUTE, { method: 'POST' })
  assert.equal(wrongMethod.status, 405)

  // 卸载时路由一并撤销
  harness.ctx.dispose()
  assert.equal(harness.routes.size, 0)
})

// ── 助手工具 ──────────────────────────────────────────────────────────────

test('助手工具：发布带内联取数脚本、试跑、列表、移除；输出可无损序列化', async () => {
  const ws = await workspace()
  try {
    await ws.write('pages/sales/index.html', PAGE)
    const ds = fakeDatasource(ws.dir, {
      selected: { s1: ['c-demo'] },
      answers: { 'select * from orders': { rows: rows(45) } },
    })
    const service = createVibeboardService({ getDatasource: () => ds, dshHome: ws.dir })
    const tools = Object.fromEntries(buildToolDefinitions(service, { cwdOf: () => ws.dir }).map((tool) => [tool.name, tool]))
    assert.deepEqual(
      Object.keys(tools).sort(),
      ['vibeboard_dataset_run', 'vibeboard_dataset_save', 'vibeboard_list', 'vibeboard_publish', 'vibeboard_remove', 'vibeboard_share'],
    )
    const exec = { agent: { session: { id: 's1', header: { cwd: ws.dir } } } }
    const run = (name, args) => tools[name].execute(args, exec)

    // 面板渲染只读 summary
    const published = await run('vibeboard_publish', {
      path: 'pages/sales/index.html',
      dataset: { name: '订单', queries: [{ key: 'orders', sql: 'select * from orders' }] },
      refreshSeconds: 60,
    })
    assert.match(published.summary, /^已发布看板「销售看板」，绑定取数脚本「订单」，每 60 秒自动刷新。用户可在左侧栏「数据看板」里打开。$/)
    assert.deepEqual(published.warnings, [])
    assert.equal(published.html.usesRuntime, true)
    assert.equal(published.vibeboard.publishedFrom.sessionId, 's1')
    assert.deepEqual(tools.vibeboard_publish.output.render({}, published), [{ type: 'text', text: published.summary }])
    assert.deepEqual(JSON.parse(JSON.stringify(published)), published, '工具输出可无损序列化')
    assert.deepEqual(
      JSON.parse(JSON.stringify(tools.vibeboard_publish.output.schema)),
      tools.vibeboard_publish.output.schema,
      '输出 schema 可无损序列化',
    )

    // 重复发布：更新，不冲掉名称与取数脚本
    const again = await run('vibeboard_publish', { path: 'pages/sales/index.html' })
    assert.match(again.summary, /^已更新看板「销售看板」，绑定取数脚本「订单」，每 60 秒自动刷新。/)
    assert.equal(again.vibeboard.id, published.vibeboard.id)
    assert.equal(again.dataset.id, published.dataset.id)

    // 页面没接运行时：发布成功，但提醒助手改页面
    await ws.write('pages/plain.html', '<title>纯静态</title>')
    const warned = await run('vibeboard_publish', { path: 'pages/plain.html', datasetId: published.dataset.id })
    assert.equal(warned.warnings.length, 1)
    assert.match(warned.warnings[0], /没有使用 window\.DSH_VIBEBOARD/)

    const ran = await run('vibeboard_dataset_run', { id: published.dataset.id })
    assert.match(ran.summary, /^取数完成（耗时 \d+ ms）：orders 45 行。$/)
    assert.equal(ran.data.orders.rows.length, 20, '样例最多 20 行')
    assert.equal(ran.data.orders.rowCount, 45)
    assert.equal(ds.state.activity, 0, '取数前后活跃计数守恒')

    const trial = await run('vibeboard_dataset_run', {
      dataset: { queries: [{ key: 'orders', sql: 'select * from orders' }] },
      limit: 5,
    })
    assert.equal(trial.data.orders.rows.length, 5)
    assert.equal(ds.state.activity, 0)

    const saved = await run('vibeboard_dataset_save', {
      name: '城市分布',
      queries: [{ key: 'cities', sql: 'select city from orders group by city' }],
    })
    assert.match(saved.summary, /^已保存取数脚本「城市分布」\([0-9a-f-]+\)，数据源「示例库」，1 条查询：cities。$/)
    assert.equal(saved.connection.id, 'c-demo')
    assert.equal(saved.connection.password, undefined)

    const list = await run('vibeboard_list', {})
    assert.match(list.summary, /^已发布 2 个看板、2 个取数脚本：/)
    assert.equal(list.vibeboards.length, 2)
    assert.equal(list.datasets.length, 2)

    const inUse = await run('vibeboard_remove', { id: published.dataset.id, kind: 'dataset' })
    assert.match(inUse.summary, /^移除失败：取数脚本正被看板使用/)
    const failed = await run('vibeboard_publish', { path: 'pages/none.html' })
    assert.match(failed.summary, /^发布失败：页面文件不存在/)
    assert.equal(typeof failed.error, 'string')
    const removed = await run('vibeboard_remove', { id: published.vibeboard.id })
    assert.match(removed.summary, /^已移除看板「销售看板」。$/)

    await ws.write('pages/filter-ok.html', '<title>按编码查</title><script>DSH_VIBEBOARD.onData(function () {});V.query({ skus: box.value, days: 7 })</script>')
    // 页面发起了查询、脚本却没声明同名参数：发布成功，但提醒助手页面上点「查询」会报未知参数
    await ws.write(
      'pages/filter.html',
      '<title>按编码查</title><script>DSH_VIBEBOARD.onData(function () {});\nV.query({ skus: box.value, days: 7 })</script>',
    )
    const mismatch = await run('vibeboard_publish', { path: 'pages/filter.html', datasetId: published.dataset.id })
    assert.equal(mismatch.warnings.length, 1)
    assert.match(mismatch.warnings[0], /^页面用 DSH_VIBEBOARD\.query 发起查询时传了参数 days、skus，但取数脚本「订单」没有声明这些参数：.*未知参数/)
    assert.deepEqual(mismatch.html.queryParams, ['days', 'skus'])
    const declared = await run('vibeboard_publish', {
      path: 'pages/filter-ok.html',
      dataset: {
        ...published.dataset,
        params: [
          { name: 'skus', type: 'list' },
          { name: 'days', type: 'number' },
        ],
      },
    })
    assert.deepEqual(declared.warnings, [], '脚本声明了同名参数后不再提醒')

  } finally {
    await ws.cleanup()
  }
})

test('助手工具：取数脚本可以声明参数，保存与试跑的结果里带得上参数信息', async () => {
  const ws = await workspace()
  try {
    const sql = 'select sku from t where sku in (\'B1\') limit 20'
    const ds = fakeDatasource(ws.dir, {
      selected: { s1: ['c-demo'] },
      answers: { [sql]: { rows: [{ sku: 'B1' }] } },
    })
    const service = createVibeboardService({ getDatasource: () => ds, dshHome: ws.dir })
    const tools = Object.fromEntries(buildToolDefinitions(service, { cwdOf: () => ws.dir }).map((tool) => [tool.name, tool]))
    const exec = { agent: { session: { id: 's1', header: { cwd: ws.dir } } } }
    const run = (name, args) => tools[name].execute(args, exec)

    // 工具的 parameters 是「参数名 → schema」的平铺结构
    assert.deepEqual(tools.vibeboard_dataset_save.parameters.params.items.properties.type.enum, ['list', 'text', 'number', 'date'])
    assert.deepEqual(tools.vibeboard_publish.parameters.dataset.properties.params, tools.vibeboard_dataset_save.parameters.params)
    assert.equal(tools.vibeboard_dataset_run.parameters.params.type, 'object')

    const saved = await run('vibeboard_dataset_save', {
      name: '发货进度',
      queries: [{ key: 'sales', sql: 'select sku from t where sku in ({{skus}}) limit {{limit}}' }],
      params: [
        { name: 'skus', type: 'list', label: '商品编码' },
        { name: 'limit', type: 'number', default: 20 },
      ],
    })
    assert.match(
      saved.summary,
      /^已保存取数脚本「发货进度」\([0-9a-f-]+\)，数据源「示例库」，1 条查询：sales；参数：skus、limit（SQL 里的 \{\{名\}\} 占位符，页面用 DSH_VIBEBOARD\.query 传值）。$/,
    )
    assert.deepEqual(saved.dataset.params, [
      { name: 'skus', type: 'list', label: '商品编码', default: null },
      { name: 'limit', type: 'number', label: null, default: 20 },
    ])
    const undeclared = await run('vibeboard_dataset_save', { queries: [{ key: 'sales', sql: 'select {{x}} n' }] })
    assert.match(undeclared.summary, /^保存取数脚本失败：.*undeclared parameter: x/)

    // 只改 SQL：参数声明沿用
    const edited = await run('vibeboard_dataset_save', { id: saved.dataset.id, queries: [{ key: 'sales', sql: 'select sku from t where sku in ({{skus}}) limit {{limit}}' }] })
    assert.deepEqual(edited.dataset.params, saved.dataset.params)

    const ran = await run('vibeboard_dataset_run', { id: saved.dataset.id, params: { skus: 'B1, B1' } })
    assert.match(ran.summary, /^取数完成（耗时 \d+ ms）：sales 1 行。参数取值：\{"skus":\["B1"\],"limit":20\}。$/)
    assert.deepEqual(ran.params, { skus: ['B1'], limit: 20 })
    assert.equal(ds.calls.at(-1).sql, sql, '传给数据源的是渲染后的 SQL')
    assert.deepEqual(JSON.parse(JSON.stringify(ran)), ran, '工具输出可无损序列化')

    const bad = await run('vibeboard_dataset_run', { id: saved.dataset.id, params: { limit: 'many' } })
    assert.match(bad.summary, /^取数失败：.*must be a number/)
    const noParams = await run('vibeboard_dataset_run', { dataset: { connectionId: 'c-demo', queries: [{ key: 'one', sql: 'select 1' }] } })
    assert.deepEqual(noParams.params, {})
    assert.doesNotMatch(noParams.summary, /参数取值/)
  } finally {
    await ws.cleanup()
  }
})

test('工具参数 schema：嵌套对象显式声明是否开放，必填只用 required: true', () => {
  const service = createVibeboardService({ getDatasource: () => null, dshHome: tmpdir() })
  for (const tool of buildToolDefinitions(service)) {
    assert.match(tool.name, /^vibeboard_/)
    assert.ok(tool.description.length > 10)
    assert.equal(tool.output.schema.type, 'object')
    assert.equal(tool.output.schema.additionalProperties, true)
    const walk = (node, where) => {
      if (!node || typeof node !== 'object') return
      if (node.type === 'object') {
        assert.equal(typeof node.additionalProperties, 'boolean', `${tool.name}.${where} 需要声明 additionalProperties`)
      }
      assert.ok(node.required === undefined || node.required === true, `${tool.name}.${where} 的 required 只能是 true`)
      walk(node.items, `${where}[]`)
      for (const [key, child] of Object.entries(node.properties ?? {})) walk(child, `${where}.${key}`)
    }
    walk(tool.parameters, 'parameters')
  }
})

// ── 与 dsh-datasource 的真实联动 ───────────────────────────────────────────

test(
  '与 dsh-datasource 联动：通过它暴露的 datasource 服务取数',
  { skip: existsSync(siblingDatasource) ? false : '同级目录没有 dsh-datasource 源码' },
  async (t) => {
    const datasourcePlugin = (await import(pathToFileURL(siblingDatasource).href)).default
    const ws = await workspace()
    t.after(() => ws.cleanup())
    const harness = createContext({ services: { webServer: {} } })
    t.after(() => harness.ctx.dispose())
    datasourcePlugin.apply(harness.ctx, {
      demo: true,
      allowWrite: true,
      agentTools: false,
      maxRows: 200,
      dshHome: ws.dir,
    })
    const datasource = harness.ctx.get('datasource')
    assert.equal(typeof datasource?.query, 'function', 'dsh-datasource 需要提供 datasource 服务')

    const service = createVibeboardService({ getDatasource: () => datasource, dshHome: ws.dir })
    const created = await dispatch(service, { action: 'demo-create' })
    assert.ok(created.dataset, '示例库就绪，示例看板绑定取数脚本')
    const opened = await dispatch(service, { action: 'vibeboard-open', id: created.vibeboard.id })
    assert.deepEqual(opened.errors, [])
    const [table] = Object.values(opened.data)
    assert.ok(table.rowCount > 0)
    assert.deepEqual(
      Object.keys(table.rows[0]).sort(),
      [...table.columns].sort(),
      '行对象的键与列名一致',
    )
  },
)

test('缩略图：页面回传的照片按主题存，总览只带元信息，卡片按主题取图；删看板连带删', async () => {
  const ws = await workspace()
  try {
    await ws.write('pages/sales/index.html', PAGE)
    const ds = fakeDatasource(ws.dir)
    const service = createVibeboardService({ getDatasource: () => ds, dshHome: ws.dir })
    const options = { cwdOf: () => ws.dir }
    const { vibeboard } = await dispatch(service, { action: 'vibeboard-save', path: 'pages/sales/index.html', sessionId: 's1' }, options)
    assert.deepEqual((await dispatch(service, { action: 'overview' }, options)).vibeboards[0].preview, {}, '还没拍过')

    const image = 'data:image/png;base64,' + 'A'.repeat(400)
    const shot = await dispatch(
      service,
      { action: 'vibeboard-preview', id: vibeboard.id, hash: 'h1', themeMode: 'dark', charts: [{ w: 523, h: 260, image }], kpis: [{ label: '订单 合计', value: 593 }] },
      options
    )
    assert.deepEqual(Object.keys(shot.preview), ['dark'])
    assert.equal(shot.preview.dark.hash, 'h1')
    assert.match(shot.preview.dark.at, /^\d{4}-\d{2}-\d{2}T/, '拍摄时间由服务端盖')
    assert.deepEqual((await dispatch(service, { action: 'overview' }, options)).vibeboards[0].preview, shot.preview, '总览只带元信息')

    const got = await dispatch(service, { action: 'vibeboard-preview-get', id: vibeboard.id, themeMode: 'dark' }, options)
    assert.equal(got.preview.charts[0].image, image)
    assert.deepEqual(got.preview.kpis, [{ label: '订单 合计', value: '593' }], '数字也会规范成文字')
    assert.equal((await dispatch(service, { action: 'vibeboard-preview-get', id: vibeboard.id, themeMode: 'light' }, options)).preview, null, '浅色还没拍')

    await assert.rejects(dispatch(service, { action: 'vibeboard-preview', id: 'nope', charts: [] }, options), /vibeboard not found/)
    await assert.rejects(dispatch(service, { action: 'vibeboard-preview', id: vibeboard.id, charts: [{ w: 10, h: 10, image }], kpis: [] }, options), /empty preview/)

    await dispatch(service, { action: 'vibeboard-remove', id: vibeboard.id }, options)
    assert.equal((await dispatch(service, { action: 'vibeboard-preview-get', id: vibeboard.id, themeMode: 'dark' }, options)).preview, null)
    assert.deepEqual(JSON.parse(await readFile(join(vibeboardHome(ws.dir), 'previews.json'), 'utf8')), { version: 1, previews: {} })
  } finally {
    await ws.cleanup()
  }
})


test('离线快照：按当前主题和数据导出一个能单独打开的 HTML，文件名已清洗', async () => {
  const ws = await workspace()
  try {
    await ws.write('pages/sales/index.html', PAGE)
    const ds = fakeDatasource(ws.dir, { selected: { s1: ['c-demo'] }, answers: { 'select * from orders': { rows: rows(45) } } })
    const service = createVibeboardService({ getDatasource: () => ds, dshHome: ws.dir })
    const options = { cwdOf: () => ws.dir }
    const published = await dispatch(
      service,
      {
        action: 'vibeboard-save',
        path: 'pages/sales/index.html',
        dataset: { name: '订单', queries: [{ key: 'orders', sql: 'select * from orders' }] },
        sessionId: 's1',
      },
      options,
    )
    const exported = await dispatch(
      service,
      { action: 'vibeboard-export', id: published.vibeboard.id, theme: { '--dsw-alias-label-primary': '#0f1115' }, themeMode: 'dark' },
      options,
    )
    assert.equal(exported.ok, true)
    assert.equal(exported.name, exportFileName(published.vibeboard.name), '文件名取看板名')
    assert.deepEqual(exported.errors, [])
    assert.ok(exported.ranAt, '导出时重新取了一次数')
    const html = exported.html
    assert.match(html, /window\.__DSH_VIBEBOARD_INIT__=/, '数据固化在页面里')
    assert.ok(html.includes('"rowCount":45'), '取数结果在快照里')
    assert.match(html, /data-dsh-vibeboard="runtime"/)
    assert.match(html, /data-dsh-vibeboard="echarts"/, '图表库内联，离线也能出图')
    assert.doesNotMatch(html, /src="\/dsh-vibeboard\/echarts\.min\.js"/)
    assert.ok(html.includes('"themeMode":"dark"'), '主题模式固化进快照')
    assert.ok(html.includes('"--dsw-alias-label-primary":"#0f1115"'), '主题 token 固化进快照')
    const at = html.indexOf('<!-- 数据看板离线快照')
    // 第一个 </body> 在内联的 ECharts 代码里，所以要和最后一个比
    assert.ok(at > html.indexOf('<body') && at < html.lastIndexOf('</body>'), '导出说明放在正文末尾：不能排在 <meta charset> 前面')
    assert.match(html, /数据看板离线快照：销售看板。由 DeepSeek Harness 的「数据看板」面板导出于 \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} \(UTC[+-]\d{2}:\d{2}\)/)

    // 页面脚本里出现 </body> 字样（内联 ECharts 里就有）时，说明仍然放在文档真正的结尾
    await ws.write('pages/sales/tricky.html', '<!doctype html><html><head><meta charset="utf-8"><title> tricky </title></head><body><script>var s = "</body>"; var t = 1;</script><p>x</p></body></html>')
    const tricky = await dispatch(service, { action: 'vibeboard-save', path: 'pages/sales/tricky.html', sessionId: 's1' }, options)
    const trickyHtml = (await dispatch(service, { action: 'vibeboard-export', id: tricky.vibeboard.id }, options)).html
    const noteAt = trickyHtml.lastIndexOf('<!-- 数据看板离线快照')
    assert.ok(noteAt > trickyHtml.indexOf('var s = "</body>"'), '不能插到脚本里的 </body> 前面（会把脚本截断）')
    assert.ok(noteAt < trickyHtml.lastIndexOf('</body>'))
    assert.equal(exportFileName('日销/看板: 首页?'), '日销 看板 首页.html', '路径分隔符等非法字符换掉')
    assert.equal(exportFileName('  '), '数据看板.html', '没有可用字符时用兜底名')
    assert.equal(exportFileName(undefined), '数据看板.html')
    await assert.rejects(dispatch(service, { action: 'vibeboard-export', id: 'nope' }, options), /vibeboard not found/)
  } finally {
    await ws.cleanup()
  }
})

test('改名前发布的页面：两代旧 ECharts 地址照样内联，window.DSH_DASHBOARD / DSH_SCREEN 仍然算接入运行时', async () => {
  const ws = await workspace()
  try {
    const path = await ws.write(
      'pages/legacy.html',
      '<!doctype html><html><head><title>老页面</title><script src="/dsh-datascreen/echarts.min.js"></script></head><body><div id="app"></div>' +
        '<script>window.DSH_DASHBOARD.onData(function (data) { document.getElementById("app").textContent = JSON.stringify(data) })</script></body></html>',
    )
    const ds = fakeDatasource(ws.dir, {
      selected: { s1: ['c-demo'] },
      answers: { 'select * from orders': { rows: rows(45) } },
    })
    const service = createVibeboardService({ getDatasource: () => ds, dshHome: ws.dir })
    const options = { cwdOf: () => ws.dir }

    const published = await dispatch(
      service,
      {
        action: 'vibeboard-save',
        path: 'pages/legacy.html',
        dataset: { name: '订单', queries: [{ key: 'orders', sql: 'select * from orders' }] },
        sessionId: 's1',
      },
      options,
    )
    assert.equal(published.html.usesRuntime, true, '老页面用的 DSH_DASHBOARD 同样算接入运行时')

    const opened = await dispatch(service, { action: 'vibeboard-open', id: published.vibeboard.id }, options)
    assert.match(opened.srcdoc, /data-dsh-vibeboard="echarts"/, '旧地址的 ECharts 也被内联')
    assert.doesNotMatch(opened.srcdoc, /dsh-datascreen\/echarts\.min\.js"/)
    assert.match(opened.srcdoc, /\['DSH_DASHBOARD', 'DSH_SCREEN'\]/, '注入的运行时带着两代旧全局名')
    assert.match(opened.srcdoc, /window\[legacyName\] = api/, '旧全局名留作别名，老页面不用改也能继续取数、跟随主题')
    assert.match(opened.srcdoc, /"rowCount":45/)

    const exported = await dispatch(service, { action: 'vibeboard-export', id: published.vibeboard.id }, options)
    assert.match(exported.html, /data-dsh-vibeboard="echarts"/, '离线快照同样内联旧地址的 ECharts')
    assert.match(exported.html, /window\[legacyName\] = api/, '离线快照里也带着旧全局名的别名')
  } finally {
    await ws.cleanup()
  }
})

test('改名前发布的页面：引用上一代的 ECharts 地址（/dsh-dashboard/）同样内联', async () => {
  const ws = await workspace()
  try {
    const path = await ws.write(
      'pages/previous.html',
      '<!doctype html><html><head><script src="/dsh-dashboard/echarts.min.js"></script></head><body><div id="app"></div>' +
        '<script>DSH_VIBEBOARD.onData(function (data) { document.getElementById("app").textContent = JSON.stringify(data) })</script></body></html>',
    )
    const service = createVibeboardService({ getDatasource: () => fakeDatasource(ws.dir), dshHome: ws.dir })
    const options = { cwdOf: () => ws.dir }
    const saved = await dispatch(service, { action: 'vibeboard-save', path, name: '上一代的页面' }, options)
    assert.equal(saved.ok, true)
    const opened = await dispatch(service, { action: 'vibeboard-open', id: saved.vibeboard.id }, options)
    assert.equal(opened.ok, true)
    assert.match(opened.srcdoc, /data-dsh-vibeboard="echarts"/, '旧地址的脚本被换成内联的图表库')
    assert.doesNotMatch(opened.srcdoc, /\/dsh-dashboard\/echarts\.min\.js"/)
  } finally {
    await ws.cleanup()
  }
})
