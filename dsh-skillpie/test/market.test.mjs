/**
 * dsh-skillpie host 半单元测试:不连网、不碰 ~/.agents,上游用假 fetch,技能根用临时目录。
 *
 * 覆盖:http 错误码映射、配对登录(凭据落盘 / 过期 / 服务端拒绝)、列表与筛选、
 * 详情(付费未安装不下发正文)、购买列表缓存、下载地址错误码翻译、安装落盘与原子更新、
 * install-if-unlocked 三种 reason、已安装目录扫描、SKILL.md 读取、卸载(只删技能目录/软链只删链接)、zip 安全(路径穿越等)。
 *
 * Run: node --test test/market.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMarket, installArchive, DEFAULT_BASE_URL, DEFAULT_SKILL_ROOT, SIDECAR_FILE, STAGING_DIR } from '../lib/market.js'
import { createPublisher } from '../lib/publish.js'
import { createAuth, tokenExpiry, IDENTITY_RECORD } from '../lib/auth.js'
import { statusToCode, pickMessage, requestJson, resolveAbsoluteUrl, trimBaseUrl } from '../lib/http.js'
import { fakeCredentials, fakeUpstream, jsonResponse, makeToken, makeZip } from './helpers.mjs'

const SKILL_ROW = {
  id: '1', name: 'Grill', normalizedName: 'grill', categoryId: 'common', category: '通用技能', description: '拷问方案直到共识',
  isFeatured: true, isFree: true, price: 0, downloadCount: 1234, likeCount: 5, updatedAt: '2026-12-01T00:00:00.000Z',
  author: '林春成', ownerDisplayName: '林春成', ownerUserId: 'u1',
}

/* ── http ────────────────────────────────────────────────────────────── */
test('http: 状态码映射、文案提取、网络失败、相对地址', async () => {
  assert.equal(statusToCode(401), 'UNAUTHORIZED')
  assert.equal(statusToCode(402), 'INSUFFICIENT_BALANCE')
  assert.equal(statusToCode(403), 'FORBIDDEN')
  assert.equal(statusToCode(404), 'NOT_FOUND')
  assert.equal(statusToCode(429), 'RATE_LIMITED')
  assert.equal(statusToCode(500), 'UPSTREAM')
  assert.equal(pickMessage({ message: ' 请先登录 ' }, 'x'), '请先登录')
  assert.equal(pickMessage({ error: 'bad' }, 'x'), 'bad')
  assert.equal(pickMessage('plain text', 'x'), 'plain text')
  assert.equal(pickMessage({}, 'x'), 'x')
  assert.equal(trimBaseUrl('https://skillpie.cn/'), 'https://skillpie.cn')
  assert.equal(resolveAbsoluteUrl('https://skillpie.cn', '/api/uploads/skills/a.zip'), 'https://skillpie.cn/api/uploads/skills/a.zip')
  assert.equal(resolveAbsoluteUrl('https://skillpie.cn', 'https://cdn.skillpie.cn/a.zip'), 'https://cdn.skillpie.cn/a.zip')

  const { fetchImpl, calls } = fakeUpstream({
    'GET /ok': jsonResponse(200, '{"a":1}'),
    'GET /denied': jsonResponse(403, { message: '请先购买此技能后再下载' }),
    'POST /echo': (call) => jsonResponse(200, { received: call.body, auth: call.headers.authorization ?? null }),
  })
  assert.deepEqual(await requestJson(fetchImpl, 'https://x/ok'), { a: 1 })
  await assert.rejects(requestJson(fetchImpl, 'https://x/denied'), (error) => error.code === 'FORBIDDEN' && error.message === '请先购买此技能后再下载' && error.status === 403)
  const echoed = await requestJson(fetchImpl, 'https://x/echo', { method: 'POST', token: 'tok', body: { a: 1 } })
  assert.deepEqual(echoed, { received: { a: 1 }, auth: 'Bearer tok' })
  assert.equal(calls.at(-1).headers['content-type'], 'application/json')
  await assert.rejects(requestJson(async () => { throw new Error('ECONNREFUSED') }, 'https://x/ok'), (error) => error.code === 'NETWORK' && /ECONNREFUSED/.test(error.message))
})

/* ── auth ────────────────────────────────────────────────────────────── */
test('auth: 配对登录全流程、凭据落盘、过期与服务端拒绝', async () => {
  const token = makeToken(Date.now() + 180 * 86400_000)
  assert.equal(tokenExpiry(token), Math.floor((Date.now() + 180 * 86400_000) / 1000) * 1000)
  assert.equal(tokenExpiry('garbage'), null)
  assert.equal(tokenExpiry(undefined), null)

  const routes = {
    'POST /openapi/auth/start': jsonResponse(200, { loginCode: 'c1', loginUrl: 'https://skillpie.cn/login?login_code=c1', expiresAt: '2026-12-15T01:00:00.000Z' }),
    'GET /openapi/auth/poll': (call) => {
      const code = call.search.get('login_code')
      if (code === 'c2') return jsonResponse(200, { status: 'authorized', accessToken: token, userId: 'u1' })
      if (code === 'gone') return jsonResponse(200, { status: 'expired' })
      return jsonResponse(200, { status: 'pending' })
    },
    'GET /api/user/me': (call) => (call.headers.authorization === `Bearer ${token}`
      ? jsonResponse(200, { user: { id: 'u1', username: 'jensen', displayName: 'Jensen', email: 'secret@example.com', appKey: 'sk_secret', role: 'USER', skillPoints: 10, memberLevel: 'GOLD' } })
      : jsonResponse(401, { message: 'Authentication required.' })),
  }
  const upstream = fakeUpstream(routes)
  const credentials = fakeCredentials()
  const auth = createAuth({ fetchImpl: upstream.fetchImpl, getCredentials: async () => credentials })

  assert.equal(await auth.token(), null, '未登录没有 token')
  assert.equal(await auth.me(), null, '未登录 me 为 null 且不打接口')
  assert.equal(upstream.calls.length, 0)

  const started = await auth.pairStart()
  assert.deepEqual(started, { code: 'c1', loginUrl: 'https://skillpie.cn/login?login_code=c1', expiresAt: '2026-12-15T01:00:00.000Z' })
  assert.equal(upstream.calls[0].method, 'POST')
  assert.deepEqual(await auth.pairPoll('c1'), { status: 'pending' })
  assert.deepEqual(await auth.pairPoll('gone'), { status: 'expired' })
  assert.equal(credentials.records.has(IDENTITY_RECORD), false, '未授权不落盘')

  const authorized = await auth.pairPoll('c2')
  assert.equal(authorized.status, 'authorized')
  assert.equal(authorized.user.username, 'jensen')
  assert.equal(authorized.user.memberLevel, 'GOLD')
  assert.doesNotMatch(JSON.stringify(authorized), /appKey|secret@|\.sig/, 'token、appKey、邮箱不下发')
  const record = credentials.records.get(IDENTITY_RECORD)
  assert.equal(record.kind, 'grant')
  assert.equal(record.payload.accessToken, token)
  assert.equal(record.payload.userId, 'u1')
  assert.equal(record.payload.expiresAt, tokenExpiry(token))
  assert.ok(record.payload.loggedInAt)
  assert.equal(await auth.token(), token)
  const me = await auth.me()
  assert.equal(me.user.id, 'u1')
  assert.equal(me.expiresAt, tokenExpiry(token))
  assert.ok(upstream.calls.filter((call) => call.path === '/api/user/me').every((call) => call.headers.authorization === `Bearer ${token}`), 'me 一律带 Bearer')

  // 服务端不再承认这个 token(改密/注销):本地登录态清掉
  const revoked = fakeUpstream({ 'GET /api/user/me': jsonResponse(200, { user: null }) })
  const stale = createAuth({ fetchImpl: revoked.fetchImpl, getCredentials: async () => credentials })
  assert.equal(await stale.me(), null)
  assert.equal(credentials.records.has(IDENTITY_RECORD), false)

  // 过期 token 视同未登录
  // 过期时间以落盘为准;没落盘就从 token 里的 exp 解出来
  const stalePayload = { accessToken: makeToken(Date.now() - 1000) }
  const expired = createAuth({ fetchImpl: revoked.fetchImpl, getCredentials: async () => fakeCredentials({ [IDENTITY_RECORD]: { kind: 'grant', payload: { ...stalePayload, expiresAt: tokenExpiry(stalePayload.accessToken) } } }) })
  assert.equal(await expired.token(), null)
  assert.equal(await expired.me(), null)
  const undated = createAuth({ fetchImpl: revoked.fetchImpl, getCredentials: async () => fakeCredentials({ [IDENTITY_RECORD]: { kind: 'grant', payload: stalePayload } }) })
  assert.equal(await undated.token(), null, '没记过期时间也能从 token 解出 exp')
  const callsBefore = revoked.calls.length
  assert.equal(await undated.me(), null)
  assert.equal(revoked.calls.length, callsBefore, '过期不发请求')

  // 重新登录后退出
  credentials.records.set(IDENTITY_RECORD, { kind: 'grant', payload: { accessToken: token } })
  assert.deepEqual(await auth.logout(), { ok: true })
  assert.equal(credentials.records.has(IDENTITY_RECORD), false)

  // loginUrl 被指到别的站点:拒绝(宿主要拿它去打开系统浏览器)
  const hostile = createAuth({ fetchImpl: fakeUpstream({ 'POST /openapi/auth/start': jsonResponse(200, { loginCode: 'c', loginUrl: 'https://evil.example/login?login_code=c' }) }).fetchImpl })
  await assert.rejects(hostile.pairStart(), (error) => error.code === 'UPSTREAM' && /配对登录地址异常/.test(error.message))
  // 凭据服务不可用:保存时明确报错
  const noStore = createAuth({ fetchImpl: upstream.fetchImpl, getCredentials: async () => null })
  await assert.rejects(noStore.pairPoll('c2'), (error) => error.code === 'STORAGE')
})

/* ── list / categories / detail ──────────────────────────────────────── */
test('list: 字段映射、参数透传、免费/付费筛选、翻页', async () => {
  const page = (skills, hasNextPage, nextCursor) => jsonResponse(200, { skills, totalCount: 100, hasNextPage, nextCursor })
  const { fetchImpl, calls } = fakeUpstream({
    'GET /api/skills': (call) => {
      if (call.search.get('cursor') === 'p2') return page([{ ...SKILL_ROW, id: '4', name: 'Dbmate', normalizedName: 'dbmate', isFree: true }, { ...SKILL_ROW, id: '5', name: 'Nacos', normalizedName: 'nacos', isFree: true }], false, null)
      return page([{ ...SKILL_ROW, ownerAvatarUrl: '/uploads/avatars/u1.png' }, { ...SKILL_ROW, id: '2', name: 'Diagram', normalizedName: 'diagram', isFree: false, price: 299, isFeatured: false, ownerAvatarUrl: 'javascript:alert(1)' }, { id: '3', ownerAvatarUrl: 'https://cdn.skillpie.cn/a.png' }], true, 'p2')
    },
  })
  const market = createMarket({ fetchImpl, skillRoot: join(tmpdir(), 'dsh-skillpie-test-none'), baseUrl: 'https://skillpie.cn/' })
  const first = await market.list({ query: ' grill ', categoryId: 'common', sort: 'downloads', limit: 5 })
  const search = calls[0].search
  assert.equal(search.get('query'), 'grill')
  assert.equal(search.get('categoryId'), 'common')
  assert.equal(search.get('sortBy'), 'downloads')
  assert.equal(search.get('limit'), '5')
  assert.equal(calls[0].headers.authorization, undefined, '未登录不带 Bearer')
  assert.equal(first.totalCount, 100)
  assert.equal(first.nextCursor, 'p2')
  assert.equal(first.skills.length, 3)
  const [grill, diagram, sparse] = first.skills
  assert.equal(grill.isFree, true)
  assert.equal(grill.price, 0)
  assert.equal(grill.isFeatured, true)
  assert.equal(grill.categoryId, 'common')
  assert.equal(grill.ownerAvatarUrl, 'https://skillpie.cn/uploads/avatars/u1.png', '站内相对头像补全成绝对地址')
  assert.equal(diagram.price, 299)
  assert.equal(diagram.isFeatured, false)
  assert.equal(diagram.ownerAvatarUrl, null, '非 http(s) 的头像地址丢弃')
  assert.equal(sparse.isFree, true, '缺字段回退为免费')
  assert.equal(sparse.ownerAvatarUrl, 'https://cdn.skillpie.cn/a.png', '已是绝对地址的头像原样透传')
  assert.equal(sparse.downloadCount, 0)
  assert.equal(sparse.name, '')
  const second = await market.list({ cursor: 'p2' })
  assert.equal(calls[1].search.get('cursor'), 'p2')
  assert.equal(calls[1].search.get('sortBy'), 'comprehensive', '未知排序回退综合')
  assert.equal(second.nextCursor, null)
  assert.equal(second.skills.length, 2)

  calls.length = 0
  const paid = await market.list({ filter: 'paid' })
  assert.equal(calls[0].search.get('sortBy'), 'premium', '付费筛选走站点付费专区')
  assert.equal(calls.length, 1)
  calls.length = 0
  const free = await market.list({ filter: 'free', limit: 3 })
  assert.equal(calls.length, 2, '免费筛选凑不满一页会继续翻页')
  assert.ok(free.skills.every((skill) => skill.isFree))
  assert.equal(free.skills.length, 4, '两页里的免费技能:2 + 2')
  assert.equal(free.nextCursor, null)

  const categories = createMarket({ fetchImpl: fakeUpstream({ 'GET /api/categories': jsonResponse(200, { categories: [{ id: 'common', name: 'common', displayName: '通用技能', skillCount: 1200 }, { id: '', name: 'x' }, { id: 'effeciency', name: 'effeciency' }, { id: 'bad', name: 'bad', skillCount: 'many' }] }) }).fetchImpl })
  assert.deepEqual(await categories.categories(), [
    { id: 'common', name: 'common', displayName: '通用技能', skillCount: 1200 },
    { id: 'effeciency', name: 'effeciency', displayName: 'effeciency', skillCount: null },
    { id: 'bad', name: 'bad', displayName: 'bad', skillCount: null },
  ])
})

test('detail: 付费未安装不下发正文,免费或已安装给全文', async () => {
  const paidRow = { ...SKILL_ROW, isFree: false, price: 299, skillMd: '# 付费全文', usageInstructions: '用法', version: { versionNo: 3, description: 'v3', author: 'a', packageSize: 2048, createdAt: '2026-12-01T00:00:00.000Z' } }
  const freeRow = { ...SKILL_ROW, skillMd: '# Grill', usageInstructions: '用法2' }
  const root = await mkdtemp(join(tmpdir(), 'dsh-skillpie-detail-'))
  try {
    const { fetchImpl, calls } = fakeUpstream({
      'GET /api/skills/by-normalized-name/diagram': jsonResponse(200, { skill: paidRow }),
      'GET /api/skills/by-normalized-name/grill': jsonResponse(200, { skill: freeRow }),
      'GET /api/skills/by-normalized-name/ghost': jsonResponse(404, { message: 'not found' }),
      // 生产详情接口没有顶层 description,只在 version.description 里
      'GET /api/skills/by-normalized-name/bare': jsonResponse(200, { skill: { ...freeRow, description: undefined, version: { description: '版本介绍' } } }),
    })
    const market = createMarket({ fetchImpl, skillRoot: root, getToken: async () => 'tok' })
    const paid = await market.detail('diagram')
    assert.equal(paid.skillMd, null)
    assert.equal(paid.usageInstructions, null)
    assert.equal(paid.installed, false)
    assert.equal(paid.price, 299)
    assert.deepEqual(paid.version, { versionNo: '3', description: 'v3', author: 'a', packageSize: 2048, createdAt: '2026-12-01T00:00:00.000Z' })
    assert.equal(calls[0].headers.authorization, 'Bearer tok')
    assert.equal((await market.detail('bare')).description, '版本介绍', '详情缺顶层 description 时回退到 version.description')
    const free = await market.detail('grill')
    assert.equal(free.skillMd, '# Grill')
    assert.equal(free.usageInstructions, '用法2')
    await mkdir(join(root, 'diagram'))
    await writeFile(join(root, 'diagram', 'SKILL.md'), '# 本机已有')
    assert.equal((await market.detail('diagram')).skillMd, '# 付费全文', '装到本机后给全文')
    await assert.rejects(market.detail('ghost'), (error) => error.code === 'NOT_FOUND')
    await assert.rejects(market.detail('../etc'), (error) => error.code === 'BAD_REQUEST')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

/* ── purchases / resolveDownload ─────────────────────────────────────── */
test('purchases: 未登录拒绝、分页合并、60s 缓存', async () => {
  const { fetchImpl, calls } = fakeUpstream({
    'GET /api/user/me/purchases': (call) => (call.search.get('cursor') === 'p2'
      ? jsonResponse(200, { purchases: [{ skillId: '2', skillName: 'Diagram', skillNormalizedName: 'diagram', price: 299, purchasedAt: '2026-12-01T00:00:00.000Z' }], hasNextPage: false })
      : jsonResponse(200, { purchases: [{ skillId: '1', skillName: 'Grill', skillNormalizedName: 'grill', price: 0 }], hasNextPage: true, nextCursor: 'p2' })),
  })
  let clock = 1_000_000
  const market = createMarket({ fetchImpl, skillRoot: tmpdir(), getToken: async () => null, now: () => clock })
  await assert.rejects(market.purchases(), (error) => error.code === 'UNAUTHORIZED')
  assert.equal(calls.length, 0)
  const logged = createMarket({ fetchImpl, skillRoot: tmpdir(), getToken: async () => 'tok', now: () => clock })
  const items = await logged.purchases()
  assert.deepEqual(items.map((item) => item.normalizedName), ['grill', 'diagram'])
  assert.equal(items[1].price, 299)
  assert.equal(calls.length, 2)
  assert.equal(calls[0].search.get('limit'), '50')
  assert.ok(calls.every((call) => call.headers.authorization === 'Bearer tok'))
  await logged.purchases()
  assert.equal(calls.length, 2, '缓存期内不重取')
  clock += 61_000
  await logged.purchases()
  assert.equal(calls.length, 4, '缓存过期后重取')
})

test('resolveDownload: 401/403/配额翻译成稳定错误码,相对地址补全', async () => {
  const { fetchImpl } = fakeUpstream({
    'GET /api/skills/by-normalized-name/free/download-url': jsonResponse(200, { downloadUrl: '/api/uploads/skills/free.zip', downloadLimited: false }),
    'GET /api/skills/by-normalized-name/paid/download-url': jsonResponse(403, { message: '请先购买此技能后再下载' }),
    'GET /api/skills/by-normalized-name/anon/download-url': jsonResponse(401, { message: '请先登录后再下载付费技能' }),
    'GET /api/skills/by-normalized-name/capped/download-url': jsonResponse(200, { downloadLimited: true }),
    'GET /api/skills/by-normalized-name/broken/download-url': jsonResponse(200, {}),
  })
  const market = createMarket({ fetchImpl, skillRoot: tmpdir(), baseUrl: 'https://skillpie.cn' })
  assert.deepEqual(await market.resolveDownload('free'), { downloadUrl: 'https://skillpie.cn/api/uploads/skills/free.zip' })
  await assert.rejects(market.resolveDownload('paid'), (error) => error.code === 'NEED_PURCHASE' && error.message === '请先购买此技能后再下载')
  await assert.rejects(market.resolveDownload('anon'), (error) => error.code === 'UNAUTHORIZED')
  await assert.rejects(market.resolveDownload('capped'), (error) => error.code === 'DOWNLOAD_LIMITED')
  await assert.rejects(market.resolveDownload('broken'), (error) => error.code === 'UPSTREAM')
})

/* ── install / installIfUnlocked / installed / skillFile ────────────── */
function skillZip(prefix, body, extra = []) {
  return makeZip([{ name: `${prefix}/`, data: '' }, { name: `${prefix}/SKILL.md`, data: body }, ...extra.map((entry) => ({ name: `${prefix}/${entry.name}`, data: entry.data }))])
}

test('install: 落盘 + 来源标记 + already-installed + 原子更新 + 已解锁直装', async () => {
  let zip = skillZip('grill', '---\nname: Grill\ndescription: "拷问方案"\n---\n# Grill v1\n', [{ name: 'references/old.md', data: 'old' }])
  const { fetchImpl, calls } = fakeUpstream({
    'GET /api/skills/by-normalized-name/grill/download-url': jsonResponse(200, { downloadUrl: '/api/uploads/skills/grill.zip', downloadLimited: false }),
    'GET /api/uploads/skills/grill.zip': () => jsonResponse(200, zip, { 'content-length': String(zip.byteLength) }),
    'GET /api/skills/by-normalized-name/paid/download-url': jsonResponse(403, { message: '请先购买此技能后再下载' }),
    'GET /api/skills/by-normalized-name/capped/download-url': jsonResponse(200, { downloadLimited: true }),
  })
  const root = await mkdtemp(join(tmpdir(), 'dsh-skillpie-install-'))
  try {
    // 用户自己放的技能 + 不是技能的目录 + 隐藏目录:扫描时要区分
    await mkdir(join(root, 'manual-skill'), { recursive: true })
    await writeFile(join(root, 'manual-skill', 'SKILL.md'), "---\nname: Manual\ndescription: 手动放的\n---\n# Manual\n")
    await mkdir(join(root, 'not-skill'), { recursive: true })
    await writeFile(join(root, 'not-skill', 'README.md'), 'nope')
    await mkdir(join(root, '.hidden'), { recursive: true })
    await writeFile(join(root, '.hidden', 'SKILL.md'), 'hidden')
    // 上次异常退出留下的暂存目录:安装时顺手清掉
    await mkdir(join(root, STAGING_DIR, 'tmp-stale', 'package'), { recursive: true })
    await writeFile(join(root, STAGING_DIR, 'tmp-stale', 'package', 'x'), 'stale')

    const token = makeToken(Date.now() + 86400_000)
    const market = createMarket({ fetchImpl, skillRoot: root, baseUrl: 'https://skillpie.cn', getToken: async () => token })

    // 已安装(目录已存在)且不允许更新:不发请求
    assert.deepEqual(await market.install('manual-skill'), { status: 'already-installed', normalizedName: 'manual-skill', path: join(root, 'manual-skill') })
    assert.equal(calls.length, 0)

    const result = await market.install('grill')
    assert.equal(result.status, 'installed')
    assert.equal(result.normalizedName, 'grill')
    assert.equal(result.path, join(root, 'grill'))
    assert.equal(calls[0].path, '/api/skills/by-normalized-name/grill/download-url')
    assert.equal(calls[1].path, '/api/uploads/skills/grill.zip')
    assert.ok(calls.every((call) => call.headers.authorization === `Bearer ${token}`), '下载两步都带同一身份')
    assert.equal(await readFile(join(root, 'grill', 'SKILL.md'), 'utf8'), '---\nname: Grill\ndescription: "拷问方案"\n---\n# Grill v1\n')
    assert.equal(await readFile(join(root, 'grill', 'references', 'old.md'), 'utf8'), 'old')
    const sidecar = JSON.parse(await readFile(join(root, 'grill', SIDECAR_FILE), 'utf8'))
    assert.equal(sidecar.normalizedName, 'grill')
    assert.ok(Number.isFinite(Date.parse(sidecar.installedAt)))
    assert.equal(existsSync(join(root, STAGING_DIR, 'tmp-stale')), false, '遗留暂存目录被清掉')
    assert.equal(existsSync(join(root, STAGING_DIR)), false, '安装完成后暂存目录整个撤掉')

    // 已安装再点安装:already-installed,不打接口
    const before = calls.length
    assert.equal((await market.install('grill')).status, 'already-installed')
    assert.equal(calls.length, before)

    // 更新:整目录替换,旧文件不残留,来源标记刷新
    const firstSidecar = sidecar.installedAt
    zip = makeZip([{ name: 'SKILL.md', data: '---\nname: Grill\n---\n# Grill v2\n' }])
    await new Promise((resolve) => setTimeout(resolve, 5))
    const updated = await market.install('grill', { update: true })
    assert.equal(updated.status, 'updated')
    assert.equal(await readFile(join(root, 'grill', 'SKILL.md'), 'utf8'), '---\nname: Grill\n---\n# Grill v2\n')
    assert.equal(existsSync(join(root, 'grill', 'references')), false, '旧版本文件随整目录替换一起消失')
    assert.notEqual(JSON.parse(await readFile(join(root, 'grill', SIDECAR_FILE), 'utf8')).installedAt, firstSidecar)

    const installed = await market.installed()
    assert.deepEqual(installed.map((skill) => [skill.normalizedName, skill.managed, skill.title]), [['grill', true, 'Grill'], ['manual-skill', false, 'Manual']])
    assert.equal(installed[1].description, '手动放的')
    assert.equal(installed[0].path, join(root, 'grill'))

    assert.deepEqual(await market.skillFile('grill'), { normalizedName: 'grill', text: '---\nname: Grill\n---\n# Grill v2\n' })
    await assert.rejects(market.skillFile('not-skill'), (error) => error.code === 'NOT_FOUND')
    await assert.rejects(market.skillFile('../grill'), (error) => error.code === 'BAD_REQUEST')

    // 解锁直装:未购买 / 配额用完 / 已解锁
    assert.deepEqual(await market.installIfUnlocked('paid'), { installed: false, reason: 'purchase' })
    assert.deepEqual(await market.installIfUnlocked('capped'), { installed: false, reason: 'limit' })
    assert.equal((await market.installIfUnlocked('grill')).result.status, 'already-installed', '已安装也算已解锁')
    const anonymous = createMarket({ fetchImpl, skillRoot: root, getToken: async () => null })
    assert.deepEqual(await anonymous.installIfUnlocked('paid'), { installed: false, reason: 'login' })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

/* ── installArchive 安全 ─────────────────────────────────────────────── */
test('uninstall: 只删技能目录;软链只删链接;非技能目录与非法名一律拒删', async () => {
  const zip = skillZip('grill', '---\nname: Grill\n---\n# Grill\n', [{ name: 'references/a.md', data: 'a' }])
  const { fetchImpl } = fakeUpstream({
    'GET /api/skills/by-normalized-name/grill/download-url': jsonResponse(200, { downloadUrl: '/api/uploads/skills/grill.zip' }),
    'GET /api/uploads/skills/grill.zip': () => jsonResponse(200, zip, { 'content-length': String(zip.byteLength) }),
  })
  const root = await mkdtemp(join(tmpdir(), 'dsh-skillpie-uninstall-'))
  try {
    const market = createMarket({ fetchImpl, skillRoot: root, baseUrl: 'https://skillpie.cn', getToken: async () => null })
    await market.install('grill')
    // 手动放的技能(没有来源标记)、不是技能的目录、一个普通文件、指向外部的软链
    await mkdir(join(root, 'manual-skill'), { recursive: true })
    await writeFile(join(root, 'manual-skill', 'SKILL.md'), '---\nname: Manual\n---\n')
    await mkdir(join(root, 'not-skill'), { recursive: true })
    await writeFile(join(root, 'not-skill', 'README.md'), 'nope')
    await writeFile(join(root, 'plain-file'), 'x')
    const outside = await mkdtemp(join(tmpdir(), 'dsh-skillpie-outside-'))
    await writeFile(join(outside, 'SKILL.md'), '---\nname: Outside\n---\n')
    await symlink(outside, join(root, 'linked-skill'))

    await assert.rejects(market.uninstall('missing'), (error) => error.code === 'NOT_FOUND' && /尚未安装/.test(error.message))
    await assert.rejects(market.uninstall('../grill'), (error) => error.code === 'BAD_REQUEST')
    await assert.rejects(market.uninstall('not-skill'), (error) => error.code === 'BAD_REQUEST' && /不是技能目录/.test(error.message))
    await assert.rejects(market.uninstall('plain-file'), (error) => error.code === 'BAD_REQUEST')
    assert.ok(existsSync(join(root, 'not-skill')) && existsSync(join(root, 'plain-file')), '拒删的原样保留')

    assert.deepEqual(await market.uninstall('grill'), { normalizedName: 'grill', path: join(root, 'grill') })
    assert.equal(existsSync(join(root, 'grill')), false, '技能目录整个删除')
    assert.equal(existsSync(join(root, STAGING_DIR)), false, '暂存目录用完即清')
    assert.deepEqual(await market.uninstall('manual-skill'), { normalizedName: 'manual-skill', path: join(root, 'manual-skill') })
    assert.deepEqual(await market.uninstall('linked-skill'), { normalizedName: 'linked-skill', path: join(root, 'linked-skill'), symlink: true })
    assert.equal(existsSync(join(root, 'linked-skill')), false, '软链本身删除')
    assert.equal(existsSync(join(outside, 'SKILL.md')), true, '软链指向的外部目录不动')
    assert.deepEqual((await market.installed()).map((skill) => skill.normalizedName), [], '卸载后不再出现在已安装列表')
    await rm(outside, { recursive: true, force: true })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('installArchive: 路径穿越、缺 SKILL.md、多技能目录一律拒绝且不落盘', async () => {
  assert.equal(DEFAULT_BASE_URL, 'https://skillpie.cn')
  assert.equal(DEFAULT_SKILL_ROOT, join(process.env.HOME ?? '', '.agents', 'skills'))
  const root = await mkdtemp(join(tmpdir(), 'dsh-skillpie-zip-'))
  try {
    await assert.rejects(installArchive({ archive: makeZip([{ name: '../evil.txt', data: 'x' }]), normalizedName: 'evil', skillRoot: root }), (error) => error.code === 'PACKAGE' && /invalid relative path/.test(error.message))
    await assert.rejects(installArchive({ archive: Buffer.from('definitely not a zip'), normalizedName: 'evil3', skillRoot: root }), (error) => error.code === 'PACKAGE' && /zip/.test(error.message))
    assert.equal(existsSync(join(root, '..', 'evil.txt')), false)
    await assert.rejects(installArchive({ archive: makeZip([{ name: '/etc/passwd', data: 'x' }]), normalizedName: 'evil2', skillRoot: root }), (error) => error.code === 'PACKAGE')
    await assert.rejects(installArchive({ archive: makeZip([{ name: 'README.md', data: 'no skill here' }]), normalizedName: 'noskill', skillRoot: root }), (error) => error.code === 'PACKAGE' && /没有 SKILL.md/.test(error.message))
    await assert.rejects(installArchive({ archive: makeZip([{ name: 'a/SKILL.md', data: 'a' }, { name: 'b/SKILL.md', data: 'b' }]), normalizedName: 'two', skillRoot: root }), (error) => error.code === 'PACKAGE' && /多个/.test(error.message))
    await assert.rejects(installArchive({ archive: Buffer.alloc(0), normalizedName: 'empty', skillRoot: root }), (error) => error.code === 'PACKAGE')
    await assert.rejects(installArchive({ archive: makeZip([{ name: 'SKILL.md', data: 'x' }]), normalizedName: 'bad/name', skillRoot: root }), (error) => error.code === 'BAD_REQUEST')
    assert.deepEqual((await readdir(root)).sort(), [], '失败的安装不留下任何目录')
    // 失败发生在已安装技能的更新上:旧版本原样保留
    await mkdir(join(root, 'keep'), { recursive: true })
    await writeFile(join(root, 'keep', 'SKILL.md'), 'old')
    await assert.rejects(installArchive({ archive: makeZip([{ name: 'README.md', data: 'x' }]), normalizedName: 'keep', skillRoot: root, replace: true }), (error) => error.code === 'PACKAGE')
    assert.equal(await readFile(join(root, 'keep', 'SKILL.md'), 'utf8'), 'old')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('parseFrontmatter: 支持 YAML 块标量(> 折行 / | 保留换行)、引号与多行简介', async () => {
  const { parseFrontmatter } = await import('../lib/market.js')
  const folded = parseFrontmatter('---\nname: yuanfang-skill-cli\ndescription: >\n  使用远方技能市场 CLI 提交本地技能包。\n  适用场景：\n  (1) 用户要求提交一个本地技能目录，\n---\n# body\n')
  assert.equal(folded.title, 'yuanfang-skill-cli')
  assert.equal(folded.description, '使用远方技能市场 CLI 提交本地技能包。 适用场景： (1) 用户要求提交一个本地技能目录，')
  const literal = parseFrontmatter('---\ndescription: |-\n  第一行\n  第二行\ncategory: "法律合规"\ntitle: \'Demo\'\n---\n')
  assert.deepEqual(literal, { title: 'Demo', description: '第一行\n第二行', category: '法律合规' })
  assert.deepEqual(parseFrontmatter('---\ndescription: 普通一行\nname: plain\n---\n'), { title: 'plain', description: '普通一行', category: null })
  assert.deepEqual(parseFrontmatter('# 没有 frontmatter'), { title: null, description: null, category: null })
})

test('技能根按宿主规则解析:DSH_AGENTS_HOME / DSH_HOME 决定安装根与扫描根,软链根去重,显式 skillRoot 只认一个', async () => {
  const { resolveSkillRoots, defaultSkillRoot, DEFAULT_SKILL_ROOT } = await import('../lib/skills-dir.js')
  // 默认:$DSH_AGENTS_HOME/skills 是安装根,扫描它 + $DSH_HOME/skills
  assert.equal(DEFAULT_SKILL_ROOT, join(process.env.HOME ?? '', '.agents', 'skills'))
  assert.equal(defaultSkillRoot({}), join(homedir(), '.agents', 'skills'))
  const base = await mkdtemp(join(tmpdir(), 'dsh-skillpie-roots-'))
  try {
    const agentsHome = join(base, 'agents-home')
    const dshHome = join(base, 'dsh-home')
    await mkdir(join(agentsHome, 'skills'), { recursive: true })
    await mkdir(join(dshHome, 'skills'), { recursive: true })
    const env = { DSH_AGENTS_HOME: agentsHome, DSH_HOME: dshHome }
    assert.equal(defaultSkillRoot(env), join(agentsHome, 'skills'))
    assert.deepEqual(resolveSkillRoots({ env }), { installRoot: join(agentsHome, 'skills'), scanRoots: [join(agentsHome, 'skills'), join(dshHome, 'skills')], dshSkillRoot: join(dshHome, 'skills'), custom: false })
    // 空白环境变量 = 未设置
    assert.equal(resolveSkillRoots({ env: { DSH_AGENTS_HOME: '  ', DSH_HOME: dshHome } }).installRoot, join(homedir(), '.agents', 'skills'))
    // 只存在一个根时扫描根也只有一个
    assert.deepEqual(resolveSkillRoots({ env: { DSH_AGENTS_HOME: join(base, 'nope'), DSH_HOME: dshHome } }).scanRoots, [join(dshHome, 'skills')])
    // 自定义 skillRoot:只认它
    const custom = join(base, 'custom')
    await mkdir(custom, { recursive: true })
    assert.deepEqual(resolveSkillRoots({ skillRoot: custom, env }), { installRoot: custom, scanRoots: [custom], dshSkillRoot: null, custom: true })
    // 宿主两个根是同一个目录(软链)时只扫一次;列表里每个技能只出现一次
    await mkdir(join(agentsHome, 'skills', 'shared-skill'), { recursive: true })
    await writeFile(join(agentsHome, 'skills', 'shared-skill', 'SKILL.md'), '---\ntitle: Shared\n---\n')
    await rm(join(dshHome, 'skills'), { recursive: true, force: true })
    await symlink(join(agentsHome, 'skills'), join(dshHome, 'skills'))
    const linked = resolveSkillRoots({ env })
    assert.deepEqual(linked.scanRoots, [join(agentsHome, 'skills')], '软链到同一目录的两个根只留一个')
    const market = createMarket({ fetchImpl: async () => { throw new Error('不应联网') }, env })
    const names = (await market.installed()).map((skill) => skill.normalizedName)
    assert.deepEqual(names, ['shared-skill'])
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('多根:列表合并且标注来源;~/.dsh/skills 独有的技能也能看说明、卸载(暂存区跟着所在根走)', async () => {
  const base = await mkdtemp(join(tmpdir(), 'dsh-skillpie-multi-'))
  try {
    const agentsHome = join(base, 'agents-home')
    const dshHome = join(base, 'dsh-home')
    await mkdir(join(agentsHome, 'skills', 'agents-skill'), { recursive: true })
    await writeFile(join(agentsHome, 'skills', 'agents-skill', 'SKILL.md'), '---\ntitle: Agents\n---\nagents')
    await mkdir(join(dshHome, 'skills', 'dsh-skill'), { recursive: true })
    await writeFile(join(dshHome, 'skills', 'dsh-skill', 'SKILL.md'), '---\ntitle: Dsh\n---\ndsh')
    await mkdir(join(dshHome, 'skills', '.dsh-skillpie-staging'), { recursive: true })
    const env = { DSH_AGENTS_HOME: agentsHome, DSH_HOME: dshHome }
    const market = createMarket({ fetchImpl: async () => { throw new Error('不应联网') }, env })
    const list = await market.installed()
    assert.deepEqual(list.map((skill) => [skill.normalizedName, skill.source]), [['agents-skill', 'user-agents'], ['dsh-skill', 'user-dsh']])
    assert.equal(list[1].path, join(dshHome, 'skills', 'dsh-skill'))
    // 看说明:在各根里找,不限于安装根
    assert.equal((await market.skillFile('dsh-skill')).text, '---\ntitle: Dsh\n---\ndsh')
    // 卸载 dsh 根独有的技能:目录消失,暂存区建在 dsh 根下
    await market.uninstall('dsh-skill')
    assert.equal(existsSync(join(dshHome, 'skills', 'dsh-skill')), false)
    assert.equal(existsSync(join(agentsHome, 'skills', 'dsh-skill')), false)
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('发布:检查/发布在全部技能根里找技能,path 指向真实位置', async () => {
  const base = await mkdtemp(join(tmpdir(), 'dsh-skillpie-publish-roots-'))
  try {
    const agentsHome = join(base, 'agents-home')
    const dshHome = join(base, 'dsh-home')
    await mkdir(join(dshHome, 'skills', 'dsh-only'), { recursive: true })
    await writeFile(join(dshHome, 'skills', 'dsh-only', 'SKILL.md'), '---\nname: dsh-only\ndescription: 只在 dsh 根\n---\n# Dsh\n')
    await mkdir(join(agentsHome, 'skills', 'agents-only'), { recursive: true })
    await writeFile(join(agentsHome, 'skills', 'agents-only', 'SKILL.md'), '---\nname: agents-only\ndescription: 只在 agents 根\n---\n# Agents\n')
    const calls = []
    const fetchImpl = async (url) => {
      calls.push(String(url))
      if (/\/api\/skills\/exists$/.test(String(url))) return jsonResponse(200, { skills: {} })
      return jsonResponse(404, { error: 'Not Found' })
    }
    const env = { DSH_AGENTS_HOME: agentsHome, DSH_HOME: dshHome }
    const publisher = createPublisher({ fetchImpl, baseUrl: 'https://skillpie.cn', env, getToken: async () => null })
    const results = await publisher.inspectMany(['dsh-only', 'agents-only', 'missing'])
    assert.equal(results['dsh-only'].skill.path, join(dshHome, 'skills', 'dsh-only'))
    assert.equal(results['agents-only'].skill.path, join(agentsHome, 'skills', 'agents-only'))
    assert.equal(results['dsh-only'].skill.description, '只在 dsh 根')
    assert.equal(results.missing.error.code, 'NOT_FOUND')
    assert.equal(results['dsh-only'].existing, null)
    assert.equal(results['agents-only'].existing, null)
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('已安装列表:指向目录的软链技能照常列出(宿主按 stat 跟进链接),悬空链接不列', async () => {
  const base = await mkdtemp(join(tmpdir(), 'dsh-skillpie-symlink-'))
  try {
    const real = join(base, 'real')
    await mkdir(join(real, 'linked-skill'), { recursive: true })
    await writeFile(join(real, 'linked-skill', 'SKILL.md'), '---\ntitle: Linked\n---\n')
    const root = join(base, 'root')
    await mkdir(root, { recursive: true })
    await symlink(join(real, 'linked-skill'), join(root, 'linked-skill'))
    await symlink(join(base, 'nowhere'), join(root, 'dangling'))
    await writeFile(join(base, 'plain.md'), 'x')
    await symlink(join(base, 'plain.md'), join(root, 'plain'))
    const market = createMarket({ fetchImpl: async () => { throw new Error('不应联网') }, skillRoot: root })
    const list = await market.installed()
    assert.deepEqual(list.map((skill) => skill.normalizedName), ['linked-skill'])
    assert.equal((await market.skillFile('linked-skill')).text, '---\ntitle: Linked\n---\n')
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})
