/**
 * 受限挂载冒烟：publicMount 契约全链路（无 DSH，真实 http + ws）。
 *
 *   A. 中转面（RelayCore）：gui:false 的宿主不挂 `/<code>/`；`/s/<token>/…` 只转发
 *      白名单方法、拒绝穿越与百分号编码、过滤响应头（set-cookie 永不到访客）、不注入
 *      GUI 脚本；请求体上限、在途上限、宿主离线、宿主失败、令牌撞车、mounts 帧全量对账。
 *   B. 宿主侧（ScopeBridge + LinkPeer）：回放不带任何 cookie/凭据、越界帧被拒、
 *      GUI 关闭时非受限帧直接回失败；scopedTarget 单测。
 *   C. 挂载注册表（MountRegistry）：幂等、校验、状态机、持久化合并、服务对象。
 *   D. 端到端：真实 index.js ⇄ RelayLink ⇄ 真 WS ⇄ RelayCore ⇄ 访客请求；含
 *      服务 mount 自动起链路、GUI 开关与挂载解耦、落库与重启恢复、旧中转面 unsupported。
 *
 * Run: node test/scope-smoke.mjs
 */
import http from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { WebSocketServer } from 'ws'
import { RelayCore } from '../lib/relay-core.js'
import { createPipePair } from '../lib/pipe.js'
import { HOST_UPGRADE_PATH, decodeBin, encodeBin, generateCode, generateMountToken, isValidMountToken } from '../lib/protocol.js'
import { LinkPeer, ScopeBridge, scopedTarget } from '../lib/scope-bridge.js'
import { MountRegistry, createPublicMountService } from '../lib/public-mount.js'
import plugin from '../lib/index.js'

const logs = []
const log = (kind, text) => logs.push(`[${kind}] ${text}`)
const fail = (message) => {
  console.error('FAIL:', message)
  console.error(logs.join('\n'))
  process.exit(1)
}
let passed = 0
function check(name, condition, detail = '') {
  if (!condition) fail(`${name}${detail ? ` — ${detail}` : ''}`)
  passed += 1
  console.log(`  ✓ ${name}`)
}

async function waitFor(predicate, timeoutMs = 3000, label = '条件') {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await predicate()
    if (value) return value
    await delay(10)
  }
  return fail(`等待超时：${label}`)
}

/* ── 桩 webServer：exact → 最长前缀，背后是真实 http 服务 ───────────────── */
function makeWebServer() {
  const routes = new Map()
  const upgrades = new Map()
  const origin = { value: '' }
  const server = http.createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0]
    const handler = routes.get(`exact:${path}`) ?? longestPrefix(routes, path)
    if (!handler) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('no route'); return }
    Promise.resolve().then(() => handler(req, res)).catch((error) => {
      try { res.writeHead(500); res.end(String(error?.message ?? error)) } catch { /* 已断开 */ }
    })
  })
  server.on('upgrade', (req, socket, head) => {
    const handler = upgrades.get((req.url ?? '').split('?')[0])
    if (!handler) { socket.destroy(); return }
    void handler(req, socket, head)
  })
  return {
    routes,
    upgrades,
    server,
    origin,
    register(route) {
      const key = `${route.kind}:${route.path}`
      if (routes.has(key)) throw new Error(`duplicate route: ${key}`)
      routes.set(key, route.handler)
      return () => routes.delete(key)
    },
    registerUpgrade(route) {
      if (upgrades.has(route.path)) throw new Error(`duplicate upgrade: ${route.path}`)
      upgrades.set(route.path, route.handler)
      return () => upgrades.delete(route.path)
    },
    getOrigin: () => origin.value,
  }
}

function longestPrefix(routes, path) {
  let best = ''
  for (const key of routes.keys()) {
    if (!key.startsWith('prefix:')) continue
    const prefix = key.slice(7)
    if ((path === prefix || path.startsWith(`${prefix}/`)) && prefix.length > best.length) best = prefix
  }
  return best === '' ? undefined : routes.get(`prefix:${best}`)
}

async function listen(server) {
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return server.address().port
}

function request(port, { method = 'GET', path = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    // agent:false：每请求新建连接，避免被服务端 destroy 的 keep-alive 连接被复用
    const req = http.request({ host: '127.0.0.1', port, method, path, headers, agent: false }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }))
    })
    req.on('error', reject)
    if (body) req.write(body)
    req.end()
  })
}

const TOKEN = generateMountToken()
const PREFIX = '/dsh-vibeboard/share/AbCdEfGhIjKlMnOpQrStUvWx'

/* ══ A. 中转面 ══════════════════════════════════════════════════════════ */
console.log('A. 中转面：受限挂载路由')
{
  const relayWeb = makeWebServer()
  const relayPort = await listen(relayWeb.server)
  const core = new RelayCore({ webServer: relayWeb, log })
  const [hostSide, coreSide] = createPipePair()
  const inbox = [] // 中转面发给宿主的帧（hello/mounts 确认、hreq）
  hostSide.onMessage((data) => { inbox.push(typeof data === 'string' ? JSON.parse(data) : { binary: decodeBin(data) }) })
  core.acceptHostSocket(coreSide)

  const code = generateCode()
  const hello = { t: 'hello', v: 1, hostId: 'scope-host', code, token: '', name: 'scope', dsh: 'node test' }
  const requests = () => inbox.filter((frame) => frame.t === 'hreq')
  const reply = (id, { status = 200, headers = {}, body = '<html><head></head><body>PAGE</body></html>', setCookie = 'leak=1; Path=/' } = {}) => {
    const h = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...headers }
    if (setCookie) h['set-cookie'] = setCookie
    hostSide.send({ t: 'hres', id, s: status, h })
    if (body) hostSide.sendRaw(encodeBin({ t: 'hchunk', id }, Buffer.from(body)))
    hostSide.send({ t: 'hend', id })
  }

  const SLUG = '示例看板'
  const enc = encodeURIComponent
  hostSide.send({ ...hello, gui: false, mounts: [{ token: TOKEN, prefix: PREFIX, slug: SLUG }] })
  const ack = await waitFor(() => inbox.find((frame) => frame.t === 'hello'), 3000, 'hello 确认')
  check('A1 gui:false：/s/<token> 与 /<code>（仅别名入口）在，不挂 mux 升级', ack.ok === true && relayWeb.routes.has(`prefix:/s/${TOKEN}`) && relayWeb.routes.has(`prefix:/${code}`) && !relayWeb.upgrades.has(`/${code}/api/remote.mux`))
  check('A1 确认帧带 features=mounts 与逐条挂载结果', Array.isArray(ack.features) && ack.features.includes('mounts') && ack.mounts?.[0]?.token === TOKEN && ack.mounts[0].ok === true)

  // A1d 中转侧换发 token（hello.renewToken）：另起 hostId，不动 scope-host 的连接。
  {
    const register = async (hostId, code2, token, renewToken = false) => {
      const [hostSide2, coreSide2] = createPipePair()
      const got = []
      hostSide2.onMessage((data) => { got.push(JSON.parse(String(data))) })
      core.acceptHostSocket(coreSide2)
      hostSide2.send({ ...hello, hostId, code: code2, token, ...(renewToken ? { renewToken: true } : {}) })
      const ack2 = await waitFor(() => got.find((frame) => frame.t === 'hello'), 3000, `hello 确认 ${hostId}`)
      return ack2
    }
    const codeA = generateCode()
    const codeB = generateCode()
    const first = await register('renew-host', codeA, '')
    check('A1d 首次注册（空 token）换发 token，码 A 路由在', first.ok === true && typeof first.token === 'string' && first.token.length > 0 && relayWeb.routes.has(`prefix:/${codeA}`), JSON.stringify(first))
    const rotated = await register('renew-host', codeB, first.token, true)
    check('A1d 带旧 token + renewToken：换发新 token，码改绑到 B、A 的路由撤掉', rotated.ok === true && typeof rotated.token === 'string' && rotated.token !== first.token && relayWeb.routes.has(`prefix:/${codeB}`) && !relayWeb.routes.has(`prefix:/${codeA}`), JSON.stringify(rotated))
    const stale = await register('renew-host', generateCode(), first.token)
    check('A1d 换发后再拿旧 token 注册：按 token 不符拒绝，新码不生效', stale.ok === false && /different token/.test(stale.error ?? ''), JSON.stringify(stale))
    const codeC = generateCode()
    const plain1 = await register('renew-host-b', codeC, '')
    const plain2 = await register('renew-host-b', codeC, plain1.token)
    check('A1d 不带 renewToken 的重连：token 原样保留', plain1.ok === true && plain2.ok === true && plain2.token === plain1.token, JSON.stringify(plain2))
  }

  // 别名入口 /<code>/<看板名>/…：与 /s/<token>/… 是同一个受限通道。
  const aliasPending = request(relayPort, { path: `/${code}/${enc(SLUG)}/page?x=1` }).catch((error) => ({ error }))
  const aliasFrame = await waitFor(() => requests().at(-1), 3000, '别名 hreq')
  check('A1b 别名 /<code>/<看板名>/… 走受限代理', aliasFrame.s === TOKEN && aliasFrame.p === `${PREFIX}/page?x=1`, JSON.stringify(aliasFrame))
  reply(aliasFrame.id)
  const aliasRes = await aliasPending
  check('A1b 别名拿到页面', aliasRes.status === 200 && aliasRes.text.includes('PAGE'))
  // 发一个请求并等它自己的 hreq（按序号等新帧——`at(-1)` 会拿到上一个请求的旧帧）。
  const hit = async (path, options) => {
    const before = requests().length
    const pending = request(relayPort, { path, ...options }).catch((error) => ({ error }))
    const frame = await waitFor(() => requests()[before], 3000, `hreq ${path}`)
    return { frame, done: pending }
  }
  // 带斜杠的别名根路径就是挂载前缀本身 + '/'（看板外壳页所在）；不带斜杠的由 A1c 的 302 兜住。
  const root = await hit(`/${code}/${enc(SLUG)}/`)
  check('A1b 别名根路径 = 挂载前缀 + /', root.frame.s === TOKEN && root.frame.p === `${PREFIX}/`, root.frame.p)
  reply(root.frame.id)
  await root.done

  for (const [path, location] of [[`/${code}/${enc(SLUG)}`, `/${code}/${enc(SLUG)}/`], [`/s/${TOKEN}`, `/s/${TOKEN}/`]]) {
    const res = await request(relayPort, { path })
    check(`A1c ${path} 不带斜杠 → 302 到带斜杠`, res.status === 302 && res.headers.location === location, `${res.status} ${res.headers.location}`)
  }

  const missHtml = await request(relayPort, { path: `/${code}/`, headers: { accept: 'text/html' } })
  check('A1d GUI 没开：/<code>/ 是 404 说明页，不列出看板名', missHtml.status === 404 && missHtml.text.includes('只有分享出来的看板页面') && !missHtml.text.includes(SLUG))
  const missJson = await request(relayPort, { path: `/${code}/api/anything`, headers: { accept: 'application/json' } })
  check('A1d GUI 没开：其它路径 404 JSON', missJson.status === 404 && missJson.text.includes('not found'))
  const beforeAliasReject = requests().length
  for (const path of [`/${code}/${enc(SLUG)}/a%2e%2e/b`, `/${code}/${enc(SLUG)}//etc/passwd`, `/${code}/${enc(SLUG)}/..%5cwin`]) {
    const res = await request(relayPort, { path })
    check(`A1e 别名余段 ${path} → 404`, res.status === 404, String(res.status))
  }
  check('A1e 被拒的别名请求都没到宿主', requests().length === beforeAliasReject)
  const aliasPut = await request(relayPort, { method: 'PUT', path: `/${code}/${enc(SLUG)}/page`, body: 'x' })
  check('A1f 别名 PUT → 405', aliasPut.status === 405 && aliasPut.headers.allow === 'GET, HEAD, POST')

  const { frame: pageFrame, done: pageDone } = await hit(`/s/${TOKEN}/page?x=1`, { headers: { cookie: 'dsh-auth-x=owner; r123-secret=1', authorization: 'Bearer owner', accept: 'text/html' } })
  check('A2 转发：带挂载 token、本机路径=前缀+余段、id 以 s 开头', pageFrame.s === TOKEN && pageFrame.m === 'GET' && pageFrame.p === `${PREFIX}/page?x=1` && pageFrame.id.startsWith('s'))
  check('A2 访客 cookie/authorization 不透传，只带 accept 与访客 IP', pageFrame.h.cookie === undefined && pageFrame.h.authorization === undefined && pageFrame.h.accept === 'text/html' && typeof pageFrame.h['x-forwarded-for'] === 'string')
  reply(pageFrame.id)
  const page = await pageDone
  check('A2 访客拿到页面正文', page.status === 200 && page.text.includes('PAGE'))
  check('A2 响应头：set-cookie 丢弃、只透白名单、补安全头', page.headers['set-cookie'] === undefined && page.headers['cache-control'] === 'no-store' && page.headers['x-content-type-options'] === 'nosniff' && page.headers['referrer-policy'] === 'no-referrer' && page.headers['x-frame-options'] === 'DENY')
  check('A2 不注入 GUI 脚本', !page.text.includes('__DSH_REMOTE_VISITOR__') && !page.text.includes('conceal'))

  const postBody = '{"params":{"city":"上海"}}'
  const postPending = request(relayPort, { method: 'POST', path: `/s/${TOKEN}/data`, headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(postBody)) }, body: postBody }).catch((error) => ({ error }))
  const postFrame = await waitFor(() => requests().find((frame) => frame.m === 'POST'), 3000, 'POST hreq')
  const postChunk = await waitFor(() => inbox.find((frame) => frame.binary?.meta?.t === 'hchunk' && frame.binary.meta.id === postFrame.id), 3000, 'POST hchunk')
  check('A3 POST 体透传', postChunk.binary.payload.toString() === postBody && postFrame.h['content-type'] === 'application/json' && postFrame.h['content-length'] === String(Buffer.byteLength(postBody)))
  reply(postFrame.id, { headers: { 'content-type': 'application/json', 'x-frame-options': 'SAMEORIGIN' }, body: '{"ok":true}', setCookie: null })
  const post = await postPending
  check('A3 POST 响应回访客', post.status === 200 && post.text === '{"ok":true}')
  check('A3 宿主自己的 X-Frame-Options 原样透传', post.headers['x-frame-options'] === 'SAMEORIGIN', post.headers['x-frame-options'])

  const put = await request(relayPort, { method: 'PUT', path: `/s/${TOKEN}/page`, body: 'x' })
  check('A4 PUT → 405 + Allow', put.status === 405 && put.headers.allow === 'GET, HEAD, POST')
  const before = requests().length
  for (const path of [`/s/${TOKEN}/a%2e%2e/b`, `/s/${TOKEN}//etc/passwd`, `/s/${TOKEN}/..%5cwin`, `/s/${TOKEN}/a/../../b`, `/s/${TOKEN}x/page`, '/s/nope/page']) {
    const res = await request(relayPort, { path })
    check(`A5 ${path} → 404`, res.status === 404)
  }
  check('A5 被拒请求都没到宿主', requests().length === before)

  const big = 'x'.repeat(300 * 1024)
  const bigOutcome = await request(relayPort, { method: 'POST', path: `/s/${TOKEN}/data`, headers: { 'content-length': String(big.length) }, body: big }).then((res) => res.status, (error) => `reset:${error.code}`)
  check('A6 请求体 >256 KiB → 413', bigOutcome === 413 || String(bigOutcome).startsWith('reset'), String(bigOutcome))

  const failPending = request(relayPort, { path: `/s/${TOKEN}/fail` }).catch((error) => ({ error }))
  const failFrame = await waitFor(() => requests().find((frame) => frame.p === `${PREFIX}/fail`), 3000, 'fail hreq')
  hostSide.send({ t: 'hfail', id: failFrame.id, error: 'boom /secret/path' })
  const failRes = await failPending
  check('A7 宿主失败 → 502 通用 JSON（不回显内部错误）', failRes.status === 502 && failRes.text.includes('host bridge failed') && !failRes.text.includes('/secret/path'))

  const slowBefore = requests().length
  const slow = Array.from({ length: 17 }, (_, i) => request(relayPort, { path: `/s/${TOKEN}/slow?i=${i}` }).then((res) => res.status, () => 'error'))
  await waitFor(() => requests().length >= slowBefore + 16, 3000, '16 个在途请求')
  await delay(200)
  for (const frame of requests().filter((item) => item.p.startsWith(`${PREFIX}/slow`)).slice(0, 16)) reply(frame.id, { body: 'ok' })
  const slowStatuses = await Promise.all(slow)
  check('A8 每挂载在途上限 16：第 17 个 429', slowStatuses.filter((status) => status === 200).length === 16 && slowStatuses.includes(429), JSON.stringify(slowStatuses))

  // 别名未命中（拼错的看板名、乱试的路径）按访客 IP 限速：链接里带着远程码，不能让人拿它去枚举。
  let missStatus = 0
  for (let i = 0; i < 70 && missStatus !== 429; i += 1) missStatus = (await request(relayPort, { path: `/${code}/nope?i=${i}` })).status
  check('A8b 同 IP 别名未命中超过 60 次/分钟 → 429', missStatus === 429, String(missStatus))
  const stillOk = await hit(`/${code}/${enc(SLUG)}/still-ok`)
  check('A8b 限速只针对未命中：别名命中照常到宿主', stillOk.frame.p === `${PREFIX}/still-ok`)
  reply(stillOk.frame.id)
  await stillOk.done

  hostSide.close()
  await delay(50)
  const offPage = await request(relayPort, { path: `/s/${TOKEN}/page`, headers: { accept: 'text/html' } })
  check('A9 宿主离线：页面请求 503 离线提示页', offPage.status === 503 && offPage.text.includes('不在线'))
  const offJson = await request(relayPort, { method: 'POST', path: `/s/${TOKEN}/data`, headers: { 'content-type': 'application/json' }, body: '{}' })
  check('A9 宿主离线：接口 503 JSON', offJson.status === 503 && offJson.text.includes('offline'))

  // 第二台宿主：token 撞车被拒；mounts 帧全量对账；hello.gui=true 才挂 GUI。
  const [h2, c2] = createPipePair()
  const inbox2 = []
  h2.onMessage((data) => { inbox2.push(typeof data === 'string' ? JSON.parse(data) : { binary: decodeBin(data) }) })
  core.acceptHostSocket(c2)
  const code2 = generateCode()
  h2.send({ ...hello, hostId: 'scope-host-2', code: code2, gui: false, mounts: [{ token: TOKEN, prefix: PREFIX }] })
  const ack2 = await waitFor(() => inbox2.find((frame) => frame.t === 'hello'), 3000, '宿主 2 确认')
  check('A10 挂载 token 撞车被拒', ack2.ok === true && ack2.mounts?.[0]?.ok === false && /already in use/.test(ack2.mounts[0].error))
  const TOKEN2 = generateMountToken()
  h2.send({ t: 'mounts', list: [{ token: TOKEN2, prefix: '/other/public' }] })
  const ack3 = await waitFor(() => inbox2.find((frame) => frame.t === 'mounts' && frame.ok === true), 3000, 'mounts 对账确认')
  check('A11 mounts 帧全量对账', ack3.mounts.length === 1 && ack3.mounts[0].token === TOKEN2 && ack3.mounts[0].ok === true && relayWeb.routes.has(`prefix:/s/${TOKEN2}`))
  h2.send({ ...hello, hostId: 'scope-host-2', code: code2, token: ack2.token, gui: true, mounts: [{ token: TOKEN2, prefix: '/other/public' }] })
  await waitFor(() => relayWeb.routes.has(`prefix:/${code2}`), 3000, 'GUI 路由')
  h2.send({ t: 'mounts', list: [] })
  await waitFor(() => !relayWeb.routes.has(`prefix:/s/${TOKEN2}`), 3000, '撤挂')
  check('A12 hello.gui=true 挂 /<code>/；空清单撤掉挂载路由', relayWeb.routes.has(`prefix:/${code2}`) && !relayWeb.routes.has(`prefix:/s/${TOKEN2}`))

  // 看板名规则：GUI 开着时保留名（会被 GUI 自己的路径占用）拒绝；同一宿主内重名拒绝；改名原地生效。
  // 等这一次的回执：按已收到的 mounts 回执数量等新帧（`find` 会拿到 A11 的旧回执）。
  const acks2 = () => inbox2.filter((frame) => frame.t === 'mounts')
  const sendMounts = async (list, label) => {
    const before = acks2().length
    h2.send({ t: 'mounts', list })
    return waitFor(() => acks2()[before], 3000, label)
  }
  const reserved = await sendMounts([{ token: TOKEN2, prefix: '/other/public', slug: 'api' }], '保留名确认')
  check('A12b GUI 开着时保留名被拒', reserved.mounts?.[0]?.ok === false && reserved.mounts[0].error === 'mount name is reserved' && !relayWeb.routes.has(`prefix:/s/${TOKEN2}`), JSON.stringify(reserved.mounts))
  const TOKEN3 = generateMountToken()
  const dup = await sendMounts([{ token: TOKEN2, prefix: '/other/public', slug: '报表' }, { token: TOKEN3, prefix: '/x/public', slug: '报表' }], '重名确认')
  check('A12c 同宿主重名：第一条收下、第二条拒绝', dup.mounts?.[0]?.ok === true && dup.mounts?.[1]?.ok === false && dup.mounts[1].error === 'mount name already in use' && !relayWeb.routes.has(`prefix:/s/${TOKEN3}`), JSON.stringify(dup.mounts))
  const req2 = () => inbox2.filter((frame) => frame.t === 'hreq')
  // 宿主 2 不回页面：等到帧就让宿主回 hfail 结束请求，返回这一帧。
  const hit2 = async (path) => {
    const before = req2().length
    const pending = request(relayPort, { path }).catch((error) => ({ error }))
    const frame = await waitFor(() => req2()[before], 3000, `hreq ${path}`)
    h2.send({ t: 'hfail', id: frame.id, error: 'stop' })
    await pending
    return frame
  }
  const alias2Frame = await hit2(`/${code2}/${enc('报表')}/p`)
  check('A12c 别名指向 token 对应的挂载', alias2Frame.s === TOKEN2 && alias2Frame.p === '/other/public/p', JSON.stringify(alias2Frame))
  const renamed = await sendMounts([{ token: TOKEN2, prefix: '/other/public', slug: '月报' }], '改名确认')
  check('A12d 改名确认 ok', renamed.mounts?.[0]?.ok === true && renamed.mounts[0].token === TOKEN2)
  const oldNameFrame = await hit2(`/${code2}/${enc('报表')}/p`)
  check('A12d 旧看板名不再指向挂载（GUI 开着时落到 GUI 代理）', oldNameFrame.s === undefined && oldNameFrame.p === `/${enc('报表')}/p`, JSON.stringify(oldNameFrame))
  const newNameFrame = await hit2(`/${code2}/${enc('月报')}/p`)
  check('A12d 新看板名指向同一挂载', newNameFrame.s === TOKEN2 && newNameFrame.p === '/other/public/p', JSON.stringify(newNameFrame))

  h2.send({ ...hello, hostId: 'scope-host-2', code: code2, token: ack2.token, gui: false, mounts: [] })
  await waitFor(() => !relayWeb.routes.has(`prefix:/${code2}`), 3000, '最后一个挂载撤掉后 /<code>/ 路由销毁')
  check('A12e GUI 关 + 没有挂载 → /<code>/ 路由销毁', !relayWeb.routes.has(`prefix:/${code2}`) && !relayWeb.routes.has(`prefix:/s/${TOKEN2}`))
  core.detachAll()
  relayWeb.server.close()
  h2.close()
}

/* ══ B. 宿主侧 ══════════════════════════════════════════════════════════ */
console.log('B. 宿主侧：受限桥接与链路对端')
{
  const seen = []
  const originApp = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') })
      const data = req.url.endsWith('/data')
      if (req.url.startsWith('/dsh-x/share/')) {
        res.writeHead(200, { 'content-type': data ? 'application/json' : 'text/html; charset=utf-8', 'set-cookie': 'sid=owner-only; Path=/', 'cache-control': 'no-store' })
        res.end(data ? '{"ok":true}' : '<html><body>BOARD</body></html>')
        return
      }
      res.writeHead(200)
      res.end('SECRET')
    })
  })
  const originPort = await listen(originApp)
  const bridge = new ScopeBridge({ services: { webServer: () => ({ getOrigin: () => `http://127.0.0.1:${originPort}` }) }, log })
  bridge.setMounts([{ token: TOKEN, prefix: '/dsh-x/share' }])
  const guiCalls = []
  const peer = new LinkPeer({ gui: { attach: () => guiCalls.push('attach'), detach: () => guiCalls.push('detach') }, scoped: bridge, log })
  const [peerSide, relaySide] = createPipePair()
  const toHost = []
  relaySide.onMessage((data) => { toHost.push(typeof data === 'string' ? JSON.parse(data) : { binary: decodeBin(data) }) })
  peer.attach(peerSide)
  const framesOf = (type) => toHost.filter((frame) => frame.t === type)

  relaySide.send({ t: 'hreq', id: 's1', m: 'GET', p: '/dsh-x/share/AbC/', s: TOKEN, h: { cookie: 'dsh-auth=owner', accept: 'text/html', 'x-forwarded-for': '203.0.113.9', authorization: 'Bearer x', referer: 'http://evil' } })
  relaySide.send({ t: 'hend', id: 's1' })
  const hres1 = await waitFor(() => framesOf('hres').find((frame) => frame.id === 's1'), 3000, 's1 hres')
  check('B1 回放不带 cookie/authorization/referer，只带 accept 与访客 IP', seen[0]?.headers.cookie === undefined && seen[0].headers.authorization === undefined && seen[0].headers.referer === undefined && seen[0].headers.accept === 'text/html' && seen[0].headers['x-forwarded-for'] === '203.0.113.9')
  check('B1 响应回中转：状态、set-cookie 丢弃', hres1.s === 200 && hres1.h['set-cookie'] === undefined && hres1.h['content-type'] === 'text/html; charset=utf-8')
  await waitFor(() => framesOf('hend').find((frame) => frame.id === 's1'), 3000, 's1 hend')
  check('B1 二进制分块 + 结束帧', toHost.some((frame) => frame.binary?.meta?.id === 's1' && frame.binary.payload.toString().includes('BOARD')))

  relaySide.send({ t: 'hreq', id: 's2', m: 'POST', p: '/dsh-x/share/AbC/data?x=1', s: TOKEN, h: { 'content-type': 'application/json' } })
  relaySide.sendRaw(encodeBin({ t: 'hchunk', id: 's2' }, Buffer.from('{"params":{"city":"上海"}}')))
  relaySide.send({ t: 'hend', id: 's2' })
  await waitFor(() => framesOf('hend').find((frame) => frame.id === 's2'), 3000, 's2 hend')
  const post = seen.find((item) => item.method === 'POST')
  check('B2 POST 体与 content-type/length 透传', post?.url === '/dsh-x/share/AbC/data?x=1' && post.body === '{"params":{"city":"上海"}}' && post.headers['content-type'] === 'application/json' && post.headers['content-length'] === String(Buffer.byteLength(post.body)))

  for (const [frame, error] of [
    [{ t: 'hreq', id: 's3', m: 'GET', p: '/dsh-x/share/AbC/', s: 'not-registered-token', h: {} }, 'unknown mount'],
    [{ t: 'hreq', id: 's4', m: 'GET', p: '/dsh-x/private', s: TOKEN, h: {} }, 'out of mount'],
    [{ t: 'hreq', id: 's5', m: 'GET', p: '/dsh-x/share/../private', s: TOKEN, h: {} }, 'out of mount'],
    [{ t: 'hreq', id: 's6', m: 'DELETE', p: '/dsh-x/share/AbC/', s: TOKEN, h: {} }, 'method not allowed'],
  ]) {
    const mark = toHost.length
    relaySide.send(frame)
    const failFrame = await waitFor(() => toHost.slice(mark).find((item) => item.t === 'hfail'), 3000, `${frame.id} hfail`)
    check(`B3 ${frame.m} ${frame.p} → hfail ${error}`, failFrame.id === frame.id && failFrame.error === error)
  }
  check('B3 越界请求没有到达本机', seen.filter((item) => item.url.startsWith('/dsh-x/private')).length === 0)

  relaySide.send({ t: 'hreq', id: 's7', m: 'POST', p: '/dsh-x/share/AbC/data', s: TOKEN, h: {} })
  relaySide.sendRaw(encodeBin({ t: 'hchunk', id: 's7' }, Buffer.alloc(300 * 1024)))
  const big = await waitFor(() => toHost.find((frame) => frame.t === 'hfail' && frame.id === 's7'), 3000, 's7 hfail')
  check('B4 体 >256 KiB → hfail too large', /too large/.test(big.error))

  const bridge2 = new ScopeBridge({ services: {}, log })
  bridge2.setMounts([{ token: TOKEN, prefix: '/dsh-x/share' }])
  const [peerSide2, relaySide2] = createPipePair()
  const toHost2 = []
  relaySide2.onMessage((data) => { if (typeof data === 'string') toHost2.push(JSON.parse(data)) })
  const peer2 = new LinkPeer({ gui: undefined, scoped: bridge2, log })
  peer2.attach(peerSide2)
  relaySide2.send({ t: 'hreq', id: 'h9', m: 'GET', p: '/', h: { cookie: 'owner' } })
  const guiOff = await waitFor(() => toHost2.find((frame) => frame.t === 'hfail' && frame.id === 'h9'), 3000, 'GUI 关闭 hfail')
  check('B5 GUI 关闭：非受限 hreq → hfail', guiOff.error === 'gui sharing is off')
  relaySide2.send({ t: 'wopen', id: 'w1', p: '/api/remote.mux', h: {} })
  await waitFor(() => toHost2.find((frame) => frame.t === 'wfail' && frame.id === 'w1'), 3000, 'GUI 关闭 wfail')
  check('B5 GUI 关闭：wopen → wfail（挂载通道永不拼 WebSocket）', true)

  check('B6 scopedTarget：前缀内/等于前缀放行，穿越、编码、越界拒绝', scopedTarget('/dsh-x/share/a/b?x=1', '/dsh-x/share')?.pathname === '/dsh-x/share/a/b'
    && scopedTarget('/dsh-x/share', '/dsh-x/share')?.pathname === '/dsh-x/share'
    && scopedTarget('/dsh-x/share/%2e%2e/x', '/dsh-x/share') === null
    && scopedTarget('/dsh-x/share-other', '/dsh-x/share') === null
    && scopedTarget('/dsh-x/share//x', '/dsh-x/share') === null
    && scopedTarget('/dsh-x/share/a\\b', '/dsh-x/share') === null)
  bridge.close()
  bridge2.close()
  originApp.close()
}

/* ══ C. 注册表 ══════════════════════════════════════════════════════════ */
console.log('C. 挂载注册表')
{
  const reg = new MountRegistry({ log })
  const transport = { id: 'relay', kind: 'relay', connected: () => true, supportsMounts: () => true, syncMounts: () => {}, urlOf: (token) => `https://relay.example/s/${token}/`, aliasOf: (slug) => `https://relay.example/12345678/${slug}/` }
  reg.attachTransport(transport)
  const m1 = reg.mount({ key: 'dsh-vibeboard:share:1', prefix: '/dsh-vibeboard/share/abc', label: '销售看板' })
  check('C1 新挂载：24 字符 token、等确认时 offline 且无 url', isValidMountToken(m1.token) && m1.token.length === 24 && m1.state === 'offline' && m1.url === '' && m1.label === '销售看板')
  reg.noteAck('relay', [{ token: m1.token, ok: true }])
  const online = reg.status('dsh-vibeboard:share:1')
  check('C1 中转确认后 online + 公网 url（看板名地址，另给 token 地址）', online.state === 'online' && online.url === `https://relay.example/12345678/${online.slug}/` && online.slug === '销售看板' && online.tokenUrl === `https://relay.example/s/${m1.token}/` && online.reason === '')
  const m2 = reg.mount({ key: 'dsh-vibeboard:share:1', prefix: '/dsh-vibeboard/share/xyz', label: '改名' })
  check('C2 同 key 幂等：token 不变、prefix/label 更新', m2.token === m1.token && m2.prefix === '/dsh-vibeboard/share/xyz' && m2.label === '改名')
  // 看板名：缺省取 label 并跟 label 走；重名自动加序号；显式给了就固定住；没名字的只有 token 地址。
  const sa = reg.mount({ key: 'slug:a', prefix: '/p/a', label: '  季度 报表（华东） ' })
  const sb = reg.mount({ key: 'slug:b', prefix: '/p/b', label: '季度 报表（华东）' })
  const sc = reg.mount({ key: 'slug:c', prefix: '/p/c', label: '随意', slug: '固定 名' })
  check('C2 看板名取自 label：空白折成 -、去首尾；重名自动加 -2；显式看板名清洗后使用', sa.slug === '季度-报表（华东）' && sb.slug === '季度-报表（华东）-2' && sc.slug === '固定-名', `${sa.slug} | ${sb.slug} | ${sc.slug}`)
  check('C2 等确认时没有 url', reg.status('slug:a').url === '')
  reg.noteAck('relay', [{ token: sa.token, ok: true }])
  const saView = reg.status('slug:a')
  check('C2 online 时 url 是 /<远程码>/<看板名>/，tokenUrl 是 /s/<token>/', saView.url === `https://relay.example/12345678/${sa.slug}/` && saView.tokenUrl === `https://relay.example/s/${sa.token}/`)
  const renamed = reg.mount({ key: 'slug:a', prefix: '/p/a', label: '年度报表' })
  const pinned = reg.mount({ key: 'slug:c', prefix: '/p/c', label: '另一个备注' })
  check('C2 看板改名链接跟着改；显式看板名不随 label 变', renamed.slug === '年度报表' && pinned.slug === '固定-名')
  const unnamed = reg.mount({ key: 'slug:d', prefix: '/p/d', label: '   ' })
  reg.noteAck('relay', [{ token: unnamed.token, ok: true }])
  check('C2 没有名字的挂载只有 token 地址', unnamed.slug === '' && reg.status('slug:d').url === `https://relay.example/s/${unnamed.token}/`)
  for (const key of ['slug:a', 'slug:b', 'slug:c', 'slug:d']) reg.unmount(key)
  const throws = (input) => { try { reg.mount(input); return false } catch { return true } }
  check('C2 非法 key / 非本机前缀 / 保留前缀 一律抛错', throws({ key: 'bad key!', prefix: '/x' }) && throws({ key: 'k', prefix: 'api' }) && throws({ key: 'k', prefix: '/api' }) && throws({ key: 'k', prefix: '/dsh-remote-relay/api' }) && throws({ key: 'k', prefix: '/' }))
  let pushed = null
  transport.syncMounts = (list) => { pushed = list }
  reg.mount({ key: 'plugin-b:report', prefix: '/dsh-b/public', label: '' })
  check('C3 表变化即向链路全量下发', pushed?.length === 2 && pushed[1].prefix === '/dsh-b/public')
  pushed = null
  reg.mount({ key: 'plugin-b:report', prefix: '/dsh-b/public', label: '' })
  check('C3 内容没变的重复 mount 不下发（消费方轮询补挂不打扰链路）', pushed === null)
  reg.noteAck('relay', [{ token: m1.token, ok: false, error: 'mount token already in use' }])
  check('C3 被中转拒绝 → error + 原因', reg.status('dsh-vibeboard:share:1').state === 'error' && /already in use/.test(reg.status('dsh-vibeboard:share:1').reason))
  transport.supportsMounts = () => false
  reg.transportChanged('relay')
  check('C3 旧中转面 → unsupported', reg.status('plugin-b:report').state === 'unsupported')
  reg.attachTransport({ id: 'direct', kind: 'direct', connected: () => true, supportsMounts: () => true, syncMounts: () => {}, urlOf: (token) => `http://127.0.0.1:63000/s/${token}/`, aliasOf: (slug) => `http://127.0.0.1:63000/12345678/${slug}/` })
  const viaDirect = reg.status('plugin-b:report')
  check('C4 中转不认挂载时退到直连地址', viaDirect.state === 'online' && viaDirect.url === `http://127.0.0.1:63000/s/${viaDirect.token}/` && viaDirect.localUrl === viaDirect.url)
  reg.detachTransport('direct')
  transport.connected = () => false
  reg.transportChanged('relay')
  check('C4 链路断开 → offline', reg.status('plugin-b:report').state === 'offline')
  reg.detachTransport('relay')
  check('C4 没有链路 → disabled', reg.status('plugin-b:report').state === 'disabled' && reg.status('plugin-b:report').url === '')
  const b = reg.status('plugin-b:report')
  reg.load([{ key: 'plugin-b:report', prefix: '/stale', token: generateMountToken(), label: 'x', createdAt: '2026-01-01T00:00:00.000Z' }, { key: 'plugin-c:x', prefix: '/dsh-c/pub', token: generateMountToken() }, { key: 'junk', prefix: '/api', token: 'nope' }, null])
  check('C5 load 合并：内存优先、新项并入、坏条目丢弃', reg.status('plugin-b:report').prefix === '/dsh-b/public' && reg.status('plugin-b:report').token === b.token && isValidMountToken(reg.status('plugin-c:x').token) && reg.status('junk') === undefined && reg.list().length === 3)
  reg.load([
    { key: 'slug:old', prefix: '/p/old', token: generateMountToken(), label: '旧备注', slug: '旧看板名', slugPinned: true },
    { key: 'slug:legacy', prefix: '/p/legacy', token: generateMountToken(), label: '老记录' },
  ])
  const keptName = reg.mount({ key: 'slug:old', prefix: '/p/old2', label: '新备注' })
  check('C5 持久化的看板名原样并回：固定的保持固定，旧记录按 label 补', reg.status('slug:old').slug === '旧看板名' && reg.status('slug:legacy').slug === '老记录' && keptName.slug === '旧看板名' && reg.persisted().find((item) => item.key === 'slug:old')?.slugPinned === true)
  reg.unmount('slug:old')
  reg.unmount('slug:legacy')
  let events = 0
  const off = reg.onChange(() => { events += 1 })
  reg.unmount('plugin-b:report')
  reg.unmount('plugin-b:report')
  check('C5 unmount 幂等 + onChange', reg.status('plugin-b:report') === undefined && events === 1)
  off()
  reg.unmount('plugin-c:x')
  check('C5 退订后不再回调', events === 1)
  const service = createPublicMountService(reg)
  check('C6 服务对象接口齐全', typeof service.mount === 'function' && typeof service.unmount === 'function' && typeof service.status === 'function' && typeof service.list === 'function' && typeof service.onChange === 'function' && Object.isFrozen(service))
}

/* ══ D. 端到端 ══════════════════════════════════════════════════════════ */
console.log('D. 端到端：index.js ⇄ RelayLink ⇄ 真 WS ⇄ RelayCore ⇄ 访客')
{
  const VT = 'AbCdEfGhIjKlMnOpQrStUvWx'
  const SHARE_PREFIX = `/dsh-vibeboard/share/${VT}`
  const makeStore = () => {
    const records = new Map()
    return {
      records,
      async readRecord(key) { return records.get(key) },
      async modifyRecord(key, mutator) { const next = await mutator(records.get(key)); records.set(key, next); return next },
    }
  }
  const makeCtx = ({ services }) => {
    const effects = []
    const ctx = {
      get(key) { return services[key] },
      provide(key, value) {
        services[key] = value
        if (!(key in ctx)) Object.defineProperty(ctx, key, { get: () => services[key], configurable: true })
      },
      inject(deps, cb) {
        if ((deps ?? []).some((dep) => services[dep] === undefined)) return
        cb(ctx)
      },
      effect(setup) {
        let dispose
        try { dispose = setup() } catch { return }
        if (typeof dispose === 'function') effects.push(dispose)
      },
    }
    for (const key of Object.keys(services)) Object.defineProperty(ctx, key, { get: () => services[key], configurable: true })
    return { ctx, dispose: () => { for (const dispose of effects.splice(0).reverse()) { try { dispose() } catch { /* 尽力而为 */ } } } }
  }
  const startRelayFace = async () => {
    // 生产同形：RelayCore + /dsh-remote/host 升级路由
    const web = makeWebServer()
    const port = await listen(web.server)
    const core = new RelayCore({ webServer: web, log })
    web.registerUpgrade({ path: HOST_UPGRADE_PATH, handler: (req, socket, head) => core.acceptHostUpgrade(req, socket, head) })
    return { web, core, base: `http://127.0.0.1:${port}`, close: () => { core.detachAll(); web.server.close() } }
  }
  const runHost = async ({ credentials, relayUrl }) => {
    const web = makeWebServer()
    const port = await listen(web.server)
    web.origin.value = `http://127.0.0.1:${port}`
    const services = { credentials, webServer: web, connection: { authenticatedUrl: (base) => `${base}?token=t0k` } }
    const { ctx, dispose } = makeCtx({ services })
    plugin.apply(ctx, { relayUrl, hostId: 'e2e-host', code: '52345678' }) // code 必须是字符串：数字会被当成没配置而随机生成
    const seen = []
    // 「别的插件」的公开页（仿 dsh-vibeboard 分享路由）：记录本机收到了什么
    web.register({
      kind: 'prefix',
      path: '/dsh-vibeboard/share',
      handler: (req, res) => {
        const chunks = []
        req.on('data', (chunk) => chunks.push(chunk))
        req.on('end', () => {
          const path = (req.url ?? '').split('?')[0]
          seen.push({ path, cookie: req.headers.cookie, xff: req.headers['x-forwarded-for'] })
          const data = path === `${SHARE_PREFIX}/data`
          if (path === SHARE_PREFIX || path === `${SHARE_PREFIX}/` || data) {
            res.writeHead(200, { 'content-type': data ? 'application/json' : 'text/html; charset=utf-8', 'set-cookie': 'sid=owner; Path=/' })
            res.end(data ? JSON.stringify({ ok: true, echo: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'), cookie: req.headers.cookie ?? null }) : '<html><body>BOARD</body></html>')
            return
          }
          res.writeHead(404)
          res.end('not a shared page')
        })
      },
    })
    // 另一个「插件」的公开前缀（手动挂载用）：只记录、原样回显路径
    web.register({
      kind: 'prefix',
      path: '/dsh-x/public',
      handler: (req, res) => {
        seen.push({ path: (req.url ?? '').split('?')[0], cookie: req.headers.cookie, xff: req.headers['x-forwarded-for'] })
        res.writeHead(200, { 'content-type': 'text/plain' })
        res.end(`MANUAL ${req.url}`)
      },
    })
    // 宿主首页：带 launch token 的请求换会话 cookie（GuiBridge 铸 cookie 走这里）
    web.register({
      kind: 'exact',
      path: '/',
      handler: (req, res) => {
        if ((req.url ?? '').startsWith('/?token=')) { res.writeHead(303, { 'set-cookie': 'dshsession_v1=sig.abc.def; Path=/', location: './' }); res.end(); return }
        res.writeHead(200, { 'content-type': 'text/html' })
        res.end('<html><head></head><body>HOST INDEX</body></html>')
      },
    })
    const call = async (action, extra = {}) => JSON.parse((await request(port, { method: 'POST', path: '/dsh-remote-relay/api', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, ...extra }) })).text)
    await waitFor(() => web.routes.has('exact:/dsh-remote-relay/api'), 3000, '属主 API')
    return {
      web, seen, call,
      publicMount: () => services.publicMount,
      close: () => { dispose(); web.server.close() },
    }
  }
  const statusOf = async (host) => (await host.call('status')).status
  const waitOnline = (host, key) => waitFor(async () => {
    const status = await statusOf(host)
    return status.relay.connected === true && status.mountsSupported === true && status.mounts.find((item) => item.key === key)?.state === 'online' ? status : null
  }, 8000, `${key} 上线`)

  const store = makeStore()
  const face = await startRelayFace()
  const host = await runHost({ credentials: store, relayUrl: face.base })

  const mount = host.publicMount().mount({ key: 'dsh-vibeboard:share:1', prefix: SHARE_PREFIX, label: '销售看板' })
  check('D1 服务 mount 立即返回（链路还没连上：offline、无 url）', isValidMountToken(mount.token) && mount.state === 'offline' && mount.url === '')
  const status1 = await waitOnline(host, 'dsh-vibeboard:share:1')
  const mountUrl = `${face.base}/s/${mount.token}/`
  const aliasBase = `${face.base}/${status1.code}/`
  const aliasUrl = `${aliasBase}${encodeURIComponent('销售看板')}/`
  check('D1 有挂载即自动起链路，url 是 /<远程码>/<看板名>/，tokenUrl 是 /s/<token>/', status1.mounts[0].url === `${aliasBase}销售看板/` && status1.mounts[0].tokenUrl === mountUrl && status1.mounts[0].slug === '销售看板', status1.mounts[0].url)
  check('D1 远程码来自配置（链接 /<远程码>/<看板名>/ 的基础）', status1.code === '52345678')
  check('D1 状态：GUI 关、链路在、中转支持挂载', status1.enabled === false && status1.link === true && status1.mountsSupported === true && status1.mounts[0].key === 'dsh-vibeboard:share:1' && status1.mounts[0].state === 'online')

  const page = await fetch(mountUrl)
  const pageText = await page.text()
  check('D2 公网页面可达且无 set-cookie', page.status === 200 && pageText.includes('BOARD') && page.headers.get('set-cookie') === null)
  const data = await fetch(`${mountUrl}data`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ params: { city: '上海' } }) })
  const dataJson = await data.json()
  check('D2 公网取数透传请求体', data.status === 200 && dataJson.ok === true && dataJson.echo.params.city === '上海' && dataJson.cookie === null)
  check('D2 本机处理公开页时没收到任何 cookie，带访客 IP', host.seen.length >= 2 && host.seen.every((item) => item.cookie === undefined) && host.seen.every((item) => typeof item.xff === 'string'))
  const code = status1.code
  const aliasPage = await fetch(`${aliasBase}${encodeURIComponent('销售看板')}`)
  check('D2 别名 /<远程码>/<看板名>/ 可达（不带斜杠 302 到带斜杠），同样无 set-cookie', aliasPage.status === 200 && (await aliasPage.text()).includes('BOARD') && aliasPage.headers.get('set-cookie') === null)
  const aliasData = await fetch(`${aliasUrl}data`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"params":{}}' })
  check('D2 别名下的取数接口同样可用', aliasData.status === 200 && (await aliasData.json()).ok === true)
  const guiOff = await fetch(`${face.base}/${code}/`)
  check('D2 GUI 关闭时 /<code>/ 不通', guiOff.status === 404)
  const outside = await fetch(`${mountUrl}dsh-vibeboard/api`, { method: 'POST', body: '{"action":"overview"}' })
  check('D2 挂载前缀之外的路径永远到不了属主接口', outside.status === 404 && host.seen.at(-1).path === `${SHARE_PREFIX}/dsh-vibeboard/api`)

  await host.call('set-enabled', { value: true })
  const status2 = await waitOnline(host, 'dsh-vibeboard:share:1')
  const guiOn = await fetch(`${face.base}/${code}/`)
  const guiText = await guiOn.text()
  check('D3 GUI 开启后 /<code>/ 全量透传（注入 GUI 脚本）', status2.enabled === true && status2.link === true && guiOn.status === 200 && guiText.includes('HOST INDEX') && guiText.includes('__DSH_REMOTE_VISITOR__'))
  const still = await fetch(mountUrl)
  check('D3 GUI 开着时挂载照常，且不被注入 GUI 脚本', still.status === 200 && !(await still.text()).includes('__DSH_REMOTE_VISITOR__'))
  const aliasOn = await fetch(aliasUrl)
  check('D3 GUI 开着时别名指向挂载而不是 GUI（不被注入 GUI 脚本）', aliasOn.status === 200 && (await aliasOn.text()).includes('BOARD') && !aliasOn.headers.get('content-type')?.includes('__') && host.seen.at(-1).path === `${SHARE_PREFIX}/`)

  await host.call('set-enabled', { value: false })
  const status3 = await waitOnline(host, 'dsh-vibeboard:share:1')
  const guiOff2 = await fetch(`${face.base}/${code}/`)
  const pageAgain = await fetch(mountUrl)
  const aliasAgain = await fetch(aliasUrl)
  check('D4 关 GUI 不断链路：挂载仍在线、/<code>/ 非别名 404', status3.enabled === false && status3.link === true && guiOff2.status === 404 && pageAgain.status === 200 && aliasAgain.status === 200)

  const stored = await waitFor(() => store.records.get('dsh-remote-relay/mounts')?.payload?.mounts?.find((item) => item.key === 'dsh-vibeboard:share:1'), 3000, '挂载表落库')
  check('D5 挂载表持久化到凭据记录 dsh-remote-relay/mounts（含看板名）', stored.token === mount.token && stored.prefix === SHARE_PREFIX && stored.label === '销售看板' && stored.slug === '销售看板')
  await host.close()
  await delay(150)
  const host2 = await runHost({ credentials: store, relayUrl: face.base })
  const again = await waitFor(() => { const s = host2.publicMount().status('dsh-vibeboard:share:1'); return s?.state === 'online' ? s : null }, 8000, '重启后挂载上线')
  const page3 = await fetch(again.url)
  check('D5 重启后自动并回挂载、自动起链路，token 与看板名不变', again.token === mount.token && again.slug === '销售看板' && again.url === `${aliasBase}销售看板/` && page3.status === 200, `${again.url} | slug=${again.slug} token=${again.token === mount.token}`)

  check('D6 unmount 返回 true', host2.publicMount().unmount('dsh-vibeboard:share:1') === true)
  await waitFor(() => !face.web.routes.has(`prefix:/s/${mount.token}`), 3000, '中转撤路由')
  const gone = await fetch(mountUrl)
  const final = await statusOf(host2)
  check('D6 撤销后链接立即失效；没有挂载也没有 GUI 时链路停止', gone.status === 404 && final.link === false && final.mounts.length === 0)

  const created = await host2.call('mount-create', { prefix: '/dsh-x/public', label: '手动挂载' })
  check('D7 属主 API mount-create：默认 key=manual:<prefix>', created.ok === true && created.mount.key === 'manual:/dsh-x/public' && created.mount.label === '手动挂载')
  await waitFor(() => face.web.routes.has(`prefix:/s/${created.mount.token}`), 8000, '手动挂载上线')
  const manual = await fetch(`${face.base}/s/${created.mount.token}/anything`)
  check('D7 手动挂载：访客路径落在该前缀下，不带 cookie', manual.status === 200 && (await manual.text()) === 'MANUAL /dsh-x/public/anything' && host2.seen.at(-1).cookie === undefined)
  const manualOutside = await fetch(`${face.base}/s/${created.mount.token}/%2e%2e/dsh-remote-relay/api`)
  check('D7 手动挂载：编码穿越在进前缀之前就被挡住', manualOutside.status === 404)
  const removed = await host2.call('mount-remove', { key: 'manual:/dsh-x/public' })
  check('D7 mount-remove', removed.ok === true && removed.removed === true)
  await waitFor(() => !face.web.routes.has(`prefix:/s/${created.mount.token}`), 3000, '手动挂载撤掉')

  // 旧中转面：只回 hello、不认挂载 → unsupported，链路照常
  const oldWss = new WebSocketServer({ noServer: true })
  const oldHttp = http.createServer((req, res) => { res.writeHead(404); res.end() })
  oldHttp.on('upgrade', (req, socket, head) => {
    if ((req.url ?? '').split('?')[0] !== HOST_UPGRADE_PATH) { socket.destroy(); return }
    oldWss.handleUpgrade(req, socket, head, (raw) => {
      raw.on('message', (data) => {
        let frame
        try { frame = JSON.parse(String(data)) } catch { return }
        if (frame?.t === 'hello') raw.send(JSON.stringify({ t: 'hello', ok: true, token: 'legacy' }))
      })
      raw.on('error', () => {})
    })
  })
  const oldPort = await listen(oldHttp)
  const host3 = await runHost({ credentials: makeStore(), relayUrl: `http://127.0.0.1:${oldPort}` })
  host3.publicMount().mount({ key: 'dsh-b:public', prefix: '/dsh-b/public' })
  const legacy = await waitFor(() => { const s = host3.publicMount().status('dsh-b:public'); return s.state !== 'offline' ? s : null }, 8000, '旧中转面状态')
  const legacyStatus = await statusOf(host3)
  check('D8 旧中转面：链路连上但挂载 unsupported、无 url', legacy.state === 'unsupported' && legacy.url === '' && legacyStatus.link === true && legacyStatus.mountsSupported === false)

  host2.close()
  host3.close()
  face.close()
  oldWss.close()
  oldHttp.close()
  console.log(`\n全部通过：${passed} 项`)
  process.exit(0)
}
