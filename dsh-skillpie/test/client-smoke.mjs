/**
 * dsh-skillpie 客户端半冒烟:不依赖浏览器,也不依赖 DSH 进程。
 *
 * 用一个刚好够跑一遍的 React 替身把「技能派」tab 渲染出来:
 * - 入口只有「插件」页 `plugins.tab` 的一个条目(id skillpie、order 1、label 技能派),
 *   不再注册侧栏面板;中英词典键与占位符一致
 * - 市场列表:挂载即取 me / categories / installed / list;卡片带价格标签、作者与下载数
 * - 免费技能点「安装」→ install → 成功提示带安装路径、卡片变「已安装」
 * - 付费技能未登录点「¥价格解锁」→ pair-start(带 next)→ 轮询 pair-poll → authorized
 *   → open-external 技能页 → install-if-unlocked(先 purchase 后 installed)→ 自动装上
 * - 等待中的流程记在 sessionStorage:切走 tab(卸载)再回来(重新挂载)接着轮询
 * - 详情:付费未解锁不给 SKILL.md 全文;已安装视图能看 SKILL.md
 * - 列表接口网络失败 → 错误态 + 重试
 *
 * Run: node test/client-smoke.mjs
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const code = await readFile(process.env.DSH_SKILLPIE_CLIENT ?? new URL('../lib/client.js', import.meta.url), 'utf8')

/* ── 迷你 React:状态按「组件名:钩子序号」存放,effect 渲染后 flushEffects 才跑 ── */
const cells = new Map()
const effects = []
const cleanups = []
let currentName = ''
let index = 0
const key = () => `${currentName}:${index++}`
const run = (name, fn) => {
  const prevName = currentName
  const prevIndex = index
  currentName = name
  index = 0
  try { return fn() } finally { currentName = prevName; index = prevIndex }
}
const React = {
  createElement(type, props, ...children) {
    const merged = { ...(props ?? {}) }
    if (children.length > 0) merged.children = children.length <= 1 ? children[0] : children
    return { type, key: props?.key, props: merged, children }
  },
  useState(initial) {
    const k = key()
    if (!cells.has(k)) cells.set(k, typeof initial === 'function' ? initial() : initial)
    return [cells.get(k), (next) => { cells.set(k, typeof next === 'function' ? next(cells.get(k)) : next) }]
  },
  useRef(initial) {
    const k = key()
    if (!cells.has(k)) cells.set(k, { current: initial })
    return cells.get(k)
  },
  useEffect(effect, deps) {
    const k = `e:${key()}`
    const last = cells.get(k)
    if (last && deps && last.deps.length === deps.length && last.deps.every((value, i) => Object.is(value, deps[i]))) return
    if (last && typeof last.cleanup === 'function') last.cleanup()
    const entry = { deps, cleanup: undefined }
    cells.set(k, entry)
    // 包一层把 cleanup 交回去:flushEffects 靠返回值收集,卸载时统一跑
    effects.push(() => { entry.cleanup = effect(); return entry.cleanup })
  },
}
function render(node) {
  if (node === null || node === undefined || node === false || node === true) return null
  if (Array.isArray(node)) return node.flatMap((item) => render(item)).filter((item) => item !== null)
  if (typeof node === 'object') {
    if (typeof node.type === 'function') return render(run(node.type.name || 'anon', () => node.type(node.props)))
    return { ...node, props: node.props ?? {}, children: render(node.children) }
  }
  return String(node)
}
function flushEffects() {
  for (const effect of effects.splice(0)) {
    const cleanup = effect()
    if (typeof cleanup === 'function') cleanups.push(cleanup)
  }
}
function unmount() {
  for (const cleanup of cleanups.splice(0)) cleanup()
  effects.splice(0)
  cells.clear() // 真实 React 重新挂载就是全新的状态
}
/** 子组件重新挂载:真实 React 会丢掉它的全部状态,桩的钩子格是全局的,要手动清掉该组件的格子。 */
const remounted = (componentName) => { for (const k of [...cells.keys()]) if (k.startsWith(`${componentName}:`) || k.startsWith(`e:${componentName}:`)) cells.delete(k) }
function textOf(node) {
  if (node === null || node === undefined) return ''
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node === 'string') return node
  return textOf(node.children)
}
function findAll(node, predicate, found = []) {
  if (node === null || node === undefined) return found
  if (Array.isArray(node)) { for (const item of node) findAll(item, predicate, found); return found }
  if (typeof node !== 'object') return found
  if (predicate(node)) found.push(node)
  return findAll(node.children, predicate, found)
}
const hasClass = (node, name) => String(node.props?.className ?? '').split(' ').includes(name)
const buttons = (tree) => findAll(tree, (n) => n.type === 'button')
const buttonNamed = (tree, label) => buttons(tree).find((n) => textOf(n) === label)
const buttonTitled = (tree, title) => buttons(tree).find((n) => n.props.title === title)
const cards = (tree) => findAll(tree, (n) => n.type === 'li' && hasClass(n, 'dsh-skillpie-card') && n.props['data-skill-name'] !== undefined)
const strips = (tree) => findAll(tree, (n) => hasClass(n, 'dsh-skillpie-strip'))
const stripText = (tree) => strips(tree).map(textOf).join(' | ')
const links = (tree) => findAll(tree, (n) => n.type === 'a')
/** fetch 的 then 回调在微任务里落地,渲染前先让出几个宏任务。 */
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((resolve) => setTimeout(resolve, 0)) }
/** 渲染一帧:render → flushEffects → 等异步落地 → 再渲染(effect 里的 setState 要下一帧才看得到)。 */
async function frame(Section) {
  let tree = render(React.createElement(Section))
  flushEffects()
  await settle()
  tree = render(React.createElement(Section))
  flushEffects()
  await settle()
  return render(React.createElement(Section))
}

/* ── 环境替身 ─────────────────────────────────────────────────────────── */
const calls = []
const focusListeners = new Set()
const storage = new Map()
const registered = []
let dictionaries = null
let styleElement = null
const docListeners = { pointerdown: new Set(), keydown: new Set() } // 账户菜单的「点外面 / Esc」监听
const document = {
  getElementById: (id) => (id === 'dsh-skillpie-style' ? styleElement : null),
  addEventListener: (type, listener) => { if (type in docListeners) docListeners[type].add(listener) },
  removeEventListener: (type, listener) => { if (type in docListeners) docListeners[type].delete(listener) },
  createElement: () => ({ textContent: '', remove() { styleElement = null } }),
  head: { appendChild: (element) => { styleElement = element } },
}
const interpolate = (template, params) => String(template).replace(/\{(\w+)\}/g, (match, name) => (params && name in params ? String(params[name]) : match))
let language = 'zh'
const ctx = {
  locale: {
    register(ns, dict) { dictionaries = dict; return () => { dictionaries = null } },
    bind: () => (key, params) => interpolate(dictionaries?.[language]?.[key] ?? key, params),
  },
  effect(factory, label) { const dispose = factory(); return typeof dispose === 'function' ? dispose : () => {} },
  slots: {
    inject(name, fn) { registered.push({ slot: name, dispose: fn() }) },
    register(desc, Component) { registered.push({ ...desc, Component }); return () => {} },
  },
}
// 假 IntersectionObserver:只登记,由测试决定什么时候「进入视口」
const io = {
  observers: [],
  fire(isIntersecting = true) { for (const observer of [...io.observers]) observer.callback([{ isIntersecting, target: observer.target }], observer) },
}
class FakeIntersectionObserver {
  constructor(callback, options) { this.callback = callback; this.options = options; io.observers.push(this) }
  observe(target) { this.target = target }
  unobserve() {}
  disconnect() { io.observers = io.observers.filter((observer) => observer !== this) }
}
// 假 interval 定时器:只登记,由测试决定什么时候「到点」
const intervals = new Map()
let timerSeq = 0
const tickIntervals = () => { for (const timer of intervals.values()) timer.fn() }
const sandbox = {
  window: {
    __ModuleLoader__: { load(module) { sandbox.__module = module } },
    addEventListener: (type, listener) => { if (type === 'focus') focusListeners.add(listener) },
    removeEventListener: (type, listener) => { if (type === 'focus') focusListeners.delete(listener) },
  },
  IntersectionObserver: FakeIntersectionObserver,
  document,
  sessionStorage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) },
  Intl, Date, JSON, Number, String, Array, Object, Set, Math, Error, Promise, console, setTimeout, clearTimeout,
  setInterval: (fn, ms) => { const id = ++timerSeq; intervals.set(id, { fn, ms }); return id },
  clearInterval: (id) => intervals.delete(id),
  fetch: async (url, init) => {
    const body = JSON.parse(init.body)
    calls.push(body)
    const answer = respond(body)
    return { ok: true, status: 200, json: async () => answer }
  },
}
vm.runInNewContext(code, sandbox)
const loaded = sandbox.__module
assert.equal(loaded.id, 'dsh-skillpie')
// 宿主用工厂的返回值当模块;工厂里只允许 require('react')
const mod = loaded.factory((name) => {
  if (name === 'react') return React
  throw new Error(`unexpected require: ${name}`)
})
assert.equal(mod.name, 'dsh-skillpie')
mod.apply(ctx)
const Component = registered.find((item) => item.name === 'plugins.tab')?.Component

/* ── 场景数据 ─────────────────────────────────────────────────────────── */
const now = Date.now()
const SKILLS = [
  { id: '1', name: 'Grill', normalizedName: 'grill', category: '通用技能', description: '拷问方案直到共识', isFree: true, price: 0, downloadCount: 1234, likeCount: 5, isFeatured: true, ownerDisplayName: '林春成', versionNo: '7', updatedAt: now },
  { id: '2', name: 'Diagram', normalizedName: 'diagram', category: '办公效率', description: '一句话生成架构图', isFree: false, price: 299, downloadCount: 99, likeCount: 1, isFeatured: false, ownerDisplayName: 'SkillPie', updatedAt: now },
  { id: '3', name: 'Dbmate', normalizedName: 'dbmate', category: '开发工具', description: '数据库迁移', isFree: false, price: 199, downloadCount: 7, likeCount: 0, isFeatured: false, ownerDisplayName: 'SkillPie', updatedAt: now },
]
// 「最近收录」栏(sort=latest)自己的数据:与主列表分开,好分别断言;头像覆盖「站内相对地址 / 绝对地址 / 没有头像」
const LATEST = [
  { id: '9', name: '云日记', normalizedName: 'cloud-diary', category: '通用技能', description: '记录每天的心情', isFree: false, price: 99, downloadCount: 4200000, likeCount: 0, isFeatured: false, ownerDisplayName: '易守成', ownerAvatarUrl: 'https://skillpie.cn/uploads/avatars/9.png', updatedAt: now },
  { id: '10', name: 'Nacos', normalizedName: 'nacos', category: '开发工具', description: '服务注册与配置中心', isFree: true, price: 0, downloadCount: 8120, likeCount: 3, isFeatured: false, ownerDisplayName: '林春成', ownerAvatarUrl: '/uploads/avatars/u1.png', versionNo: 12, updatedAt: now },
  { id: '11', name: 'Redis 工具', normalizedName: 'redis', category: '开发工具', description: '缓存查询', isFree: true, price: 0, downloadCount: 61, likeCount: 0, isFeatured: false, ownerDisplayName: 'SkillPie', updatedAt: now },
]
const scenario = {
  user: null,
  purchased: false,
  installed: [],
  pollStatus: 'pending',
  unlock: { installed: false, reason: 'purchase' },
  listError: null,
  pairOpened: true,
  publishError: null, // { code, error }:publish 一律失败的开关
}
function respond(body) {
  switch (body.action) {
    case 'me': return { ok: true, user: scenario.user, expiresAt: scenario.user ? now + 1e8 : null, loggedInAt: scenario.user ? now : null }
    case 'categories': return { ok: true, categories: [{ id: 'common', name: 'common', displayName: '通用技能', skillCount: 1200 }, { id: 'effeciency', name: 'effeciency', displayName: '办公效率' }] }
    // 场景里只记名字;宿主真实返回的是 { normalizedName, title, description, managed, installedAt } 对象
    case 'installed': return { ok: true, skills: scenario.installed.map((name) => ({ normalizedName: name, title: SKILLS.find((skill) => skill.normalizedName === name)?.name ?? name, description: '', managed: true, installedAt: now })) }
    case 'purchases': return { ok: true, purchases: scenario.purchased ? [{ skillId: '2', skillName: 'Diagram', normalizedName: 'diagram', price: 299, purchasedAt: 'x' }] : [] }
    case 'list': {
      if (scenario.listError) return { ok: false, error: 'network down', code: 'NETWORK' }
      if (body.sort === 'latest') return { ok: true, skills: LATEST, nextCursor: null, totalCount: LATEST.length }
      const filter = body.filter
      const skills = SKILLS.filter((skill) => !filter || (filter === 'free') === Boolean(skill.isFree))
      return { ok: true, skills, nextCursor: body.cursor || skills.length > 2 ? null : 'cursor-2', totalCount: skills.length }
    }
    case 'uninstall': scenario.installed = scenario.installed.filter((n) => n !== body.name); return { ok: true, result: { normalizedName: body.name, path: `/Users/me/.agents/skills/${body.name}` } }
    case 'detail': {
      const skill = SKILLS.find((item) => item.normalizedName === body.name)
      return { ok: true, detail: { ...skill, installed: false, usageInstructions: '', skillMd: skill.isFree || scenario.installed.includes(skill.normalizedName) ? `# ${skill.name}` : null, version: { versionNo: '3', packageSize: 2048 } } }
    }
    case 'install': {
      const skill = SKILLS.find((item) => item.normalizedName === body.name)
      if (!skill.isFree && !scenario.purchased) return { ok: false, error: '请先购买此技能后再下载', code: 'NEED_PURCHASE' }
      scenario.installed = [...scenario.installed.filter((n) => n !== skill.normalizedName), skill.normalizedName]
      return { ok: true, result: { status: body.update ? 'updated' : 'installed', normalizedName: skill.normalizedName, path: `/Users/me/.agents/skills/${skill.normalizedName}` } }
    }
    case 'install-if-unlocked': {
      if (scenario.unlock.installed) scenario.installed = [...scenario.installed, body.name]
      return { ok: true, ...scenario.unlock, result: { status: 'installed', normalizedName: body.name, path: `/Users/me/.agents/skills/${body.name}` } }
    }
    case 'pair-start': return { ok: true, code: 'c1', loginUrl: 'https://skillpie.cn/login?login_code=c1', expiresAt: now + 9e5, opened: scenario.pairOpened }
    case 'pair-poll': return { ok: true, status: scenario.pollStatus, user: scenario.pollStatus === 'authorized' ? { id: 'u1', username: 'jensen', displayName: 'Jensen' } : undefined }
    case 'open-external': return { ok: true, url: `https://skillpie.cn/skills?skill=${body.name ?? ''}` }
    case 'skill-file': return { ok: true, normalizedName: body.name, text: `# ${body.name}\nbody` }
    case 'publish-inspect-all': {
      if (scenario.inspectAllError) return { ok: false, error: scenario.inspectAllError.error, code: scenario.inspectAllError.code }
      // 整个本地库一次查完:技能派上已有的 / 坏包的 / 可发布的各一个(与 publish-inspect 的假数据一致)
      const one = (name) => respond({ action: 'publish-inspect', name })
      return { ok: true, result: { results: Object.fromEntries(body.names.map((name) => {
        const answer = one(name)
        return [name, answer.ok ? { skill: answer.result.skill, existing: answer.result.existing } : { error: { code: answer.code, message: answer.error } }]
      })) } }
    }
    case 'publish-inspect': {
      // 技能派上已有的 / 可发布的 / 坏包的各一个
      if (body.name === 'grill') return { ok: true, result: { skill: { normalizedName: 'grill', slug: 'grill', displayName: 'Grill', description: '对方案拷问', categoryText: '通用技能', files: 4, sizeText: '12.3 KB', excluded: ['.env'] }, existing: { name: 'Grill', ownerDisplayName: 'Jensen', ownerUserId: 'u1', versionNo: 2 } } }
      if (body.name === 'pua') return { ok: false, error: '缺少 SKILL.md', code: 'NO_SKILL_MD' }
      return { ok: true, result: { skill: { normalizedName: body.name, slug: body.name, displayName: 'DBMate', description: 'dbmate 管理 SQL 迁移', categoryText: '办公效率', files: 3, sizeText: '8.1 KB', excluded: [] }, existing: null } }
    }
    case 'publish': {
      if (scenario.publishError) return { ok: false, error: scenario.publishError.error, code: scenario.publishError.code }
      return { ok: true, result: { skill: { id: '99', name: body.displayName, normalizedName: body.name }, version: { id: 'v1', versionNo: 1 }, files: 3, sizeText: '8.1 KB', excluded: [] } }
    }
    case 'logout': return { ok: true }
    default: return { ok: false, error: `unexpected ${body.action}`, code: 'BAD_REQUEST' }
  }
}
const callsOf = (action) => calls.filter((call) => call.action === action)
const fireFocus = async () => { for (const listener of [...focusListeners]) listener(); await settle() }

/* ── 1. 注册形态 ───────────────────────────────────────────────────────── */
{
  const tab = registered.find((item) => item.slot === 'plugins.tab')
  assert.ok(tab, '注入 plugins.tab')
  const entry = registered.find((item) => item.name === 'plugins.tab' && item.Component)
  assert.equal(entry.id, 'skillpie')
  assert.equal(entry.order, 1, '排在「发现」(不传 order)右边')
  assert.equal(entry.label(), '技能派')
  assert.equal(entry.locale, 'dsh-skillpie')
  assert.ok(!registered.some((item) => item.slot === 'sidebar.panellist' || item.slot === 'main'), '不再注册侧栏面板')
  const zhKeys = Object.keys(dictionaries.zh).sort()
  assert.deepEqual(Object.keys(dictionaries.en).sort(), zhKeys, '中英词典键一致')
  const placeholders = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort().join(',')
  for (const key of zhKeys) assert.equal(placeholders(dictionaries.en[key]), placeholders(dictionaries.zh[key]), `占位符一致: ${key}`)
  assert.ok(styleElement && styleElement.id === 'dsh-skillpie-style', '样式表挂进 <head>')
  assert.doesNotMatch(styleElement.textContent, /#[0-9a-f]{3,8}\b|rgb\(|px\s*solid\s+(#|rgb)/i, '样式只用主题 token')
  assert.match(styleElement.textContent, /\.dsh-skillpie-card\{position:relative/, '卡片行与「发现」同结构')
  const rootRule = /\.dsh-skillpie\{([^}]*)\}/.exec(styleElement.textContent)?.[1] ?? ''
  assert.ok(rootRule.includes('flex-direction:column'), '根节点是列向 flex 容器')
  assert.doesNotMatch(rootRule, /position:absolute|inset:0|overflow/, 'tab 根节点走文档流(插件页自己滚动,不自带滚动条)')
  language = 'en'
  assert.equal(entry.label(), 'SkillPie')
  language = 'zh'
}

/* ── 2. 市场列表(未登录) ──────────────────────────────────────────────── */
let tree = await frame(Component)
assert.ok(callsOf('me').length >= 1 && callsOf('categories').length >= 1 && callsOf('installed').length >= 1, '挂载即取 me / categories / installed')
const listCalls = callsOf('list')
assert.ok(listCalls.length >= 1)
assert.equal(listCalls[0].limit, 24)
assert.equal(listCalls[0].filter, undefined, '默认全部')
assert.equal(cards(tree).length, 3, '三张卡片')
const grill = cards(tree).find((card) => card.props['data-skill-name'] === 'grill')
assert.ok(textOf(grill).includes('Grill') && textOf(grill).includes('精选'), '精选标签')
assert.ok(!textOf(grill).includes('免费'), '免费技能不再标「免费」')
// 卡片结构:标题行(名字 … 操作按钮)→ 小字次要信息(作者 · 下载 · 赞)→ 简介
const mainOf = (card) => findAll(card, (n) => hasClass(n, 'dsh-skillpie-card-main'))[0]
const [titleRow, metaRow, descRow] = mainOf(grill).props.children
assert.ok(hasClass(titleRow, 'dsh-skillpie-card-title') && findAll(titleRow, (n) => hasClass(n, 'dsh-skillpie-card-end')).length === 1, '操作按钮在标题行右端')
assert.ok(metaRow?.type?.name === 'MetaRow' && hasClass(descRow, 'dsh-skillpie-desc'), '作者/下载/赞紧随标题行其下,再往下是简介')
const meta = (card) => findAll(card, (n) => hasClass(n, 'dsh-skillpie-meta-row'))[0]
const statText = (card) => textOf(findAll(card, (n) => hasClass(n, 'dsh-skillpie-stats'))[0])
assert.ok(statText(grill).includes('v7') && statText(grill).includes('↓ 1.2k') && statText(grill).includes('★ 5'), '版本 · ↓下载数 · ★点赞数,紧凑写法')
assert.ok(!textOf(grill).includes('次下载'), '不再写「N 次下载」')
assert.equal(findAll(findAll(grill, (n) => hasClass(n, 'dsh-skillpie-stats'))[0], (n) => hasClass(n, 'dsh-skillpie-meta-sep')).length, 2, '三项之间用 · 分隔')
assert.ok(textOf(meta(grill)).includes('林春成') && !textOf(meta(grill)).includes('作者'), '作者只显示名字,不带「作者」二字')
assert.equal(findAll(grill, (n) => hasClass(n, 'dsh-skillpie-avatar-fallback')).length, 1, '没有头像地址时用首字圆点')
assert.equal(findAll(grill, (n) => hasClass(n, 'dsh-skillpie-tag') && textOf(n) === '通用技能').length, 1, '分类以标签显示')
assert.equal(textOf(findAll(grill, (n) => hasClass(n, 'dsh-skillpie-invoke'))[0]), '/grill', '技能名后带调用标签')
assert.ok(!/共 [\d,]+ 个技能|已显示/.test(textOf(tree)), '不再显示「共 X 个技能」一行')
// 「最近收录」:无条件浏览时出现,一栏独立取 sort=latest
const rail = () => findAll(tree, (n) => hasClass(n, 'dsh-skillpie-rail'))[0]
const railCards = () => (rail() ? findAll(rail(), (n) => hasClass(n, 'dsh-skillpie-rail-card')) : [])
const latestCalls = () => callsOf('list').filter((call) => call.sort === 'latest')
assert.ok(rail() && textOf(findAll(tree, (n) => hasClass(n, 'dsh-skillpie-rail-head'))[0]).includes('最近收录'), '默认浏览时出现「最近收录」栏')
assert.equal(findAll(rail(), (n) => hasClass(n, 'dsh-skillpie-invoke')).length, 0, '小卡片不放调用指令')
assert.ok(!textOf(railCards()[0]).includes('/cloud-diary'), '小卡片文本里没有 /xxx 调用指令')
assert.equal(railCards().length, 3, '最近收录一屏三张')
{
  const [railTitle, railMeta, railDesc] = railCards()[0].props.children
  assert.ok(hasClass(railTitle, 'dsh-skillpie-card-title') && findAll(railTitle, (n) => hasClass(n, 'dsh-skillpie-card-end')).length === 1, '小卡片:操作按钮在标题行右端')
  assert.ok(railMeta?.type?.name === 'MetaRow' && hasClass(railDesc, 'dsh-skillpie-desc'), '小卡片:作者/下载/赞紧随标题行其下')
  assert.ok(!textOf(railCards()[1]).includes('免费'), '小卡片也不标「免费」')
  // 小卡不换行:标题行只有名字(精选标签挪到小字行;价格只在解锁按钮里,不再单独标价),三张卡等高、底部不留白
  for (const card of railCards()) {
    const lead = findAll(card, (n) => hasClass(n, 'dsh-skillpie-card-lead'))[0]
    const kids = Array.isArray(lead.props.children) ? lead.props.children : [lead.props.children]
    assert.equal(kids.length, 1, '小卡标题行只有名字')
    assert.equal(card.props.children[1].props.category, false, '小卡小字行不带分类标签')
    const skill = LATEST.find((item) => item.normalizedName === card.props['data-skill-name'])
    const hasTag = !!skill.isFeatured
    const tags = (card.props.children[1].props.tags || []).filter(Boolean)
    assert.equal(tags.length > 0, hasTag, '精选标签在小字行')
    assert.ok(!tags.some((tag) => tag.key === 'paid'), '付费小卡不再单独标价(价格在解锁按钮里)')
    const price = `¥${(skill.price / 100).toFixed(2)}`
    assert.ok(buttonNamed(card, '安装') !== undefined || buttonNamed(card, `${price}解锁`) !== undefined, '小卡按钮带价格或安装')
  }
}
assert.equal(latestCalls().length, 1)
assert.equal(latestCalls()[0].limit, 9)
assert.equal(latestCalls()[0].cursor, undefined)
assert.equal(cards(tree).length, 3, '最近收录栏的卡片不混进主列表')
assert.equal(findAll(railCards()[0], (n) => n.type === 'img').length, 1, '绝对地址的头像显示成图片')
assert.equal(findAll(railCards()[1], (n) => hasClass(n, 'dsh-skillpie-avatar-fallback')).length, 1, '宿主没补全的相对地址按没有头像处理(补全由宿主侧负责)')
assert.ok(buttonNamed(railCards()[0], '¥0.99解锁') && buttonNamed(railCards()[1], '安装'), '最近收录栏的卡片可直接安装')
assert.ok(statText(railCards()[0]).includes('↓ 4.2M') && statText(railCards()[0]).includes('★ 0') && !statText(railCards()[0]).includes('v'), '百万级写成 4.2M;没有赞显示 ★ 0;站点没给版本号就不显示')
assert.ok(statText(railCards()[1]).includes('v12') && statText(railCards()[1]).includes('↓ 8.1k') && statText(railCards()[1]).includes('★ 3'), '数字型版本号也显示成 vN')
// 自动翻页:每 5 秒翻一屏、末屏绕回第一屏;悬停/聚焦时暂停;手动按钮到头就停
assert.equal(latestCalls()[0].limit, 9, '「最近收录」一次取 9 张')
const railEl = rail()
assert.ok(railEl.props.ref && typeof railEl.props.onMouseEnter === 'function', '滚动条挂了 ref 与悬停暂停')
const scrolls = []
const fakeRail = {
  scrollLeft: 0, scrollWidth: 2664, clientWidth: 912,
  scrollTo: (options) => { scrolls.push(options.left); fakeRail.scrollLeft = options.left },
  querySelectorAll: (selector) => (selector === '[data-skill-name]' ? Array.from({ length: 9 }, () => ({ getBoundingClientRect: () => ({ width: 296 }) })) : []),
}
railEl.props.ref.current = fakeRail
assert.ok([...intervals.values()].some((timer) => timer.ms === 5000), '挂了 5 秒的自动翻页定时器')
tickIntervals()
assert.deepEqual(scrolls, [888], '第 1 屏 → 第 2 屏(3 张 × 296)')
tickIntervals()
assert.deepEqual(scrolls, [888, 1752], '第 2 屏 → 末屏(贴到末尾)')
tickIntervals()
assert.deepEqual(scrolls, [888, 1752, 0], '末屏绕回第一屏')
railEl.props.onMouseEnter()
tickIntervals()
assert.equal(scrolls.length, 3, '鼠标悬停时不翻页')
railEl.props.onMouseLeave()
railEl.props.onFocus()
tickIntervals()
assert.equal(scrolls.length, 3, '键盘聚焦在里面时不翻页')
railEl.props.onBlur()
tickIntervals()
assert.equal(scrolls.length, 4, '移开后恢复翻页')
fakeRail.scrollLeft = 0
scrolls.length = 0
buttonTitled(tree, '向左翻').props.onClick()
assert.equal(scrolls.length, 0, '已在第一屏,「向左翻」不再滚')
buttonTitled(tree, '向右翻').props.onClick()
assert.deepEqual(scrolls, [888], '「向右翻」翻到第 2 屏')
fakeRail.querySelectorAll = () => Array.from({ length: 3 }, () => ({ getBoundingClientRect: () => ({ width: 296 }) }))
tickIntervals()
assert.equal(scrolls.length, 1, '只有一屏时不自动翻页')
railEl.props.ref.current = null
const diagram = cards(tree).find((card) => card.props['data-skill-name'] === 'diagram')
assert.ok(textOf(diagram).includes('¥2.99') && !findAll(diagram, (n) => n.key === 'paid').length, '价格按元显示(只在解锁按钮里,卡片不再单独标价)')
assert.ok(buttonNamed(diagram, '¥2.99解锁'), '未登录时付费技能也显示「¥价格解锁」(点了先走配对登录)')
assert.ok(buttonNamed(tree, '登录 SkillPie'), '未登录显示登录按钮')
assert.ok(buttonNamed(tree, '已安装技能'), '已安装技能入口')
assert.equal(strips(tree).length, 0, '没有进行中的流程时不出条幅')

// 筛选:免费 → list 带 filter=free;排序/分类变化同样触发重取
buttonNamed(tree, '免费').props.onClick()
tree = await frame(Component)
assert.equal(callsOf('list').at(-1).filter, 'free', '点「免费」按付费筛选重取')
// 滚到底自动取下一页(不再有「加载更多」按钮):哨兵进入视口 → list 带 cursor;加载中连着触发只取一次;取完显示「没有更多了」
assert.ok(!buttonNamed(tree, '加载更多'), '不再有「加载更多」按钮')
assert.equal(io.observers.length, 1, '列表末尾挂了哨兵观察器')
assert.equal(io.observers[0].options.rootMargin, '240px 0px', '提前 240px 就开始取')
{
  const before = callsOf('list').length
  io.fire(true)
  io.fire(true)
  tree = await frame(Component)
  assert.equal(callsOf('list').length, before + 1, '哨兵进入视口取下一页;加载中连着触发不重复取')
  assert.equal(callsOf('list').at(-1).cursor, 'cursor-2')
  assert.equal(callsOf('list').at(-1).filter, 'free', '翻页带着当前筛选')
  assert.equal(cards(tree).length, 1, '下一页里的重复技能不重复追加')
  assert.ok(textOf(tree).includes('没有更多了'), '取完显示「没有更多了」')
  assert.equal(io.observers.length, 0, '没有下一页后撤掉观察器')
}
// 离开视口的回调不取
{
  sandbox.IntersectionObserver = undefined // 老内核没有 IntersectionObserver:退回「加载更多」按钮
  buttonTitled(tree, dictionaries.zh.refresh).props.onClick()
  tree = await frame(Component)
  const more = buttonNamed(tree, '加载更多')
  assert.ok(more, '没有 IntersectionObserver 时保留「加载更多」按钮')
  assert.equal(io.observers.length, 0)
  const before = callsOf('list').length
  more.props.onClick()
  tree = await frame(Component)
  assert.equal(callsOf('list').length, before + 1, '按钮点击取下一页')
  assert.equal(callsOf('list').at(-1).cursor, 'cursor-2')
  sandbox.IntersectionObserver = FakeIntersectionObserver
  buttonTitled(tree, dictionaries.zh.refresh).props.onClick()
  tree = await frame(Component)
  assert.ok(!buttonNamed(tree, '加载更多') && io.observers.length === 1, '恢复后继续走自动翻页')
  io.fire(false)
  tree = await frame(Component)
  assert.equal(cards(tree).length, 1, '哨兵还在视口外时不取')
}
const sortSelect = findAll(tree, (n) => n.type === 'select' && n.props['aria-label'] === '排序')[0]
const sortBox = findAll(tree, (n) => hasClass(n, 'dsh-skillpie-selectbox'))[0]
assert.ok(sortBox && hasClass(sortBox.props.children[1], 'dsh-skillpie-select-chevron'), '排序下拉:容器里带自绘下拉箭头(常态无边框、箭头留边由样式表负责)')
sortSelect.props.onChange({ target: { value: 'downloads' } })
tree = await frame(Component)
assert.equal(callsOf('list').at(-1).sort, 'downloads')
assert.equal(rail(), undefined, '改了排序/价格筛选就不再是无条件浏览,最近收录栏收起')
// 搜索同样收起(防抖 300ms 后才发请求);清空搜索后重新出现
const searchInput = () => findAll(tree, (n) => n.type === 'input' && n.props.type === 'search')[0]
searchInput().props.onChange({ target: { value: 'diagram' } })
tree = await frame(Component)
await new Promise((resolve) => setTimeout(resolve, 450))
tree = await frame(Component)
assert.equal(callsOf('list').at(-1).query, 'diagram')
assert.equal(rail(), undefined, '有搜索词时最近收录栏收起')
searchInput().props.onChange({ target: { value: '' } })
buttonNamed(tree, '全部').props.onClick()
sortSelect.props.onChange({ target: { value: 'comprehensive' } })
tree = await frame(Component)
await new Promise((resolve) => setTimeout(resolve, 450))
tree = await frame(Component)
const listCallsExceptLatest = () => callsOf('list').filter((call) => call.sort !== 'latest')
assert.equal(listCallsExceptLatest().at(-1).filter, undefined)
assert.equal(listCallsExceptLatest().at(-1).sort, 'comprehensive')
assert.ok(rail(), '搜索、价格、排序都回到默认,最近收录栏重新出现')
// 分类平铺在工具条下一行(不再是下拉):点分类胶囊即按分类重取
assert.equal(findAll(tree, (n) => n.type === 'select' && n.props['aria-label'] === '分类').length, 0, '分类不再是下拉框')
const categoryGroup = findAll(tree, (n) => hasClass(n, 'dsh-skillpie-categories'))[0]
assert.deepEqual(buttons(categoryGroup).map(textOf), ['全部(1.2k)', '通用技能(1.2k)', '办公效率'], '分类胶囊平铺:全部 + 各分类;带站点计数(全部 = 各分类之和),没计数只显示名字')
// 「全部」固定在滚动区外,其余分类在横向滚动条里(宽度不够时滑动,不换行)
{
  const kids = Array.isArray(categoryGroup.props.children) ? categoryGroup.props.children : [categoryGroup.props.children]
  assert.ok(hasClass(buttonNamed(categoryGroup, '全部(1.2k)'), 'dsh-skillpie-chip-all'), '「全部」是滚动区外的固定胶囊')
  const scroll = findAll(categoryGroup, (n) => hasClass(n, 'dsh-skillpie-category-scroll'))[0]
  assert.deepEqual(buttons(scroll).map(textOf), ['通用技能(1.2k)', '办公效率'], '其余分类都在横向滚动条里')
}
assert.equal(buttonNamed(categoryGroup, '全部(1.2k)').props['aria-pressed'], 'true', '默认选中「全部」')
const categoryKids = Array.isArray(categoryGroup.props.children) ? categoryGroup.props.children : [categoryGroup.props.children]
assert.ok(hasClass(categoryKids.at(-1), 'dsh-skillpie-categories-end') && findAll(categoryKids.at(-1), (n) => n.type === 'select' && n.props['aria-label'] === '排序').length === 1, '排序入口在分类行最右侧')
assert.equal(findAll(findAll(tree, (n) => hasClass(n, 'dsh-skillpie-toolbar'))[0], (n) => hasClass(n, 'dsh-skillpie-selectbox')).length, 0, '工具条里不再放排序下拉')
buttonNamed(categoryGroup, '通用技能(1.2k)').props.onClick()
tree = await frame(Component)
assert.equal(callsOf('list').at(-1).categoryId, 'common')
assert.equal(buttonNamed(tree, '通用技能(1.2k)').props['aria-pressed'], 'true', '选中的分类胶囊进入选中态')
assert.equal(buttonNamed(tree, '全部(1.2k)').props['aria-pressed'], 'false')
assert.equal(rail(), undefined, '选了分类就不再是无条件浏览,最近收录栏收起')
buttonNamed(tree, '全部(1.2k)').props.onClick()
tree = await frame(Component)
assert.equal(callsOf('list').at(-1).categoryId, undefined, '点回「全部」清掉分类')
tree = await frame(Component)
assert.ok(rail(), '回到「全部」最近收录栏重新出现')

/* ── 3. 免费技能直接安装 ─────────────────────────────────────────────── */
buttonNamed(cards(tree).find((card) => card.props['data-skill-name'] === 'grill'), '安装').props.onClick()
tree = await frame(Component)
const grillInstall = callsOf('install').at(-1)
assert.equal(grillInstall.name, 'grill')
assert.equal(grillInstall.update, false)
assert.ok(stripText(tree).includes('已安装「Grill」到 /Users/me/.agents/skills/grill'), '成功提示带安装路径')
assert.ok(textOf(cards(tree).find((card) => card.props['data-skill-name'] === 'grill')).includes('已安装'), '卡片变已安装')

/* ── 4. 付费技能:未登录 → 配对登录 → 官网购买 → 自动安装 ───────────── */
const before = calls.length
buttonNamed(cards(tree).find((card) => card.props['data-skill-name'] === 'diagram'), '¥2.99解锁').props.onClick()
tree = await frame(Component)
assert.deepEqual(calls.slice(before).map((call) => call.action), ['install', 'pair-start'], 'NEED_PURCHASE 且未登录 → 发起配对登录')
assert.ok(stripText(tree).includes('请先在浏览器里完成登录') && stripText(tree).includes('Diagram'), '条幅说明登录后自动打开购买页')
assert.ok(links(tree).some((a) => a.props.href === 'https://skillpie.cn/login?login_code=c1'), '登录链接兜底')
assert.equal(JSON.parse(storage.get('dsh-skillpie.flow')).type, 'pair', '进行中的流程记入 sessionStorage')

// 轮询:先 pending(继续等),再 authorized → 打开官网技能页 → 等购买
// 首次轮询由定时器发起(600ms 后),这里真等一下;后续用 focus 事件立即触发
await new Promise((resolve) => setTimeout(resolve, 700))
tree = await frame(Component)
assert.ok(callsOf('pair-poll').length >= 1, '定时器发起首次 pair-poll')
const pollsAfterFirstTick = callsOf('pair-poll').length
await fireFocus()
assert.ok(callsOf('pair-poll').length > pollsAfterFirstTick, '窗口 focus 立即再轮询一次')
scenario.pollStatus = 'authorized'
scenario.user = { id: 'u1', username: 'jensen', displayName: 'Jensen' }
await fireFocus()
tree = await frame(Component)
assert.ok(callsOf('open-external').some((call) => call.kind === 'skill' && call.name === 'diagram'), '登录成功后自动打开技能页')
assert.ok(stripText(tree).includes('完成购买后会自动安装'), '进入等购买条幅')
assert.equal(JSON.parse(storage.get('dsh-skillpie.flow')).type, 'unlock', '等购买流程也记入 sessionStorage')
assert.ok(buttonNamed(tree, 'Jensen'), '显示已登录(只出昵称,不带「已登录:」前缀)')
assert.ok(!buttonNamed(tree, '退出登录'), '退出登录收进账户菜单,不直接露在工具条上')

// 等购买:先 reason=purchase(继续等),再装上
// 等购买轮询首次由定时器发起(1500ms 后)
await new Promise((resolve) => setTimeout(resolve, 1600))
tree = await frame(Component)
assert.ok(callsOf('install-if-unlocked').length >= 1, '定时器发起首次 install-if-unlocked')
scenario.unlock = { installed: true, reason: undefined }
scenario.purchased = true
await fireFocus()
tree = await frame(Component)
assert.ok(stripText(tree).includes('已安装「Diagram」到 /Users/me/.agents/skills/diagram'), '买到后自动安装并提示')
assert.equal(storage.has('dsh-skillpie.flow'), false, '流程结束清掉记录')
assert.equal(strips(tree).filter((strip) => hasClass(strip, 'dsh-skillpie-strip') && strip.props.role === 'status' && textOf(strip).includes('安装')).length, 1, '只剩成功提示')
assert.ok(textOf(cards(tree).find((card) => card.props['data-skill-name'] === 'diagram')).includes('已购买'), '购买后卡片带「已购买」')
assert.deepEqual(scenario.installed, ['grill', 'diagram'])

/* ── 5. 等购买流程跨卸载恢复;取消即停 ───────────────────────────────── */
scenario.purchased = false
scenario.unlock = { installed: false, reason: 'purchase' }
buttonNamed(cards(tree).find((card) => card.props['data-skill-name'] === 'dbmate'), '¥1.99解锁').props.onClick()
tree = await frame(Component)
assert.ok(stripText(tree).includes('Dbmate'), '已登录买付费 → 直接进等购买')
assert.ok(focusListeners.size > 0, '等待期间监听窗口 focus')
unmount()
assert.equal(focusListeners.size, 0, '卸载时撤掉 focus 监听')
assert.equal(JSON.parse(storage.get('dsh-skillpie.flow')).name, 'dbmate', '卸载后记录仍在')
const pollsBefore = callsOf('install-if-unlocked').length
scenario.unlock = { installed: true }
tree = await frame(Component)
assert.ok(callsOf('install-if-unlocked').length > pollsBefore, '重新挂载后接着试 install-if-unlocked')
assert.ok(stripText(tree).includes('已安装「Dbmate」'), '恢复后买到即装')
scenario.unlock = { installed: false, reason: 'purchase' }
scenario.purchased = false
// 已安装的卡片只带「已安装」标签,没有安装/更新按钮(更新入口在「已安装技能」视图)
assert.ok(!buttonNamed(cards(tree).find((card) => card.props['data-skill-name'] === 'diagram'), '更新'), '已安装卡片没有「更新」按钮')
// 宿主侧目录变了(比如官网/CLI 装过):进「已安装技能」会重取
scenario.installed = ['grill']
buttonNamed(tree, '已安装技能').props.onClick()
tree = await frame(Component)
assert.ok(textOf(tree).includes('Grill') && !textOf(tree).includes('Diagram'), '已安装视图反映最新目录')
buttonNamed(tree, '返回技能派').props.onClick()
tree = await frame(Component)
assert.equal(cards(tree).length, 3)
scenario.unlock = { installed: false, reason: 'purchase' }
buttonNamed(cards(tree).find((card) => card.props['data-skill-name'] === 'diagram'), '¥2.99解锁').props.onClick()
tree = await frame(Component)
assert.ok(stripText(tree).includes('完成购买后会自动安装'))
const pollsAtCancel = callsOf('install-if-unlocked').length
buttonNamed(tree, '取消等待').props.onClick()
tree = await frame(Component)
assert.equal(storage.has('dsh-skillpie.flow'), false, '取消清掉记录')
await fireFocus()
tree = await frame(Component)
assert.equal(callsOf('install-if-unlocked').length, pollsAtCancel, '取消后不再轮询')
assert.ok(buttonNamed(cards(tree).find((card) => card.props['data-skill-name'] === 'diagram'), '¥2.99解锁'), '回到待解锁状态')

/* ── 6. 配对过期 / 打不开浏览器 / 退出登录 ────────────────────────────── */
assert.ok(!buttonNamed(tree, '退出登录'), '菜单没点开时看不到「退出登录」')
buttonNamed(tree, 'Jensen').props.onClick() // 头像/昵称触发器
tree = await frame(Component)
assert.equal(buttonNamed(tree, 'Jensen').props['aria-expanded'], true, '触发器标记为已展开')
for (const listener of [...docListeners.pointerdown]) listener({ target: {} }) // 点菜单外面
tree = await frame(Component)
assert.ok(!buttonNamed(tree, '退出登录') && buttonNamed(tree, 'Jensen').props['aria-expanded'] === false, '点外面收起菜单')
buttonNamed(tree, 'Jensen').props.onClick()
tree = await frame(Component)
const logoutItem = buttonNamed(tree, '退出登录')
assert.equal(logoutItem?.props.role, 'menuitem', '账户菜单里有「退出登录」')
assert.equal(docListeners.keydown.size, 1, '菜单打开期间监听 Esc')
logoutItem.props.onClick()
tree = await frame(Component)
assert.equal(docListeners.keydown.size, 0, '菜单收起后撤掉监听')
assert.ok(callsOf('logout').length >= 1 && buttonNamed(tree, '登录 SkillPie'), '退出后回到未登录')
scenario.pairOpened = false
scenario.pollStatus = 'expired'
buttonNamed(tree, '登录 SkillPie').props.onClick()
tree = await frame(Component)
assert.ok(links(tree).some((a) => a.props.className.includes('dsh-skillpie-link-strong')), '浏览器没自动打开时登录链接加粗兜底')
await fireFocus()
tree = await frame(Component)
assert.ok(stripText(tree).includes('登录等待超时'), 'poll 回 expired → 条幅提示超时')
assert.equal(storage.has('dsh-skillpie.flow'), false)
assert.ok(buttonNamed(tree, '重新登录'), '可重新发起')
buttonTitled(tree, dictionaries.zh.dismiss).props.onClick() // 流程条幅右侧的 ×(排在提示条幅前面)
tree = await frame(Component)
assert.ok(!stripText(tree).includes('登录等待超时'), '超时条幅已关闭')
assert.ok(stripText(tree).includes('已退出登录'), '剩下的是「已退出登录」提示')
for (const strip of strips(tree)) buttons(strip).filter((b) => b.props.title === dictionaries.zh.dismiss).forEach((b) => b.props.onClick())
tree = await frame(Component)
assert.equal(strips(tree).length, 0, '提示也能逐条关掉')

/* ── 7. 详情 / SKILL.md / 已安装视图 ─────────────────────────────────── */
scenario.pairOpened = true
buttonTitled(cards(tree).find((card) => card.props['data-skill-name'] === 'diagram'), SKILLS[1].description).props.onClick()
tree = await frame(Component)
assert.equal(callsOf('detail').at(-1).name, 'diagram')
assert.ok(textOf(tree).includes('一句话生成架构图'), '详情显示介绍')
assert.ok(textOf(tree).includes('付费技能,购买后可查看完整 SKILL.md'), '付费未解锁不给全文')
// 未登录时付费技能同样显示「¥价格解锁」(点了会先走配对登录,再跳官网解锁)
assert.ok(buttonNamed(tree, '¥2.99解锁') && buttonNamed(tree, '在官网打开'), '详情页有「¥价格解锁」与官网入口')
buttonTitled(tree, dictionaries.zh.back).props.onClick() // 详情页左上角的图标返回键
tree = await frame(Component)
scenario.user = { id: 'u1', username: 'jensen', displayName: 'Jensen' }
buttonTitled(tree, dictionaries.zh.refresh).props.onClick() // 刷新会连同 me 一起重取
tree = await frame(Component)
assert.ok(buttonNamed(tree, 'Jensen'), '刷新会重取 me')
buttonTitled(cards(tree).find((card) => card.props['data-skill-name'] === 'diagram'), SKILLS[1].description).props.onClick()
tree = await frame(Component)
assert.ok(buttonNamed(tree, '¥2.99解锁'), '登录后付费未购买仍是「¥价格解锁」')
buttonTitled(tree, dictionaries.zh.back).props.onClick()
tree = await frame(Component)
assert.equal(cards(tree).length, 3)
buttonNamed(tree, '已安装技能').props.onClick()
tree = await frame(Component)
assert.equal(callsOf('installed').length >= 1, true)
assert.ok(textOf(tree).includes('已安装技能') && textOf(tree).includes('Grill'), '已安装列表')
assert.equal(buttonNamed(tree, '查看 SKILL.md'), undefined, '不再有单独的「查看 SKILL.md」按钮')
assert.ok(buttonNamed(tree, '卸载') && buttonNamed(tree, '更新'), '已安装行带「卸载」和「更新」')
assert.equal(textOf(findAll(cards(tree)[0], (n) => hasClass(n, 'dsh-skillpie-invoke'))[0]), '/grill', '已安装行也带调用标签')
buttonNamed(cards(tree)[0], 'Grill').props.onClick()
tree = await frame(Component)
assert.equal(callsOf('skill-file').at(-1).name, 'grill')
assert.ok(textOf(tree).includes('# grill'), '显示 SKILL.md 内容')
assert.ok(textOf(tree).includes('/grill'), '文件视图里也带调用标签')
buttonNamed(tree, '返回已安装').props.onClick()
tree = await frame(Component)
// 卸载要点两下:第一下只变文案,不真删
buttonNamed(tree, '卸载').props.onClick()
tree = await frame(Component)
assert.ok(buttonNamed(tree, '确认卸载') && !buttonNamed(tree, '卸载'), '第一下变成「确认卸载」')
assert.equal(callsOf('uninstall').length, 0, '第一下不发请求')
buttonNamed(tree, '确认卸载').props.onClick()
await settle()
tree = await frame(Component)
tree = await frame(Component)
assert.equal(callsOf('uninstall').at(-1).name, 'grill')
assert.ok(!cards(tree).some((card) => card.props['data-skill-name'] === 'grill') && textOf(tree).includes('已卸载 Grill'), '卸载后行消失并提示')
assert.ok(!textOf(tree).includes('共 0 个技能'), '空列表不显示「共 0 个技能」')
assert.equal(scenario.installed.includes('grill'), false)
buttonNamed(tree, '返回技能派').props.onClick()
tree = await frame(Component)
assert.equal(cards(tree).length, 3)

/* ── 8. 列表网络失败 → 错误态 + 重试 ─────────────────────────────────── */
scenario.listError = true
buttonTitled(tree, '刷新').props.onClick()
tree = await frame(Component)
assert.ok(textOf(tree).includes('连不上 skillpie.cn') && buttonNamed(tree, '重试'), '错误态可重试')
scenario.listError = false
buttonNamed(tree, '重试').props.onClick()
tree = await frame(Component)
assert.equal(cards(tree).length, 3)
/* ── 9. 发布技能弹窗 ─────────────────────────────────────────────────── */
scenario.installed = ['grill', 'dbmate', 'pua']
buttonTitled(tree, '刷新').props.onClick()
tree = await frame(Component)
assert.ok(buttonNamed(tree, '发布技能'), '工具条有「发布技能」')
buttonNamed(tree, '发布技能').props.onClick()
// 不等异步落地就连渲两帧:此时批量检查还没回来——不弹窗,「发布技能」按钮自己转圈
tree = render(React.createElement(Component)); flushEffects(); tree = render(React.createElement(Component))
const dialogOf = () => findAll(tree, (n) => n.props?.role === 'dialog')[0]
const publishButton = () => buttons(tree).find((n) => hasClass(n, 'dsh-skillpie-button-primary') && ['发布技能', '正在检查本地技能…'].includes(textOf(n)))
assert.equal(dialogOf(), undefined, '检查完成前不弹窗')
assert.ok(publishButton() && textOf(publishButton()) === '正在检查本地技能…' && publishButton().props.disabled === true && publishButton().props['aria-busy'] === 'true', '检查期间按钮显示「正在检查本地技能…」并禁用')
assert.equal(findAll(publishButton(), (n) => hasClass(n, 'dsh-skillpie-spinner')).length, 1, '按钮里有转圈')
tree = await frame(Component)
tree = await frame(Component)
const publishRows = () => { const dialog = dialogOf(); return dialog ? findAll(dialog, (n) => hasClass(n, 'dsh-skillpie-publish-row')) : [] }
assert.ok(hasClass(dialogOf(), 'dsh-skillpie-dialog') && textOf(dialogOf()).includes('发布技能') && !textOf(dialogOf()).includes('到技能派'), '检查完才弹窗,标题是「发布技能」')
assert.ok(!textOf(dialogOf()).includes('正在检查本地技能…'), '弹窗里不再有检查中的加载态')
assert.ok(publishButton() && textOf(publishButton()) === '发布技能' && publishButton().props.disabled === false && publishButton().props['aria-busy'] === 'false', '检查完按钮恢复')
assert.deepEqual(callsOf('publish-inspect-all').map((call) => call.names), [['grill', 'dbmate', 'pua']], '检查时一次批量检查整个本地库')
assert.equal(callsOf('publish-inspect').length, 0, '不再逐个请求')
assert.equal(publishRows().length, 2, '技能派上已存在的技能(grill)不列出来')
assert.ok(!publishRows().some((row) => textOf(row).includes('技能派已存在')), '列表里没有「技能派已存在」的行')
const brokenRow = publishRows().find((row) => textOf(row).includes('缺少 SKILL.md'))
assert.ok(brokenRow && brokenRow.props.disabled, '坏包的技能标出原因并禁用')
const readyRow = publishRows().find((row) => textOf(row).includes('可发布'))
assert.ok(readyRow && textOf(readyRow).includes('3 个文件'), '可发布的显示文件数')
assert.equal(readyRow.props.disabled, false)
readyRow.props.onClick()
tree = await frame(Component)
const formInput = () => findAll(dialogOf(), (n) => hasClass(n, 'dsh-skillpie-input'))[0]
const formTextareas = () => findAll(dialogOf(), (n) => hasClass(n, 'dsh-skillpie-textarea'))
assert.equal(formInput().props.value, 'DBMate', '名称从 frontmatter 预填')
assert.equal(formTextareas()[0].props.value, 'dbmate 管理 SQL 迁移', '简介预填')
assert.equal(formTextareas().length, 2, '简介 + 使用说明')
const categorySelect = findAll(dialogOf(), (n) => n.type === 'select')[0]
assert.equal(categorySelect.props.value, 'effeciency', '分类按 frontmatter 文本匹配')
assert.ok(textOf(dialogOf()).includes('技能标识 /dbmate') && textOf(dialogOf()).includes('任何人都能免费安装'), '提示标识与免费说明')
assert.ok(textOf(dialogOf()).includes('任何人都能免费安装') && !findAll(dialogOf(), (n) => n.type === 'input' && n.props.type === 'number').length, '默认免费:显示免费说明、没有价格输入框')
const pricingTabs = () => findAll(dialogOf(), (n) => hasClass(n, 'dsh-skillpie-segtab'))
assert.ok(!textOf(dialogOf()).includes('收费设置'), '定价不显示「收费设置」字段标签')
assert.deepEqual(pricingTabs().map((tab) => [textOf(tab), tab.props.role]), [['免费技能', 'tab'], ['付费技能', 'tab']], '定价是「免费技能 / 付费技能」分段标签')
assert.deepEqual(pricingTabs().map((tab) => tab.props['aria-selected']), ['true', 'false'], '「免费技能」默认选中')
pricingTabs()[1].props.onClick()
tree = await frame(Component)
assert.deepEqual(pricingTabs().map((tab) => tab.props['aria-selected']), ['false', 'true'], '切到「付费技能」')
assert.equal(findAll(dialogOf(), (n) => n.type === 'input' && n.props.type === 'number').length, 1, '切到付费出现价格输入框')
{
  const pricing = findAll(dialogOf(), (n) => hasClass(n, 'dsh-skillpie-pricing'))[0]
  const row = pricing.children.map((n) => hasClass(n, 'dsh-skillpie-segtabs') ? 'tabs' : hasClass(n, 'dsh-skillpie-pricebox') ? 'pricebox' : 'other')
  assert.deepEqual(row, ['tabs', 'pricebox'], '定价一行:左边分段标签,右边价格框')
  const box = pricing.children[1].children
  assert.deepEqual(box.map((n) => n.type === 'input' ? 'input' : hasClass(n, 'dsh-skillpie-price-unit') ? 'unit' : hasClass(n, 'dsh-skillpie-price-hint') ? 'hint' : 'other'), ['input', 'unit', 'hint'], '价格框、单位、提示并排')
}
assert.ok(textOf(dialogOf()).includes('1 元 = 10 积分,用户付费后可下载'), '付费说明')
assert.ok(!textOf(dialogOf()).includes('买家付款'), '付费说明已换新文案')
assert.equal(callsOf('publish').length, 0, '进表单不发发布请求')
// 名称清空 → 发布按钮禁用
formInput().props.onChange({ target: { value: '   ' } })
tree = await frame(Component)
assert.equal(buttonNamed(dialogOf(), '发布').props.disabled, true, '名称为空不能发布')
formInput().props.onChange({ target: { value: 'DBMate' } })
tree = await frame(Component)
buttonNamed(dialogOf(), '发布').props.onClick()
await settle()
tree = await frame(Component)
// 收费但价格空 / 非整数 → 报错且不发请求
const priceInput = () => findAll(dialogOf(), (n) => n.type === 'input' && n.props.type === 'number')[0]
priceInput().props.onChange({ target: { value: '' } })
tree = await frame(Component)
buttonNamed(dialogOf(), '发布').props.onClick()
await settle()
tree = await frame(Component)
assert.ok(textOf(dialogOf()).includes('1 ~ 9999 的整数积分') && callsOf('publish').length === 0, '收费价格为空被拦下')
priceInput().props.onChange({ target: { value: '12.5' } })
tree = await frame(Component)
buttonNamed(dialogOf(), '发布').props.onClick()
await settle()
tree = await frame(Component)
assert.equal(callsOf('publish').length, 0, '非整数价格被拦下')
priceInput().props.onChange({ target: { value: '299' } })
tree = await frame(Component)
assert.ok(textOf(dialogOf()).includes('299 积分'), '底部提示显示价格')
buttonNamed(dialogOf(), '发布').props.onClick()
await settle()
tree = await frame(Component)
tree = await frame(Component)
assert.equal(callsOf('publish').at(-1).isFree, false)
assert.equal(callsOf('publish').at(-1).price, 299)
assert.ok(textOf(dialogOf()).includes('「DBMate」已发布到技能派(v1)'), '完成页文案')
assert.ok(buttonNamed(dialogOf(), '关闭') && buttonNamed(dialogOf(), '查看'), '完成页有「关闭」「查看」')
buttonNamed(dialogOf(), '关闭').props.onClick()
tree = await frame(Component)
assert.equal(dialogOf(), undefined, '关闭弹窗')
remounted('PublishDialog')
// 账户菜单:「退出登录」上方是「进入官网」(系统浏览器打开官网)
buttonTitled(tree, 'Jensen').props.onClick()
tree = await frame(Component)
assert.deepEqual(buttons(findAll(tree, (n) => n.props?.role === 'menu')[0]).map((n) => textOf(n)), ['进入官网', '退出登录'])
const enterSite = buttonNamed(tree, '进入官网')
const openExternalBefore = callsOf('open-external').length
enterSite.props.onClick()
tree = await frame(Component)
assert.deepEqual(callsOf('open-external').slice(openExternalBefore), [{ action: 'open-external', kind: 'site' }], '「进入官网」让宿主用系统浏览器打开站点首页')
assert.equal(findAll(tree, (n) => n.props?.role === 'menu').length, 0, '点菜单项后收起')
for (const listener of [...docListeners.pointerdown]) listener({ target: {} }) // 点菜单外面(保险)
tree = await frame(Component)

// 未登录点「发布技能」→ 先配对登录,授权后自动打开弹窗
scenario.user = null
buttonTitled(tree, '刷新').props.onClick()
tree = await frame(Component)
buttonNamed(tree, '发布技能').props.onClick()
tree = await frame(Component)
await settle()
tree = await frame(Component)
assert.equal(dialogOf(), undefined, '未登录不直接打开弹窗')
assert.ok(callsOf('pair-start').length >= 1 && stripText(tree).includes('登录后会自动打开发布窗口'), '走配对登录并说明登录后会打开发布窗口')
scenario.user = { id: 'u1', username: 'jensen', displayName: 'Jensen' }
scenario.pollStatus = 'authorized'
await fireFocus()
tree = await frame(Component)
await settle()
tree = await frame(Component)
await settle()
tree = await frame(Component)
assert.ok(dialogOf(), '授权后自动打开发布弹窗')
scenario.pollStatus = 'pending'

// 发布时登录态失效 → 关掉弹窗、重新配对
scenario.publishError = { code: 'UNAUTHORIZED', error: '请先登录技能派' }
publishRows().find((row) => textOf(row).includes('可发布')).props.onClick()
tree = await frame(Component)
buttonNamed(dialogOf(), '发布').props.onClick()
await settle()
tree = await frame(Component)
tree = await frame(Component)
assert.equal(dialogOf(), undefined, '401 → 弹窗关闭')
remounted('PublishDialog')
assert.equal(strips(tree).length >= 1 && stripText(tree).includes('登录后会自动打开发布窗口'), true, '重新进入配对登录')
scenario.publishError = null

// Esc 关闭(先关掉流程条幅再打开弹窗)
scenario.user = { id: 'u1', username: 'jensen', displayName: 'Jensen' }
scenario.pollStatus = 'authorized'
await fireFocus()
tree = await frame(Component)
await settle()
tree = await frame(Component)
await settle()
tree = await frame(Component)
assert.ok(dialogOf(), '授权后弹窗再次打开')
scenario.pollStatus = 'pending'
for (const listener of [...docListeners.keydown]) listener({ key: 'Escape', stopPropagation() {} })
tree = await frame(Component)
assert.equal(dialogOf(), undefined, 'Esc 关闭弹窗')

// 检查整体失败(宿主/网络不通):不弹窗,按钮恢复,原因放在提示条里
scenario.inspectAllError = { code: 'NETWORK', error: 'network' }
buttonNamed(tree, '发布技能').props.onClick()
tree = await frame(Component)
await settle()
tree = await frame(Component)
assert.equal(dialogOf(), undefined, '检查失败不弹窗')
assert.ok(publishButton() && textOf(publishButton()) === '发布技能' && publishButton().props.disabled === false, '检查失败后按钮恢复')
assert.ok(strips(tree).some((strip) => hasClass(strip, 'dsh-skillpie-strip-error') && textOf(strip).includes('连不上 skillpie.cn')), '检查失败的原因显示在提示条')
scenario.inspectAllError = null

// 页面刚打开、账户信息还没回来就点「发布技能」:按钮先转圈等账户,不急着去登录;账户回来(已登录)后接着检查并弹窗
unmount()
tree = render(React.createElement(Component)); flushEffects()
const pairsBefore = callsOf('pair-start').length
buttonNamed(tree, '发布技能').props.onClick()
tree = render(React.createElement(Component))
assert.equal(callsOf('pair-start').length, pairsBefore, '账户还没回来时不急着去登录')
assert.ok(buttonNamed(tree, '正在检查本地技能…')?.props.disabled === true, '账户没回来前按钮转圈')
tree = await frame(Component)
tree = await frame(Component)
assert.equal(callsOf('pair-start').length, pairsBefore, '已登录用户不会被送去配对登录')
assert.ok(dialogOf(), '账户回来后检查本地技能并弹窗')
unmount()
assert.equal(focusListeners.size, 0)
console.log('dsh-skillpie client-smoke: OK')
