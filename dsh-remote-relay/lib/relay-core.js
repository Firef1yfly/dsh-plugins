/**
 * dsh-remote-relay — relay core: code registry, per-code routes, bridging.
 *
 * The same core serves the server-side relay face (on dsh.skillpie.cn) and
 * the local direct mode. A host socket registers with an 8-digit code; the
 * core mounts the public surface for `/<code>` on the given webServer:
 *
 * - `gui` mode: transparently mounts the host's real DSH Web GUI
 *   under `/<code>/`. HTTP requests are stripped of the prefix, framed over
 *   the control channel, and served from the host's own web server over
 *   loopback; the GUI's single mux WebSocket (`/api/remote.mux`) is spliced
 *   byte-by-byte. Set-cookie lines are rewritten per code (name prefix
 *   `r<code>-`, `Path=/` → `Path=/<code>/`) so several hosts can share one
 *   relay origin without cookie collisions.
 *
 * - 公网挂载（受限通道）：`/s/<token>/…` 与别名 `/<code>/<看板名>/…` 都走 proxyScoped
 *   （只放行 GET/HEAD/POST、不带 cookie、不注入 GUI 脚本）。别名与 GUI 隧道共用
 *   `/<code>` 这个入口：先匹配挂载名，命中就走受限代理，其余照旧走 GUI。
 *
 * Registry: hosts keyed by hostId, codes kept unique; tokens stored hashed.
 * A host reconnecting with the correct token supersedes its stale socket;
 * an unknown hostId claims its id fresh (fail-closed, matching the built-in
 * relay's design) and receives a newly minted token.
 */
import { createHash, randomBytes } from 'node:crypto'
import { WebSocketServer } from 'ws'
import {
  PROTOCOL_VERSION,
  PROTOCOL_FEATURES,
  MOUNT_PUBLIC_PREFIX,
  isValidCode,
  hashToken,
  parseFrame,
  encodeBin,
  decodeBin,
  normalizeMountList,
  isReservedMountSlug,
  OWNER_API_PATH,
} from './protocol.js'
import { adaptSocket } from './ws-adapter.js'
import { fileRouteKey } from './file-route.js'

const HELLO_TIMEOUT_MS = 5_000
const OFFLINE_GRACE_MS = 10 * 60 * 1000
/**
 * 单个隧道 HTTP 请求的「无进展」超时：收到响应头或任一响应分片都会续期。
 * 以前是绝对 150 秒——大文件下载、长时间 SSE 只要总时长超过就会被切断；
 * 现在只惩罚「宿主一直没有新数据」的请求。
 */
const HTTP_OP_TIMEOUT_MS = 150_000
/** 分片很密时不必每片都重设定时器：距上次续期不足这个间隔就跳过。 */
const OP_TIMER_REARM_MIN_MS = 1_000
/**
 * 内容哈希命名的静态产物（Vite / webpack 的 `assets/<name>-<hash>.<ext>` 约定）：
 * 文件名即版本号，改了内容就换 URL。DSH 静态服务给它们的是 `no-cache`（每次都要
 * 复验），在隧道上每个复验都是一整趟宿主往返；这类资源改写成一年强缓存。
 * index / manifest / 图标等无哈希文件不在此列，保持宿主原策略。
 */
const HASHED_ASSET_RE = /(?:^|\/)assets\/(?:[^/]+\/)*[^/]+-[A-Za-z0-9_-]{8,16}\.[A-Za-z0-9]{1,8}$/
const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable'
/**
 * 内嵌主文档的长缓存：URL 上带 v=<版本>（版本 = 宿主发来的 </head> 之前那段的 sha1，覆盖了全部
 * 带版本号的脚本/样式引用）时才生效。内容变了版本就变，旧 URL 自然失效；远程机器升级后
 * 控制端经信息端点拿到新版本，拼出新地址。
 */
const EMBED_DOC_CACHE_CONTROL = 'public, max-age=31536000, immutable'
const EMBED_VERSION_RE = /^[a-f0-9]{12}$/
const MAX_REQUEST_BODY_BYTES = 64 * 1024 * 1024
/**
 * Inbound caps. Visitor frames carry POST bodies in HTTP chunking, so the
 * visitor cap stays at 8 MiB.
 *
 * 宿主帧的上限看的是**解压后**大小，而且 GUI 的 mux 文本帧（会话历史快照）是一帧一条
 * stream item、宿主网关不做分片：重对话打开时一次要拉几百条消息，单帧可达十几 MiB。
 * 超限帧会被 ws 以 1009 掐断整条控制链路（全部访客跟着掉线），所以上限必须留足余量。
 */
const MAX_HOST_FRAME_BYTES = 64 * 1024 * 1024
const MAX_HTML_INJECT_BYTES = 4 * 1024 * 1024
/**
 * 流式注入的缓冲终点：见到 `</head>`，`<base>` / `<head>` 要么已经出现、要么不会
 * 再出现，此时落点与整文档注入完全一致。
 */
const HEAD_END_RE = /<\/head\s*>/i
const MAX_VISITOR_FRAME_BYTES = 8 * 1024 * 1024
/**
 * 挂载别名（/<code>/<看板名>/）未命中的限速：看板名是给人读的、可以被枚举。GUI 没开的
 * 宿主每个来源 IP 每分钟只许猜这么多次；GUI 开着的宿主未命中会落到 GUI 隧道，这里管不到。
 */
const ALIAS_MISS_LIMIT = 60
const ALIAS_MISS_WINDOW_MS = 60 * 1000
/**
 * 客户端「远程设备」探测某台宿主机：GET /<code>/dsh-remote-relay-info → 是否在线、GUI 开关、
 * 展示名。持码即全量是既有模型，这里不额外暴露任何东西；猜码按来源 IP 限速。
 */
const HOST_INFO_PATH = '/dsh-remote-relay-info'
const INFO_PROBE_LIMIT = 120
/** 内嵌模式下写进 <title> 的设备别名（控制端给的）最长字符数。 */
const EMBED_TITLE_MAX = 60

/** 控制端传来的设备别名 → 可安全写进 <title> 的文本。 */
function embedTitleOf(raw) {
  if (typeof raw !== 'string') return ''
  const text = raw.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, EMBED_TITLE_MAX)
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}
/**
 * 公网挂载（受限通道 /s/<token>/）的上限。它只服务「单页公开」这类轻量页面，
 * 且直接面对任意访客，所以每个维度都比 GUI 隧道紧得多。
 */
const SCOPED_METHODS = new Set(['GET', 'HEAD', 'POST'])
const MAX_SCOPED_BODY_BYTES = 256 * 1024
const MAX_SCOPED_SUBPATH_LENGTH = 1024
const MAX_SCOPED_OPS_PER_HOST = 32
const MAX_SCOPED_OPS_PER_MOUNT = 16
const SCOPED_RATE_LIMIT = 300
const SCOPED_RATE_WINDOW_MS = 10_000
const SCOPED_TIMEOUT_MS = 120_000
/** 受限响应允许透回访客的响应头；其余（含 set-cookie）一律丢弃。 */
// 只透传内容协商与缓存相关的头，外加宿主自己的防嵌套策略；set-cookie 等一律不出公网。
const SCOPED_RESPONSE_HEADERS = new Set([
  'content-type', 'cache-control', 'content-language', 'content-disposition', 'etag', 'last-modified',
  'x-frame-options', 'content-security-policy',
])
const SCOPED_BASE_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }

/** 请求路径（已剥掉 /<code> 前缀）是否为内容哈希命名的静态产物。 */
export function isHashedAssetPath(pathname) {
  return typeof pathname === 'string' && HASHED_ASSET_RE.test(pathname)
}

export class RelayCore {
  constructor({ webServer, log = () => {}, maxVisitorsPerHost = 8, httpOpTimeoutMs = HTTP_OP_TIMEOUT_MS }) {
    this.webServer = webServer
    this.log = log
    this.maxVisitorsPerHost = maxVisitorsPerHost
    this.httpOpTimeoutMs = httpOpTimeoutMs
    /** hostId → host record */
    this.hosts = new Map()
    /** code → hostId */
    this.codeIndex = new Map()
    /** 挂载 token → hostId（跨宿主唯一；撞车即拒绝，和远程码防劫持同理） */
    this.mountIndex = new Map()
    // 两段长连接（宿主控制链路、访客 mux）都开 permessage-deflate：隧道请求头里
    // 剥掉了 accept-encoding（宿主桥接用 fetch 回环，只能拿到解压后的字节），
    // 没有这一层时 GUI 的几 MB 脚本与长 JSON 在两段连接上都是裸传。低于阈值的
    // 小帧（流式增量、心跳）不压缩，不增加逐帧延迟。
    const deflate = { threshold: 1024 }
    this.wss = new WebSocketServer({ noServer: true, maxPayload: MAX_VISITOR_FRAME_BYTES, perMessageDeflate: deflate })
    this.hostWss = new WebSocketServer({ noServer: true, maxPayload: MAX_HOST_FRAME_BYTES, perMessageDeflate: deflate })
    this.cmdSeq = 0
    this.timers = new Set()
    this.closed = false
    this.enterDisposers = []
    // 未知远程码兜底:webServer 的前缀匹配是「p 或 p/」语义,任何短于 8 字符
    // 的前缀都命中不了 /<code>/ 路径,所以无法用通配路由接管数字码;改为
    // ①独立输码页路由(供手动访问/边缘转发目标),②由 index.js 用
    // webServer.tapIndex 把守卫脚本注进服务器 SPA 文档——未知码路径命中的
    // 正是 SPA fallback 渲染的 index,守卫脚本据 pathname 弹输码框。
    try {
      this.enterDisposers.push(this.webServer.register({
        kind: 'prefix',
        path: '/dsh-remote-relay-enter',
        // 0.3.x 宿主的路由默认 required（要会话 cookie），访客手里没有：面向访客的路由
        // （/<code>、/s/<token>、输码页、mux 升级）都显式声明匿名；0.2.x 宿主忽略这个字段。
        auth: 'anonymous',
        handler: (req, res) => {
          try { this.serveEnter(req, res) } catch (error) {
            this.log('relay', `输码页请求失败（已隔离）: ${error?.message ?? error}`)
            try { res.writeHead(500).end() } catch { /* gone */ }
          }
        },
      }))
    } catch (error) {
      this.log('relay', `输码路由注册失败（已隔离）: ${error?.message ?? error}`)
    }
  }

  /**
   * Standalone code-entry page: `/dsh-remote-relay-enter?code=NNNNNNNN` renders the
   * dialog pre-flagged with that code as invalid; without a code it opens the
   * blank dialog. Also the redirect target for edge-level unknown-code rules.
   */
  serveEnter(req, res) {
    let code = ''
    try { code = new URL(req.url ?? '/', 'http://localhost').searchParams.get('code') ?? '' } catch { code = '' }
    const send = (status, body, headers = {}) => {
      if (res.headersSent) { try { res.destroy() } catch { res.end() } ; return }
      res.writeHead(status, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers })
      res.end(body)
    }
    const bad = /^[1-9]\d{7}$/.test(code) ? code : ''
    if (code !== '' && bad === '') {
      send(400, 'bad code\n', { 'Content-Type': 'text/plain; charset=utf-8' })
      return
    }
    send(200, this.enterHtml(bad), { 'Content-Type': 'text/html; charset=utf-8' })
  }

  /**
   * Code-entry page: shown for a well-formed but unknown remote code instead
   * of the SPA's 404. Asks the visitor for a valid code and forwards to
   * /<code>/, where the normal conceal+tunnel flow takes over — the entered
   * code never lingers in a form, and a live code behaves exactly like
   * opening its link for the first time.
   */
  enterHtml(badCode) {
    const hint = badCode
      ? `<div class="err">远程码 <code>${badCode}</code> 无效或宿主机未在线，请核对后重试。</div>`
      : ''
    return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>DeepSeek 远程访问</title>
<style>body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#101114;color:#e8eaed;font:14px/1.6 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
.card{width:min(360px,90vw);background:#1a1c21;border:1px solid #2a2d34;border-radius:14px;padding:28px 26px;box-sizing:border-box}
h1{margin:0 0 6px;font-size:16px;font-weight:600}.sub{margin:0 0 18px;font-size:12.5px;color:#9aa0a6}
.row{display:flex;gap:8px}
input{flex:1;min-width:0;background:#101114;border:1px solid #2a2d34;border-radius:8px;color:#e8eaed;padding:9px 12px;font:15px ui-monospace,Menlo,monospace;letter-spacing:.12em;outline:none}
input:focus{border-color:#6b84ff}
button{background:#4a5cff;border:0;border-radius:8px;color:#fff;padding:9px 16px;font:14px inherit;cursor:pointer}
button:hover{background:#5b6bff}
.err{margin-top:14px;font-size:12.5px;color:#ff8a80;word-break:break-all}code{font-family:ui-monospace,Menlo,monospace;color:#ffb4a9}
.tip{margin-top:16px;font-size:11.5px;color:#6b7078}</style></head>
<body><div class="card"><h1>DeepSeek 远程访问</h1><p class="sub">请输入 8 位远程码以连接对应的宿主机。</p>
${hint}
<form class="row"><input name="code" inputmode="numeric" autocomplete="off" maxlength="8" placeholder="12345678" autofocus><button type="submit">进入</button></form>
<div class="tip">远程码由宿主机属主面板提供，仅在宿主机在线时可用。</div></div>
<script>(function(){
var f=document.querySelector('form');var i=document.querySelector('input');
i.addEventListener('input',function(){i.value=i.value.replace(/\\D/g,'').slice(0,8)});
f.addEventListener('submit',function(ev){
  ev.preventDefault();
  var c=i.value;
  if(!/^[1-9]\\d{7}$/.test(c)){i.focus();return}
  location.assign('/'+c+'/');
});
i.focus();
})();</script></body></html>`
  }

  later(fn, ms) {
    const timer = setTimeout(() => {
      this.timers.delete(timer)
      if (!this.closed) fn()
    }, ms)
    this.timers.add(timer)
    return timer
  }

  disposeTimer(timer) {
    clearTimeout(timer)
    this.timers.delete(timer)
  }

  /** webServer upgrade handler for the host control channel. */
  acceptHostUpgrade(req, rawSocket, head) {
    if (this.closed) { rawSocket.destroy(); return }
    try {
      this.hostWss.handleUpgrade(req, rawSocket, head, (raw) => {
        const forwarded = typeof req.headers['x-forwarded-for'] === 'string'
          ? req.headers['x-forwarded-for'].split(',')[0].trim()
          : ''
        this.acceptHostSocket(adaptSocket(raw), forwarded)
      })
    } catch (error) {
      this.log('relay', `宿主升级失败（已隔离）: ${error?.message ?? error}`)
      try { rawSocket.destroy() } catch { /* gone */ }
    }
  }

  /** One host control frame, isolated from socket-listener exceptions. */
  onHostFrame(state, socket, data, fail, ip) {
      if (typeof data !== 'string') {
        // Binary: GUI splice payload (response chunk / ws bytes).
        if (!state.hostId) return
        const host = this.hosts.get(state.hostId)
        if (!host) return
        host.lastSeen = Date.now()
        const decoded = decodeBin(data)
        if (!decoded) return
        this.routeBin(host, decoded.meta, decoded.payload)
        return
      }
      const frame = parseFrame(data, MAX_HOST_FRAME_BYTES)
      if (!frame) {
        if (data.length > MAX_HOST_FRAME_BYTES) {
          this.log('relay', `dropped oversized host frame (${Math.round(data.length / 1024)} KiB)`)
        }
        return
      }
      if (frame.t === 'hello') {
        this.disposeTimer(state.helloTimer)
        const registeredId = this.registerHost(socket, frame, state.ip ?? '', fail)
        if (registeredId) state.hostId = registeredId
        return
      }
      if (!state.hostId) return
      const host = this.hosts.get(state.hostId)
      if (!host) return
      host.lastSeen = Date.now()
      if (frame.t === 'hb') {
        socket.send({ t: 'hb' })
        return
      }
      if (frame.t === 'mounts') {
        // 全量语义：宿主每次都发完整清单，中转面据此增删路由后回执。
        const mounts = this.reconcileMounts(host, normalizeMountList(frame.list))
        socket.send({ t: 'mounts', ok: true, mounts })
        return
      }
      if (frame.t === 'hres' || frame.t === 'hfail') this.routeHttp(host, frame)
      else if (frame.t === 'hend') this.finishHttp(host, frame.id)
      else if (frame.t === 'wok' || frame.t === 'wfail') this.routeSpliceControl(host, frame)
      else if (frame.t === 'wclose') this.finishSplice(host, frame)
      else if (frame.t === 'wdata-text') this.routeText(host, frame)
  }

  /** Accept one host end (already adapted: pipe end or ws adapter). */
  acceptHostSocket(socket, ip = '') {
    const state = { hostId: undefined, helloTimer: undefined, ip }
    const fail = (error) => {
      socket.send({ t: 'hello', v: PROTOCOL_VERSION, ok: false, error })
      this.later(() => socket.close(), 150)
    }
    state.helloTimer = this.later(() => {
      if (!state.hostId) fail('hello timeout')
    }, HELLO_TIMEOUT_MS)
    const offMessage = socket.onMessage((data) => {
      try {
        this.onHostFrame(state, socket, data, fail, state.ip)
      } catch (error) {
        this.log('relay', `宿主机帧处理异常（已隔离）: ${error?.message ?? error}`)
      }
    })
    // ws 遇到超限帧（RangeError: Max payload size exceeded）等错误会先 emit('error') 再关闭；
    // 不监听就是进程级未捕获异常，整个中转跟着退出。
    const offError = socket.onError?.((error) => {
      this.log('relay', `宿主机链路异常（已隔离）: ${error?.code ?? error?.message ?? error}`)
    })
    const offClose = socket.onClose(() => {
      this.disposeTimer(state.helloTimer)
      offMessage()
      offClose()
      offError?.()
      if (!state.hostId) return
      const host = this.hosts.get(state.hostId)
      if (!host || host.socket !== socket) return
      this.log('relay', `host offline: ${host.name} (${host.code})`)
      host.socket = undefined
      for (const op of host.httpOps.values()) {
        this.disposeTimer(op.timer)
        try { op.res.destroy() } catch { op.res.end() }
      }
      host.httpOps.clear()
      for (const splice of host.splices.values()) {
        try { splice.socket.close() } catch { try { splice.raw.terminate() } catch { /* gone */ } }
      }
      host.splices.clear()
      this.failScopedOps(host)
      // Keep the routes briefly so a reconnecting host reclaims them; a host
      // that stays away loses the registration after the grace window.
      host.offlineTimer = this.later(() => this.removeHost(host.hostId, 'offline grace elapsed'), OFFLINE_GRACE_MS)
    })
  }

  registerHost(socket, hello, ip, fail) {
    const hostId = typeof hello.hostId === 'string' ? hello.hostId.slice(0, 128) : ''
    const code = isValidCode(hello.code) ? hello.code : null
    if (!hostId || !code) return fail('invalid hello')
    const existing = this.hosts.get(hostId)
    const token = typeof hello.token === 'string' ? hello.token : ''
    if (existing) {
      if (token !== '' && hashToken(token) !== existing.tokenHash) {
        this.log('relay', `rejected host ${hostId}: token mismatch`)
        return fail('hostId already registered with a different token')
      }
      if (token === '' && existing.tokenHash !== '') {
        this.log('relay', `rejected host ${hostId}: empty token for known identity`)
        return fail('hostId already registered; token required')
      }
    }
    // Code anti-hijack: a live code bound to another host id never rebinds.
    const codeOwner = this.codeIndex.get(code)
    if (codeOwner !== undefined && codeOwner !== hostId && this.hosts.get(codeOwner)) {
      return fail('code already in use')
    }
    // 宿主换码时可申请换发 token（hello.renewToken）：旧 token 校验通过才换。换过之后，
    // 还拿着旧 token 的连接/身份副本再注册就是「token 不符」，再也顶不掉正主。
    const minted = token === '' || existing?.tokenHash !== hashToken(token) ||
      (hello.renewToken === true && existing?.tokenHash === hashToken(token))
    const newToken = minted ? randomBytes(24).toString('hex') : token
    if (existing?.offlineTimer) this.disposeTimer(existing.offlineTimer)
    if (existing?.socket && existing.socket !== socket) existing.socket.close()
    if (codeOwner !== undefined && codeOwner !== hostId) {
      // Old owner is gone (removeHost clears the index only for its own code;
      // reaching here means a stale index entry) — reclaim defensively.
      this.codeIndex.delete(code)
    }
    const host = existing ?? {
      hostId,
      httpOps: new Map(),
      scopedOps: new Map(),
      splices: new Map(),
      mounts: new Map(),
      slugIndex: new Map(),
      routes: [],
      fileKey: undefined,
      createdAt: Date.now(),
    }
    // 升级前就登记过的宿主记录没有这几张表，补上再用。
    host.scopedOps ??= new Map()
    host.mounts ??= new Map()
    host.slugIndex ??= new Map()
    if (existing) {
      for (const route of host.routes) route()
      host.routes = []
      // /<code> 前缀路由按这次 hello 的 gui 与挂载重新决定挂不挂（见 ensureCodeRoute）。
      this.disposeCodeRoute(host)
    }
    const previousCode = host.code
    host.code = code
    host.name = typeof hello.name === 'string' ? hello.name.slice(0, 80) : host.name
    host.dsh = typeof hello.dsh === 'string' ? hello.dsh.slice(0, 40) : host.dsh
    host.ip = ip
    host.fileKey = fileRouteKey(hostId)
    host.tokenHash = hashToken(newToken)
    host.socket = socket
    host.lastSeen = Date.now()
    this.hosts.set(hostId, host)
    this.codeIndex.set(code, hostId)
    if (previousCode && previousCode !== code && this.codeIndex.get(previousCode) === hostId) {
      this.codeIndex.delete(previousCode)
    }
    // 整套 GUI 是否对外由 hello.gui 决定（缺省为 true，老宿主行为不变）：
    // 只想公开几个挂载页面的宿主把它置为 false，/<code>/ 下就只剩挂载别名。
    const gui = hello.gui !== false
    host.gui = gui
    let mountResults = []
    try {
      if (gui) {
        // The GUI's single mux WebSocket only exists while the whole GUI is public;
        // the /<code> HTTP prefix itself is registered by ensureCodeRoute.
        host.routes.push(this.webServer.registerUpgrade({
          path: `/${code}/api/remote.mux`,
          auth: 'anonymous', // 访客路由，见 /dsh-remote-relay-enter 处注释
          handler: (req, upgradeSocket, head) => {
            try { this.acceptWsSplice(req, upgradeSocket, head, host) } catch (error) {
              this.log('relay', `访客升级失败（已隔离）: ${error?.message ?? error}`)
              try { upgradeSocket.destroy() } catch { /* gone */ }
            }
          },
        }))
      }
      // 公网挂载与 GUI 开关相互独立：清单是全量语义，每次 hello 都按它对齐。
      if (Array.isArray(hello.mounts)) mountResults = this.reconcileMounts(host, normalizeMountList(hello.mounts))
      // GUI 隧道与挂载别名共用 /<code> 这个入口：二者任一存在才挂。
      if (gui || host.mounts.size > 0) this.ensureCodeRoute(host)
    } catch (error) {
      this.log('relay', `route registration failed for ${code}: ${error?.message ?? error}`)
      for (const route of host.routes) { try { route() } catch { /* gone */ } }
      host.routes = []
      for (const token of [...host.mounts.keys()]) this.unmountScoped(host, token, 'route registration failed')
      this.disposeCodeRoute(host)
      this.codeIndex.delete(code)
      this.hosts.delete(hostId)
      return fail('route registration failed')
    }
    const mounted = mountResults.filter((item) => item.ok).length
    this.log('relay', `host registered: ${host.name} code=${code}${minted ? ' (token minted)' : ''}${gui ? '' : ' (gui off)'}${mountResults.length > 0 ? ` mounts=${mounted}/${mountResults.length}` : ''}`)
    socket.send({ t: 'hello', v: PROTOCOL_VERSION, ok: true, token: newToken, features: [...PROTOCOL_FEATURES], mounts: mountResults })
    return hostId
  }

  removeHost(hostId, reason) {
    const host = this.hosts.get(hostId)
    if (!host) return
    this.hosts.delete(hostId)
    if (this.codeIndex.get(host.code) === hostId) this.codeIndex.delete(host.code)
    if (host.offlineTimer) this.disposeTimer(host.offlineTimer)
    for (const route of host.routes) route()
    host.routes = []
    for (const token of [...host.mounts.keys()]) this.unmountScoped(host, token, reason)
    this.disposeCodeRoute(host)
    this.failScopedOps(host)
    host.socket?.close()
    for (const op of host.httpOps.values()) {
      this.disposeTimer(op.timer)
      try { op.res.destroy() } catch { op.res.end() }
    }
    host.httpOps.clear()
    for (const splice of host.splices.values()) {
      try { splice.socket.close() } catch { try { splice.raw.terminate() } catch { /* gone */ } }
    }
    host.splices.clear()
    this.log('relay', `host removed: ${host.name} (${host.code}) — ${reason}`)
  }

  /* ── scoped mounts: /s/<token>/… → host.prefix + 余段 ─────────────────── */

  /** 按 id 找在途请求：受限请求（`s` 开头）与 GUI 请求（`h` 开头）共用一个序号，不会撞。 */
  opOf(host, id) {
    if (typeof id !== 'string') return undefined
    return (id.startsWith('s') ? host.scopedOps.get(id) : undefined) ?? host.httpOps.get(id) ?? undefined
  }

  /**
   * `/<code>` 前缀路由：GUI 隧道与挂载别名（/<code>/<看板名>/）共用这一个入口，
   * 二者任一存在才挂；handler 里先匹配挂载名，其余按 host.gui 决定走 GUI 还是回 404。
   */
  ensureCodeRoute(host) {
    if (host.codeRoute) return
    const code = host.code
    host.codeRoute = this.webServer.register({
      kind: 'prefix',
      path: `/${code}`,
      auth: 'anonymous', // 访客路由，见 /dsh-remote-relay-enter 处注释
      handler: (req, res) => {
        try { this.proxyHttp(req, res, code, host) } catch (error) {
          this.log('relay', `代理请求失败（已隔离）: ${error?.message ?? error}`)
          try { res.writeHead(500).end() } catch { /* gone */ }
        }
      },
    })
  }

  disposeCodeRoute(host) {
    const dispose = host.codeRoute
    host.codeRoute = undefined
    if (!dispose) return
    try { dispose() } catch (error) { this.log('relay', `code route dispose failed: ${error?.message ?? error}`) }
  }

  /** 看板名能不能给这条挂载用：没给名字（只保留 token 地址）永远可以。 */
  slugProblem(host, slug, mount) {
    if (!slug || slug === mount?.slug) return null
    if (host.gui && isReservedMountSlug(slug)) return 'mount name is reserved'
    const owner = host.slugIndex.get(slug)
    if (owner && owner !== mount) return 'mount name already in use'
    return null
  }

  setMountSlug(host, mount, slug) {
    if (mount.slug === slug) return
    if (mount.slug && host.slugIndex.get(mount.slug) === mount) host.slugIndex.delete(mount.slug)
    mount.slug = slug
    if (slug) host.slugIndex.set(slug, mount)
  }

  /**
   * 全量对齐宿主的挂载清单：不在清单里的撤掉，已有的只更新前缀与看板名，新挂载的注册
   * `/s/<token>` 并挂别名 `/<code>/<看板名>/`。返回逐项回执，宿主据此知道哪个 token 被拒
   * （token 撞车、看板名被占或是保留名、路由失败）。
   */
  reconcileMounts(host, list) {
    const results = []
    const wanted = new Map()
    for (const item of list) if (!wanted.has(item.token)) wanted.set(item.token, item)
    for (const token of [...host.mounts.keys()]) {
      if (!wanted.has(token)) this.unmountScoped(host, token, 'not in mount list')
    }
    for (const [token, item] of wanted) {
      const existing = host.mounts.get(token)
      if (existing) {
        if (existing.prefix !== item.prefix) {
          existing.prefix = item.prefix
          this.log('relay', `mount ${token.slice(0, 6)}… of ${host.name} now points to ${item.prefix}`)
        }
        const problem = this.slugProblem(host, item.slug, existing)
        if (problem) { results.push({ token, ok: false, error: problem }); continue }
        if (existing.slug !== item.slug) this.log('relay', `mount ${token.slice(0, 6)}… of ${host.name} is now at /<code>/${item.slug || '…'}/`)
        this.setMountSlug(host, existing, item.slug)
        results.push({ token, ok: true })
        continue
      }
      const owner = this.mountIndex.get(token)
      if (owner !== undefined && owner !== host.hostId) {
        this.log('relay', `rejected mount ${token.slice(0, 6)}… of ${host.name}: token already bound to another host`)
        results.push({ token, ok: false, error: 'mount token already in use' })
        continue
      }
      const problem = this.slugProblem(host, item.slug, null)
      if (problem) {
        this.log('relay', `rejected mount ${token.slice(0, 6)}… of ${host.name}: ${problem}`)
        results.push({ token, ok: false, error: problem })
        continue
      }
      try {
        const mount = { token, prefix: item.prefix, slug: '', disposer: undefined, inflight: 0, windowStart: 0, count: 0 }
        mount.disposer = this.webServer.register({
          kind: 'prefix',
          path: `${MOUNT_PUBLIC_PREFIX}${token}`,
          auth: 'anonymous', // 访客路由，见 /dsh-remote-relay-enter 处注释
          handler: (req, res) => {
            try { this.proxyScoped(req, res, mount, host) } catch (error) {
              this.log('relay', `受限代理请求失败（已隔离）: ${error?.message ?? error}`)
              try { res.writeHead(500).end() } catch { /* gone */ }
            }
          },
        })
        host.mounts.set(token, mount)
        this.mountIndex.set(token, host.hostId)
        this.setMountSlug(host, mount, item.slug)
        this.ensureCodeRoute(host)
        results.push({ token, ok: true })
      } catch (error) {
        this.log('relay', `mount route registration failed for ${token.slice(0, 6)}…: ${error?.message ?? error}`)
        results.push({ token, ok: false, error: 'route registration failed' })
      }
    }
    return results
  }

  unmountScoped(host, token, reason = '') {
    const mount = host.mounts.get(token)
    if (!mount) return
    host.mounts.delete(token)
    this.setMountSlug(host, mount, '')
    if (this.mountIndex.get(token) === host.hostId) this.mountIndex.delete(token)
    this.failScopedOps(host, [...host.scopedOps.values()].filter((op) => op.mount === mount))
    try { mount.disposer?.() } catch (error) { this.log('relay', `mount route dispose failed: ${error?.message ?? error}`) }
    if (reason) this.log('relay', `mount ${token.slice(0, 6)}… of ${host.name} removed (${reason})`)
    // GUI 没开的宿主：最后一个挂载撤掉后 /<code>/ 也不该再有回应（回到「未知远程码」）。
    if (host.mounts.size === 0 && !host.gui) this.disposeCodeRoute(host)
  }

  /** 宿主掉线/撤挂时结束一批在途受限请求：没有回包来源了，直接给访客一个 503。 */
  failScopedOps(host, ops = host.scopedOps.values()) {
    for (const op of [...ops]) {
      this.closeScopedOp(host, op)
      op.done = true
      try {
        if (op.res.headersSent) op.res.end()
        else {
          op.res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SCOPED_BASE_HEADERS })
          op.res.end('{"ok":false,"error":"host offline"}')
        }
      } catch { try { op.res.destroy() } catch { /* gone */ } }
    }
  }

  closeScopedOp(host, op) {
    if (op.closed) return
    op.closed = true
    host.scopedOps.delete(op.id)
    this.disposeTimer(op.timer)
    op.mount.inflight = Math.max(0, op.mount.inflight - 1)
  }

  /** `/s/<token>` 之后的部分：'' 或 '/a/b'；含 `..`、反斜杠、双斜杠、百分号编码或超长 → null。 */
  scopedRest(pathname, token) {
    const head = `${MOUNT_PUBLIC_PREFIX}${token}`
    if (pathname === head) return ''
    if (!pathname.startsWith(head + '/')) return null
    return this.validScopedRest(pathname.slice(head.length))
  }

  validScopedRest(rest) {
    if (rest.length > MAX_SCOPED_SUBPATH_LENGTH) return null
    if (rest.includes('//') || rest.includes('\\') || rest.includes('%') || /\/\.\.(\/|$)/.test(rest)) return null
    return rest
  }

  /**
   * 挂载别名 `/<code>/<看板名>[/…]`：首段解码并归一化后是本宿主某个挂载的看板名时，
   * 返回 { mount, rest }（rest 是看板名之后的原文：'' 或 '/…'，由 proxyScoped 校验）。
   */
  mountAlias(host, pathname) {
    if (host.slugIndex.size === 0) return undefined
    const sub = this.stripPrefix(pathname, host.code)
    if (!sub.startsWith('/') || sub.startsWith('//')) return undefined
    const raw = sub.slice(1).split('/')[0]
    if (raw === '') return undefined
    let slug = ''
    try { slug = decodeURIComponent(raw).normalize('NFC') } catch { return undefined }
    const mount = host.slugIndex.get(slug)
    return mount ? { mount, rest: sub.slice(1 + raw.length) } : undefined
  }

  /**
   * GET /<code>/dsh-remote-relay-info：这台宿主机在不在线、GUI 开没开、展示名，以及内嵌主文档的版本（doc，中转面第一次发过这份文档后才有）。
   * 路由只在宿主机注册后存在，所以走到这里码一定有效；按来源 IP 限速防猜码。
   */
  serveHostInfo(req, res, host) {
    const send = (status, body, headers = {}) => {
      if (res.headersSent) { try { res.destroy() } catch { res.end() } ; return }
      res.writeHead(status, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers })
      res.end(req.method === 'HEAD' ? undefined : body)
    }
    const ip = this.clientIp(req) || 'unknown'
    if (!this.withinRate(host, 'infoHits', ip, INFO_PROBE_LIMIT)) {
      send(429, '{"ok":false,"error":"too many requests"}', { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': '60', ...SCOPED_BASE_HEADERS })
      return
    }
      send(200, JSON.stringify({ ok: true, online: host.socket !== undefined, gui: host.gui !== false, name: host.name ?? '', doc: typeof host.docVersion === 'string' ? host.docVersion : null }),
      { 'Content-Type': 'application/json; charset=utf-8', ...SCOPED_BASE_HEADERS })
  }

  /** 每 key（来源 IP）一个 ALIAS_MISS_WINDOW_MS 滑窗计数：未超 limit 记一次并放行。 */
  withinRate(host, bucket, key, limit) {
    const now = Date.now()
    host[bucket] ??= new Map()
    if (host[bucket].size > 5000) host[bucket].clear()
    let hit = host[bucket].get(key)
    if (!hit || now - hit.windowStart >= ALIAS_MISS_WINDOW_MS) {
      hit = { windowStart: now, count: 0 }
      host[bucket].set(key, hit)
    }
    hit.count += 1
    return hit.count <= limit
  }

  /**
   * GUI 没开的宿主：`/<code>/` 下除了挂载别名什么都没有。不列目录；看板名能被枚举，
   * 所以猜错的按来源 IP 限速。
   */
  refuseNonGui(host, req, res) {
    const page = (req.method === 'GET' || req.method === 'HEAD') && /text\/html/i.test(String(req.headers.accept ?? ''))
    const ip = this.clientIp(req) || 'unknown'
    const now = Date.now()
    host.aliasMiss ??= new Map()
    if (host.aliasMiss.size > 5000) host.aliasMiss.clear()
    let miss = host.aliasMiss.get(ip)
    if (!miss || now - miss.windowStart >= ALIAS_MISS_WINDOW_MS) {
      miss = { windowStart: now, count: 0 }
      host.aliasMiss.set(ip, miss)
    }
    miss.count += 1
    if (miss.count > ALIAS_MISS_LIMIT) {
      res.writeHead(429, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '60', ...SCOPED_BASE_HEADERS })
      res.end('too many requests\n')
      return
    }
    if (page) {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...SCOPED_BASE_HEADERS })
      res.end(req.method === 'HEAD' ? undefined : this.nonGuiHtml())
      return
    }
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SCOPED_BASE_HEADERS })
    res.end('{"ok":false,"error":"not found"}')
  }

  /** GUI 没开的宿主上访问未知路径时的说明页：只说「这里只有看板」，不透露有哪些。 */
  nonGuiHtml() {
    return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>页面不存在 / Not found</title><style>html,body{min-height:100%;margin:0}body{display:grid;place-items:center;background:#f5f6fa;color:#171a21;font:15px/1.6 system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}main{max-width:440px;padding:32px;text-align:center}h1{font-size:18px;margin:0 0 8px}p{margin:0;color:#6b7280}@media (prefers-color-scheme:dark){body{background:#0d111c;color:#e6eaf2}p{color:#8b94a7}}</style></head><body><main><h1>页面不存在</h1><p>这个地址下只有分享出来的看板页面，请使用分享给你的完整链接。</p><p>Only shared pages live under this address. Please use the full link you were given.</p></main></body></html>'
  }

  /** 访客 IP：取反向代理追加后的 X-Forwarded-For 最后一段（前面的可被访客伪造），否则取 socket 地址。 */
  clientIp(req) {
    const forward = req.headers['x-forwarded-for']
    const list = Array.isArray(forward) ? forward.join(',') : (typeof forward === 'string' ? forward : '')
    const candidate = list.split(',').pop().trim() || (typeof req.socket?.remoteAddress === 'string' ? req.socket.remoteAddress : '')
    return /^[0-9a-fA-F.:.[\] _-]{0,64}$/.test(candidate) ? candidate : ''
  }

  /**
   * 受限通道入口。与 GUI 隧道（proxyHttp）的每一处不同都是刻意的：
   * 只放行 GET/HEAD/POST、只转发 accept 与 content-type、不带任何 cookie/凭据、
   * 不做 HTML 注入、响应只透少数几个头并丢弃 set-cookie。
   */
  proxyScoped(req, res, mount, host, aliasRest) {
    let pathname = '/'
    let search = ''
    try {
      const url = new URL(req.url ?? '/', 'http://localhost')
      pathname = url.pathname
      search = url.search
    } catch { pathname = '/' }
    const headOnly = req.method === 'HEAD'
    const page = (req.method === 'GET' || headOnly) && /text\/html/i.test(String(req.headers.accept ?? ''))
    const send = (status, body, headers = {}) => {
      if (res.headersSent) { try { res.destroy() } catch { res.end() }; return }
      res.writeHead(status, { 'Cache-Control': 'no-store', ...SCOPED_BASE_HEADERS, ...headers })
      res.end(headOnly ? undefined : body)
    }
    const json = (status, error, headers = {}) =>
      send(status, JSON.stringify({ ok: false, error }), { 'Content-Type': 'application/json; charset=utf-8', ...headers })
    // 走别名（/<code>/<看板名>/…）时余段由调用方给出，这里做同一套校验。
    const rest = aliasRest === undefined ? this.scopedRest(pathname, mount.token) : this.validScopedRest(aliasRest)
    if (rest === null) { json(404, 'not found'); return }
    // 入口少了结尾斜杠（/69793432/示例看板、/s/<token>）：补上再进，页面里的相对地址才落得住。
    if (rest === '' && (req.method === 'GET' || req.method === 'HEAD')) {
      res.writeHead(302, { Location: `${pathname}/${search}`, 'Cache-Control': 'no-store', ...SCOPED_BASE_HEADERS })
      res.end()
      return
    }
    if (!SCOPED_METHODS.has(req.method)) {
      json(405, 'method not allowed', { Allow: 'GET, HEAD, POST' })
      return
    }
    // 限速：每个挂载一个 10 秒计数窗；再加每挂载/每宿主的在途上限。
    const now = Date.now()
    if (now - mount.windowStart >= SCOPED_RATE_WINDOW_MS) { mount.windowStart = now; mount.count = 0 }
    mount.count += 1
    if (mount.count > SCOPED_RATE_LIMIT || mount.inflight >= MAX_SCOPED_OPS_PER_MOUNT || host.scopedOps.size >= MAX_SCOPED_OPS_PER_HOST) {
      json(429, 'too many requests', { 'Retry-After': '5' })
      return
    }
    if (!host.socket) {
      if (page) send(503, this.scopedOfflineHtml(), { 'Content-Type': 'text/html; charset=utf-8' })
      else json(503, 'host offline')
      return
    }
    const id = `s${++this.cmdSeq}`
    const chunks = []
    let size = 0
    let done = false
    let failed = false
    // 请求体没收完就断了（超限销毁、访客撤回）：立刻释放占用的在途名额
    const abandon = () => {
      if (done || failed) return
      failed = true
      this.closeScopedOp(host, op)
      op.done = true
    }
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_SCOPED_BODY_BYTES) {
        if (!failed) { abandon(); json(413, 'payload too large'); req.destroy() }
        return
      }
      chunks.push(chunk)
    })
    req.on('error', abandon)
    req.on('close', () => { if (!done) abandon() })
    req.on('end', () => { done = true })
    const op = { id, scoped: true, mount, res, timer: undefined, done: false, closed: false }
    mount.inflight += 1
    host.scopedOps.set(id, op)
    op.timer = this.later(() => {
      if (!op.done) {
        this.closeScopedOp(host, op)
        op.done = true
        json(504, 'host response timeout')
      }
    }, SCOPED_TIMEOUT_MS)
    res.on('close', () => {
      if (!op.done && host.socket) host.socket.send({ t: 'habort', id })
    })
    const dispatch = () => {
      if (failed || this.closed || !host.socket) { this.closeScopedOp(host, op); return }
      const body = Buffer.concat(chunks)
      const h = {}
      if (typeof req.headers.accept === 'string' && req.headers.accept !== '') h.accept = req.headers.accept.slice(0, 512)
      const type = Array.isArray(req.headers['content-type']) ? req.headers['content-type'][0] : req.headers['content-type']
      if (typeof type === 'string' && type !== '') h['content-type'] = type.slice(0, 256)
      if (body.length > 0) h['content-length'] = String(body.length)
      const client = this.clientIp(req)
      if (client !== '') h['x-forwarded-for'] = client
      host.socket.send({ t: 'hreq', id, m: req.method, p: mount.prefix + rest + search, s: mount.token, h })
      if (body.length > 0) host.socket.sendRaw(encodeBin({ t: 'hchunk', id }, body))
      host.socket.send({ t: 'hend', id })
    }
    if (done) dispatch()
    else req.on('end', () => dispatch())
  }

  /** 受限请求的回包头：只透白名单内的头，补安全头，set-cookie 永远到不了访客。 */
  routeScopedHttp(host, frame, op) {
    if (frame.t === 'hfail') {
      this.closeScopedOp(host, op)
      op.done = true
      try {
        op.res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SCOPED_BASE_HEADERS })
        op.res.end('{"ok":false,"error":"host bridge failed"}')
      } catch { try { op.res.destroy() } catch { /* gone */ } }
      return
    }
    const source = frame.h ?? {}
    const status = Number.isInteger(frame.s) && frame.s >= 100 && frame.s <= 599 ? frame.s : 502
    const headers = { ...SCOPED_BASE_HEADERS }
    let framed = false
    for (const [name, value] of Object.entries(source)) {
      const lower = String(name).toLowerCase()
      if (/^(x-frame-options|content-security-policy)$/.test(lower)) framed = true
      if (!SCOPED_RESPONSE_HEADERS.has(lower)) continue
      headers[lower] = Array.isArray(value) ? value.join(', ') : String(value)
    }
    // 宿主自己没限制被嵌套时补一个：公开页不该被第三方站点套着做点击劫持。
    if (!framed) headers['X-Frame-Options'] = 'DENY'
    try {
      op.res.writeHead(status, headers)
    } catch (error) {
      this.log('relay', `bad scoped upstream response for ${op.mount.token.slice(0, 6)}…: ${error?.message ?? error}`)
      this.closeScopedOp(host, op)
      op.done = true
      try { op.res.destroy() } catch { op.res.end() }
    }
  }

  /** 宿主离线时给浏览器导航请求的提示页（JSON 请求回 503）。 */
  scopedOfflineHtml() {
    return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>页面暂时打不开 / Temporarily unavailable</title><style>html,body{min-height:100%;margin:0}body{display:grid;place-items:center;background:#f5f6fa;color:#171a21;font:15px/1.6 system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}main{max-width:440px;padding:32px;text-align:center}h1{font-size:18px;margin:0 0 8px}p{margin:0;color:#6b7280}@media (prefers-color-scheme:dark){body{background:#0d111c;color:#e6eaf2}p{color:#8b94a7}}</style></head><body><main><h1>页面暂时打不开</h1><p>发布这个页面的电脑当前不在线，请稍后再试。</p><p>This page is offline because the computer publishing it is away. Please try again later.</p></main></body></html>'
  }

  /* ── gui mode: transparent HTTP + WS splice ─────────────────────────── */

  stripPrefix(pathname, code) {
    if (pathname === `/${code}`) return '/'
    return pathname.slice(`/${code}`.length) || '/'
  }

  /** Strip the per-code prefix from visitor cookie names. */
  stripCodeCookies(header, code) {
    if (typeof header !== 'string' || header === '') return undefined
    const prefix = `r${code}-`
    const kept = []
    for (const segment of header.split(';')) {
      const pair = segment.trim()
      if (!pair) continue
      const at = pair.indexOf('=')
      if (at === -1) continue
      const name = pair.slice(0, at)
      if (!name.startsWith(prefix)) continue
      kept.push(`${name.slice(prefix.length)}=${pair.slice(at + 1)}`)
    }
    return kept.length > 0 ? kept.join('; ') : undefined
  }

  /** Prefix visitor cookie names and scope Path to the code mount. */
  rewriteSetCookie(line, code) {
    const prefix = `r${code}-`
    const at = line.indexOf('=')
    if (at === -1) return line
    let out = `${prefix}${line.slice(0, at)}=${line.slice(at + 1)}`
    out = out.replace(/Path=\/(?![^\s;])/i, `Path=/${code}/`)
    return out
  }

  offlineHtml(code) {
    return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="refresh" content="5"><script>(function(){try{localStorage.setItem('dsh-remote-relay-last-code','${code}');sessionStorage.setItem('dsh-remote-relay-last-code','${code}');if((location.search||'').indexOf('gui')===-1)history.replaceState(null,'','/')}catch(e){}})();</script>
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>远程控制 ${code}</title>
<style>body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:10px;background:#101114;color:#e8eaed;font:14px/1.6 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif}.big{font-size:17px}.hint{font-size:12.5px;color:#9aa0a6}code{font-family:ui-monospace,Menlo,monospace;color:#6b84ff}</style></head>
<body><div class="big">宿主机暂时离线</div><div class="hint">远程码 <code>${code}</code> 有效，但宿主机尚未连上中转站。页面会自动重试。</div></body></html>`
  }

  /**
   * Visitor-side URL shim. The proxied GUI and every plugin panel call
   * absolute same-origin paths (`/api/...`, `/dsh-<name>/...`), which only
   * resolve on the host's own origin. Under `/<code>/` every same-origin
   * http(s)/ws(s) request is rebased onto the prefix so it lands on the
   * relay's proxy route and splice mux instead of the SPA fallback. The
   * rule is path-agnostic — any plugin route rides it, so new plugins
   * never require changes to this file. Requests already riding the
   * prefix and non-same-origin URLs pass through untouched.
   * Injected into proxied HTML right after `<head>`; runs before app scripts.
   */
  visitorShimScript(code) {
    const prefix = JSON.stringify(`/${code}`)
    return `<script>(function(){
window.__DSH_REMOTE_VISITOR__=true;
try{localStorage.setItem('dsh-remote-relay-last-code',${JSON.stringify(code)})}catch(e){}
var P=${prefix};
function owned(p){return p===P||p.slice(0,P.length+1)===P+'/'}
function rebase(u){try{var x=new URL(u,location.href);if((x.protocol==='http:'||x.protocol==='https:'||x.protocol==='ws:'||x.protocol==='wss:')&&x.host===location.host&&!owned(x.pathname)){return P+x.pathname+x.search+x.hash}}catch(e){}return u}
function wrap(input){
  if(typeof input==='string')return rebase(input);
  if(input&&typeof input.href==='string')return rebase(input.href);
  if(input&&typeof input.url==='string'){var nu=rebase(input.url);return nu===input.url?input:new Request(nu,input)}
  return input;
}
var of=window.fetch;
window.fetch=function(input,init){try{return of(wrap(input),init)}catch(e){return of(input,init)}};
var OW=window.WebSocket;
window.WebSocket=class extends OW{constructor(u,p){u=wrap(typeof u==='string'?u:String(u));super(u,p)}};
})(/* dsh-remote-relay visitor shim */);</script>`
  }

  /**
   * Code concealment: remember the code, pin relative resolution to the
   * tunnel prefix (history.replaceState would change how `<base href="./">`
   * resolves), strip the code from the visible URL, and register the
   * origin-level service worker so later visits to the bare origin restore
   * the tunnel without the code ever reappearing in the address bar.
   * Injected right after `<base>`; runs before app scripts.
   */
  concealScript(code) {
    const codeJson = JSON.stringify(code)
    const prefixJson = JSON.stringify(`/${code}/`)
    return `<script>(function(){
window.__DSH_REMOTE_CONCEAL__=true;
try{
  var C=${codeJson};
  if((location.search||'').indexOf('gui')!==-1){try{sessionStorage.setItem('dsh-remote-relay-bypass','1')}catch(e){}return}
  var b=document.querySelector('base');
  if(b)b.setAttribute('href',${prefixJson});
  try{localStorage.setItem('dsh-remote-relay-last-code',C)}catch(e){}
  try{sessionStorage.setItem('dsh-remote-relay-last-code',C)}catch(e){}
  try{history.replaceState(null,'','/')}catch(e){}
  if(navigator.serviceWorker&&window.isSecureContext){
    navigator.serviceWorker.register('/dsh-remote-relay-sw.js?code='+C,{scope:'/'}).catch(function(){})
  }
}catch(e){}
})(/* dsh-remote-relay conceal */);</script>`
  }

  /**
   * Visitor-side "download file" menu patch. The host GUI's file menu
   * (OpenTargetButton) only hands paths to the host desktop; a remote
   * visitor has no way to save the file locally. This script watches for
   * that menu opening, prepends a "下载文件" item (styled after the native
   * menu rows) and serves the file through the host's `/dsh-remote-relay-file`
   * route via the tunnel.
   *
   * The absolute path comes from the preview header's PathLabel
   * (`[data-path-label]` holds it in `title`); as a fallback we tap mux
   * frames for the last path the app requested (openWorkspacePath /
   * workspacePathApplications payloads carry `"path":"…"`).
   * Injected last, after the visitor shim (its WebSocket wrapper stays).
   */
  /**
   * Visitor-side "download file" menu patch. The host GUI's file menu
   * (OpenTargetButton) only hands paths to the host desktop; a remote
   * visitor has no way to save the file locally. This script watches for
   * that menu opening, prepends a "下载文件" row and serves the file
   * through the host's `/dsh-remote-relay-file` route via the tunnel.
   *
   * Row construction: a deep clone of the first native row wrapper.
   * MenuRow wraps every `button[role=menuitem]` in a `div` and styles it
   * with hashed CSS-module classes — cloning the wrapper keeps font size,
   * icon column and alignment identical to the native rows; only the icon
   * glyph and the label text are swapped in afterwards.
   *
   * Path resolution, in order:
   * - document preview header: `[data-path-label]` carries the path in `title`;
   * - chat deliverable card (PresentedFileCard): its preview button's
   *   `title` holds the resolved absolute path — found via
   *   `[data-presented-file]`; the card's menu is fed over HTTP, so mux
   *   never sees this path;
   * - last resort: the last path an outgoing mux frame carried
   *   (openWorkspacePath / workspacePathApplications payloads).
   * Injected last, after the visitor shim (its WebSocket wrapper stays).
   */
  downloadMenuScript(code, key) {
    const codeJson = JSON.stringify(code)
    const keyJson = JSON.stringify(String(key ?? ''))
    return `<script>(function(){
window.__DSH_REMOTE_DOWNLOAD__=true;
try{
var C=${codeJson};var K=${keyJson};
var M=/显示文件位置|Show file location|ファイルの場所| ファイル位置| 파일 위치|Открыть расположение/;
var PATH_RE=/^([\\/~]|[A-Za-z]:[\\\\\\/])/;
function isPath(s){return typeof s==='string'&&s.length>1&&s.length<1024&&PATH_RE.test(s)&&s.indexOf('/')>-1}
var lastMux=null;
function notePath(p){if(isPath(p))lastMux={path:p,at:Date.now()}}
var OW=window.WebSocket;
window.WebSocket=class extends OW{constructor(u,p){super(u,p);var self=this;var s=super.send;
// tap outgoing mux frames for file paths (last resort when the DOM has none)
this.send=function(data){
  try{
    if(typeof data==='string'&&data.indexOf('"path"')>-1){
      var m=data.match(/"path"\\s*:\\s*"((?:[^"\\\\]|\\\\(?:u[0-9a-fA-F]{4}|.))*)"/);
      if(m){try{notePath(JSON.parse('"'+m[1]+'"'))}catch(e){}}
    }
  }catch(e){}
  return s.call(self,data)}
}};
function base(){return location.pathname.replace(new RegExp('^/'+C+'(/|$)'),'/')==='/'
  ? '/'+C : location.pathname.split('/').slice(0,2).join('/')}
var DL_ICON='<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2.2v7.6m0 0 2.8-2.8M8 9.8 5.2 7M3 12.6h10" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
function download(path){
  var url=base()+'/dsh-remote-relay-file?path='+encodeURIComponent(path);
  return fetch(url,{credentials:'omit',headers:{'x-dsh-remote-relay-key':K}}).then(function(r){
    if(!r.ok)throw new Error('HTTP '+r.status);
    var cd=r.headers.get('content-disposition')||'';
    var m=cd.match(/filename\\*=UTF-8''([^;]+)/i);
    var name=m?decodeURIComponent(m[1]):(path.split('/').pop()||'download');
    return r.blob().then(function(b){
      var a=document.createElement('a');a.href=URL.createObjectURL(b);a.download=name;
      document.body.appendChild(a);a.click();a.remove();
      setTimeout(function(){URL.revokeObjectURL(a.href)},30000);
    });
  });
}
// The search always starts from the menu trigger, never from the inserted
// row: the row sits in a portal, and walking up from it would end at
// document level where an unrelated preview's path label could win.
function findPath(el){
  for(var n=el,i=0;n&&i<8;i++,n=n.parentElement){
    if(!n.querySelector)continue;
    var lbl=n.querySelector('[data-path-label]');
    if(lbl){var t=lbl.getAttribute('title')||lbl.textContent;if(isPath(t))return t}
    var card=n.querySelector('[data-presented-file]');
    if(card){var c=card.querySelector('[title]');
      if(c){var t2=c.getAttribute('title');if(isPath(t2))return t2}}
  }
  return null;
}
// Split a native row button (MenuRow renders [span icon][span label],
// optional shortcut/check siblings) into its icon and label spans.
function rowSpans(btn){
  var icon=null,label=null,drop=[];
  var c=btn.children;
  for(var i=0;i<c.length;i++){var el=c[i];
    if(el.tagName==='SPAN'){
      if(el.querySelector&&(el.querySelector('svg')||el.querySelector('img'))){if(!icon)icon=el;else drop.push(el)}
      else if(!label)label=el;else drop.push(el);
    }else if(el.tagName!=='DIV'){drop.push(el)}
  }
  return {icon:icon,label:label,drop:drop};
}
function decorate(btn,zh){
  btn.removeAttribute('disabled');btn.removeAttribute('aria-disabled');
  btn.removeAttribute('aria-describedby');btn.removeAttribute('id');
  btn.setAttribute('data-dsh-remote-relay-dl-item','1');
  var sp=rowSpans(btn);
  for(var i=0;i<sp.drop.length;i++){if(sp.drop[i].parentNode)sp.drop[i].parentNode.removeChild(sp.drop[i])}
  if(sp.icon)sp.icon.innerHTML=DL_ICON;
  var label=sp.label;
  if(!label){label=document.createElement('span');btn.appendChild(label)}
  label.setAttribute('data-dsh-remote-relay-dl-item-label','1');
  label.textContent=zh?'下载文件':'Download file';
}
function bind(btn,zh,trigger){
  var busy=false;
  btn.addEventListener('click',function(ev){
    ev.preventDefault();ev.stopPropagation();
    if(busy)return;
    var path=trigger?findPath(trigger):null;
    if(!path&&lastMux&&Date.now()-(lastMux.at||0)<120000)path=lastMux.path;
    var t=btn.querySelector('[data-dsh-remote-relay-dl-item-label]')||btn;
    // Always give visible feedback: locate failure, progress, and network
    // failures each flash on the row label — a silent click reads as broken.
    var flash=function(msg,ms){
      var old=t.textContent;t.textContent=msg;
      setTimeout(function(){t.textContent=old},ms||1500);
    };
    if(!path){flash(zh?'无法定位文件':'Cannot locate file',1200);return}
    busy=true;
    var old=t.textContent;
    t.textContent=zh?'下载中…':'Downloading…';
    download(path).then(function(){
      busy=false;t.textContent=old;
      setTimeout(function(){t.textContent=zh?'下载文件':'Download file'},50);
    }).catch(function(err){
      busy=false;
      // 404 has two causes: the deliverable card outlived its file (chat
      // history keeps cards after the workspace copy is cleaned up), or the
      // host-side download route is missing entirely (older plugin versions
      // only mounted it at boot when remote access was already enabled — the
      // empty SPA-fallback body is the tell). Say which, not a generic failure.
      var notFound=String(err&&err.message||'').indexOf('404')>-1;
      t.textContent=notFound?(zh?'文件已不存在,或宿主插件较旧不支持下载(可能已被清理)':'File no longer exists, or the host plugin predates download support'):(zh?'下载失败,请重试':'Download failed');
      setTimeout(function(){t.textContent=zh?'下载文件':'Download file'},1800);
    });
  });
}
function patch(menu){
  var items=menu.querySelectorAll('[role=menuitem]');
  if(!items.length)return;
  // React may re-render the open menu (applications arrive async) and drop
  // the inserted row: only skip when the row is still in place, otherwise
  // fall through and re-clone it.
  var already=menu.querySelector('[data-dsh-remote-relay-dl-item]');
  if(already&&menu.contains(already))return;
  menu.setAttribute('data-dsh-remote-relay-dl','1');
  var first=items[0];
  // Trigger resolution, most-reliable first (rc.1 ground truth: the chevron
  // carries aria-haspopup + aria-expanded but NO aria-controls, and the menu
  // root id may be empty — so tiers 2/3 do the real work):
  //   1. aria-controls containing the menu id (forward-compatible contract);
  //   2. the open trigger: [data-open-target] [aria-haspopup][aria-expanded=true];
  //   3. proximity — closest [data-open-target] [aria-haspopup] to the popup.
  var trigger=null;
  var mid=menu.id||'';
  if(mid){var cands=document.querySelectorAll('[aria-controls]');
    for(var i=0;i<cands.length;i++){var v=(cands[i].getAttribute('aria-controls')||'').split(/\\s+/);
      if(v.indexOf(mid)>-1){trigger=cands[i];break}}}
  if(!trigger){
    var opens=document.querySelectorAll('[data-open-target] [aria-haspopup][aria-expanded="true"]');
    if(opens.length===1)trigger=opens[0];
    else if(opens.length>1){
      var mr=menu.getBoundingClientRect();var bg=1e18;
      for(var i=0;i<opens.length;i++){var x=opens[i].getBoundingClientRect();
        var dd=(x.left-mr.left)*(x.left-mr.left)+(x.top-mr.bottom)*(x.top-mr.bottom);
        if(dd<bg){bg=dd;trigger=opens[i]}}}}
  var hasReveal=false;
  for(var i=0;i<items.length;i++){if(M.test(items[i].textContent||'')){hasReveal=true;break}}
  // File-menu gate: reveal row, or a STRICTLY resolved open trigger inside a
  // file card. Proximity alone must never admit a menu — any random popup
  // (avatar menu…) sitting near a leftover file-card chevron would other‐
  // wise grow a bogus 下载文件 row.
  var isFile=hasReveal||(trigger&&trigger.closest&&trigger.closest('[data-open-target="file"]'));
  if(!isFile)return;
  if(!trigger){
    var any=document.querySelectorAll('[data-open-target] [aria-haspopup]');
    var mr2=menu.getBoundingClientRect();var bg2=1e18;
    for(var i=0;i<any.length;i++){var x2=any[i].getBoundingClientRect();
      var d2=(x2.left-mr2.left)*(x2.left-mr2.left)+(x2.top-mr2.bottom)*(x2.top-mr2.bottom);
      if(d2<bg2){bg2=d2;trigger=any[i]}}}
  var zh=(document.documentElement.lang||'').toLowerCase().indexOf('zh')===0;
  var parent=first.parentNode;
  if(parent&&parent!==menu&&parent.nodeType===1&&parent.getAttribute('role')!=='menu'){
    // Native rows live in a wrapper div (MenuRow itemWrap): clone the whole
    // wrapper so every hashed class — and thus size, padding, alignment — matches.
    var wrap=parent.cloneNode(true);
    var btn=wrap.querySelector?wrap.querySelector('button[role=menuitem]'):null;
    if(!btn&&wrap.tagName==='BUTTON')btn=wrap;
    if(!btn)return;
    decorate(btn,zh);
    parent.parentNode.insertBefore(wrap,parent);
    bind(btn,zh,trigger);
    return;
  }
  // Fallback: row rendered without a wrapper — clone the button itself.
  var btn2=first.cloneNode(true);
  decorate(btn2,zh);
  parent.insertBefore(btn2,first);
  bind(btn2,zh,trigger);
}
var mo=new MutationObserver(function(muts){
  for(var i=0;i<muts.length;i++){var add=muts[i].addedNodes;
    for(var j=0;j<add.length;j++){var n=add[j];
      if(!n||n.nodeType!==1)continue;
      var menus=n.matches&&n.matches('[role=menu]')?[n]:(n.querySelectorAll?n.querySelectorAll('[role=menu]'):[]);
      for(var k=0;k<menus.length;k++){try{patch(menus[k])}catch(e){}}
    }}
});
function start(){try{mo.observe(document.body,{childList:true,subtree:true})}catch(e){}}
if(document.body)start();else document.addEventListener('DOMContentLoaded',start);
// Menus already open before the observer started.
try{document.querySelectorAll('[role=menu]').forEach(patch)}catch(e){}
}catch(e){}
})(/* dsh-remote-relay download menu */);</script>`
  }

  /**
   * 注入访客 HTML 的全部脚本：地址栏摘除 + fetch/WebSocket 前缀 shim + 下载菜单。
   * embed（客户端内嵌模式）下不摘地址栏、不注册 Service Worker——文档地址就停在隧道
   * 前缀上，内嵌框刷新/重进都回到同一地址；改为跟随控制端应用的主题。
   */
  visitorScripts(host, embed) {
    let scripts = embed ? this.embedThemeScript(embed.theme) + this.embedBrandlessStyle() + this.embedDarwinStripStyle() + this.embedStateScript() : this.concealScript(host.code)
    scripts += this.visitorShimScript(host.code)
    if (typeof host.fileKey === 'string' && host.fileKey.length > 0) {
      scripts += this.downloadMenuScript(host.code, host.fileKey)
    }
    return scripts
  }

  /**
   * 内嵌模式的主题跟随：宿主 GUI 的明暗取自**被控端**的 Appearance 设置（body 上的
   * data-ds-dark-theme，由宿主的主题呈现器写入），与控制端当前主题未必一致。这里在应用
   * 启动前先把画布底色对齐，再盯住该属性：呈现器每次写回被控端的偏好都立刻改回来；
   * 控制端切换明暗时经 postMessage 通知（只认这一种消息）。只改这份文档，不动被控端设置。
   */
  embedThemeScript(theme) {
    if (theme !== 'dark' && theme !== 'light') return ''
    const dark = theme === 'dark' ? 'dark' : 'light'
    return `<script>(function(){
var W=${JSON.stringify(dark)};var BG=W==='dark'?'#151517':'#fff';
try{
  var st=document.createElement('style');st.textContent='html,body{background-color:'+BG+' !important}';document.head.appendChild(st);
  var apply=function(){
    document.documentElement.setAttribute('data-ds-theme-source',W);
    var d=W==='dark';
    if(document.body.hasAttribute('data-ds-dark-theme')!==d)document.body.toggleAttribute('data-ds-dark-theme',d)
  };
  var arm=function(){
    apply();
    new MutationObserver(apply).observe(document.body,{attributes:true,attributeFilter:['data-ds-dark-theme']});
    window.addEventListener('message',function(ev){
      var m=ev&&ev.data;if(!m||m.type!=='dsh-remote-relay:theme')return;
      W=m.theme==='dark'?'dark':'light';BG=W==='dark'?'#151517':'#fff';
      st.textContent='html,body{background-color:'+BG+' !important}';apply()
    })
  };
  if(document.body)arm();else document.addEventListener('DOMContentLoaded',arm);
}catch(e){}
})(/* dsh-remote-relay embed */);</script>`
  }

  /**
   * 内嵌模式收紧被控端侧栏的商标行：控制端窗口顶部已经有本机的标题栏带，商标行原高 60px
   * （商标上下各留 8px），收到 36px 就够——商标（鲸鱼 + deepseek + HARNESS）照常显示，
   * 「打开/收起侧栏」开关留在原位。收起成图标栏时商标本身就是展开开关，不动。
   * 类名是 CSS Modules 哈希值（`<hash>_logoRow`），按后缀匹配，不依赖哈希。
   * 曾把商标整行藏掉（省 24px 高度），用户要商标在：切到哪台机器上，得看得出是 DSH。
   */
  embedBrandlessStyle() {
    return '<style>/* dsh-remote-relay embed:brandless */'
      + 'div[class*="root"]:not([class*="collapsed"])>[class*="logoRow"]{height:36px!important;padding:0 0 0 8px!important;margin:0 0 8px!important}'
      + '</style>\n'
  }

  /**
   * 内嵌页面把自己的侧栏状态报给控制端（postMessage，目标 origin 限定为中转站自身）：
   * 控制端据此决定要不要在顶部让出标题栏带——被控端侧栏展开且商标行已去掉时，它左上角
   * 那一条是空的，宿主的红绿灯/「打开侧边栏」和设备浮标可以直接落在那里，远程界面的
   * 标题栏就贴到了窗口顶部。现在页面不再让位，这份状态用来给控制端贴左边的「切回本地」
   * 把手定位：anchorY 是被控端「收起/展开侧栏」按钮的垂直中心，把手与它对齐。
   */
  embedStateScript() {
    return '<script>/* dsh-remote-relay embed:state */(function(){try{'
      + 'var last=null;var post=function(){var el=document.querySelector("[data-sidebar-collapsed],[data-sidebar-drawer]");'
      + 'var c=el?1:0;'
      // anchorY：被控端「收起/展开侧栏」按钮的垂直中心（视口坐标），控制端据此把回本机的把手与它对齐。
      // tl：控制端是带红绿灯的 macOS 窗口（全屏没有）——此时被控端侧栏已整体下移，回报出去；
      // a：被控端「收起/展开侧栏」按钮的垂直中心，控制端的回本机把手与它对齐。
      + 'var tl=document.documentElement.getAttribute("data-dsh-remote-relay-darwin")==="1";'
      // a：被控端「收起/展开侧栏」按钮的垂直中心；n：被控端「新会话」按钮（展开态才有，收起成图标栏后是 36px 的图标）。
      // 控制端的「切回本地」把手固定在「新会话」正左方，与它垂直居中。
      + 'var mid=function(el){if(!el)return null;var b=el.getBoundingClientRect();return b.height?Math.round((b.top+b.height/2)*2)/2:null};'
      + 'var t=document.querySelector("[data-sidebar-toggle]");var a=mid(t);'
      + 'var n=document.querySelector("[class*=\"newSession\"]");var ny=n?mid(n):null,nx=n?Math.round(n.getBoundingClientRect().left):null;'
      + 'var k=c+"|"+a+"|"+tl+"|"+ny+"|"+nx;if(k===last)return;last=k;'
      + 'parent.postMessage({source:"dsh-remote-relay-embed",type:"state",brandless:true,sidebarCollapsed:c===1,anchorY:a,darwin:tl,newSessionY:ny,newSessionX:nx},location.origin)};'
      + 'new MutationObserver(post).observe(document.documentElement,{attributes:true,attributeFilter:["data-sidebar-collapsed","data-sidebar-drawer"],subtree:true});'
      // 字体/布局稳定后再投几次；侧栏宽度、窗口高度变化也会挪动「新会话」，一并盯住。
      + 'var later=function(){post();setTimeout(post,300);setTimeout(post,1200);setTimeout(post,3000)};'
      + 'if(window.addEventListener)window.addEventListener("resize",post);'
      + 'if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",later);else later();'
      + '}catch(e){}})();</script>\n'
  }

  /**
   * 控制端是 macOS 桌面端且处于窗口模式时，它的红绿灯浮在被控端侧栏的左上角（全屏没有红绿灯）。
   * 宿主自己的侧栏在这种情况下会顶部让出一条带（商标行下移）。这里照做——控制端在 <html> 上打
   * data-dsh-remote-relay-darwin 时，被控端侧栏的商标行下移 44px，正好落在红绿灯下面；商标保留，
   * 只是右端要让开宿主的「收起侧栏」开关。全屏时控制端把标记摘掉，样式失效。
   */
  embedDarwinStripStyle() {
    return '<style>/* dsh-remote-relay embed:darwin-strip */'
      + 'html[data-dsh-remote-relay-darwin] div[class*="root"]>[class*="logoRow"]{margin-top:44px!important;height:36px!important;padding:0 0 0 8px!important;margin-bottom:8px!important}'
      + '</style>\n'
  }

  embedTitle(buf, title) {
    const latin = buf.toString('latin1')
    const hit = /<title[^>]*>[^<]*<\/title>/i.exec(latin)
    if (!hit) return buf
    return Buffer.concat([
      Buffer.from(latin.slice(0, hit.index), 'latin1'),
      Buffer.from(`<title>${title}</title>`, 'utf8'),
      Buffer.from(latin.slice(hit.index + hit[0].length), 'latin1'),
    ])
  }

  /**
   * 流式注入的落点，与旧的整文档注入完全一致：`<base …>` 之后，否则 `<head …>`
   * 之后，都没有就前置。按 latin1（一字节一字符）扫描，索引即字节偏移，不解码
   * 宿主字节——分片边界落在多字节字符中间、或文档不是 UTF-8 都不会出错。
   */
  headInsertionIndex(buf) {
    const latin = buf.toString('latin1')
    const hit = /<base[^>]*>/i.exec(latin) ?? /<head[^>]*>/i.exec(latin)
    return hit ? hit.index + hit[0].length : 0
  }

  /** 在字节偏移 at 处插入访客脚本（脚本按 UTF-8 编码，宿主字节原样保留）。 */
  insertVisitorScripts(host, buf, at = 0, embed) {
    return Buffer.concat([buf.subarray(0, at), Buffer.from(this.visitorScripts(host, embed), 'utf8'), buf.subarray(at)])
  }

  /**
   * 隧道 HTTP 请求的无进展超时：收到响应头 / 任一分片都会续期（密集分片按
   * OP_TIMER_REARM_MIN_MS 节流）。到点仍未完成：没发过头就回 504，发过头只能断连。
   */
  armOpTimer(host, op, id, force = false) {
    const now = Date.now()
    const minRearm = Math.min(OP_TIMER_REARM_MIN_MS, Math.floor(this.httpOpTimeoutMs / 4))
    if (!force && op.timer && now - op.timerArmedAt < minRearm) return
    if (op.timer) this.disposeTimer(op.timer)
    op.timerArmedAt = now
    op.timer = this.later(() => {
      op.timer = undefined
      if (op.done) return
      host.httpOps.delete(id)
      op.done = true
      // 通知宿主放弃这个请求：否则它会把剩余响应继续灌进控制链路，拖慢别人的流量。
      try { host.socket?.send({ t: 'habort', id }) } catch { /* gone */ }
      if (op.res.headersSent) { try { op.res.destroy() } catch { op.res.end() } ; return }
      try {
        op.res.writeHead(504, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
        op.res.end('宿主机响应超时\n')
      } catch { try { op.res.destroy() } catch { /* gone */ } }
    }, this.httpOpTimeoutMs)
  }

  /**
   * HTML 流式注入：只缓冲到 `</head>` 出现为止（正常 `<head>` 只有几 KB），此时
   * 落点已可判定，插入脚本后立即写出，后续分片原样直通——文档首字节不必等整份
   * 传完。`</head>` 之前就超过 MAX_HTML_INJECT_BYTES 的极端文档按已有内容尽力
   * 落点后直通；文档结束仍没见 `</head>` 的由 finishHttp 整份落点。
   */
  feedHtml(host, op, payload) {
    const state = op.htmlInject
    if (state.streaming) { op.res.write(payload); return }
    state.parts.push(payload)
    state.size += payload.length
    const buffered = Buffer.concat(state.parts)
    state.parts = [buffered]
    if (state.size <= MAX_HTML_INJECT_BYTES && !HEAD_END_RE.test(buffered.toString('latin1'))) return
    state.streaming = true
    state.parts = []
    // 文档版本 = 宿主发来的这段（到 </head> 为止，含全部带版本号的脚本/样式引用）的 sha1。
    // 必须在任何注入之前算：设备别名和初始主题是按请求变的，不进版本，也不进被缓存的字节。
    if (op.embed) this.rememberDocVersion(host, buffered)
    // 压下的响应头在这里发：版本此刻已算出，和请求带的版本逐字比对。
    if (op.deferHead) {
      const dh = op.deferHead
      op.deferHead = undefined
      const fresh = this.docVersionOf(buffered)
      if (dh.status === 200 && fresh === op.embed.v) dh.headers['cache-control'] = EMBED_DOC_CACHE_CONTROL
      try { op.res.writeHead(dh.status, dh.headers) } catch { op.res.destroy(); return }
    }
    // 带对了版本的请求走长缓存：<title> 与初始主题不写进文档（标题由控制端设在 iframe
    // 元素上，主题由控制端加载后经 postMessage 推送）。没带版本的请求保持原样。
    const versioned = !!op.embed && typeof op.embed.v === 'string'
    if (op.embed && versioned) op.embed = { ...op.embed, theme: '', title: '' }
    // 内嵌模式下把 <title> 换成设备别名；只动已缓冲的这段，之后的分片照旧直通。
    const buf = op.embed && op.embed.title ? this.embedTitle(buffered, op.embed.title) : buffered
    op.res.write(this.insertVisitorScripts(host, buf, this.headInsertionIndex(buf), op.embed))
  }

  /**
   * 记下这台宿主机内嵌主文档的版本（见 feedHtml）。只在版本变化时写。
   */
  /** 文档版本：宿主发来的字节到 </head> 为止那段的 sha1 前 12 位；算不出来返回 null。 */
  docVersionOf(buf) {
    try {
      return createHash('sha1').update(buf.subarray(0, this.headEndIndex(buf))).digest('hex').slice(0, 12)
    } catch { return null }
  }

  rememberDocVersion(host, buf) {
    try {
    const v = this.docVersionOf(buf)
    if (host.docVersion !== v) host.docVersion = v
    } catch { /* 版本算不出来就当没有：请求方拿不到版本，不会走缓存 */ }
  }

  /** </head> 结束处的字节偏移；没有（整份文档都没等到 </head>）就取整段。 */
  headEndIndex(buf) {
    const hit = /<\/head[^>]*>/i.exec(buf.toString('latin1'))
    return hit ? hit.index + hit[0].length : buf.length
  }

  proxyHttp(req, res, code, host) {
    let pathname = '/'
    let search = ''
    let params
    try {
      const url = new URL(req.url ?? '/', 'http://localhost')
      pathname = url.pathname
      search = url.search
      params = url.searchParams
    } catch { pathname = '/' }
    const subpath = this.stripPrefix(pathname, code)
    const targetPath = subpath + search
    const readOnly = req.method === 'GET' || req.method === 'HEAD'
    const send = (status, body, headers = {}) => {
      if (res.headersSent) { try { res.destroy() } catch { res.end() } ; return }
      res.writeHead(status, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers })
      res.end(body)
    }
    if (pathname === `/${code}` && readOnly) {
      res.writeHead(302, { location: `/${code}/`, 'cache-control': 'no-store' })
      res.end()
      return
    }
    // 属主 API 只服务本机 GUI，经隧道来的一律 404：regenerate、set-enabled、公网挂载、
    // 远程设备表都在上面，持码访客不该摸得到。relay 会剥掉 Origin/Host 再转发，宿主侧的
    // 同源校验对隧道请求形同虚设（实测持码即可调用），所以必须在这里拦。
    if (subpath === OWNER_API_PATH || subpath.startsWith(OWNER_API_PATH + '/') || subpath.startsWith(OWNER_API_PATH + '?')) {
      send(404, '{"ok":false,"error":"not found"}\n', { 'Content-Type': 'application/json; charset=utf-8' })
      return
    }
    // 客户端「远程设备」探测：不依赖宿主机在线（离线时路由在宽限期内保留）。
    if (subpath === HOST_INFO_PATH && readOnly) { this.serveHostInfo(req, res, host); return }
    // 客户端内嵌模式：文档请求带 ?embed=1（可选 theme=dark|light、title=设备别名）。
    const embed = subpath === '/' && readOnly && params?.get('embed') === '1'
      ? {
        theme: params.get('theme') === 'dark' ? 'dark' : params.get('theme') === 'light' ? 'light' : '',
        title: embedTitleOf(params.get('title')),
        v: EMBED_VERSION_RE.test(params.get('v') ?? '') ? params.get('v') : null,
      }
      : undefined
    // 挂载别名 /<code>/<看板名>/… 优先于 GUI 隧道：同一个入口，走的是另一套受限规则。
    const alias = this.mountAlias(host, pathname)
    if (alias) { this.proxyScoped(req, res, alias.mount, host, alias.rest); return }
    // GUI 没开的宿主：/<code>/ 下除了挂载别名什么都没有。
    if (!host.gui) { this.refuseNonGui(host, req, res); return }
    if (!host.socket) {
      if (subpath === '/' && (req.method === 'GET' || req.method === 'HEAD')) {
        send(200, this.offlineHtml(code), { 'Content-Type': 'text/html; charset=utf-8' })
      } else {
        send(504, '宿主机离线\n', { 'Content-Type': 'text/plain; charset=utf-8' })
      }
      return
    }
    if (host.httpOps.size >= 64) {
      send(429, 'too many in-flight requests\n', { 'Content-Type': 'text/plain; charset=utf-8' })
      return
    }
    const id = `h${++this.cmdSeq}`
    // Buffer the request body (GUI uploads included), then frame it over.
    const chunks = []
    let size = 0
    let done = false
    let failed = false
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_REQUEST_BODY_BYTES) {
        if (!failed) { failed = true; send(413, 'payload too large\n', { 'Content-Type': 'text/plain; charset=utf-8' }) }
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('error', () => { failed = true })
    req.on('end', () => { done = true })
    const op = {
      res, timer: undefined, timerArmedAt: 0, done: false, method: req.method,
      // 请求路径是否为内容哈希命名的静态产物（见 HASHED_ASSET_RE）。
      immutable: isHashedAssetPath(subpath),
      embed,
    }
    host.httpOps.set(id, op)
    this.armOpTimer(host, op, id, true)
    res.on('close', () => {
      if (!op.done && host.socket) host.socket.send({ t: 'habort', id })
    })
    const dispatch = () => {
      if (failed || this.closed) { host.httpOps.delete(id); return }
      const body = Buffer.concat(chunks)
      host.socket.send({
        t: 'hreq',
        id,
        m: req.method,
        p: targetPath,
        h: {
          ...sanitize(req.headers, code),
          ...(body.length > 0 ? { 'content-length': String(body.length) } : {}),
        },
      })
      if (body.length > 0) host.socket.sendRaw(encodeBin({ t: 'hchunk', id }, body))
      host.socket.send({ t: 'hend', id })
    }
    if (done) dispatch()
    else req.on('end', () => dispatch())

    function sanitize(headers, cd) {
      const out = {}
      const drop = new Set(['host', 'origin', 'referer', 'connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'accept-encoding', 'content-length'])
      for (const [name, value] of Object.entries(headers)) {
        const lower = name.toLowerCase()
        if (drop.has(lower) || lower.startsWith('sec-')) continue
        if (lower === 'cookie') {
          const stripped = stripCookiesHeader(value, cd)
          if (stripped) out.cookie = stripped
          continue
        }
        out[lower] = Array.isArray(value) ? value.join(', ') : String(value)
      }
      return out
    }
    function stripCookiesHeader(header, cd) {
      if (typeof header !== 'string' || header === '') return undefined
      const prefix = `r${cd}-`
      const kept = []
      for (const segment of header.split(';')) {
        const pair = segment.trim()
        const at = pair.indexOf('=')
        if (at === -1) continue
        const name = pair.slice(0, at)
        if (!name.startsWith(prefix)) continue
        kept.push(`${name.slice(prefix.length)}=${pair.slice(at + 1)}`)
      }
      return kept.length > 0 ? kept.join('; ') : undefined
    }
  }

  routeHttp(host, frame) {
    const op = this.opOf(host, frame.id)
    if (!op) return
    if (op.scoped) { this.routeScopedHttp(host, frame, op); return }
    if (frame.t === 'hfail') {
      host.httpOps.delete(frame.id)
      this.disposeTimer(op.timer)
      op.done = true
      if (!op.res.headersSent) {
        op.res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
        op.res.end(`宿主机桥接失败: ${frame.error ?? 'unknown'}\n`)
      } else {
        try { op.res.destroy() } catch { op.res.end() }
      }
      return
    }
    const headers = { ...(frame.h ?? {}) }
    const setCookies = Array.isArray(frame.sc) ? frame.sc.map((line) => this.rewriteSetCookie(line, host.code)) : []
    if (setCookies.length > 0) headers['set-cookie'] = setCookies
    const contentType = String(headers['content-type'] ?? '')
    // 哈希命名的静态产物：宿主的 no-cache 意味着每次打开都逐个复验（每个一整趟隧道
    // 往返）；文件名即版本，改成长期强缓存。304 同样改写，让浏览器更新已缓存条目的
    // 策略。要求带 ETag，确认是静态文件服务发出的响应而非应用路由。
    if (
      op.immutable && (frame.s === 200 || frame.s === 304) &&
      typeof headers.etag === 'string' && headers.etag !== '' &&
      !/text\/html/i.test(contentType)
    ) {
      headers['cache-control'] = IMMUTABLE_CACHE_CONTROL
    }
    // HTML 响应要注入访客脚本（GET/HEAD 才有 body）。注入会改变字节数，宿主的
    // content-length 必须去掉，交给 Node 按分块发送。
    if ((op.method === 'GET' || op.method === 'HEAD') && /text\/html/i.test(contentType)) {
      op.htmlInject = { parts: [], size: 0, streaming: false }
      delete headers['content-length']
      // 内嵌主文档带版本：缓存与否取决于这份文档的真实版本，而版本要等正文（到 </head>）到了才
      // 算得出来。响应头不能提前发——否则宿主刚升级、控制端还拿旧版本来的那次请求，会因为「上次
      // 记下的版本」恰好相等而被标成长缓存，浏览器就把旧页面钉死了。所以把响应头压到 feedHtml 里，
      // 算出版本、比对之后再发（没等到 </head> 就结束的由 finishHttp 补发）。
      if (op.embed && typeof op.embed.v === 'string') {
        op.deferHead = { status: frame.s ?? 502, headers }
        this.armOpTimer(host, op, frame.id)
        return
      }
    }
    // ↓ 对所有响应生效（HTML、JSON、404…），必须在上面那个 if 之外。
    try {
      op.res.writeHead(frame.s ?? 502, headers)
      this.armOpTimer(host, op, frame.id)
    } catch (error) {
      this.log('relay', `bad upstream response for ${host.code}: ${error?.message ?? error}`)
      host.httpOps.delete(frame.id)
      this.disposeTimer(op.timer)
      op.done = true
      try { op.res.destroy() } catch { op.res.end() }
    }
  }

  finishHttp(host, id) {
    const op = this.opOf(host, id)
    if (!op) return
    if (op.scoped) {
      this.closeScopedOp(host, op)
      op.done = true
      try { op.res.end() } catch { /* gone */ }
      return
    }
    host.httpOps.delete(id)
    this.disposeTimer(op.timer)
    op.done = true
    try {
      if (op.htmlInject) {
        // 带版本的请求把响应头压到了 feedHtml；文档没等到 </head> 就结束时它还没发——这里补上，
        // 不算版本、不给缓存（整份都没分类完，不能为它的版本作保）。
        if (op.deferHead) {
          const dh = op.deferHead
          op.deferHead = undefined
          try { op.res.writeHead(dh.status, dh.headers) } catch { op.res.destroy(); return }
        }
        const state = op.htmlInject
        // 文档已结束仍没见到 </head>：按整份文档落点（等价于旧的整文档注入）。
        if (!state.streaming) {
          let whole = Buffer.concat(state.parts)
          if (op.embed && op.embed.title) whole = this.embedTitle(whole, op.embed.title)   // 版本化请求的 title 已在 feedHtml 里清空
          op.res.write(this.insertVisitorScripts(host, whole, this.headInsertionIndex(whole), op.embed))
        }
        op.res.end()
      } else {
        op.res.end()
      }
    } catch { op.res.destroy() }
  }

  routeText(host, frame) {
    if (frame.t !== 'wdata-text' || typeof frame.text !== 'string') return
    const splice = host.splices.get(frame.id)
    // The visitor socket is a WebSocket: send a ws text frame, never raw bytes.
    if (splice && !splice.closed) splice.socket.sendText(frame.text)
  }

  routeBin(host, meta, payload) {
    if (meta.t === 'hchunk') {
      const op = this.opOf(host, meta.id)
      if (!op || op.res.writableEnded) return
      // 受限响应不缓冲不注入：收到的字节原样写给访客。
      if (op.scoped) { op.res.write(payload); return }
      this.armOpTimer(host, op, meta.id)
      if (op.htmlInject) { this.feedHtml(host, op, payload); return }
      op.res.write(payload)
      return
    }
    if (meta.t === 'wdata') {
      const splice = host.splices.get(meta.id)
      // The visitor socket is a WebSocket: send a ws binary frame, never raw bytes.
      if (splice && !splice.closed) splice.socket.sendRaw(payload)
    }
  }

  acceptWsSplice(req, rawSocket, head, host) {
    if (this.closed || !host) { rawSocket.destroy(); return }
    const origin = req.headers.origin
    if (typeof origin === 'string' && origin !== '') {
      let sameOrigin = false
      try { sameOrigin = new URL(origin).host === req.headers.host } catch { sameOrigin = false }
      if (!sameOrigin) { rawSocket.destroy(); return }
    }
    if (host.splices.size >= this.maxVisitorsPerHost) {
      this.log('relay', `splice rejected on ${host.code}: visitor cap`)
      rawSocket.destroy()
      return
    }
    let target = '/api/remote.mux'
    try {
      const url = new URL(req.url ?? '/', 'http://localhost')
      target = this.stripPrefix(url.pathname, host.code) + url.search
    } catch { target = '/api/remote.mux' }
    const subpath = target
    const id = `s${++this.cmdSeq}`
    const splicedHeaders = sanitizeUpgradeHeaders(req.headers, host.code)
    function sanitizeUpgradeHeaders(headers, cd) {
      const out = {}
      const drop = new Set(['host', 'origin', 'referer', 'connection', 'upgrade', 'sec-websocket-key', 'sec-websocket-version', 'sec-websocket-extensions', 'sec-websocket-protocol'])
      for (const [name, value] of Object.entries(headers)) {
        const lower = name.toLowerCase()
        if (drop.has(lower) || lower.startsWith('sec-')) continue
        if (lower === 'cookie') {
          const prefix = `r${cd}-`
          const kept = []
          for (const segment of String(value).split(';')) {
            const pair = segment.trim()
            const at = pair.indexOf('=')
            if (at === -1) continue
            const cname = pair.slice(0, at)
            if (!cname.startsWith(prefix)) continue
            kept.push(`${cname.slice(prefix.length)}=${pair.slice(at + 1)}`)
          }
          if (kept.length > 0) out.cookie = kept.join('; ')
          continue
        }
        out[lower] = Array.isArray(value) ? value.join(', ') : String(value)
      }
      return out
    }
    this.wss.handleUpgrade(req, rawSocket, head, (raw) => {
      const socket = adaptSocket(raw)
      const splice = { raw, socket, closed: false }
      host.splices.set(id, splice)
      // 同宿主链路：访客发出超限帧时 ws 先 emit('error') 再关闭，必须有人接住。
      const offError = socket.onError?.((error) => {
        this.log('relay', `splice ${id} 异常（已隔离）: ${error?.code ?? error?.message ?? error}`)
      })
      if (!host.socket) {
        socket.close()
        host.splices.delete(id)
        offError?.()
        return
      }
      host.socket.send({ t: 'wopen', id, p: subpath, h: splicedHeaders })
      this.log('relay', `splice ${id} opened on ${host.code}: ${subpath}`)
      const offMessage = socket.onMessage((data) => {
        try {
          if (!host.socket) return
          // The adapter hands through Buffers for binary and strings for text.
          if (Buffer.isBuffer(data)) host.socket.sendRaw(encodeBin({ t: 'wdata', id }, data))
          else host.socket.send({ t: 'wdata-text', id, text: data })
        } catch (error) {
          this.log('relay', `访客帧处理异常（已隔离）: ${error?.message ?? error}`)
        }
      })
      const offClose = socket.onClose(() => {
        offMessage()
        offClose()
        offError?.()
        if (splice.closed) return
        splice.closed = true
        host.splices.delete(id)
        if (host.socket) host.socket.send({ t: 'wclose', id, code: 1001, reason: '' })
        this.log('relay', `splice ${id} closed on ${host.code}`)
      })
    })
  }

  routeSpliceControl(host, frame) {
    const splice = host.splices.get(frame.id)
    if (!splice) return
    if (frame.t === 'wfail') {
      splice.closed = true
      host.splices.delete(frame.id)
      try { splice.socket.close(1014, 'upstream failed') } catch { splice.raw.destroy() }
      this.log('relay', `splice ${frame.id} failed: ${frame.error ?? 'unknown'}`)
    }
    // wok needs no relay-side action; splice is already bidirectional.
  }

  finishSplice(host, frame) {
    const splice = host.splices.get(frame.id)
    if (!splice) return
    splice.closed = true
    host.splices.delete(frame.id)
    try { splice.socket.close(frame.code ?? 1000, frame.reason ?? '') } catch { try { splice.raw.destroy() } catch { /* gone */ } }
  }

  detachAll() {
    this.closed = true
    for (const dispose of this.enterDisposers) { try { dispose() } catch { /* gone */ } }
    this.enterDisposers = []
    for (const timer of this.timers) clearTimeout(timer)
    this.timers.clear()
    for (const hostId of [...this.hosts.keys()]) this.removeHost(hostId, 'relay shutting down')
    this.wss.close()
    this.hostWss.close()
  }

  status() {
    return {
      hosts: [...this.hosts.values()].map((host) => ({
        hostId: host.hostId,
        code: host.code,
        name: host.name,
        dsh: host.dsh,
        online: host.socket !== undefined,
        visitors: host.splices.size,
        gui: host.gui !== false,
        mounts: [...host.mounts.values()].map((mount) => ({ token: mount.token, prefix: mount.prefix, slug: mount.slug })),
        createdAt: host.createdAt,
      })),
    }
  }
}

export { PROTOCOL_VERSION }

/**
 * Origin-level service worker served at /dsh-remote-relay-sw.js. It reads its own
 * scriptURL query for the code and, from then on, intercepts navigations to
 * the bare origin (which belong to the relay's authenticated GUI and 401 for
 * visitors) and serves the tunnel under /<code>/ instead — the address bar
 * keeps showing the bare origin. Carriers of the relay server's own session
 * cookie (`dsh-auth-…`) pass through untouched, so the relay owner's GUI is
 * never hijacked, and `?gui` is a manual escape.
 */
export function serviceWorkerScript() {
  return `/* dsh-remote-relay visitor restore worker */
var CODE='';
try{CODE=new URL(self.location.href).searchParams.get('code')||''}catch(e){}
var CODE_RE=/^\\/([1-9]\\d{7})(\\/|$)/;
self.addEventListener('install',function(e){self.skipWaiting()});
self.addEventListener('activate',function(e){e.waitUntil(self.clients.claim())});
self.addEventListener('fetch',function(event){
  try{
    var req=event.request;
    if(req.method!=='GET')return;
    if(req.mode!=='navigate')return;
    var url=new URL(req.url);
    if(url.origin!==self.location.origin)return;
    if((url.search||'').indexOf('gui')!==-1)return;
    if((req.headers.get('cookie')||'').indexOf('dsh-auth-')!==-1)return;
    /* Unknown-code guard: an 8-digit path that answers 404 (no live host)
       gets the code-entry dialog instead of the bare 404 page. */
    var cm=url.pathname.match(CODE_RE);
    if(cm){
      event.respondWith((async function(){
        var probe;
        try{probe=await fetch(new Request(req.url,{method:'HEAD',cache:'no-store'}))}catch(e){return fetch(req)}
        if(probe&&probe.status===404){
          try{return await fetch('/dsh-remote-relay-enter?code='+cm[1],{cache:'no-store'})}catch(e){return fetch(req)}
        }
        return fetch(req);
      })());
      return;
    }
    if(url.pathname!=='/'&&url.pathname!=='')return;
    if(!/^[1-9]\\d{7}$/.test(CODE))return;
    event.respondWith((async function(){
      var up;
      try{up=await fetch('/'+CODE+'/',{cache:'no-store'})}catch(e){return}
      if(up.status===404){
        try{return await fetch('/dsh-remote-relay-enter?code='+CODE,{cache:'no-store'})}catch(e){return fetch(req)}
      }
      var ct=up.headers.get('content-type')||'';
      if(ct.indexOf('text/html')===-1)return up;
      var text=await up.text();
      if(text.indexOf('__DSH_REMOTE_VISITOR__')===-1)return fetch(req);
      return new Response(text,{status:up.status,statusText:up.statusText,headers:up.headers});
    })());
  }catch(e){}
});
`
}

export function serveServiceWorker(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/javascript; charset=utf-8',
    'Cache-Control': 'no-store',
    'Service-Worker-Allowed': '/',
  })
  res.end(serviceWorkerScript())
}
