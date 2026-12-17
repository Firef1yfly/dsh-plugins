/**
 * 插件装配：HTTP API（真实 http 服务器）、助手工具（真实 dsh-tools 注册）、内置技能。
 *
 * 工具是靠 `@deepseek-ai/dsh-tools` 的 defineTool 注册进对话的。schema 里只要有一个节点不合法，
 * defineTool 就抛错——这组用例走真实的注册路径，替身桩测不出这类问题。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import plugin, { API_ROUTE, SKILL_NAME, parseSkillFrontmatter } from '../lib/index.js'
import { SHARE_ROUTE_PREFIX } from '../lib/share.js'
import { TOOL_NAMES, buildToolDefinitions } from '../lib/tools.js'
import { createDrawService, dispatch } from '../lib/service.js'
import { DIAGRAM_KINDS, inspectSvg } from '../lib/store.js'

const SKILL_DIR = fileURLToPath(new URL('../skills/vibedraw', import.meta.url))
// 大多数用例要从空面板起步：关掉预置示例图（预置本身另有一组用例）
process.env.DSH_VIBEDRAW_NO_SAMPLES = '1'
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200"><title>支付时序</title><rect width="400" height="200"/></svg>'

async function workspace() {
  const dir = await mkdtemp(join(tmpdir(), 'vibedraw-plugin-'))
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

async function waitFor(condition, timeoutMs = 4000) {
  const until = Date.now() + timeoutMs
  while (!condition()) {
    if (Date.now() > until) throw new Error('timed out waiting for condition')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

/** JSON schema 的每个节点都要能自报类型：属性值、items、oneOf 分支都算节点。 */
function assertTypedSchema(node, path = '$') {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return
  const typed = typeof node.type === 'string' || Array.isArray(node.oneOf) || node.const !== undefined
  assert.ok(typed, `schema 节点没有类型（defineTool 会拒绝这个工具）：${path} = ${JSON.stringify(node)}`)
  if (node.properties !== undefined && node.properties !== null && typeof node.properties === 'object') {
    for (const [key, child] of Object.entries(node.properties)) assertTypedSchema(child, `${path}.properties.${key}`)
  }
  if (node.items !== undefined && node.items !== null && typeof node.items === 'object' && !Array.isArray(node.items)) {
    assertTypedSchema(node.items, `${path}.items`)
  }
  for (const branch of Array.isArray(node.oneOf) ? node.oneOf : []) assertTypedSchema(branch, `${path}.oneOf`)
}

/** Cordis 上下文替身：依赖可用时才触发 inject 回调，并记录注册结果。 */
function createContext({ provided = {}, services = {} } = {}) {
  const cleanups = []
  const routes = new Map()
  const registeredTools = []
  const registeredSkills = []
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
    effect: (fn) => child.effect(fn),
    inject(names, callback) {
      // 仿照 cordis：依赖到齐才回调。替身里依赖要么已经在，要么永远不来。
      if (names.every((name) => Object.hasOwn(services, name))) callback(child)
      return child
    },
    dispose() {
      for (const run of cleanups.reverse()) run()
    },
  }
  return { ctx, routes, registeredTools, registeredSkills }
}

async function serve(route) {
  const server = createServer((req, res) => {
    Promise.resolve(route.handler(req, res)).catch((error) => {
      if (!res.headersSent) res.writeHead(500)
      res.end(`handler crashed: ${error?.stack ?? error}`)
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

function post(base, body, headers = {}) {
  return fetch(base + API_ROUTE, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }).then((response) =>
    response.json().then((payload) => ({ status: response.status, payload })),
  )
}

test('parseSkillFrontmatter：取 name / description / whenToUse，正文不残留 frontmatter', () => {
  const skill = parseSkillFrontmatter('---\nname: vibedraw\ndescription: "画图"\nwhenToUse: 要画图时\n---\n\n# 标题\n\n正文\n')
  assert.deepEqual(skill, { name: 'vibedraw', description: '画图', whenToUse: '要画图时', content: '# 标题\n\n正文' })
  assert.equal(parseSkillFrontmatter('没有 frontmatter').name, SKILL_NAME)
})

test('每个工具都能过真实 dsh-tools 的 defineTool，schema 每个节点都带类型', () => {
  const definitions = buildToolDefinitions(createDrawService({ dshHome: tmpdir(), seed: false }))
  assert.deepEqual(definitions.map((definition) => definition.name), TOOL_NAMES)
  for (const definition of definitions) {
    const tool = defineTool(definition)
    assert.equal(tool.name, definition.name)
    assert.equal(tool.description.length > 10, true, '工具要有给模型看的说明')
    assertTypedSchema(tool.parameters, `${definition.name}.parameters`)
    assertTypedSchema(tool.output.schema, `${definition.name}.output.schema`)
    assert.equal(typeof tool.output.render, 'function')
  }
})

test('工具经 defineTool 包装后可调用：收录 → 查看 → 移除；类型不对的参数进不了插件逻辑', async (t) => {
  const ws = await workspace()
  t.after(ws.cleanup)
  const svgPath = join(ws.dir, 'diagrams', '支付时序.svg')
  await mkdir(join(ws.dir, 'diagrams'), { recursive: true })
  await writeFile(svgPath, SVG, 'utf8')

  const home = join(ws.dir, 'home')
  const service = createDrawService({ dshHome: home, seed: false })
  const tools = Object.fromEntries(buildToolDefinitions(service, { cwdOf: () => ws.dir }).map((definition) => [definition.name, defineTool(definition)]))
  const exec = { agent: { session: { id: 's1', header: { cwd: ws.dir } } } }

  const published = await tools.vibedraw_publish.execute({ path: 'diagrams/支付时序.svg', kind: '时序图' }, exec)
  assert.match(published.summary, /^已收录图「支付时序」（时序图）/, '名称默认取 <title>')
  assert.equal(published.created, true)
  assert.equal(published.drawing.svgPath, svgPath, '相对路径按会话工作目录解析')
  assert.deepEqual(published.warnings, [])

  const listed = await tools.vibedraw_list.execute({}, exec)
  assert.match(listed.summary, /^已收录 1 张图：「支付时序」（时序图）/)
  assert.equal(listed.drawings[0].path, svgPath)
  assert.ok(listed.drawings[0].file, '带上文件版本')

  // 类型不在约定里、必填参数缺失：在进插件之前就被参数校验拦下
  // 类型不在约定的十一种之内（思维导图现在是合法类型，不能再用它当反例）
  await assert.rejects(tools.vibedraw_publish.execute({ path: 'diagrams/支付时序.svg', kind: '组织结构图' }, exec))
  await assert.rejects(tools.vibedraw_publish.execute({}, exec))
  await assert.rejects(tools.vibedraw_remove.execute({ id: 12345 }, exec))

  // 文件不存在 / 不是 SVG：工具返回失败说明，而不是抛给宿主
  const missing = await tools.vibedraw_publish.execute({ path: 'diagrams/none.svg' }, exec)
  assert.match(missing.error, /找不到 SVG 文件/)
  const removed = await tools.vibedraw_remove.execute({ id: published.drawing.id }, exec)
  assert.equal(removed.removed.id, published.drawing.id)
  assert.match((await tools.vibedraw_list.execute({}, exec)).summary, /还没有收录任何图/)
})

test('收录时提醒 SVG 里的脚本与外部引用', async (t) => {
  const ws = await workspace()
  t.after(ws.cleanup)
  const svgPath = join(ws.dir, 'risky.svg')
  await writeFile(svgPath, '<svg viewBox="0 0 10 10"><script>x()</script><image href="https://cdn/x.png"/></svg>', 'utf8')
  const service = createDrawService({ dshHome: join(ws.dir, 'home'), seed: false })
  const publish = defineTool(buildToolDefinitions(service).find((definition) => definition.name === 'vibedraw_publish'))
  const out = await publish.execute({ path: svgPath }, undefined)
  assert.equal(out.warnings.length, 2)
  assert.match(out.warnings[0], /脚本/)
  assert.match(out.warnings[1], /外部资源/)
})

test('插件激活：注册 API 与分享路由、4 个工具、/vibedraw 技能（带技能目录）', async (t) => {
  const ws = await workspace()
  t.after(ws.cleanup)
  const harness = createContext({ provided: { dshHomePath: ws.dir }, services: { webServer: {}, skills: {}, tools: {}, sessions: { get: () => ({ header: { cwd: ws.dir } }) } } })
  t.after(() => harness.ctx.dispose())
  plugin.apply(harness.ctx)

  assert.deepEqual([...harness.routes.keys()].sort(), [`exact ${API_ROUTE}`, `prefix ${SHARE_ROUTE_PREFIX}`].sort())
  // 0.3.x 宿主路由默认要会话 cookie：分享页经 relay 受限通道无 cookie 回放，必须显式匿名；面板 API 保持受保护。
  assert.equal(harness.routes.get(`prefix ${SHARE_ROUTE_PREFIX}`).auth, 'anonymous', '分享页路由须声明 auth: anonymous')
  assert.equal(harness.routes.get(`exact ${API_ROUTE}`).auth, undefined, '面板 API 路由保持会话保护')
  await waitFor(() => harness.registeredTools.length === TOOL_NAMES.length)
  assert.deepEqual(harness.registeredTools.map((tool) => tool.name), TOOL_NAMES)

  await waitFor(() => harness.registeredSkills.length === 1)
  const [skill] = harness.registeredSkills
  assert.equal(skill.name, 'vibedraw', '技能名就是斜杠命令：/vibedraw')
  assert.match(skill.name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  assert.equal(skill.source, 'bundled')
  assert.deepEqual(skill.invocation, { modelInvocable: true, userInvocable: true })
  assert.match(skill.description, /架构图/)
  assert.match(skill.whenToUse, /\/vibedraw/)
  assert.doesNotMatch(skill.content, /^---/, '正文里不残留 frontmatter')
  assert.match(skill.content, /vibedraw_publish/, '技能要求画完直接收录')
  assert.match(skill.content, /vibedraw_share/, '技能知道怎么开公网链接')
  assert.match(skill.content, /python3 scripts\/llm_svg_validator\.py/)
  assert.deepEqual(skill.resourceBase, { kind: 'directory', path: SKILL_DIR.split('/').join('/') }, '宿主据此告诉模型 references/、scripts/ 相对哪里')
  // 技能目录里的参考资料与脚本要真的在包里
  assert.equal((await readdir(join(SKILL_DIR, 'references'))).filter((name) => name.endsWith('.md')).length, 13, '十一种类型各一份规范 + 公共规范与连线规范')
  assert.equal((await readdir(join(SKILL_DIR, 'scripts'))).filter((name) => name.endsWith('.py')).length, 6)
  assert.match(skill.content, /swimlane-svg\.md/)
  assert.match(skill.content, /mindmap-svg\.md/, '思维导图也在技能的类型表里')
})

test('HTTP API：同源 POST；收录、更新、打开、文件丢失、移除；关闭预置时「补齐示例图」被拒绝', async (t) => {
  const ws = await workspace()
  t.after(ws.cleanup)
  const harness = createContext({
    provided: { dshHomePath: ws.dir },
    services: { webServer: {}, skills: {}, tools: {}, sessions: { get: () => ({ header: { cwd: ws.dir } }) } },
  })
  t.after(() => harness.ctx.dispose())
  plugin.apply(harness.ctx)
  await waitFor(() => harness.registeredTools.length === TOOL_NAMES.length)
  const server = await serve(harness.routes.get(`exact ${API_ROUTE}`))
  t.after(() => server.close())

  const home = join(ws.dir, 'dsh-vibedraw')
  const svgPath = join(ws.dir, 'diagrams', '订单履约.svg')
  await mkdir(join(ws.dir, 'diagrams'), { recursive: true })
  await writeFile(svgPath, SVG, 'utf8')

  // GET：服务信息；跨源 POST：拒绝
  const info = await fetch(server.url + API_ROUTE).then((response) => response.json())
  assert.equal(info.service, 'dsh-vibedraw')
  assert.equal(info.route, API_ROUTE)
  const cross = await post(server.url, { action: 'overview' }, { origin: 'https://evil.example' })
  assert.equal(cross.status, 403)

  // 总览：工具状态如实上报
  let overview = (await post(server.url, { action: 'overview' })).payload
  assert.equal(overview.ok, true)
  assert.deepEqual(overview.drawings, [])
  assert.deepEqual(overview.tools, { state: 'registered', names: TOOL_NAMES, errors: [], reason: '' })
  assert.ok(overview.kinds.includes('领域模型图'))
  assert.deepEqual(overview.shares, [], '总览带上公网链接（这时还没有）')
  // 提示词模板：十一种图类型各一份 + 一份通用；`{sample}` 留给面板填
  const templates = overview.promptTemplates
  assert.deepEqual(Object.keys(templates).sort(), [...DIAGRAM_KINDS, '__fallback'].sort())
  for (const [kind, text] of Object.entries(templates)) {
    assert.equal(typeof text, 'string')
    assert.match(text, /^\/vibedraw /, `${kind} 的提示词以 /vibedraw 开头`)
    assert.ok(text.includes('{sample}'), `${kind} 的提示词指向同类型示例`)
    assert.ok(text.includes('流程中心'), `${kind} 的提示词说清楚收录到哪里`)
    // 每种类型的模板各自要说清这类图看什么、需要用户提供什么
    if (kind !== '__fallback') {
      assert.ok(text.includes('要表达的内容'), kind)
      assert.ok(text.includes('【'), `${kind} 留了让用户填的空`)
    }
  }
  // 各类型的内容互不相同
  assert.equal(new Set(Object.values(templates)).size, templates && Object.keys(templates).length)

  // 收录前检查：相对路径按会话工作目录解析
  const checked = await post(server.url, { action: 'drawing-check', path: 'diagrams/订单履约.svg', sessionId: 's1' })
  assert.equal(checked.payload.path, svgPath)
  assert.equal(checked.payload.exists, true)
  assert.equal(checked.payload.isSvg, true)
  assert.equal(checked.payload.info.title, '支付时序')
  assert.equal(checked.payload.drawings.length, 0)
  const absent = (await post(server.url, { action: 'drawing-check', path: 'diagrams/none.svg', sessionId: 's1' })).payload
  assert.equal(absent.exists, false)
  const notSvg = (await post(server.url, { action: 'drawing-check', path: 'diagrams/notes.txt', sessionId: 's1' })).payload
  assert.equal(notSvg.ok, false, '只接受 .svg')

  // 收录 → 再收录是更新
  const saved = (await post(server.url, { action: 'drawing-save', path: 'diagrams/订单履约.svg', kind: '流程图', sessionId: 's1' })).payload
  assert.equal(saved.created, true)
  assert.equal(saved.drawing.name, '支付时序')
  assert.equal(saved.drawing.kind, '流程图')
  assert.deepEqual(saved.drawing.publishedFrom, { sessionId: 's1', cwd: ws.dir })
  const updated = (await post(server.url, { action: 'drawing-save', path: svgPath, name: '订单履约' })).payload
  assert.equal(updated.created, false)
  assert.equal(updated.drawing.id, saved.drawing.id)
  assert.equal(updated.drawing.name, '订单履约')
  assert.equal(updated.drawing.kind, '流程图', '没传的类型沿用旧值')
  const id = updated.drawing.id

  // 打开：读文件、带内容指纹
  const opened = (await post(server.url, { action: 'drawing-open', id })).payload
  assert.equal(opened.missing, false)
  assert.equal(opened.svg, SVG)
  assert.equal(opened.info.title, '支付时序')
  assert.ok(opened.hash)
  assert.ok(opened.drawing.file)
  overview = (await post(server.url, { action: 'overview' })).payload
  assert.equal(overview.drawings.length, 1)
  assert.equal(overview.drawings[0].file, opened.drawing.file)
  assert.equal(overview.limits.maxSvgBytes > 0, true)

  // 只改名称（不带 path）：文件暂时不在也允许
  await unlink(svgPath)
  const renamed = (await post(server.url, { action: 'drawing-save', id, name: '履约流程', kind: '' })).payload
  assert.equal(renamed.drawing.name, '履约流程')
  assert.equal(renamed.drawing.kind, null)
  const lost = (await post(server.url, { action: 'drawing-open', id })).payload
  assert.equal(lost.missing, true, '文件不在了如实报告')
  assert.equal(lost.svg, null)
  overview = (await post(server.url, { action: 'overview' })).payload
  assert.equal(overview.drawings[0].file, null)
  // 这时候按路径收录：报找不到
  const rejected = await post(server.url, { action: 'drawing-save', path: svgPath })
  assert.equal(rejected.payload.ok, false)
  assert.match(rejected.payload.error, /找不到 SVG 文件/)

  // 移除
  const removed = (await post(server.url, { action: 'drawing-remove', id })).payload
  assert.equal(removed.drawing.id, id)
  assert.equal((await post(server.url, { action: 'drawing-remove', id })).payload.ok, false)

  // 预置示例图被环境变量关掉时：「补齐示例图」如实拒绝，面板里不会多出东西
  const refused = (await post(server.url, { action: 'samples-restore' })).payload
  assert.equal(refused.ok, false)
  assert.match(refused.error, /已被关闭/)
  assert.equal((await post(server.url, { action: 'overview' })).payload.drawings.length, 0, '面板里还是空的，没有被悄悄补进示例图')

  // 坏请求
  assert.match((await post(server.url, { action: 'nope' })).payload.error, /unknown action/)
  const broken = await fetch(server.url + API_ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{nope' })
  assert.equal((await broken.json()).ok, false)
})

test('dispatch：未知操作抛错，ping 可用', async () => {
  const service = createDrawService({ dshHome: tmpdir(), seed: false })
  await assert.rejects(dispatch(service, { action: 'nope' }), /unknown action/)
  assert.equal((await dispatch(service, { action: 'ping' })).ok, true)
})

/** 把 lib 拷到一个没有任何 node_modules 的目录里跑：dsh-tools 解析不到，工具走「不可用」分支。 */
test('解析不到 @deepseek-ai/dsh-tools 的宿主上：不注册任何工具，并告警说明原因', async (t) => {
  const ws = await workspace()
  t.after(ws.cleanup)
  await cp(new URL('../lib', import.meta.url), join(ws.dir, 'lib'), { recursive: true })
  const probe = join(ws.dir, 'probe.mjs')
  await writeFile(
    probe,
    [
      "import plugin from './lib/index.js'",
      'const registered = []',
      'const cleanups = []',
      'const child = {',
      "  effect(fn) { const dispose = fn(); if (typeof dispose === 'function') cleanups.push(dispose) },",
      "  webServer: { register() { return () => {} } },",
      "  tools: { register(definition) { registered.push(definition); return () => {} } },",
      "  skills: { register() { return () => {} } },",
      '}',
      "const ctx = { get: () => undefined, effect: (fn) => child.effect(fn), inject(names, callback) { if (names.every((name) => name in child)) callback(child) } }",
      'plugin.apply(ctx)',
      'await new Promise((resolve) => setTimeout(resolve, 800))',
      "console.log('REGISTERED ' + registered.length)",
      'process.exit(0)',
    ].join('\n'),
  )
  const child = spawn(process.execPath, ['--input-type=module', '-e', "process.argv.splice(1, 0, 'probe'); await import('./probe.mjs')"], {
    cwd: ws.dir,
    env: { PATH: process.env.PATH },
  })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => (stdout += chunk))
  child.stderr.on('data', (chunk) => (stderr += chunk))
  const code = await new Promise((resolve) => child.on('close', resolve))
  assert.equal(code, 0, stderr)
  assert.match(stdout, /REGISTERED 0/)
  assert.match(stderr, /dsh-tools/, '告警里点名是 dsh-tools 解析不到')
})
