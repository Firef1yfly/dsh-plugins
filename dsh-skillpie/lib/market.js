
/**
 * dsh-skillpie — SkillPie (https://skillpie.cn) 市场客户端 + 安装器(host 半核心)。
 *
 * 接口契约(对照 ~/Projects/skillpie 源码核实):
 *   GET  /api/skills?query=&categoryId=&sortBy=&cursor=&limit=       → { skills, totalCount, nextCursor, hasNextPage }
 *   GET  /api/categories                                              → { categories: [{ id, name, displayName, skillCount? }] }
 *   GET  /api/skills/by-normalized-name/<name>                        → { skill: { ..., version } }
 *   GET  /api/skills/by-normalized-name/<name>/download-url           → { downloadUrl, downloadLimited }
 *   GET  /api/uploads/skills/<file>.zip                               → zip(付费需与 download-url 同一身份)
 *   GET  /api/user/me/purchases?cursor=&limit=                        → { purchases, nextCursor, hasNextPage }
 *
 * 鉴权:登录后所有请求带 `Authorization: Bearer <cliAccessToken>`(见 auth.js)。
 * 付费技能:download-url 对已购 / 会员可解锁 / 作者本人返回 200,未登录 401,
 * 未购买 403,当日免费下载配额用完返回 { downloadLimited: true }。
 *
 * 安装目标:用户级技能根 <skillRoot>/<normalizedName>,默认 $DSH_AGENTS_HOME/skills(~/.agents/skills;
 * 与宿主 skill-filesystem 的 user-agents 根一致,DSH 会扫描这里)。
 * 「已安装」列表扫描宿主会扫描的全部用户级根(含 $DSH_HOME/skills),按真实路径去重。
 * 安全措施沿用 ZCode skillMarketInstall.ts:单段安全目录名、逐条目路径校验、
 * 包体积/解压体积/条目数上限、技能目录必须恰好含一个 SKILL.md。
 * 替换安装是原子的:先解压到技能根下的隐藏暂存目录,再 rename 到位。
 */
import { existsSync } from 'node:fs'
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { fromBuffer } from 'yauzl'
import { SkillpieError, pickMessage, requestJson, resolveAbsoluteUrl, statusToCode, trimBaseUrl } from './http.js'
import { DEFAULT_SKILL_ROOT, resolveSkillRoots } from './skills-dir.js'

export { SkillpieError as SkillMarketError }

export const DEFAULT_BASE_URL = 'https://skillpie.cn'
export { DEFAULT_SKILL_ROOT }
/** 技能目录内的来源标记文件:记安装时间,也用来区分「本插件装的」和用户自己放的。 */
export const SIDECAR_FILE = '.dsh-skillpie.json'
/**
 * 技能根下的隐藏暂存目录。放在技能根里是为了和目标目录同卷(rename 才是原子的);
 * 宿主只认根下一层的 <dir>/SKILL.md,这里的嵌套目录不会被当成技能。
 */
export const STAGING_DIR = '.dsh-skillpie'

const DOWNLOAD_TIMEOUT_MS = 120_000
const MAX_PACKAGE_BYTES = 20 * 1024 * 1024
const MAX_EXTRACTED_BYTES = 20 * 1024 * 1024
const MAX_ARCHIVE_ENTRIES = 4096
const MAX_SKILL_FILE_BYTES = 256 * 1024
const PAGE_LIMIT = 24
const MAX_PAGE_LIMIT = 50
/** 「仅免费」没有服务端筛选:最多合并这么多个上游页来凑满一页。 */
const MAX_FREE_FILTER_PAGES = 4
const PURCHASES_CACHE_MS = 60_000
const MAX_PURCHASE_PAGES = 20
/** 目标目录名:一个安全的单段路径,不可能穿越。 */
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const SORTS = new Set(['comprehensive', 'latest', 'downloads', 'likes', 'updated'])

function str(value) {
  return typeof value === 'string' ? value : ''
}

function toFiniteNumber(value, fallback = 0) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** 宽松映射上游字段:缺字段回退,绝不抛错。 */
function toSummary(skill) {
  const isFree = skill?.isFree !== false
  const category = str(skill?.category)
  return {
    id: str(skill?.id),
    name: str(skill?.name),
    normalizedName: str(skill?.normalizedName),
    category: category !== '' ? category : null,
    categoryId: str(skill?.categoryId) || null,
    // 详情接口没有顶层 description,介绍在 version.description 里
    description: str(skill?.description) || str(skill?.version?.description),
    author: str(skill?.author),
    ownerDisplayName: str(skill?.ownerDisplayName),
    // 作者头像(站点给的是站内相对路径时补全成绝对地址;老版本站点没有,前端退回首字圆点)
    ownerAvatarUrl: str(skill?.ownerAvatarUrl) || null,
    // 当前版本序号(站点新增;老站点没有 → null,前端不显示)
    versionNo: str(skill?.versionNo) || null,
    downloadCount: toFiniteNumber(skill?.downloadCount),
    likeCount: toFiniteNumber(skill?.likeCount),
    isFeatured: skill?.isFeatured === true,
    isFree,
    // 价格单位:分;免费技能一律 0。
    price: isFree ? 0 : toFiniteNumber(skill?.price),
    updatedAt: str(skill?.updatedAt) || null,
  }
}

/** 作者头像只认 http(s) 绝对地址:站内相对路径补全,其它协议一律丢弃。 */
function absoluteAvatar(url, baseUrl) {
  if (!url) return null
  const abs = url.startsWith('/') ? resolveAbsoluteUrl(baseUrl, url) : url
  return /^https?:\/\//i.test(abs) ? abs : null
}

/** 宽松解析 SKILL.md frontmatter,给「已安装」列表与「发布技能」预填用。 */
export function parseFrontmatter(text) {
  const meta = { title: null, description: null, category: null }
  if (!text.startsWith('---')) return meta
  const end = text.indexOf('\n---', 3)
  if (end < 0) return meta
  const lines = text.slice(4, end).split('\n')
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^(name|title|description|category):[ \t]*(.*)$/u.exec(lines[index])
    if (!match) continue
    const key = match[1] === 'name' ? 'title' : match[1]
    if (meta[key] != null) continue
    let value = match[2].trim()
    const block = /^[|>][+-]?$/u.exec(value)
    if (block) {
      // YAML 块标量(`description: >` 折行 / `|` 保留换行):后面缩进更深的行都属于这个字段,很多技能这么写
      const body = []
      for (index += 1; index < lines.length && (!lines[index].trim() || /^\s/u.test(lines[index])); index += 1) body.push(lines[index])
      index -= 1
      const indent = body.find((item) => item.trim())?.match(/^\s*/u)[0].length ?? 0
      const content = body.map((item) => item.slice(indent))
      while (content.length && !content[content.length - 1].trim()) content.pop()
      value = block[0].startsWith('|')
        ? content.join('\n').trim()
        : content.map((item) => item.trim()).join(' ').replace(/\s+/gu, ' ').trim()
    } else {
      value = value.replace(/^["']|["']$/gu, '').trim()
    }
    if (value) meta[key] = value
  }
  return meta
}

export function createMarket(options = {}) {
  const fetchImpl = options.fetchImpl ?? fetch
  // 显式传 skillRoot(测试/自定义配置)= 只认这一个目录;否则按宿主规则解析安装根 + 扫描根
  const roots = resolveSkillRoots({ skillRoot: options.skillRoot, env: options.env })
  const skillRoot = roots.installRoot
  const scanRoots = roots.scanRoots
  const baseUrl = trimBaseUrl(options.baseUrl)
  const getToken = typeof options.getToken === 'function' ? options.getToken : async () => null
  const now = options.now ?? Date.now
  let purchasesCache = null
  // 同一进程内的安装串行执行:暂存目录的清理不能扫到进行中的另一次安装。
  let installQueue = Promise.resolve()

  const assertSafeNormalizedName = (normalizedName) => {
    const name = typeof normalizedName === 'string' ? normalizedName.trim() : ''
    if (!SAFE_NAME.test(name)) {
      throw new SkillpieError(`unsafe skill market name: ${normalizedName}`, 'BAD_REQUEST')
    }
    return name
  }

  /** 在宿主会扫描的各个技能根里按名字找技能目录(自定义 skillRoot 时只有安装根一个)。越界一律拒绝。 */
  async function locateInstalled(name) {
    const rootsToSearch = scanRoots.length ? scanRoots : [skillRoot]
    for (const root of rootsToSearch) {
      const directory = resolve(root, name)
      if (!directory.startsWith(resolve(root) + sep)) throw new SkillpieError('unsafe skill path', 'BAD_REQUEST')
      let stat = null
      try {
        stat = await lstat(directory)
      } catch {
        // 这个根里没有,继续找下一个
      }
      if (stat) return directory
    }
    return resolve(rootsToSearch[0], name)
  }

  const market = {
    /**
     * 发现页列表。options: { query, categoryId, sort, filter, cursor, limit }。
     * filter='paid' 走站点的付费专区排序(sortBy=premium);filter='free' 取回后过滤。
     * 返回 { skills, nextCursor, totalCount },nextCursor 为 null 表示没有下一页。
     */
    async list(options = {}) {
      const query = typeof options.query === 'string' ? options.query.trim() : ''
      const categoryId = typeof options.categoryId === 'string' ? options.categoryId : ''
      const sort = SORTS.has(options.sort) ? options.sort : 'comprehensive'
      const freeOnly = options.filter === 'free'
      const paidOnly = options.filter === 'paid'
      const size = Math.min(Math.max(Number(options.limit) || PAGE_LIMIT, 1), MAX_PAGE_LIMIT)
      const skills = []
      let cursor = typeof options.cursor === 'string' && options.cursor !== '' ? options.cursor : null
      let totalCount = null
      const pages = freeOnly ? MAX_FREE_FILTER_PAGES : 1
      for (let page = 0; page < pages; page += 1) {
        const params = new URLSearchParams({ sortBy: paidOnly ? 'premium' : sort, limit: String(size) })
        if (query) params.set('query', query)
        if (categoryId) params.set('categoryId', categoryId)
        if (cursor) params.set('cursor', cursor)
        const data = await requestJson(fetchImpl, `${baseUrl}/api/skills?${params.toString()}`)
        const pageSkills = (Array.isArray(data?.skills) ? data.skills : []).map((skill) => {
          const summary = toSummary(skill)
          summary.ownerAvatarUrl = absoluteAvatar(summary.ownerAvatarUrl, baseUrl)
          return summary
        })
        if (totalCount === null) totalCount = toFiniteNumber(data?.totalCount, 0)
        skills.push(...(freeOnly ? pageSkills.filter((skill) => skill.isFree) : pageSkills))
        cursor = data?.hasNextPage && data?.nextCursor ? String(data.nextCursor) : null
        if (!cursor || skills.length >= size) break
      }
      return { skills, nextCursor: cursor, totalCount }
    },

    async categories() {
      const data = await requestJson(fetchImpl, `${baseUrl}/api/categories`)
      return (Array.isArray(data?.categories) ? data.categories : [])
        .map((category) => ({
          id: str(category?.id),
          name: str(category?.name),
          displayName: str(category?.displayName) || str(category?.name),
          // 该分类下的技能数(站点新增字段,老版本没有 → null)
          skillCount: category?.skillCount != null && Number.isFinite(Number(category.skillCount)) ? Number(category.skillCount) : null,
        }))
        .filter((category) => category.id !== '')
    },


    /**
     * 技能详情。付费技能的正文(SKILL.md、使用说明)是付费内容:没有安装到本机前
     * 不下发,只给简介;装好之后直接读本机文件即可。
     */
    async detail(normalizedName) {
      const name = assertSafeNormalizedName(normalizedName)
      const data = await requestJson(
        fetchImpl,
        `${baseUrl}/api/skills/by-normalized-name/${encodeURIComponent(name)}`,
        { token: await getToken() },
      )
      const skill = data?.skill
      if (!skill) throw new SkillpieError(`技能不存在: ${name}`, 'NOT_FOUND')
      const summary = toSummary(skill)
      summary.ownerAvatarUrl = absoluteAvatar(summary.ownerAvatarUrl, baseUrl)
      const installedLocally = await locateInstalled(name).then((directory) => existsSync(join(directory, 'SKILL.md')))
      const full = summary.isFree || installedLocally
      const version = skill.version && typeof skill.version === 'object' ? skill.version : null
      return {
        ...summary,
        ownerUserId: str(skill.ownerUserId) || null,
        installed: installedLocally,
        usageInstructions: full ? str(skill.usageInstructions) || null : null,
        skillMd: full ? str(skill.skillMd) || null : null,
        version: version
          ? {
              versionNo: version.versionNo == null ? null : String(version.versionNo),
              description: str(version.description) || null,
              author: str(version.author) || null,
              packageSize: toFiniteNumber(version.packageSize, 0) || null,
              createdAt: str(version.createdAt) || null,
            }
          : null,
      }
    },

    /** 已购买列表(需登录):[{ skillId, skillName, normalizedName, price, purchasedAt }]。 */
    async purchases() {
      const token = await getToken()
      if (!token) throw new SkillpieError('请先登录', 'UNAUTHORIZED')
      if (purchasesCache && purchasesCache.token === token && now() - purchasesCache.at < PURCHASES_CACHE_MS) {
        return purchasesCache.items
      }
      const items = []
      let cursor = null
      for (let page = 0; page < MAX_PURCHASE_PAGES; page += 1) {
        const params = new URLSearchParams({ limit: '50' })
        if (cursor) params.set('cursor', cursor)
        const data = await requestJson(fetchImpl, `${baseUrl}/api/user/me/purchases?${params.toString()}`, { token })
        for (const purchase of Array.isArray(data?.purchases) ? data.purchases : []) {
          items.push({
            skillId: str(purchase?.skillId),
            skillName: str(purchase?.skillName),
            normalizedName: str(purchase?.skillNormalizedName),
            price: toFiniteNumber(purchase?.price),
            purchasedAt: str(purchase?.purchasedAt) || null,
          })
        }
        cursor = data?.hasNextPage && data?.nextCursor ? String(data.nextCursor) : null
        if (!cursor) break
      }
      purchasesCache = { token, at: now(), items }
      return items
    },

    /**
     * 向站点询问下载地址(同时就是「是否已解锁」的判定)。不扣配额以外的任何东西;
     * 已解锁但当日配额用完时抛 DOWNLOAD_LIMITED。
     */
    async resolveDownload(normalizedName) {
      const name = assertSafeNormalizedName(normalizedName)
      let data
      try {
        data = await requestJson(
          fetchImpl,
          `${baseUrl}/api/skills/by-normalized-name/${encodeURIComponent(name)}/download-url`,
          { token: await getToken() },
        )
      } catch (error) {
        if (error instanceof SkillpieError && error.code === 'FORBIDDEN') {
          throw new SkillpieError(error.message, 'NEED_PURCHASE', { status: error.status })
        }
        throw error
      }
      if (data?.downloadLimited === true) {
        throw new SkillpieError('今日下载次数已用完', 'DOWNLOAD_LIMITED')
      }
      const downloadUrl = typeof data?.downloadUrl === 'string' && data.downloadUrl !== ''
        ? resolveAbsoluteUrl(baseUrl, data.downloadUrl)
        : null
      if (!downloadUrl) throw new SkillpieError('技能包下载地址不可用', 'UPSTREAM')
      return { downloadUrl }
    },

    /**
     * 安装(或更新)一个技能到 <skillRoot>/<normalizedName>。
     * 已安装且不允许更新时返回 { status: 'already-installed' },不产生任何网络请求。
     */
    async install(normalizedName, { update = false } = {}) {
      const name = assertSafeNormalizedName(normalizedName)
      const targetPath = resolve(skillRoot, name)
      if (!update && existsSync(targetPath)) {
        return { status: 'already-installed', normalizedName: name, path: targetPath }
      }
      const { downloadUrl } = await market.resolveDownload(name)
      const archive = await downloadArchive(downloadUrl)
      const run = async () => installArchive({ archive, normalizedName: name, skillRoot, replace: true })
      const result = await (installQueue = installQueue.then(run, run))
      // installArchive 一律以 replace 模式跑(先解压校验再原子替换),状态由这里按语义报
      const status = result.status === 'already-installed' ? result.status : update ? 'updated' : 'installed'
      return { ...result, status }
    },

    /**
     * 「已解锁就直接装」:给面板的解锁等待轮询用,只打一次 download-url。
     * 未登录 / 未购买 / 配额用完分别返回 reason,不抛错;已安装也算 installed。
     */
    async installIfUnlocked(normalizedName) {
      const name = assertSafeNormalizedName(normalizedName)
      if (!(await getToken())) return { installed: false, reason: 'login' }
      try {
        return { installed: true, result: await market.install(name) }
      } catch (error) {
        if (error instanceof SkillpieError) {
          if (error.code === 'UNAUTHORIZED') return { installed: false, reason: 'login' }
          if (error.code === 'NEED_PURCHASE') return { installed: false, reason: 'purchase' }
          if (error.code === 'DOWNLOAD_LIMITED') return { installed: false, reason: 'limit' }
        }
        throw error
      }
    },

    /**
     * 已安装的技能:扫描宿主会扫描的用户级技能根(默认 ~/.agents/skills 与 ~/.dsh/skills,按真实路径去重;
     * 自定义 skillRoot 时只扫它)。含用户自己放进去的;managed=true 表示本插件装的。
     * source 与宿主一致:'user-agents' | 'user-dsh' | 'custom'。
     */
    async installed() {
      const skills = []
      const seen = new Set()
      for (const [index, root] of scanRoots.entries()) {
        let entries
        try {
          entries = await readdir(root, { withFileTypes: true })
        } catch {
          continue
        }
        for (const entry of entries) {
          if (entry.name.startsWith('.')) continue
          // 目录,或指向目录的软链(宿主按 stat 跟进链接;悬空链接 existsSync 为 false 会被下面拦掉)
          if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
          const directory = join(root, entry.name)
          const skillFile = join(directory, 'SKILL.md')
          if (!existsSync(skillFile)) continue
          let real = directory
          try {
            real = await realpath(directory)
          } catch {
            // 读不到真实路径就按原样去重
          }
          if (seen.has(real)) continue
          seen.add(real)
          let meta = { title: null, description: null, category: null }
          let installedAt = null
          try {
            meta = parseFrontmatter((await readFile(skillFile, 'utf8')).slice(0, 4096))
          } catch {
            // SKILL.md 读不出来也照常列出目录名。
          }
          try {
            const sidecar = JSON.parse(await readFile(join(directory, SIDECAR_FILE), 'utf8'))
            if (typeof sidecar?.installedAt === 'string') installedAt = sidecar.installedAt
          } catch {
            // 没有来源标记 = 不是本插件装的。
          }
          skills.push({
            normalizedName: entry.name,
            title: meta.title,
            description: meta.description,
            category: meta.category,
            installedAt,
            managed: installedAt !== null,
            source: roots.custom ? 'custom' : index === 0 ? 'user-agents' : 'user-dsh',
            path: directory,
          })
        }
      }
      skills.sort((a, b) => (a.normalizedName < b.normalizedName ? -1 : a.normalizedName > b.normalizedName ? 1 : 0))
      return skills
    },

    /**
     * 卸载:只动技能根下一层、带 SKILL.md 的目录。先改名挪进暂存区再删——
     * 宿主的目录监听只会看到一次改名,删到一半也不会留下半个技能。越界一律拒绝:
     * 名字必须是一段安全目录名,真实路径必须仍在某个技能根里。
     * 技能可能在任意一个扫描根里(如 $DSH_HOME/skills 独有的),暂存区跟着它所在的根走。
     */
    async uninstall(normalizedName) {
      const name = assertSafeNormalizedName(normalizedName)
      const directory = await locateInstalled(name)
      let stat
      try {
        stat = await lstat(directory)
      } catch {
        throw new SkillpieError(`尚未安装: ${name}`, 'NOT_FOUND')
      }
      // 软链只摘掉链接本身,绝不跟进到链接指向的目录。
      if (stat.isSymbolicLink()) {
        await rm(directory, { force: true })
        return { normalizedName: name, path: directory, symlink: true }
      }
      if (!stat.isDirectory() || !existsSync(join(directory, 'SKILL.md'))) {
        throw new SkillpieError(`不是技能目录,不删: ${name}`, 'BAD_REQUEST')
      }
      // 所在的根按真实路径找(目录可能经过软链,比如 /tmp → /private/tmp):必须有一个扫描根的真实路径是它的祖先,否则不删
      const realDirectory = await realpath(directory)
      let owner = null
      for (const root of scanRoots.length ? scanRoots : [skillRoot]) {
        const realRoot = await realpath(root).catch(() => null)
        if (realRoot && realDirectory.startsWith(realRoot + sep)) {
          owner = root
          break
        }
      }
      if (!owner) throw new SkillpieError('unsafe skill path', 'BAD_REQUEST')
      // 暂存区跟着技能所在的根走(跨设备 rename 会失败,宿主也按根监听);挪动的是真实路径下的目录
      const stagingRoot = join(owner, STAGING_DIR)
      await mkdir(stagingRoot, { recursive: true })
      const trash = join(stagingRoot, `removed-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
      await rename(realDirectory, trash)
      await rm(trash, { recursive: true, force: true })
      await pruneStaging(stagingRoot)
      return { normalizedName: name, path: directory }
    },

    /** 读本机已安装技能的 SKILL.md 正文(给「查看说明」用)。 */
    async skillFile(normalizedName) {
      const name = assertSafeNormalizedName(normalizedName)
      const directory = await locateInstalled(name)
      const file = join(directory, 'SKILL.md')
      if (!existsSync(file)) throw new SkillpieError(`尚未安装: ${name}`, 'NOT_FOUND')
      const text = await readFile(file, 'utf8')
      return { normalizedName: name, text: text.slice(0, MAX_SKILL_FILE_BYTES) }
    },
  }
  return market

  async function downloadArchive(url) {
    const token = await getToken()
    let response
    try {
      response = await fetchImpl(url, {
        headers: token ? { authorization: `Bearer ${token}` } : {},
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      })
    } catch (error) {
      throw new SkillpieError(`技能包下载失败: ${error?.message ?? error}`, 'NETWORK')
    }
    if (!response.ok) {
      const text = await response.text().catch(() => '')
      throw new SkillpieError(
        pickMessage(text, `技能包下载失败 (${response.status})`),
        statusToCode(response.status) === 'FORBIDDEN' ? 'NEED_PURCHASE' : statusToCode(response.status),
        { status: response.status },
      )
    }
    const declared = Number(response.headers?.get?.('content-length'))
    if (Number.isFinite(declared) && declared > MAX_PACKAGE_BYTES) {
      throw new SkillpieError('技能包超过大小限制', 'PACKAGE')
    }
    return Buffer.from(await response.arrayBuffer())
  }
}

/**
 * 解压下载好的技能包并把技能目录原子地放到位。
 * replace=false 且目标已存在时返回 already-installed;replace=true 时先解压校验、
 * 成功后才替换旧版本(旧版本在替换失败时会放回去)。
 */
export async function installArchive({ archive, normalizedName, skillRoot, replace = false }) {
  if (!(archive instanceof Buffer) || archive.byteLength === 0) throw new SkillpieError('技能包是空的', 'PACKAGE')
  if (archive.byteLength > MAX_PACKAGE_BYTES) throw new SkillpieError('技能包超过大小限制', 'PACKAGE')
  if (!SAFE_NAME.test(normalizedName)) throw new SkillpieError(`unsafe skill market directory name: ${normalizedName}`, 'BAD_REQUEST')
  const root = resolve(skillRoot)
  const targetPath = resolve(root, normalizedName)
  if (!targetPath.startsWith(root + '/')) throw new SkillpieError('unsafe skill install target', 'BAD_REQUEST')
  if (existsSync(targetPath) && !replace) {
    return { status: 'already-installed', normalizedName, path: targetPath }
  }
  await mkdir(root, { recursive: true })
  const stagingRoot = join(root, STAGING_DIR)
  await mkdir(stagingRoot, { recursive: true })
  await clearStaleStaging(stagingRoot)
  const work = await mkdtemp(join(stagingRoot, 'tmp-'))
  try {
    const extractRoot = join(work, 'package')
    await extractZipArchive(archive, extractRoot)
    const sourceDir = await locateSkillDirectory(extractRoot)
    await writeFile(
      join(sourceDir, SIDECAR_FILE),
      `${JSON.stringify({ normalizedName, installedAt: new Date().toISOString() }, null, 2)}\n`,
    )
    const staged = join(work, 'skill')
    await cp(sourceDir, staged, { recursive: true, errorOnExist: true, force: false })
    let backup = null
    if (existsSync(targetPath)) {
      backup = join(work, 'previous')
      await rename(targetPath, backup)
    }
    try {
      await rename(staged, targetPath)
    } catch (error) {
      if (backup) await rename(backup, targetPath).catch(() => {})
      throw error
    }
    return { status: replace ? 'updated' : 'installed', normalizedName, path: targetPath }
  } finally {
    await rm(work, { recursive: true, force: true })
    await pruneStaging(stagingRoot)
  }
}

/** 暂存目录空了就撤掉,别在技能根下留一个空壳。 */
async function pruneStaging(stagingRoot) {
  try {
    if ((await readdir(stagingRoot)).length === 0) await rmdir(stagingRoot)
  } catch {
    // 撤不掉也无妨:宿主只认根下一层的 <dir>/SKILL.md。
  }
}

/** 清掉上次异常退出遗留的暂存目录(安装已串行化,轮到自己时剩下的都是遗留)。 */
async function clearStaleStaging(stagingRoot) {
  try {
    for (const entry of await readdir(stagingRoot, { withFileTypes: true })) {
      if (entry.name.startsWith('tmp-') || entry.name.startsWith('removed-')) {
        await rm(join(stagingRoot, entry.name), { recursive: true, force: true })
      }
    }
  } catch {
    // 清理失败不影响本次安装。
  }
}

/** 逐条目路径安全 + 总体积/条目数上限,然后流式解压。 */
async function extractZipArchive(archive, targetDir) {
  const zip = await openZipBuffer(archive).catch((error) => {
    throw new SkillpieError(`技能包不是有效的 zip: ${error?.message ?? error}`, 'PACKAGE')
  })
  let extractedBytes = 0
  let entryCount = 0
  const resolvedTarget = resolve(targetDir)

  await new Promise((resolvePromise, rejectPromise) => {
    let settled = false
    const fail = (error) => {
      if (settled) return
      settled = true
      // yauzl 自己的包校验(路径、尺寸不符等)也算「技能包有问题」,给稳定的错误码
      const cause = error instanceof Error ? error : new Error(String(error))
      const message = cause.message || ''
      rejectPromise(error instanceof SkillpieError || !/^(invalid|absolute|end of central|compressed\/uncompressed)/i.test(message)
        ? cause
        : new SkillpieError(`技能包不合法: ${message}`, 'PACKAGE'))
      try { zip.close() } catch { /* already closed */ }
    }
    const safeTargetFor = (fileName) => {
      if (fileName.startsWith('/') || fileName.includes('\\')) {
        throw new SkillpieError(`unsafe skill package entry: ${fileName}`, 'PACKAGE')
      }
      const segments = fileName.split('/')
      if (segments.some((segment) => segment === '' || segment === '..' || segment === '.')) {
        throw new SkillpieError(`unsafe skill package entry: ${fileName}`, 'PACKAGE')
      }
      const target = resolve(resolvedTarget, ...segments)
      if (!target.startsWith(resolvedTarget + '/')) {
        throw new SkillpieError(`unsafe skill package entry: ${fileName}`, 'PACKAGE')
      }
      return target
    }

    zip.on('error', fail)
    zip.on('entry', (entry) => {
      entryCount += 1
      if (entryCount > MAX_ARCHIVE_ENTRIES) {
        fail(new SkillpieError('技能包条目过多', 'PACKAGE'))
        return
      }
      if (extractedBytes + entry.uncompressedSize > MAX_EXTRACTED_BYTES) {
        fail(new SkillpieError('技能包解压后超过大小限制', 'PACKAGE'))
        return
      }
      let targetPath
      const isDirectory = entry.fileName.endsWith('/')
      try {
        // 目录条目带尾斜杠:先去掉再查段,免得 'dir/' 看起来像空段。
        targetPath = safeTargetFor(isDirectory ? entry.fileName.slice(0, -1) : entry.fileName)
      } catch (error) {
        fail(error)
        return
      }
      void (async () => {
        try {
          if (isDirectory) {
            await mkdir(targetPath, { recursive: true })
          } else {
            const stream = await openZipEntryStream(zip, entry)
            const chunks = []
            for await (const chunk of stream) chunks.push(Buffer.from(chunk))
            const content = Buffer.concat(chunks)
            extractedBytes += content.byteLength
            if (extractedBytes > MAX_EXTRACTED_BYTES) {
              throw new SkillpieError('技能包解压后超过大小限制', 'PACKAGE')
            }
            await mkdir(targetPath.slice(0, targetPath.lastIndexOf('/')), { recursive: true })
            await writeFile(targetPath, content)
          }
          if (!settled) zip.readEntry()
        } catch (error) {
          fail(error)
        }
      })()
    })
    zip.on('end', () => {
      if (settled) return
      settled = true
      resolvePromise()
    })
    zip.readEntry()
  })
  try { zip.close() } catch { /* already closed */ }
}

function openZipBuffer(buffer) {
  return new Promise((resolvePromise, rejectPromise) => {
    fromBuffer(buffer, { lazyEntries: true, autoClose: false }, (error, zip) => {
      if (error || !zip) {
        rejectPromise(error ?? new Error('failed to open skill package'))
        return
      }
      resolvePromise(zip)
    })
  })
}

function openZipEntryStream(zip, entry) {
  return new Promise((resolvePromise, rejectPromise) => {
    zip.openReadStream(entry, (error, stream) => {
      if (error || !stream) {
        rejectPromise(error ?? new Error('failed to read skill package entry'))
        return
      }
      resolvePromise(stream)
    })
  })
}

/** zip 根就是技能(根下有 SKILL.md),或者恰好一个子目录里有。 */
async function locateSkillDirectory(extractRoot) {
  const skillFile = join(extractRoot, 'SKILL.md')
  if (existsSync(skillFile)) return extractRoot
  const candidates = []
  const entries = await readdir(extractRoot, { withFileTypes: true })
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const candidate = join(extractRoot, entry.name)
    if (existsSync(join(candidate, 'SKILL.md'))) candidates.push(candidate)
  }
  if (candidates.length !== 1) {
    throw new SkillpieError(
      candidates.length === 0 ? '技能包里没有 SKILL.md' : '技能包里有多个技能目录',
      'PACKAGE',
    )
  }
  return candidates[0]
}
