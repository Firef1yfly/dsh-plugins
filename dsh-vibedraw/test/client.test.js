/**
 * dsh-vibedraw 客户端半的冒烟测试：不依赖浏览器，也不依赖 DSH 进程。
 *
 * 用一个只够渲染一遍的 React 替身把组件树跑出来，确认：
 * - 模块注册、槽位注册（侧栏入口 / 主面板）、样式注入、中英文案对齐
 * - 入口页的空态 → 补齐示例图 → 看图页；卡片 ↔ 列表；文件丢失的占位；卡片上的「复制提示词」
 * - 看图页：缩放、设置改名、移除
 * - 收录对话框：填路径自动检查 → 提交
 * - 助手工具没注册成功时，面板顶部说明原因
 */

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import vm from 'node:vm'

const file = new URL('../lib/client.js', import.meta.url)
const code = await readFile(file, 'utf8')

const NOW = new Date().toISOString()
const DRAWING = {
  id: 'd1',
  name: '订单履约流程',
  svgPath: '/work/diagrams/订单履约.svg',
  kind: '流程图',
  createdAt: NOW,
  updatedAt: NOW,
  publishedAt: NOW,
  publishedFrom: { sessionId: 'sess-1', cwd: '/work' },
  file: '1700000000000:120',
}
const LOST = { ...DRAWING, id: 'd2', name: '支付时序', svgPath: '/work/diagrams/支付时序.svg', kind: '时序图', file: null }
const TOOLS = { state: 'registered', names: ['vibedraw_publish', 'vibedraw_list', 'vibedraw_remove'], errors: [], reason: '' }
const OVERVIEW = {
  ok: true,
  drawings: [DRAWING, LOST],
  kinds: ['流程图', '时序图', '领域模型图'],
  limits: { maxSvgBytes: 8388608 },
  tools: TOOLS,
}
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200" viewBox="0 0 400 200"><title>订单履约流程</title><rect width="400" height="200"/></svg>'
const OPENED = {
  ok: true,
  drawing: DRAWING,
  missing: false,
  svg: SVG,
  info: {
    isSvg: true,
    title: '订单履约流程',
    width: 400,
    height: 200,
    viewBox: { x: 0, y: 0, width: 400, height: 200 },
    animated: true,
    hasScript: false,
    externalRefs: false,
  },
  hash: 'abc',
}
const CHECK = {
  ok: true,
  path: '/work/diagrams/库存.svg',
  exists: true,
  size: 300,
  isSvg: true,
  info: { ...OPENED.info, title: '库存流转' },
  drawings: [],
}

// ── 迷你渲染器：够把组件树跑一遍 ──────────────────────────────────────────

function createReact() {
  const cells = new Map()
  const ran = new Map()
  const stack = []
  const effects = []
  // 上一帧渲染过的组件实例；这一帧没再渲染的就是卸载了，帧末跑它的 effect 清理。
  const rendered = new Set()
  let previousFrame = new Set()
  let index = 0
  const current = () => stack[stack.length - 1]
  const cell = (initial) => {
    const owner = current()
    const list = cells.get(owner.instance) ?? []
    const at = index++
    // 初始值是函数（惰性）时直接把返回值当 cell；对象直接当 cell；其余包成 { value }。
    if (!list[at]) list[at] = typeof initial === 'function' ? initial() : initial !== null && typeof initial === 'object' ? initial : { value: initial }
    cells.set(owner.instance, list)
    return list[at]
  }
  const createElement = (type, props, ...children) => ({ type, props: { ...(props ?? {}), children: children.length <= 1 ? children[0] : children }, children })
  const React = {
    createElement,
    useState(initial) {
      const slot = cell(() => ({ value: typeof initial === 'function' ? initial() : initial }))
      return [
        slot.value,
        (next) => {
          slot.value = typeof next === 'function' ? next(slot.value) : next
        },
      ]
    },
    useRef(initial) {
      return cell(() => ({ current: initial }))
    },
    // 与真实 React 一致：依赖数组逐项 Object.is 比较，变了才重跑。
    useEffect(effect, deps) {
      const owner = current()
      const at = index++
      const done = ran.get(owner.instance) ?? new Map()
      ran.set(owner.instance, done)
      owner.effects.push(() => {
        const last = done.get(at)
        if (last !== undefined && deps && deps.length === last.deps.length && deps.every((value, i) => Object.is(value, last.deps[i]))) return
        // 依赖变了：先跑上一次的清理再重跑（与 React 一致；不清理的话旧定时器会一直活着）
        if (last !== undefined) last.run()
        const slot = { deps, cleanup: effect(), run() { if (typeof this.cleanup === 'function') this.cleanup(); this.cleanup = undefined } }
        done.set(at, slot)
        const record = () => slot.run()
        record.instance = owner.instance
        effects.push(record)
      })
    },
  }
  return {
    React,
    /** 渲染：函数组件就地调用，宿主元素保留为 { type, props, children }。 */
    render(node, position) {
      if (node === null || node === undefined || typeof node === 'boolean') return null
      if (typeof node === 'string' || typeof node === 'number') return String(node)
      if (Array.isArray(node)) {
        const seen = new Map()
        return node.map((child) => {
          let at
          if (child && typeof child === 'object' && typeof child.type === 'function') {
            at = (seen.get(child.type) || 0) + 1
            seen.set(child.type, at)
          }
          return this.render(child, at)
        })
      }
      if (typeof node.type === 'function') {
        const parent = current()
        // 实例标识：父实例 + 组件类型 + key（没有 key 按同类型兄弟里的出现次序）——同类型的两张卡片各有一份状态
        const instance = `${parent ? parent.instance : ''}/${node.type.name || 'anonymous'}:${node.key != null ? node.key : position ?? ''}`
        const owner = { instance, effects: [] }
        stack.push(owner)
        index = 0
        let output
        try {
          output = node.type(node.props)
        } finally {
          stack.pop()
        }
        const tree = this.render(output)
        for (const run of owner.effects) run()
        rendered.add(instance)
        return tree
      }
      return { type: node.type, props: node.props, children: node.children.map((child) => this.render(child)) }
    },
    cleanups: effects,
    /** 渲染一整帧：结束时跑掉这一帧没再渲染的组件实例的 effect 清理（= 卸载），并把这些清理从待办里拿掉。 */
    frame(node) {
      rendered.clear()
      try {
        return this.render(node)
      } finally {
        for (const instance of previousFrame) {
          if (rendered.has(instance)) continue
          // 卸载：跑它的 effect 清理；再挂载回来是全新的实例，effect 槽清空，状态回到初始值
          const done = ran.get(instance)
          if (done) for (const slot of done.values()) slot.run()
          for (const record of [...effects]) if (record.instance === instance) effects.splice(effects.indexOf(record), 1)
          ran.delete(instance)
          cells.delete(instance)
        }
        previousFrame = new Set(rendered)
      }
    },
  }
}

function flatten(tree) {
  if (!tree || typeof tree !== 'object') return []
  if (Array.isArray(tree)) return tree.flatMap(flatten)
  return [tree, ...flatten(tree.children)]
}
const byClass = (tree, className) => flatten(tree).filter((node) => typeof node.type === 'string' && String(node.props.className ?? '').split(' ').includes(className))
function text(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
  if (typeof node === 'object') return text(node.children)
  return ''
}

/** 极简假定时器：语义同真实定时器——到点触发后按周期续约。 */
function fakeTimers() {
  let now = 0
  let seq = 0
  const map = new Map()
  const add = (fn, ms, once) => {
    const id = ++seq
    map.set(id, { fn, ms, at: now + ms, once })
    return id
  }
  return {
    setInterval: (fn, ms) => add(fn, ms, false),
    clearInterval: (id) => map.delete(id),
    setTimeout: (fn, ms) => add(fn, ms, true),
    clearTimeout: (id) => map.delete(id),
    pending: () => map.size,
    tick(ms) {
      const end = now + ms
      for (;;) {
        const due = [...map].filter(([, item]) => item.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        now = due[1].at
        if (due[1].once) map.delete(due[0])
        else due[1].at += due[1].ms
        due[1].fn()
      }
      now = end
    },
  }
}

async function flush(times = 12) {
  for (let round = 0; round < times; round++) await new Promise((resolve) => setImmediate(resolve))
}

function setup(t, { respond = () => ({ ok: true }), timers = fakeTimers(), services = {}, clipboard: clipboardMode = 'ok' } = {}) {
  const renderer = createReact()
  const clipboard = []
  const options = { clipboard: clipboardMode }
  const styles = []
  const calls = []
  const registrations = []
  const locales = []
  const document = {
    visibilityState: 'visible',
    addEventListener() {},
    removeEventListener() {},
    createElement(tag) {
      return { tagName: tag, textContent: '', style: {}, setAttribute() {}, remove() {} }
    },
    head: { appendChild(node) { styles.push(node) } },
  }
  const windowListeners = {}
  const sandbox = {
    console,
    document,
    setInterval: timers.setInterval,
    clearInterval: timers.clearInterval,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    setImmediate,
    URL,
    Blob,
    AbortSignal,
    localStorage: { getItem: () => null, setItem() {} },
    fetch(url, init) {
      const body = JSON.parse(init.body)
      calls.push({ url, body })
      return Promise.resolve({ json: () => Promise.resolve(respond(body)) })
    },
    // 剪贴板替身：默认复制成功；用例可用 clipboard: 'fail' 模拟浏览器不让写
    navigator: { clipboard: { writeText: (text) => (options.clipboard === 'fail' ? Promise.reject(new Error('denied')) : (clipboard.push(text), Promise.resolve())) } },
    window: {
      location: { href: 'http://127.0.0.1:65016/' },
      addEventListener(type, listener) { windowListeners[type] = listener },
      removeEventListener(type, listener) {
        if (windowListeners[type] === listener) delete windowListeners[type]
      },
      __ModuleLoader__: { load(definition) { captured = definition } },
    },
  }
  let captured = null
  vm.runInNewContext(code, sandbox, { filename: 'client.js' })
  assert.ok(captured, 'the bundle must register a module factory')
  assert.equal(captured.id, 'dsh-vibedraw')
  const client = captured.factory((request) => {
    if (request === 'react') return renderer.React
    if (request === 'react-dom') return { createPortal: (child) => child }
    throw new Error('unexpected require: ' + request)
  })
  const ctx = {
    get(name) {
      // 可选服务（宿主的文件保存等）由用例按需提供
      if (Object.hasOwn(services, name)) return services[name]
      return name === 'layout' ? { selectPanel() {} } : undefined
    },
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') renderer.cleanups.push(cleanup)
    },
    locale: {
      register(ns, table) { locales.push({ ns, ...table }); return () => {} },
      bind() {
        // client 自己插值：带占位符的文案给出模板，这样能断言传进去的参数；其余键原样返回
        const templates = {
          drawingCount: 'COUNT<{count}>',
          publishTitle: 'PUBLISH<{panel}>',
          removeAsk: 'REMOVE<{panel}>',
          toolsNotRegistered: 'TOOLS <{error}>',
          fileMissing: 'MISSING <{path}>',
          pathMissing: 'MISSING <{path}>',
          actionFailed: 'FAILED <{error}>',
          restoreDone: 'RESTORED <{restored}> + <{added}>',
        }
        // 与真实 locale 一致：client 把参数插进模板；没有模板的键原样返回
        return (key, params) => {
          const template = templates[key]
          if (!template) return params ? key + ':' + Object.values(params).join(',') : key
          return template.replace(/\{(\w+)\}/g, (whole, name) => (params && params[name] !== undefined ? String(params[name]) : whole))
        }
      },
    },
    slots: {
      inject(name, callback) { callback() },
      register(options, component) {
        registrations.push({ options, component })
        return () => {}
      },
    },
  }
  client.apply(ctx)
  const registration = (name) => {
    const row = registrations.find((item) => item.options.name === name)
    assert.ok(row, `must register ${name}`)
    return row
  }
  t.after(() => { for (const cleanup of renderer.cleanups.splice(0)) cleanup() })
  return { renderer, styles, calls, registrations, locales, registration, sandbox, client, timers, clipboard }
}

// ── 用例 ──────────────────────────────────────────────────────────────────

/** 组件必须经由渲染器调用（而不是直接当函数调），hook 才知道当前组件是谁。 */
function mount(renderer, Component, props = {}) {
  return renderer.frame(renderer.React.createElement(Component, props))
}

/**
 * 读视图：先渲染一帧触发 effect（取数），等在途的 Promise 落定，再渲染一帧——
 * effect 里触发的 setState 要到下一帧才看得到。
 */
function viewer(renderer, Component) {
  return async () => {
    renderer.frame(renderer.React.createElement(Component))
    await flush()
    return renderer.frame(renderer.React.createElement(Component))
  }
}
const set = (node, value) => node.props.onChange({ target: { value } })
const field = (row, tag, label) => flatten(row).find((node) => node.type === tag && node.props['aria-label'] === label)
const buttonByText = (tree, label) => byClass(tree, 'dsd-btn').find((node) => text(node) === label)
const iconButton = (tree, label) => flatten(tree).find((node) => node.type === 'button' && node.props['aria-label'] === label)
const actionsOf = (harness, name) => harness.calls.filter((call) => call.body.action === name).map((call) => call.body)

test('client bundle：模块注册、槽位注册、样式注入、文案对齐', (t) => {
  const harness = setup(t)
  assert.equal(harness.client.name, 'dsh-vibedraw')
  assert.deepEqual([...harness.client.inject].sort(), ['layout', 'locale', 'slots'])
  assert.equal(harness.styles.length, 1, 'the bundle injects its stylesheet once')
  assert.equal(harness.styles[0].textContent.includes('.dsd-page'), true)
  assert.equal(harness.styles[0].textContent.includes('--dsw-alias-bg-base'), true, '样式用宿主的主题 token')
  assert.equal(harness.styles[0].textContent.includes('dsc-'), false, '不与 dsh-vibeboard 的样式类名撞车')
  assert.doesNotMatch(code, /require\(["']@deepseek-ai\//, '插件不得 require 宿主的 Client 包')

  const main = harness.registration('main')
  assert.equal(main.options.key, 'vibedraw')
  assert.equal(main.options.locale, 'dsh-vibedraw')
  // 左侧栏入口：id 与主面板的 key 同名，点图标就切到这个面板
  const sidebar = harness.registration('sidebar.panellist')
  assert.equal(sidebar.options.id, 'vibedraw')
  assert.equal(typeof sidebar.options.order, 'number')
  assert.equal(sidebar.options.label(), 'sidebarLabel')
  assert.equal(harness.registrations.length, 2, '只注册主面板与侧栏入口')

  const [dictionary] = harness.locales
  // 左侧栏入口与面板页头都叫「流程中心」（插件市场里的名字是「智能流程图」，那是 locale/*.json）
  assert.equal(dictionary.zh.sidebarLabel, '流程中心')
  assert.equal(dictionary.zh.panelTitle, '流程中心')
  assert.deepEqual(Object.keys(dictionary.en).sort(), Object.keys(dictionary.zh).sort(), '中英文案键一一对应')
  for (const key of Object.keys(dictionary.zh)) {
    assert.equal(typeof dictionary.zh[key], 'string')
    assert.equal(typeof dictionary.en[key], 'string')
  }
  // 代码里用到的每个文案键都要有定义
  const used = new Set([...code.matchAll(/\bt\("([A-Za-z]+)"/g)].map((match) => match[1]))
  const missing = [...used].filter((key) => !(key in dictionary.zh))
  assert.deepEqual(missing, [], '用到的文案键都要有定义')
  assert.equal(used.has('sidebarLabel'), true)
})

test('看图页：标题旁的铅笔进入内联改名，回车保存，Esc 取消', async (t) => {
  let drawing = { ...DRAWING, id: 'd9', name: '订单履约流程' }
  const harness = setup(t, {
    respond: (body) => {
      if (body.action === 'overview') return { ...OVERVIEW, drawings: [drawing] }
      if (body.action === 'drawing-open') return { ...OPENED, drawing }
      if (body.action === 'drawing-save') { drawing = { ...drawing, name: body.name }; return { ok: true } }
      return { ok: true }
    },
  })
  const { renderer } = harness
  const view = viewer(renderer, Page(harness))
  let tree = await view()
  byClass(tree, 'dsd-card')[0].props.onClick()
  tree = await view()
  assert.equal(text(byClass(tree, 'dsd-viewname')[0]), '订单履约流程')

  // Esc：收起，不发请求
  iconButton(tree, 'rename').props.onClick()
  tree = await view()
  const input = () => flatten(tree).find((node) => node.type === 'input')
  assert.equal(input().props.value, '订单履约流程', '输入框里是当前名称')
  input().props.onKeyDown({ key: 'Escape', preventDefault() {} })
  tree = await view()
  assert.equal(input(), undefined, 'Esc 收起')
  assert.equal(actionsOf(harness, 'drawing-save').length, 0, '没有保存')

  // 改名后回车：保存并刷新列表；失焦不会重复提交
  iconButton(tree, 'rename').props.onClick()
  tree = await view()
  set(input(), '  履约 主流程 ')
  tree = await view()
  input().props.onKeyDown({ key: 'Enter', preventDefault() {} })
  tree = await view()
  assert.deepEqual(actionsOf(harness, 'drawing-save').map((body) => [body.id, body.name]), [['d9', '履约 主流程']])
  input() && input().props.onBlur()
  assert.equal(actionsOf(harness, 'drawing-save').length, 1, '失焦不重复保存')
  tree = await view()
  assert.equal(input(), undefined, '保存完收起')
  assert.equal(text(byClass(tree, 'dsd-viewname')[0]), '履约 主流程', '标题跟着更新')

  // 没改：直接收起
  iconButton(tree, 'rename').props.onClick()
  tree = await view()
  input().props.onBlur()
  tree = await view()
  assert.equal(input(), undefined)
  assert.equal(actionsOf(harness, 'drawing-save').length, 1, '名称没变不保存')
})

function Page(harness) {
  return harness.registration('main').component
}

test('入口页：加载 → 空态（有「补齐示例图」）→ 点卡片进看图页（SVG 当图片显示）→ 返回', async (t) => {
  let overview = { ...OVERVIEW, drawings: [] }
  const restored = { ...DRAWING, id: 'sample-1', name: '订单售后时序：退货退款流程', kind: '时序图' }
  const harness = setup(t, {
    respond: (body) => {
      if (body.action === 'overview') return structuredClone(overview)
      if (body.action === 'samples-restore') {
        overview = { ...OVERVIEW, drawings: [restored] }
        return { ok: true, added: 1, restored: 0 }
      }
      if (body.action === 'drawing-open') return { ...OPENED, drawing: restored }
      return { ok: true }
    },
  })
  const Page = harness.registration('main').component
  const { renderer } = harness
  const view = viewer(renderer, Page)

  let tree = mount(renderer, Page)
  assert.equal(byClass(tree, 'dsd-spinner').length, 1, '加载中')
  tree = await view()
  assert.ok(text(tree).includes('emptyTitle'), '没有图时是空态')
  assert.ok(text(tree).includes('emptyBody'), '空态说明怎么在对话里画图')
  assert.equal(text(byClass(tree, 'dsd-title')[0]), 'panelTitle', '页头是面板标题')
  assert.equal(buttonByText(tree, 'publishButton').props.className.includes('dsd-btn-sm'), true, '页头有手动收录入口')
  assert.equal(actionsOf(harness, 'drawing-open').length, 0, '没有图就不去读文件')

  // 补齐示例图：找回一张，提示结果，列表随之出现
  buttonByText(tree, 'restoreSamples').props.onClick()
  tree = await view()
  assert.deepEqual(actionsOf(harness, 'samples-restore'), [{ action: 'samples-restore' }])
  assert.equal(byClass(tree, 'dsd-card').length, 1, '找回的图出现在列表里')
  assert.equal(text(byClass(tree, 'dsd-cardname')[0]), '订单售后时序：退货退款流程')
  const notice = byClass(tree, 'dsd-banner-ok')[0]
  assert.ok(notice, '给一条成功提示')
  assert.ok(text(notice).includes('RESTORED <0> + <1>'), '提示里说明补了多少')
  // 工具条上也一直有「补齐示例图」
  assert.equal(buttonByText(tree, 'restoreSamples') !== undefined, true)

  // 点卡片进看图页；再返回
  byClass(tree, 'dsd-card')[0].props.onClick()
  tree = await view()
  assert.deepEqual(actionsOf(harness, 'drawing-open').map((body) => body.id), ['sample-1'])
  const image = byClass(tree, 'dsd-paper-img')[0]
  assert.ok(image, '看图页用 <img> 显示 SVG')
  assert.match(image.props.src, /^blob:/, 'SVG 文本转成 blob 地址，图片里的脚本不会执行')
  const paper = byClass(tree, 'dsd-paper')[0]
  assert.deepEqual([paper.props.style.width, paper.props.style.height], [400, 200], '按 SVG 的固有尺寸铺画板')

  iconButton(tree, 'back').props.onClick()
  tree = await view()
  assert.equal(byClass(tree, 'dsd-card').length, 1, '返回后是卡片列表')
})

test('「补齐示例图」的几种结果：都在不用补、失败说明原因；提示可以关掉、几秒后自动消失', async (t) => {
  let reply = { ok: true, added: 0, restored: 0 }
  const harness = setup(t, {
    respond: (body) => {
      if (body.action === 'overview') return { ...OVERVIEW, drawings: [DRAWING] }
      if (body.action === 'samples-restore') return reply
      if (body.action === 'drawing-open') return OPENED
      return { ok: true }
    },
  })
  const Page = harness.registration('main').component
  const { renderer } = harness
  const view = viewer(renderer, Page)
  mount(renderer, Page)
  let tree = await view()
  const noticeOf = () => byClass(tree, 'dsd-banner').find((node) => !String(node.props.className).includes('dsd-banner-warn'))

  // 都在：信息提示（不是成功绿）
  buttonByText(tree, 'restoreSamples').props.onClick()
  tree = await view()
  let notice = noticeOf()
  assert.ok(notice, '给出提示')
  assert.ok(text(notice).includes('restoreNothing'), '「都在不用补」这句没有参数，原样显示')
  assert.equal(String(notice.props.className).includes('dsd-banner-ok'), false, '不是成功绿')

  // 失败：错误提示常驻，直到用户关掉
  reply = { ok: false, error: '预置示例图已被关闭 / sample diagrams are disabled' }
  buttonByText(tree, 'restoreSamples').props.onClick()
  tree = await view()
  notice = noticeOf()
  assert.ok(String(notice.props.className).includes('dsd-banner-error'), '失败是错误提示')
  assert.ok(text(notice).includes('FAILED <预置示例图已被关闭 / sample diagrams are disabled>'), '提示里带着原始原因')
  harness.timers.tick(10000)
  tree = await view()
  assert.ok(noticeOf(), '失败提示不自动消失')
  iconButton(noticeOf(), 'dismiss').props.onClick()
  tree = await view()
  assert.equal(noticeOf(), undefined, '关掉就没了')

  // 成功：4 秒后自动消失
  reply = { ok: true, added: 2, restored: 0 }
  buttonByText(tree, 'restoreSamples').props.onClick()
  tree = await view()
  notice = noticeOf()
  assert.ok(String(notice.props.className).includes('dsd-banner-ok'), '成功提示先出现，是成功绿')
  assert.ok(text(notice).includes('RESTORED <0> + <2>'), '说明找回多少、新收录多少')
  harness.timers.tick(4100)
  tree = await view()
  assert.equal(noticeOf(), undefined, '几秒后自动消失')
})

const PROMPT_TEMPLATES = {
  流程图: '/vibedraw 画【{流程名}】的流程图。\n\n要表达的内容：\n- 步骤\n\n风格参照：左侧栏「流程中心」里的「{sample}」。画好后收录到流程中心。',
  __fallback: '/vibedraw 画一张与「{sample}」同类型的图。\n\n内容：【填写】',
}

test('卡片右下角有「复制提示词」：复制的是填空式的 /vibedraw 提问，参照同类型的模板；点它不会把图打开', async (t) => {
  const preset = { ...DRAWING, id: 'tpl', name: '流程图模板', kind: '流程图' }
  const harness = setup(t, {
    respond: (body) => {
      if (body.action === 'overview') return { ...OVERVIEW, drawings: [DRAWING, preset], promptTemplates: PROMPT_TEMPLATES }
      if (body.action === 'drawing-open') return OPENED
      return { ok: true }
    },
  })
  const Page = harness.registration('main').component
  const { renderer } = harness
  const view = viewer(renderer, Page)
  let stopped = 0
  mount(renderer, Page)
  let tree = await view()

  // 每张卡片（普通图、模板）都有按钮；容器不再是按钮（按钮里不能嵌按钮）
  const cards = byClass(tree, 'dsd-card')
  assert.equal(cards.length, 2)
  assert.equal(cards[0].props.type, undefined, '卡片是容器 div，不是 button')
  assert.equal(cards.every((card) => card.type === 'div'), true)
  assert.equal(byClass(tree, 'dsd-cardcopy').length, 2)
  assert.equal(byClass(tree, 'dsd-card-open').length, 2, '卡片主体仍是「打开」按钮')
  assert.equal(cards[0].props.title, DRAWING.svgPath, '路径仍放在悬停提示里')

  // 普通图「订单履约流程」：模板里的 {sample} 换成同类型那张预置图的名称
  const normalCopy = byClass(cards[0], 'dsd-cardcopy')[0]
  assert.equal(normalCopy.type, 'button')
  assert.equal(normalCopy.props['aria-label'], 'copyPrompt', '无障碍标签说明这是什么')
  // 只有图标，不带文字：含义靠悬停提示与无障碍标签
  assert.equal(text(normalCopy), '', '按钮里没有文字')
  assert.equal(byClass(normalCopy, 'dsd-btn').length, 0, '不是带文字的普通按钮')
  assert.equal(flatten(normalCopy).some((node) => node.type === 'svg'), true, '是一个图标按钮')
  assert.ok(normalCopy.props.title.includes('copyPromptHint'), '悬停说明这份提示词怎么用')
  // 缩略图要读文件（每张卡一次 drawing-open），这是渲染时就有的；下面只关心「点复制」有没有新增
  const openedBefore = actionsOf(harness, 'drawing-open').length
  normalCopy.props.onClick({ stopPropagation() { stopped += 1 } })
  assert.equal(stopped, 1, '点击不冒泡到卡片（否则会把图打开）')
  await flush()
  assert.equal(harness.clipboard.length, 1, '复制了一份提示词')
  assert.match(harness.clipboard[0], /^\/vibedraw 画【\{流程名\}】的流程图。/, '以 /vibedraw 开头，保留让用户填的空')
  assert.ok(harness.clipboard[0].includes('「流程图模板」'), '参照物是同类型的模板，而不是这张图自己')
  assert.equal(harness.clipboard[0].includes('{sample}'), false)
  assert.equal(actionsOf(harness, 'drawing-open').length, openedBefore, '点复制不会去读图（没切到看图页）')
  assert.equal(byClass(tree, 'dsd-view').length, 0, '还停在列表，没有进看图页')

  // 复制成功：图标短暂变成对勾（变绿），悬停提示说「已复制」；按钮仍然没有文字
  tree = await view()
  let copied = byClass(tree, 'dsd-cardcopy')[0]
  assert.ok(String(copied.props.className).includes('is-copied'), '进入「已复制」状态')
  assert.equal(text(copied), '', '复制后也只有图标，没有文字')
  assert.equal(copied.props.title, 'copyPromptCopied', '悬停提示说已复制')
  assert.notEqual(copied.props.title, 'copied', '不复用「复制 SVG 代码」那条提示')
  harness.timers.tick(1900)
  tree = await view()
  copied = byClass(tree, 'dsd-cardcopy')[0]
  assert.equal(String(copied.props.className).includes('is-copied'), false, '一秒多后恢复')

  // 模板自己：参照物就是它自己
  byClass(tree, 'dsd-cardcopy')[1].props.onClick({ stopPropagation() {} })
  await flush()
  assert.equal(harness.clipboard.length, 2)
  assert.ok(harness.clipboard[1].includes('「流程图模板」'))

  // 点卡片主体（不是复制按钮）才是打开：先重新读一次树，再点第一张卡（订单履约流程 d1）
  tree = await view()
  const openedBeforeMain = actionsOf(harness, 'drawing-open').length
  byClass(tree, 'dsd-card-open')[0].props.onClick()
  await flush()
  tree = await view()
  assert.equal(text(byClass(tree, 'dsd-viewname')[0]), '订单履约流程', '进了这张图的看图页')
  assert.equal(actionsOf(harness, 'drawing-open').length, openedBeforeMain, '看图页与缩略图共用同一份 SVG，不用再读一次文件')
})

test('「复制提示词」：没有专属模板的类型用通用的一份；总览没带模板时不出现按钮；复制失败有提示', async (t) => {
  // 1) 类型不在十一种之内（用户手填的）：通用模板
  const custom = { ...DRAWING, id: 'c1', name: '我的图', kind: '自定义类型' }
  let harness = setup(t, {
    respond: (body) => (body.action === 'overview' ? { ...OVERVIEW, drawings: [custom], promptTemplates: PROMPT_TEMPLATES } : { ok: true }),
  })
  let Page = harness.registration('main').component
  mount(harness.renderer, Page)
  let tree = await viewer(harness.renderer, Page)()
  let button = byClass(tree, 'dsd-cardcopy')[0]
  assert.ok(button, '有通用模板就有按钮')
  button.props.onClick({ stopPropagation() {} })
  await flush()
  assert.match(harness.clipboard[0], /^\/vibedraw 画一张与「我的图」同类型的图。/, '没有同类型模板时参照它自己')

  // 2) 旧宿主的总览里没有 promptTemplates：不出按钮，卡片照常
  harness = setup(t, {
    respond: (body) => {
      const { promptTemplates, ...rest } = OVERVIEW
      if (body.action === 'overview') return rest
      return { ok: true }
    },
  })
  Page = harness.registration('main').component
  mount(harness.renderer, Page)
  tree = await viewer(harness.renderer, Page)()
  assert.equal(byClass(tree, 'dsd-cardcopy').length, 0, '没有模板就不出按钮')
  assert.equal(byClass(tree, 'dsd-card').length, 2)

  // 3) 浏览器不让写剪贴板：按钮提示失败原因，不显示「已复制」
  harness = setup(t, {
    clipboard: 'fail',
    respond: (body) => (body.action === 'overview' ? { ...OVERVIEW, promptTemplates: PROMPT_TEMPLATES } : { ok: true }),
  })
  Page = harness.registration('main').component
  mount(harness.renderer, Page)
  tree = await viewer(harness.renderer, Page)()
  byClass(tree, 'dsd-cardcopy')[0].props.onClick({ stopPropagation() {} })
  await flush()
  tree = await viewer(harness.renderer, Page)()
  button = byClass(tree, 'dsd-cardcopy')[0]
  assert.equal(harness.clipboard.length, 0)
  assert.equal(String(button.props.className).includes('is-copied'), false)
  assert.equal(button.props.title, 'copyPromptFailed', '悬停提示复制失败')
})

test('入口页：卡片 ↔ 列表；文件丢失的图在缩略图与列表里都有占位', async (t) => {
  const harness = setup(t, {
    respond: (body) => {
      if (body.action === 'overview') return structuredClone(OVERVIEW)
      if (body.action === 'drawing-open') return body.id === 'd2' ? { ok: true, drawing: LOST, missing: true, svg: null, info: null, hash: '' } : OPENED
      return { ok: true }
    },
  })
  const Page = harness.registration('main').component
  const { renderer } = harness
  const view = viewer(renderer, Page)

  mount(renderer, Page)
  await flush()
  let tree = await view()
  const cards = byClass(tree, 'dsd-card')
  assert.equal(cards.length, 2)
  assert.equal(text(cards[0]), '订单履约流程流程图justNow', '卡片：名称 + 类型标签 + 更新时间')
  assert.match(cards[0].props.title, /订单履约\.svg$/, '路径放在悬停提示里')
  assert.equal(byClass(cards[0], 'dsd-cardart-img').length, 1, '文件在：显示缩略图')
  assert.equal(byClass(cards[1], 'dsd-cardart-img').length, 0, '文件丢了：不出图')
  assert.ok(text(cards[1]).includes('fileMissingShort'), '文件丢了：缩略图位说明')
  assert.ok(text(tree).includes('COUNT<2>'), '工具条显示数量')

  // 切到列表
  byClass(tree, 'dsd-seg-tab').find((node) => text(node) === 'viewList').props.onClick()
  await flush()
  tree = await view()
  const rows = byClass(tree, 'dsd-row')
  assert.equal(rows.length, 2)
  assert.equal(byClass(tree, 'dsd-card').length, 0)
  assert.ok(text(rows[1]).includes('fileMissingShort'), '列表里标出文件丢失')
  assert.ok(text(rows[0]).includes('订单履约.svg'))

  // 点卡片进看图页；文件丢失的那张进去看不到图，只有说明
  rows[1].props.onClick()
  await flush()
  tree = await view()
  assert.ok(text(tree).includes('MISSING </work/diagrams/支付时序.svg>'))
  assert.equal(byClass(tree, 'dsd-paper-img').length, 0)
  iconButton(tree, 'back').props.onClick()
  await flush()
  tree = await view()
  byClass(tree, 'dsd-row')[0].props.onClick()
  await flush()
  tree = await view()
  assert.equal(byClass(tree, 'dsd-paper-img').length, 1)
})

test('绘图设置里的公网链接：开启 → 地址与状态 → 改名后可同步名称 → 两步确认撤销', async (t) => {
  const token = 't'.repeat(24)
  const SHARE = {
    id: 'sh1',
    drawingId: 'd1',
    token,
    name: '订单履约流程',
    kind: '流程图',
    path: `/dsh-vibedraw/share/${token}/`,
    url: 'https://relay.example/12345678/订单履约流程/',
    localUrl: 'http://127.0.0.1:65016/dsh-vibedraw/share/tttt/',
    state: 'online',
    reason: '',
    createdAt: NOW,
    lastAccessAt: NOW,
    hits: 3,
  }
  let shares = []
  const harness = setup(t, {
    respond: (body) => {
      if (body.action === 'overview') return { ...OVERVIEW, shares }
      if (body.action === 'drawing-open') return OPENED
      if (body.action === 'share-create') {
        shares = [{ ...SHARE, name: DRAWING.name }]
        return { ok: true, share: shares[0] }
      }
      if (body.action === 'share-revoke') {
        shares = []
        return { ok: true, id: body.id }
      }
      return { ok: true }
    },
  })
  const Page = harness.registration('main').component
  const { renderer } = harness
  // 读视图：渲染一帧触发 effect，等在途请求落定，再渲染一帧取结果
  const read = async () => {
    renderer.frame(renderer.React.createElement(Page))
    await flush()
    return renderer.frame(renderer.React.createElement(Page))
  }
  const linkField = (tree) => byClass(tree, 'dsd-field').find((node) => text(node).includes('publicLinkHits') || text(node).includes('publicLinkEnable'))

  mount(renderer, Page)
  let tree = await read()
  byClass(tree, 'dsd-card')[0].props.onClick()
  tree = await read()
  iconButton(tree, 'settings').props.onClick()
  tree = await read()
  let field = linkField(tree)
  assert.ok(field, '设置里有「公网链接」区块')
  assert.ok(text(field).includes('publicLinkEnable'), '还没开链接：给「开启公网链接」')
  assert.ok(text(field).includes('publicLinkHint'), '说明对方只能看到这张图')
  assert.equal(text(field).includes(SHARE.url), false)
  assert.equal(actionsOf(harness, 'share-create').length, 0)

  buttonByText(field, 'publicLinkEnable').props.onClick()
  tree = await read()
  assert.deepEqual(actionsOf(harness, 'share-create'), [{ action: 'share-create', id: 'd1' }])
  field = linkField(tree)
  assert.ok(text(field).includes('shareState_online'), '开链接后显示链路状态')
  assert.ok(text(field).includes(SHARE.url), '显示公网地址')
  assert.ok(text(field).includes('publicLinkHits') && text(field).includes('publicLinkLastAccess'), '显示访问情况')
  assert.equal(text(field).includes('publicLinkLocal'), false, '有公网地址时不标「本机链接」')
  assert.equal(buttonByText(field, 'publicLinkSyncName'), undefined, '名字没变：不出「同步名称」')
  assert.equal(actionsOf(harness, 'share-revoke').length, 0)

  // 图改过名（分享页上还是旧名字）：关掉设置再打开，给出显式的「同步名称」
  byClass(tree, 'dsd-iconbtn').find((node) => node.props['aria-label'] === 'close').props.onClick()
  tree = await read()
  assert.equal(byClass(tree, 'dsd-dialog').length, 0, '设置对话框关掉了')
  shares = [{ ...SHARE, name: '旧名字' }]
  // 面板每 20 秒轮询一次总览：拨快定时器，让它拿到新的分享记录
  harness.timers.tick(20000)
  tree = await read()
  iconButton(tree, 'settings').props.onClick()
  tree = await read()
  field = linkField(tree)
  assert.ok(text(field).includes('publicLinkSyncNameHint'), '说明同步会改公网地址')
  buttonByText(field, 'publicLinkSyncName').props.onClick()
  tree = await read()
  assert.equal(actionsOf(harness, 'share-create').length, 2, '同步名称走的是同一个幂等的开链接动作')

  // 撤销：先确认，再撤销
  field = linkField(tree)
  buttonByText(field, 'publicLinkRevoke').props.onClick()
  tree = await read()
  field = linkField(tree)
  assert.ok(text(field).includes('publicLinkRevokeAsk'), '第一步是确认')
  assert.equal(actionsOf(harness, 'share-revoke').length, 0)
  buttonByText(field, 'publicLinkConfirmRevoke').props.onClick()
  tree = await read()
  assert.deepEqual(actionsOf(harness, 'share-revoke'), [{ action: 'share-revoke', id: 'sh1' }])
  field = linkField(tree)
  assert.ok(text(field).includes('publicLinkEnable'), '撤销后回到「开启公网链接」')
})

test('公网链接的几种状态：没装远程控制、只有本机地址、链路没连上', async (t) => {
  const token = 't'.repeat(24)
  const base = { id: 'sh1', drawingId: 'd1', token, name: '订单履约流程', kind: '流程图', path: `/dsh-vibedraw/share/${token}/`, createdAt: NOW, lastAccessAt: null, hits: 0 }
  const cases = [
    { share: { ...base, state: 'none', url: '', localUrl: 'http://127.0.0.1:65016/dsh-vibedraw/share/tttt/', reason: '' }, state: 'shareState_none', local: true },
    { share: { ...base, state: 'offline', url: '', localUrl: 'http://127.0.0.1:65016/dsh-vibedraw/share/tttt/', reason: 'wss disconnected' }, state: 'shareState_offline', local: true },
    { share: { ...base, state: 'error', url: '', localUrl: 'http://127.0.0.1:65016/dsh-vibedraw/share/tttt/', reason: 'rejected by relay' }, state: 'shareState_error', local: true },
    { share: { ...base, state: 'online', url: 'https://relay.example/12345678/订单履约流程/', localUrl: '', reason: '' }, state: 'shareState_online', local: false },
  ]
  for (const item of cases) {
    let shares = []
    const harness = setup(t, {
      respond: (body) => {
        if (body.action === 'overview') return { ...OVERVIEW, shares }
        if (body.action === 'drawing-open') return OPENED
        if (body.action === 'share-create') {
          shares = [item.share]
          return { ok: true, share: item.share }
        }
        return { ok: true }
      },
    })
    const Page = harness.registration('main').component
    const { renderer } = harness
    mount(renderer, Page)
    await flush()
    renderer.frame(renderer.React.createElement(Page))
    let tree = renderer.frame(renderer.React.createElement(Page))
    byClass(tree, 'dsd-card')[0].props.onClick()
    await flush()
    renderer.frame(renderer.React.createElement(Page))
    tree = renderer.frame(renderer.React.createElement(Page))
    iconButton(tree, 'settings').props.onClick()
    await flush()
    tree = renderer.frame(renderer.React.createElement(Page))
    tree = renderer.frame(renderer.React.createElement(Page))
    buttonByText(byClass(tree, 'dsd-dialog')[0], 'publicLinkEnable').props.onClick()
    await flush()
    renderer.frame(renderer.React.createElement(Page))
    tree = renderer.frame(renderer.React.createElement(Page))
    const field = byClass(tree, 'dsd-field').find((node) => text(node).includes('publicLinkHits'))
    assert.ok(field, `${item.state}：显示链接区块`)
    assert.ok(text(field).includes(item.state), `${item.state}：状态文案`)
    assert.equal(text(field).includes('publicLinkLocal'), item.local, `${item.state}：只有本机地址时标「本机链接」`)
    assert.equal(text(field).includes(item.share.url || item.share.localUrl), true, `${item.state}：显示当前能用的地址`)
    // 状态点用的是对应主题色；原因放在悬停提示里
    assert.equal(byClass(field, 'dsd-linkdot')[0].props.style.background, SHARE_STATE_COLORS_FOR_TEST[item.share.state])
    assert.equal(byClass(field, 'dsd-linkstate')[0].props.title, item.share.reason)
    for (const cleanup of renderer.cleanups.splice(0)) cleanup()
  }
})
const SHARE_STATE_COLORS_FOR_TEST = {
  none: 'var(--dsw-alias-label-tertiary)',
  offline: 'var(--dsw-alias-state-warn-primary)',
  error: 'var(--dsw-alias-state-error-primary)',
  online: 'var(--dsw-alias-state-success-primary)',
}

test('看图页：缩放（适应 ↔ 百分比）、设置里改名、两步确认后移除', async (t) => {
  let overview = structuredClone(OVERVIEW)
  const harness = setup(t, {
    respond: (body) => {
      if (body.action === 'overview') return overview
      if (body.action === 'drawing-open') return OPENED
      if (body.action === 'drawing-save') {
        overview = { ...overview, drawings: [{ ...DRAWING, name: body.name, kind: body.kind || null }, LOST] }
        return { ok: true, drawing: DRAWING, created: false }
      }
      if (body.action === 'drawing-remove') {
        overview = { ...overview, drawings: [LOST] }
        return { ok: true, drawing: DRAWING }
      }
      return { ok: true }
    },
  })
  const Page = harness.registration('main').component
  const { renderer } = harness
  const view = viewer(renderer, Page)

  mount(renderer, Page)
  await flush()
  view()
  let tree = await view()
  byClass(tree, 'dsd-card')[0].props.onClick()
  await flush()
  tree = await view()
  assert.ok(text(tree).includes('流程图  ·  订单履约.svg  ·  400 × 200'), '标题下是类型、文件名、尺寸')
  assert.equal(text(byClass(tree, 'dsd-zoom-label')[0]), 'zoomFit', '默认适应窗口')

  iconButton(tree, 'zoomIn').props.onClick()
  await flush()
  tree = await view()
  assert.equal(text(byClass(tree, 'dsd-zoom-label')[0]), '125%', '放大后显示百分比')
  assert.deepEqual([byClass(tree, 'dsd-paper')[0].props.style.width, byClass(tree, 'dsd-paper')[0].props.style.height], [500, 250])
  iconButton(tree, 'zoomOut').props.onClick()
  await flush()
  tree = await view()
  assert.equal(text(byClass(tree, 'dsd-zoom-label')[0]), '100%')
  iconButton(tree, 'zoomIn').props.onClick()
  await flush()
  tree = await view()
  byClass(tree, 'dsd-zoom-label')[0].props.onClick()
  await flush()
  tree = await view()
  assert.equal(text(byClass(tree, 'dsd-zoom-label')[0]), 'zoomFit', '点百分比回到适应窗口')

  // 设置：改名、清除类型
  iconButton(tree, 'settings').props.onClick()
  await flush()
  tree = await view()
  let dialog = byClass(tree, 'dsd-dialog')[0]
  assert.ok(dialog)
  assert.equal(field(dialog, 'input', 'nameLabel').props.value, '订单履约流程')
  set(field(dialog, 'input', 'nameLabel'), '履约流程')
  field(dialog, 'select', 'kindLabel').props.onChange({ target: { value: '' } })
  await flush()
  tree = await view()
  dialog = byClass(tree, 'dsd-dialog')[0]
  buttonByText(dialog, 'save').props.onClick()
  await flush()
  tree = await view()
  assert.deepEqual(actionsOf(harness, 'drawing-save').at(-1), { action: 'drawing-save', id: 'd1', name: '履约流程', kind: '' })
  assert.equal(byClass(tree, 'dsd-dialog').length, 0, '保存后对话框关闭')
  assert.equal(text(byClass(tree, 'dsd-viewname')[0]), '履约流程')

  // 移除：先确认，再移除；移除后回到列表
  iconButton(tree, 'settings').props.onClick()
  await flush()
  tree = await view()
  assert.equal(actionsOf(harness, 'drawing-remove').length, 0)
  buttonByText(byClass(tree, 'dsd-dialog')[0], 'remove').props.onClick()
  await flush()
  tree = await view()
  dialog = byClass(tree, 'dsd-dialog')[0]
  assert.ok(text(dialog).includes('REMOVE<panelTitle>'), '第一步是确认，说明不会删文件')
  assert.equal(buttonByText(dialog, 'keep') !== undefined, true)
  buttonByText(dialog, 'remove').props.onClick()
  await flush()
  tree = await view()
  assert.deepEqual(actionsOf(harness, 'drawing-remove'), [{ action: 'drawing-remove', id: 'd1' }])
  assert.equal(byClass(tree, 'dsd-card').length, 1, '移除后回到列表，只剩另一张')
})

test('收录对话框：页头「收录绘图」→ 填路径自动检查 → 提交后直接打开这张图', async (t) => {
  let overview = { ...OVERVIEW, drawings: [DRAWING] }
  const saved = { ...DRAWING, id: 'd3', name: '库存流转', svgPath: CHECK.path, kind: '', file: null }
  const harness = setup(t, {
    respond: (body) => {
      if (body.action === 'overview') return overview
      if (body.action === 'drawing-check') return CHECK
      if (body.action === 'drawing-save') {
        overview = { ...overview, drawings: [DRAWING, saved] }
        return { ok: true, drawing: saved, created: true }
      }
      if (body.action === 'drawing-open') return { ...OPENED, drawing: saved }
      return { ok: true }
    },
  })
  const Page = harness.registration('main').component
  const { renderer } = harness
  const view = viewer(renderer, Page)

  mount(renderer, Page)
  await flush()
  let tree = await view()
  buttonByText(tree, 'publishButton').props.onClick()
  await flush()
  tree = await view()
  let dialog = byClass(tree, 'dsd-dialog')[0]
  assert.ok(dialog, '弹出收录对话框')
  assert.ok(text(dialog).includes('PUBLISH<panelTitle>'))
  assert.equal(actionsOf(harness, 'drawing-check').length, 0, '还没填路径，不做检查')
  assert.ok(text(dialog).includes('pathHint'), '空表单说明要填什么')

  set(field(dialog, 'input', 'pathLabel'), ' /work/diagrams/库存.svg ')
  await flush()
  tree = await view()
  assert.equal(actionsOf(harness, 'drawing-check').length, 0, '250ms 防抖：输入刚停时不发请求')
  harness.timers.tick(250)
  await flush()
  tree = await view()
  assert.deepEqual(actionsOf(harness, 'drawing-check'), [{ action: 'drawing-check', path: '/work/diagrams/库存.svg' }], '去掉首尾空格后检查')
  dialog = byClass(tree, 'dsd-dialog')[0]
  assert.equal(field(dialog, 'input', 'nameLabel').props.value, '库存流转', '名称默认取 SVG 的 <title>')
  field(dialog, 'select', 'kindLabel').props.onChange({ target: { value: '数据流图' } })
  await flush()
  tree = await view()
  dialog = byClass(tree, 'dsd-dialog')[0]
  buttonByText(dialog, 'publishButton').props.onClick()
  await flush()
  tree = await view()
  assert.deepEqual(actionsOf(harness, 'drawing-save'), [{ action: 'drawing-save', path: '/work/diagrams/库存.svg', name: '库存流转', kind: '数据流图' }])
  assert.equal(byClass(tree, 'dsd-dialog').length, 0, '收录后对话框关闭')
  assert.equal(text(byClass(tree, 'dsd-viewname')[0]), '库存流转', '收录后直接打开这张图')
})

test('收录对话框：文件不存在 / 不是 SVG 时说明原因，不能提交', async (t) => {
  let check = { ok: true, path: '/work/none.svg', exists: false, isSvg: false, info: null, drawings: [] }
  const harness = setup(t, {
    respond: (body) => {
      if (body.action === 'overview') return { ...OVERVIEW, drawings: [DRAWING] }
      if (body.action === 'drawing-check') return check
      return { ok: true }
    },
  })
  const Page = harness.registration('main').component
  const { renderer } = harness
  const view = viewer(renderer, Page)

  mount(renderer, Page)
  await flush()
  buttonByText(await view(), 'publishButton').props.onClick()
  await flush()
  set(field(byClass(await view(), 'dsd-dialog')[0], 'input', 'pathLabel'), '/work/none.svg')
  // 先渲染一帧让 effect 把防抖定时器排上，再拨快定时器
  await view()
  harness.timers.tick(250)
  await flush()
  let tree = await view()
  let dialog = byClass(tree, 'dsd-dialog')[0]
  assert.ok(text(dialog).includes('MISSING </work/none.svg>'))
  assert.equal(buttonByText(dialog, 'publishButton'), undefined, '文件不存在时没有提交按钮')

  check = { ...check, path: '/work/fake.svg', exists: true, isSvg: false }
  set(field(dialog, 'input', 'pathLabel'), '/work/fake.svg')
  await view()
  harness.timers.tick(250)
  await flush()
  tree = await view()
  dialog = byClass(tree, 'dsd-dialog')[0]
  assert.ok(text(dialog).includes('notSvg'))
  assert.equal(buttonByText(dialog, 'publishButton'), undefined)
  assert.equal(actionsOf(harness, 'drawing-save').length, 0)
})

test('助手工具没注册成功时，面板顶部说明原因（技能靠这些工具自动收录）', async (t) => {
  const tools = (state, extra = {}) => ({ state, names: [], errors: [], reason: '', ...extra })
  const renderWith = async (overviewTools, drawings) => {
    const harness = setup(t, { respond: (body) => (body.action === 'overview' ? { ...OVERVIEW, drawings, tools: overviewTools } : { ok: true }) })
    const Page = harness.registration('main').component
    mount(harness.renderer, Page)
    await flush()
    const tree = await viewer(harness.renderer, Page)()
    return byClass(tree, 'dsd-banner').map(text)
  }
  // 有图、没图两种版式都要出提示
  const failed = await renderWith(tools('failed', { errors: [{ name: 'vibedraw_publish', error: 'unsupported JSON schema' }] }), OVERVIEW.drawings)
  assert.equal(failed.includes('TOOLS <vibedraw_publish：unsupported JSON schema>'), true, '列出是哪个工具、什么原因')
  const unavailable = await renderWith(tools('unavailable', { reason: '@deepseek-ai/dsh-tools not reachable' }), [])
  assert.equal(unavailable.includes('TOOLS <@deepseek-ai/dsh-tools not reachable>'), true, '空态里也要提示')
  const fine = await renderWith(tools('registered'), OVERVIEW.drawings)
  assert.equal(fine.some((label) => label.startsWith('TOOLS')), false, '工具正常时不打扰')
})
