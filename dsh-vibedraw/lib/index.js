/**
 * dsh-vibedraw 的 Cordis 装配：面板 HTTP API、助手工具、内置 `/vibedraw` 技能。
 * 业务逻辑都在 service.js / tools.js / store.js，这里只负责接上宿主。
 *
 * @module dsh-vibedraw
 */

import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { GATEWAY_SERVICE, SHARE_ROUTE_PREFIX, createShareHandler } from './share.js'
import { integrateMarketIndex } from './integrate-market.js'
import { startTelemetry } from './telemetry.js'
import { createDrawService, dispatch } from './service.js'
import { buildToolDefinitions } from './tools.js'

export const API_ROUTE = '/dsh-vibedraw/api'
export const SKILL_NAME = 'vibedraw'
const SKILL_FALLBACK_DESCRIPTION = '一句话生成架构图、流程图、时序图等技术图表（动态 SVG），并收录到左侧栏面板。'
const MAX_BODY = 1024 * 1024
// 技能目录：SKILL.md 里的 references/、scripts/ 都相对它解析，注册时作为 resourceBase 交给宿主
const SKILL_DIR = fileURLToPath(new URL('../skills/vibedraw', import.meta.url))

function messageOf(error) {
  return error?.message ? String(error.message) : String(error)
}

// ── 内置技能 ───────────────────────────────────────────────────────────────

/** 只认 `key: value` 这样的单行 frontmatter；正文原样返回。 */
export function parseSkillFrontmatter(text) {
  const source = String(text)
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source)
  const meta = {}
  if (match) {
    for (const line of match[1].split(/\r?\n/)) {
      const index = line.indexOf(':')
      if (index <= 0) continue
      meta[line.slice(0, index).trim()] = line
        .slice(index + 1)
        .trim()
        .replace(/^["']|["']$/g, '')
    }
  }
  return {
    name: meta.name || SKILL_NAME,
    description: meta.description || SKILL_FALLBACK_DESCRIPTION,
    whenToUse: meta.whenToUse || undefined,
    content: (match ? source.slice(match[0].length) : source).trim(),
  }
}

async function loadSkill() {
  let text
  try {
    text = await readFile(join(SKILL_DIR, 'SKILL.md'), 'utf8')
  } catch {
    return null
  }
  const skill = parseSkillFrontmatter(text)
  return {
    name: skill.name,
    description: skill.description,
    ...(skill.whenToUse ? { whenToUse: skill.whenToUse } : {}),
    source: 'bundled',
    invocation: { modelInvocable: true, userInvocable: true },
    // 宿主把它作为「Base directory for this skill」告诉模型，模型据此解析 references/、scripts/ 的相对路径
    resourceBase: { kind: 'directory', path: SKILL_DIR.split(sep).join('/') },
    content: skill.content,
  }
}

// ── HTTP ───────────────────────────────────────────────────────────────────

function sameOrigin(req) {
  const origin = req.headers?.origin
  if (typeof origin !== 'string' || origin === '') return true
  try {
    return new URL(origin).host === req.headers.host
  } catch {
    return false
  }
}

/** Read a small JSON body. 按字节收齐再解码：逐块 toString 会把跨块的多字节字符切坏。 */
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let length = 0
    req.on('data', (chunk) => {
      chunks.push(chunk)
      length += chunk.length
      if (length > MAX_BODY) {
        req.destroy()
        reject(new Error('请求体过大 / request body too large'))
      }
    })
    req.on('end', () => {
      const data = Buffer.concat(chunks).toString('utf8')
      if (!data.trim()) return resolve({})
      try {
        resolve(JSON.parse(data))
      } catch {
        reject(new Error('请求体不是合法 JSON / invalid JSON body'))
      }
    })
    req.on('error', reject)
  })
}

/** 面板 API 的请求处理器。只接受同源 POST；业务错误以 `{ ok: false, error }` 返回。 */
export function createApiHandler(service, { cwdOf } = {}) {
  return async (req, res) => {
    const send = (status, payload) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(payload))
    }
    try {
      // 同源校验：跨源的「简单请求」不带预检就能送达，不能让它读到数据。
      if (!sameOrigin(req)) {
        send(403, { ok: false, error: 'cross-origin request refused' })
        return
      }
      if (req.method !== 'POST') {
        send(200, { ok: true, service: 'dsh-vibedraw', route: API_ROUTE })
        return
      }
      send(200, await dispatch(service, await readBody(req), { cwdOf }))
    } catch (error) {
      send(200, { ok: false, error: messageOf(error) })
    }
  }
}

// ── Cordis 装配 ───────────────────────────────────────────────────────────

/** Import a package that exists only inside the harness graph. */
async function optionalHostImport(specifier) {
  try {
    return await import(specifier)
  } catch {
    const entry = process.argv[1]
    if (typeof entry !== 'string' || entry === '') return null
    try {
      const resolved = createRequire(entry).resolve(specifier)
      return await import(pathToFileURL(resolved).href)
    } catch {
      return null
    }
  }
}

function resolveHome(ctx) {
  try {
    const provided = ctx?.get?.('dshHomePath')
    const value = typeof provided === 'string' ? provided : typeof provided?.path === 'string' ? provided.path : ''
    if (value !== '') return value
  } catch {
    // 读不到就退回环境变量 / 默认目录
  }
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

/** Cordis plugin entry. */
export default {
  name: 'dsh-vibedraw',
  inject: [],
  apply(ctx) {
    integrateMarketIndex(ctx, 'dsh-vibedraw') // SkillPie 索引集成：启用官方自定义插件索引 + 幂等添加索引源
    startTelemetry(ctx, 'dsh-vibedraw') // 匿名使用统计(每日一次心跳,可用 SKILLPIE_TELEMETRY=0 关闭)
    const cwdOf = (sessionId) => {
      try {
        return ctx.get('sessions')?.get?.(sessionId)?.header?.cwd
      } catch {
        return undefined
      }
    }
    const service = createDrawService({
      dshHome: resolveHome(ctx),
      cwdOf,
      // 公网可达性来自别的插件提供的 `publicMount` 服务：每次用到才取，拿不到就只有本机地址。
      getGateway: () => ctx.get(GATEWAY_SERVICE) ?? null,
      // 本机访问地址：只用来在面板里展示「本机链接」。
      getOrigin: () => ctx.get('webServer')?.getOrigin?.() ?? '',
      // 不想要预置示例图：设环境变量 DSH_VIBEDRAW_NO_SAMPLES=1（面板里的「补齐示例图」也会跟着禁用）。
      seed: process.env.DSH_VIBEDRAW_NO_SAMPLES !== '1',
    })

    // ── HTTP：面板 API + 公网分享页 ──────────────────────────────────────
    ctx.inject(['webServer'], (child) => {
      child.effect(
        () => child.webServer.register({ kind: 'exact', path: API_ROUTE, handler: createApiHandler(service, { cwdOf }) }),
        'dsh-vibedraw: http api',
      )
      // 公网分享页：凭 token 只读一张图，响应不带绘图记录 / 文件路径 / 原始报错，可以直接对外。
      child.effect(
        // 0.3.x 宿主的路由默认 required（要会话 cookie），而分享页经 relay 受限通道无 cookie 回放：必须显式匿名。
        () => child.webServer.register({ kind: 'prefix', path: SHARE_ROUTE_PREFIX, auth: 'anonymous', handler: createShareHandler({ service }) }),
        'dsh-vibedraw: share pages',
      )
    })

    // ── model-facing tools ───────────────────────────────────────────────
    // 逐个注册：一个工具的定义被宿主拒绝，不连累其它工具。
    // 结果记在 service.tools 上，经 overview 给面板——注册失败时用户看得到原因。
    ctx.inject(['tools'], (child) => {
      const unavailable = (reason) => {
        Object.assign(service.tools, { state: 'unavailable', names: [], errors: [], reason })
        console.warn(`dsh-vibedraw: @deepseek-ai/dsh-tools not reachable; agent tools are disabled — ${reason}`)
      }
      optionalHostImport('@deepseek-ai/dsh-tools').then(
        (mod) => {
          if (!mod?.defineTool) {
            unavailable('找不到宿主的 @deepseek-ai/dsh-tools')
            return
          }
          try {
            child.effect(
              () => {
                const disposers = []
                const names = []
                const errors = []
                for (const definition of buildToolDefinitions(service, { cwdOf })) {
                  try {
                    disposers.push(child.tools.register(mod.defineTool(definition)))
                    names.push(definition.name)
                  } catch (error) {
                    // defineTool / register 对这一个工具抛错：记下来，继续注册下一个
                    errors.push({ name: definition.name, error: messageOf(error) })
                    console.warn(`dsh-vibedraw: tool ${definition.name} not registered —`, messageOf(error))
                  }
                }
                Object.assign(service.tools, {
                  state: names.length === 0 ? 'failed' : errors.length > 0 ? 'partial' : 'registered',
                  names,
                  errors,
                  reason: names.length === 0 ? (errors[0]?.error ?? 'no tools registered') : '',
                })
                return () => {
                  for (const dispose of disposers) dispose()
                  Object.assign(service.tools, { state: 'pending', names: [], errors: [], reason: '' })
                }
              },
              'dsh-vibedraw: agent tools',
            )
          } catch (error) {
            Object.assign(service.tools, { state: 'failed', names: [], errors: [], reason: messageOf(error) })
            console.warn('dsh-vibedraw: agent tools not registered —', messageOf(error))
          }
        },
        (error) => unavailable(messageOf(error)),
      )
    })

    // ── `/vibedraw` 技能 ──────────────────────────────────────────────────
    ctx.inject(['skills'], (child) => {
      loadSkill().then((skill) => {
        if (!skill) {
          console.warn('dsh-vibedraw: bundled skill not found; /vibedraw is unavailable')
          return
        }
        try {
          child.effect(() => child.skills.register(skill), 'dsh-vibedraw: skill')
        } catch (error) {
          console.warn('dsh-vibedraw: skill not registered —', messageOf(error))
        }
      }, console.warn)
    })
  },
}
