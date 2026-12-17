
/**
 * dsh-remote-relay — Cordis entry (both roles in one activation).
 *
 * Host role (default off): dials the configured relay origin (e.g.
 * wss://dsh.skillpie.cn) over one outbound WebSocket and registers this
 * machine's 8-digit code. Visitors opening `https://<relay>/<code>/` use
 * this machine's real DSH Web GUI through the tunnel.
 * With `direct: true` the same surface also mounts locally at `/<code>`
 * (LAN / loopback use and end-to-end testing without a relay).
 *
 * Relay role (`relay.enabled`, for a server-side profile such as
 * dsh.skillpie.cn): mounts `/dsh-remote-relay/host` for host registrations and
 * serves `/<code>/` for registered hosts. The registry keeps token hashes
 * only; GUI traffic rides spliced frames the relay never interprets.
 *
 * Identity (code / hostId / token) persists as a credential record
 * `dsh-remote-relay/identity` (GrantRecord payload); an explicit `code` in the
 * row config pins it instead. The runtime on/off switch persists in the same
 * record (`enabled`): after a DSH restart the link auto-resumes when it was
 * left on. The code only ever changes through the regenerate owner action —
 * a failed or unavailable credentials read keeps the session on a temporary
 * identity and never overwrites the stored record.
 *
 * Owner panel: same-origin JSON API at /dsh-remote-relay/api behind the web GUI's
 * own session auth (status / regenerate / toggles), consumed by the client
 * half's sidebar panel. Host roles only — a relay-only server row mounts no
 * owner API.
 */
import os from 'node:os'
import { HOST_UPGRADE_PATH, OWNER_API_PATH, PROTOCOL_VERSION, generateCode, generateId, isValidCode } from './protocol.js'
import { GuiBridge } from './bridge.js'
import { createPeerAdmission } from './peer-admission.js'
import { RelayLink } from './remote.js'
import { RelayCore, serveServiceWorker } from './relay-core.js'
import { registerFileRoute, fileRouteKey } from './file-route.js'
import { createPipePair } from './pipe.js'
import { LinkPeer, ScopeBridge } from './scope-bridge.js'
import { MOUNTS_CREDENTIAL_KEY, MountRegistry, PUBLIC_MOUNT_SERVICE, createPublicMountService } from './public-mount.js'
import { DEVICES_CREDENTIAL_KEY, MAX_DEVICES, DeviceStore, parseCodeInput, probeRemote, relayOrigin } from './devices.js'
import { integrateMarketIndex } from './integrate-market.js'
import { startTelemetry } from './telemetry.js'

const DEFAULT_RELAY_URL = 'wss://dsh.skillpie.cn'
const CREDENTIAL_KEY = 'dsh-remote-relay/identity'
const MAX_BODY = 32 * 1024

/* ── config ──────────────────────────────────────────────────────────── */

/** One issue in the Standard Schema config vocabulary. */
const issue = (message, ...path) => ({ message, path: path.length ? path : undefined })

function bool(value, fallback) {
  if (value === undefined || value === null) return fallback
  if (typeof value === 'boolean') return value
  return null
}

export const Config = {
  '~standard': {
    version: 1,
    vendor: 'dsh-remote-relay',
    validate(input) {
      if (input === undefined || input === null) return { value: {} }
      if (typeof input !== 'object' || Array.isArray(input)) return { issues: [issue('expected an object')] }
      const issues = []
      const value = {}
      const bools = [
        ['enabled', false],
        ['direct', false],
      ]
      for (const [key, fallback] of bools) {
        const parsed = bool(input[key], fallback)
        if (parsed === null) issues.push(issue('expected a boolean', key))
        else value[key] = parsed
      }
      if (input.relayUrl !== undefined) {
        if (typeof input.relayUrl !== 'string' || !input.relayUrl.trim()) {
          issues.push(issue('expected a ws(s):// or http(s):// origin', 'relayUrl'))
        } else {
          try {
            const url = new URL(input.relayUrl.trim())
            if (!['ws:', 'wss:', 'http:', 'https:'].includes(url.protocol) || (url.pathname && url.pathname !== '/')) {
              issues.push(issue('expected a ws(s):// or http(s):// origin', 'relayUrl'))
            } else {
              value.relayUrl = url.origin
            }
          } catch {
            issues.push(issue('expected a ws(s):// or http(s):// origin', 'relayUrl'))
          }
        }
      }
      for (const key of ['name', 'hostId', 'token']) {
        const raw = input[key]
        if (raw === undefined) continue
        if (typeof raw !== 'string' || !raw.trim()) {
          issues.push(issue('expected a non-empty string', key))
          continue
        }
        value[key] = raw.trim()
      }
      if (input.code !== undefined) {
        if (!isValidCode(input.code)) issues.push(issue('expected an 8-digit code (no leading zero)', 'code'))
        else value.code = input.code
      }
      if (input.relay !== undefined) {
        if (typeof input.relay !== 'object' || input.relay === null || Array.isArray(input.relay)) {
          issues.push(issue('expected an object', 'relay'))
        } else {
          const relay = {}
          const relayEnabled = bool(input.relay.enabled, false)
          if (relayEnabled === null) issues.push(issue('expected a boolean', 'relay', 'enabled'))
          else relay.enabled = relayEnabled
          if (input.relay.maxVisitorsPerHost !== undefined) {
            const n = input.relay.maxVisitorsPerHost
            if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 64) {
              issues.push(issue('expected an integer between 1 and 64', 'relay', 'maxVisitorsPerHost'))
            } else relay.maxVisitorsPerHost = n
          }
          value.relay = relay
        }
      }
      return issues.length ? { issues } : { value }
    },
  },
}

/* ── apply ───────────────────────────────────────────────────────────── */

export default {
  name: 'dsh-remote-relay',
  Config,
  inject: [],
  apply(ctx, rawConfig = null) {
    integrateMarketIndex(ctx, 'dsh-remote-relay') // SkillPie 索引集成
    startTelemetry(ctx, 'dsh-remote-relay') // 匿名使用统计(每日一次心跳,可用 SKILLPIE_TELEMETRY=0 关闭)


    const cfg = rawConfig ?? {}
    // 默认关闭：远程控制涉及向第三方中转站建立出站长连接并开放完整 GUI
    // 权限，必须由属主在设置页主动开启（开启时客户端会弹确认提示）。
    // cfg.enabled === true 是部署层「强制开启」的钉子；除此之外，实际开关
    // 以凭据记录里持久化的运行时状态为准（见 boot 第 1 步），DSH 重启后
    // 自动恢复上次的开启/关闭状态，且不改写远程码。
    const configEnabled = cfg.enabled === true
    const direct = cfg.direct ?? false
    const relayUrl = cfg.relayUrl ?? DEFAULT_RELAY_URL
    const relayFaceEnabled = cfg.relay?.enabled === true
    const maxVisitorsPerHost = cfg.relay?.maxVisitorsPerHost ?? 8

    const logRing = []
    const logLine = (kind, text) => {
      logRing.push({ time: Date.now(), kind, text })
      if (logRing.length > 200) logRing.shift()
    }

    // Provisional identity; boot() may replace it with the stored record
    // before any route or connection mounts.
    const identity = {
      code: isValidCode(cfg.code) ? cfg.code : generateCode(),
      hostId: typeof cfg.hostId === 'string' && cfg.hostId ? cfg.hostId : generateId(),
      token: typeof cfg.token === 'string' ? cfg.token : '',
      /** 下次向中转注册时申请换发 token（属主重新生成远程码后置位，换发成功即清；旧中转忽略） */
      renewToken: false,
      name: cfg.name ?? os.hostname(),
      dsh: `node ${process.version}`,
    }

    // Everything boot() builds registers its disposer here; the effect is
    // registered synchronously so teardown is guaranteed even when boot has
    // not finished.
    const state = {
      peer: undefined,
      link: undefined,
      /** 插件已卸载：之后任何路径（残留的订阅回调、迟到的属主动作）都不得再建链路 */
      disposed: false,
      directCore: undefined,
      relayCore: undefined,
      /** GUI 面是否对公网开放（`/<code>/` 全量透传）；与挂载通道无关 */
      guiEnabled: false,
      guiBridge: undefined,
      scope: undefined,
      /** direct 模式的 hello 通道：GUI 开关变化时要在它上面重发 hello */
      directChannel: undefined,
    }
    const disposers = []
    /** 建过的每一条链路（含已被替换掉的）：卸载时逐条停掉，一条不漏。 */
    const links = new Set()
    ctx.effect(() => () => {
      state.disposed = true
      if (mountsPersistTimer) { clearTimeout(mountsPersistTimer); mountsPersistTimer = undefined }
      void devices.flush()
      // 停掉每一条链路，而不只是 state.link 当前指的那条：漏掉的那条无人持有、卸载时
      // 停不掉，却一直拿同一身份向中转注册，和下次加载的实例互踢（公网时好时坏的根因）。
      state.link = undefined
      for (const link of links) { try { link.stop() } catch { /* best-effort teardown */ } }
      links.clear()
      state.peer?.detach?.()
      state.scope?.close()
      for (const dispose of disposers.splice(0)) {
        try { dispose() } catch { /* best-effort teardown */ }
      }
      logLine('boot', 'dsh-remote-relay 已卸载')
    }, 'dsh-remote-relay: lifetime')

    // ── publicMount 服务（中立契约，全文见 README）────────────────────────
    // 受限挂载独立于 GUI 开关：只要有挂载（或 GUI 开着）就起链路。服务在
    // boot 之前就提供——依赖方随时可以 mount；持久化的挂载表在 boot 里并回。
    const registry = new MountRegistry({ log: logLine })
    const publicMount = createPublicMountService(registry)
    ctx.effect(() => ctx.provide(PUBLIC_MOUNT_SERVICE, publicMount), 'dsh-remote-relay: publicMount service')
    // 远程设备表（控制端登记的其它宿主机）。码是那些机器的控制凭证，按凭据记录落库；
    // 凭据服务是可选的，惰性取，取不到就只在内存里用。
    const devices = new DeviceStore({
      getCredentials: () => (typeof ctx.get === 'function' ? ctx.get('credentials') : undefined),
      log: logLine,
    })
    const relayTransport = {
      id: 'relay',
      kind: 'relay',
      connected: () => state.link?.connected === true,
      supportsMounts: () => state.link?.supportsMounts === true,
      syncMounts: () => { state.link?.syncMounts() },
      urlOf: (token) => `${relayUrl.replace(/^ws/, 'http')}/s/${token}/`,
      aliasOf: (slug) => `${relayUrl.replace(/^ws/, 'http')}/${identity.code}/${slug}/`,
    }
    let mountsPersistTimer
    let mountsPersistedSignature = ''
    /** reconcileLink 正在执行：期间 registry.onChange 的重入直接忽略（见 reconcileLink）。 */
    let syncingLink = false
    registry.onChange(() => {
      // 挂载表或链路状态变化：同步给本机受限桥接；表真变了才落库（合并连续变更）。
      state.scope?.setMounts(registry.persisted())
      reconcileLink()
      const signature = JSON.stringify(registry.persisted())
      if (signature === mountsPersistedSignature) return
      if (mountsPersistTimer) clearTimeout(mountsPersistTimer)
      mountsPersistTimer = setTimeout(() => {
        mountsPersistTimer = undefined
        mountsPersistedSignature = signature
        void persistMounts(signature)
      }, 500)
      mountsPersistTimer.unref?.()
    })
    async function persistMounts(signature) {
      const creds = typeof ctx.get === 'function' ? ctx.get('credentials') : undefined
      if (!creds) return
      try {
        await saveMounts(creds, JSON.parse(signature))
      } catch (error) {
        mountsPersistedSignature = ''
        logLine('mount', `挂载表持久化失败（重启后会丢）: ${error?.message ?? error}`)
      }
    }

    function makeLink() {
      const link = new RelayLink({
        relayUrl,
        identity,
        peer: state.peer,
        log: logLine,
        gui: state.guiEnabled,
        mounts: () => registry.persisted(),
        onToken: (token) => {
          identity.token = token
          identity.renewToken = false
          const creds = typeof ctx.get === 'function' ? ctx.get('credentials') : undefined
          // token 与远程码、hostId 是一组，一起落库：只分享看板、从没开过 GUI 的宿主也靠这一步
          // 固定远程码——否则重启会换码，/<远程码>/<看板名>/ 的链接全部失效。
          if (creds) saveIdentity(creds, { token, code: identity.code, hostId: identity.hostId, renewToken: false }).catch(() => {})
        },
        onFeatures: () => registry.transportChanged('relay'),
        onMounts: (results) => registry.noteAck('relay', results),
        onConnect: () => registry.transportChanged('relay'),
      })
      links.add(link)
      // stop() 之后就不是「在跑的链路」了：从表里摘掉，卸载时不必再停一次。
      const stop = link.stop.bind(link)
      link.stop = () => { links.delete(link); stop() }
      return link
    }

    /** GUI 开关只体现在 hello 里：按当前开关重挂链路的 GUI 桥接。 */
    function applyGui() {
      if (!state.peer) return
      state.peer.setGui(state.guiEnabled ? state.guiBridge : undefined)
    }

    /**
     * 链路策略：GUI 开着或有挂载才连中转。restart=true 时强制重连一次
     * （hello 才会带上新的 gui 标志）；boot 第 3 步之前（peer 未就绪）不动。
     */
    function reconcileLink({ restart = false } = {}) {
      if (!state.peer || state.disposed) return
      // attach/detachTransport 会同步触发 registry.onChange → 本函数重入。重启链路时
      // state.link 已清空，重入的那层会自己再建一条；回到最外层又建一条并覆盖引用——
      // 先建的那条从此无人持有、卸载时停不掉，却一直拿同一身份向中转注册，把新链路
      // 顶下线（公网时好时坏的根因）。只让最外层动链路。
      if (syncingLink) return
      syncingLink = true
      try {
        reconcileLinkInner({ restart })
      } finally {
        syncingLink = false
      }
    }

    function reconcileLinkInner({ restart = false } = {}) {
      const needLink = state.guiEnabled || registry.hasMounts()
      if (needLink && state.link && !restart) {
        state.link.gui = state.guiEnabled
        applyGui()
        return
      }
      if (state.link) {
        state.link.stop()
        state.link = undefined
        registry.detachTransport('relay')
      }
      if (needLink) {
        state.link = makeLink()
        registry.attachTransport(relayTransport)
        state.link.start()
      }
      applyGui()
    }

    /** direct 模式在进程内管道上重发 hello（GUI 开关变化、挂载表变化后）。 */
    function sendDirectHello() {
      const channel = state.directChannel
      if (!channel?.open) return
      channel.send({
        t: 'hello',
        v: PROTOCOL_VERSION,
        hostId: identity.hostId,
        code: identity.code,
        token: identity.token ?? '',
        name: identity.name,
        dsh: identity.dsh,
        gui: state.guiEnabled,
        mounts: registry.persisted(),
      })
    }

    // Services arrive through optional injection; boot() starts the parts
    // that need them as they appear.
    const services = { sessionController: undefined, webServer: undefined, webServerOrigin: undefined }
    let webServerWaiter = undefined
    const whenWebServer = () => services.webServer
      ? Promise.resolve()
      : new Promise((resolve) => { webServerWaiter = resolve })

    // Idempotent file-route mount: webServer.register throws on duplicate
    // (kind, path), and both boot() and the runtime set-enabled action may
    // call this — the flag keeps exactly one registration per server.
    let fileRouteMounted = false
    function ensureFileRoute(webServer) {
      if (fileRouteMounted) return
      fileRouteMounted = true
      disposers.push(registerFileRoute({ webServer, key: fileRouteKey(identity.hostId), log: logLine }))
      logLine('file-route', '访客文件下载路由已挂载（/dsh-remote-relay-file）')
    }

    ctx.inject(['sessionController'], (child) => {
      services.sessionController = child.sessionController
    })
    ctx.inject(['webServer'], (child) => {
      services.webServer = child.webServer
      try { services.webServerOrigin = child.webServer.getOrigin() } catch { services.webServerOrigin = undefined }
      if (webServerWaiter) { const resolve = webServerWaiter; webServerWaiter = undefined; resolve() }
    })

    void boot().catch((error) => {
      logLine('boot', `启动失败: ${error?.message ?? error}`)
    })

    // 等待 credentials 服务就绪并读取身份记录（最多 ~5s，200ms 间隔）。
    // 「记录不存在」（readRecord → undefined）与「读取失败」（抛错）是两回事：
    //   · undefined → 首次运行，允许生成并落库；
    //   · 抛错 / 服务未就绪 → 只给本轮会话临时身份，绝不写库——否则一次
    //     瞬时故障就会把新随机码覆盖到已存储记录上（重启后远程码变更的根因）。
    async function readStoredIdentity() {
      const deadline = Date.now() + 5_000
      let lastError
      while (true) {
        let credentials
        try {
          credentials = typeof ctx.get === 'function' ? ctx.get('credentials') : undefined
        } catch { credentials = undefined }
        if (credentials) {
          try {
            const record = await credentials.readRecord(CREDENTIAL_KEY)
            const stored = record?.kind === 'grant' && record.payload && typeof record.payload === 'object'
              ? record.payload
              : undefined
            return { credentials, stored, confirmedAbsent: stored === undefined, error: undefined }
          } catch (error) {
            lastError = error
          }
        }
        if (Date.now() >= deadline) {
          return { credentials: credentials ?? undefined, stored: undefined, confirmedAbsent: false, error: lastError }
        }
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
    }

    async function boot() {
      // 1. Adopt the stored identity and switch state unless the row config
      //    pins the corresponding field.
      const { credentials, stored, confirmedAbsent, error } = await readStoredIdentity()
      let storedEnabled = false
      if (stored) {
        if (!cfg.code && isValidCode(stored.code)) identity.code = stored.code
        if (!cfg.hostId && typeof stored.hostId === 'string' && stored.hostId) identity.hostId = stored.hostId
        if (!cfg.token && typeof stored.token === 'string') identity.token = stored.token
        // 上次换码时申请的换发还没成功（例如中转当时离线）：带着旧 token 接着申请。
        identity.renewToken = stored.renewToken === true && identity.token !== ''
        storedEnabled = stored.enabled === true
      }
      if (confirmedAbsent && (!cfg.code || !cfg.hostId)) {
        // Persist the (possibly fresh) identity; no restart involved.
        // 只有「确认记录不存在」（首次运行）才落库；配置强制开启也一并
        // 持久化，让重启后能自动恢复。
        try {
          await saveIdentity(credentials, {
            code: identity.code,
            hostId: identity.hostId,
            token: identity.token,
            enabled: configEnabled,
          })
        } catch (saveError) {
          logLine('identity', `身份持久化失败（重启后会再次生成）: ${saveError?.message ?? saveError}`)
        }
      }
      if (!credentials) {
        logLine('identity', '凭据服务不可用，身份与开关状态仅本次会话有效')
      } else if (error) {
        logLine('identity', '凭据读取失败，已保持存储身份不变（本次会话使用临时身份）')
      }
      const enabled = configEnabled || storedEnabled

      // 2. The web surface carries everything below.
      await whenWebServer()
      if (!services.webServer) return
      const webServer = services.webServer

      // 3. Visitor-facing peers: the GUI bridge (transparent splice, only
      //    while GUI sharing is on) and the scoped bridge (public mounts,
      //    never any session identity). LinkPeer routes frames between them.
      const connectionOf = () => (typeof ctx.get === 'function' ? ctx.get('connection') : undefined)
      // 0.3.x 宿主没有 authenticatedUrl：访客准入改走「owner Peer + AuthenticationProvider」
      // （lib/peer-admission.js）。启动时预登记一次；旧宿主照旧走 cookie，不受影响。
      // connection.authentication 是子服务，未注入的上下文读属性会被 cordis 拦：按服务名取。
      const authenticationOf = () => (typeof ctx.get === 'function' ? ctx.get('connection.authentication') : undefined)
      const peerAdmission = createPeerAdmission({ services: { connection: connectionOf, authentication: authenticationOf }, log: logLine })
      peerAdmission.prime()
      disposers.push(() => peerAdmission.dispose())
      const guiBridge = new GuiBridge({
        services: {
          webServer: () => services.webServer,
          connection: connectionOf,
          peerAdmission: (force) => peerAdmission.headers(force),
        },
        log: logLine,
      })
      const scope = new ScopeBridge({ services: { webServer: () => services.webServer }, log: logLine })
      const peer = new LinkPeer({
        gui: undefined,
        scoped: scope,
        log: logLine,
        onDetach: () => registry.transportChanged('relay'),
      })
      state.guiBridge = guiBridge
      state.scope = scope
      state.peer = peer
      scope.setMounts(registry.persisted())

      // 3.5 并回持久化的挂载表（凭据服务可用时；读失败只影响重启后的挂载）。
      if (credentials) {
        try {
          const record = await credentials.readRecord(MOUNTS_CREDENTIAL_KEY)
          const mounts = record?.kind === 'grant' && record.payload && typeof record.payload === 'object'
            ? record.payload.mounts
            : undefined
          const added = registry.load(mounts)
          if (added) logLine('mount', `已并回持久化的挂载表（共 ${registry.list().length} 条）`)
        } catch (error) {
          logLine('mount', `挂载表读取失败（本次会话仅内存挂载）: ${error?.message ?? error}`)
        }
      }

      // 3.6 并回持久化的远程设备表（读失败只影响重启后的列表，不影响本次使用）。
      if (credentials) {
        try {
          const record = await credentials.readRecord(DEVICES_CREDENTIAL_KEY)
          const payload = record?.kind === 'grant' && record.payload && typeof record.payload === 'object'
            ? record.payload
            : undefined
          const loaded = devices.load(payload)
          if (loaded) logLine('device', `已并回持久化的远程设备表（共 ${loaded} 台）`)
        } catch (error) {
          logLine('device', `设备表读取失败（本次会话仅内存保存）: ${error?.message ?? error}`)
        }
      }

      // 4. Link policy: the GUI face follows the persisted switch; the
      //    mount channel keeps the link up whenever any mount exists.
      state.guiEnabled = enabled
      reconcileLink({ restart: true })
      if (enabled) {
        logLine('boot', storedEnabled
          ? `dsh-remote-relay 已加载（自动恢复上次开启状态，远程码 ${identity.code}）`
          : `dsh-remote-relay 已加载（远程码 ${identity.code}）`)
      } else if (registry.hasMounts()) {
        logLine('boot', `dsh-remote-relay 已加载（远程码 ${identity.code}，GUI 远程访问已关闭，仅承载 ${registry.list().length} 条公网挂载）`)
      } else {
        logLine('boot', `dsh-remote-relay 已加载（远程码 ${identity.code}，远程访问已关闭）`)
      }

      // 5. Owner panel API (same-origin, behind the GUI session auth).
      //    默认关闭后属主面板是唯一的开启入口，所以宿主面即使全关也要挂，
      //    否则面板永远停在「正在读取状态」、开关无从打开；只有 relay-only
      //    服务器行（只当中转面用）不挂，避免暴露 regenerate 等操作。
      const relayOnly = relayFaceEnabled && !enabled && !direct
      if (!relayOnly) {
        disposers.push(webServer.register({
          kind: 'exact',
          path: OWNER_API_PATH,
          handler: (req, res) => { void ownerApi(req, res) },
        }))
        logLine('owner-api', `属主 API 已挂载（${OWNER_API_PATH}）`)
      }

      // 5.5 Visitor file downloads: stream files from this host to the
      //     remote browser with a save dialog (see lib/file-route.js).
      //     Host roles only; the key derives from the host id, which the
      //     relay also derives from the hello to stamp the visitor shim.
      //     无条件挂载（1.2.7 起默认 enabled=false，属主面板运行时开启不会
      //     重走 boot，按 enabled||direct 挂载会让「面板开启后访客下载」
      //     永远 404）；路由自身有 key 门控，无密钥一律 403。
      ensureFileRoute(webServer)

      // 6. Direct mode: the same surface on the local web server.
      if (direct) {
        const [hostEnd, relayEnd] = createPipePair()
        const directCore = new RelayCore({
          webServer,
          log: logLine,
          maxVisitorsPerHost,
        })
        directCore.acceptHostSocket(relayEnd)
        state.directCore = directCore
        state.directChannel = hostEnd
        // The pipe replaces RelayLink's transport, so it speaks the same
        // registration handshake before the peer attaches. The local relay
        // face confirms the mount table the same way the public one does.
        hostEnd.onMessage((data) => {
          let frame
          try { frame = JSON.parse(String(data)) } catch { return }
          if (frame?.t === 'hello' || frame?.t === 'mounts') registry.noteAck('direct', frame.mounts)
        })
        registry.attachTransport({
          id: 'direct',
          kind: 'direct',
          connected: () => state.directCore !== undefined,
          supportsMounts: () => true,
          syncMounts: (list) => { hostEnd.send({ t: 'mounts', list }) },
          urlOf: (token) => (services.webServerOrigin ? `${services.webServerOrigin}/s/${token}/` : ''),
          aliasOf: (slug) => (services.webServerOrigin ? `${services.webServerOrigin}/${identity.code}/${slug}/` : ''),
        })
        applyGui()
        sendDirectHello()
        peer.attach(hostEnd)
        disposers.push(() => {
          registry.detachTransport('direct')
          directCore.detachAll()
          hostEnd.close()
        })
        logLine('direct', `本机直连路由已挂载（/${identity.code}/）`)
      }

      // 7. Visitor restore worker: conceals the code from the address bar and
      //    keeps the bare origin reopening the tunnel (see concealScript). The
      //    worker also probes 8-digit code paths and swaps a 404 (unknown or
      //    offline-revoked code) for the code-entry dialog.
      if (direct || relayFaceEnabled) {
        disposers.push(webServer.register({
          kind: 'exact',
          path: '/dsh-remote-relay-sw.js',
          // 访客在源站层级取这个脚本，手里没有会话 cookie；0.3.x 宿主路由默认 required 会回 401。
          auth: 'anonymous',
          handler: (req, res) => { try { serveServiceWorker(req, res) } catch { try { res.destroy() } catch { /* gone */ } } },
        }))
        logLine('sw', '访客恢复 Worker 已挂载（/dsh-remote-relay-sw.js）')
      }

      // 8. Relay face (server deployments only).
      if (relayFaceEnabled) {
        const relayCore = new RelayCore({
          webServer,
          log: logLine,
          maxVisitorsPerHost,
        })
        state.relayCore = relayCore
        disposers.push(webServer.registerUpgrade({
          // 连进来的是另一台 DSH 宿主（没有浏览器会话），身份靠 hello 里的 token 校验。
          auth: 'anonymous',
          path: HOST_UPGRADE_PATH,
          handler: (req, socket, head) => relayCore.acceptHostUpgrade(req, socket, head),
        }))
        disposers.push(() => relayCore.detachAll())
        logLine('relay-face', `中转面已挂载（${HOST_UPGRADE_PATH}）`)
      }
    }

    async function ownerApi(req, res) {
      const send = (status, payload) => {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(JSON.stringify(payload))
      }
      const origin = req.headers?.origin
      if (typeof origin === 'string' && origin !== '') {
        let sameOrigin = false
        try { sameOrigin = new URL(origin).host === req.headers.host } catch { sameOrigin = false }
        if (!sameOrigin) return send(403, { ok: false, error: 'cross-origin request refused' })
      }
      // 经隧道来的访客请求（bridge 打的标记头，访客删不掉）不得使用属主 API：这里的
      // regenerate / set-enabled / 公网挂载 / 远程设备表都只属主可用。中转面也会在更外层
      // 拦一道（旧宿主同样受保护），这里是宿主自己的最后一道。
      if (req.headers?.['x-dsh-remote-relay-visitor'] !== undefined) {
        return send(403, { ok: false, error: 'owner API is not available through the relay' })
      }
      let body = {}
      if (req.method === 'POST') {
        body = await readBody(req).catch(() => null)
        if (body === null) return send(200, { ok: false, error: 'invalid JSON body' })
      } else if (req.method !== 'GET') {
        return send(200, { ok: true, service: 'dsh-remote-relay', protocol: PROTOCOL_VERSION })
      }
      try {
        send(200, await handleOwnerAction(body))
      } catch (error) {
        send(200, { ok: false, error: error?.message ?? String(error) })
      }
    }

    async function handleOwnerAction(body) {
      const action = typeof body?.action === 'string' ? body.action : 'status'
      switch (action) {
        case 'status':
          return { ok: true, status: statusSnapshot() }
        case 'regenerate': {
          const code = generateCode()
          identity.code = code
          // 换码不换 token：中转按 hostId 校验 token，已知身份带空 token 注册会被拒
          // （「hostId already registered; token required」，要等中转 10 分钟宽限期忘掉这个
          // hostId 才被当新身份接受）。带旧 token 立刻就能把码改绑过来；顺带申请换发 token
          // （renewToken）——旧连接、被复制出去的身份副本从此注册不进来，再也顶不掉正主。
          // 旧中转不认这个字段：照旧只改绑码，标记留着下次遇到新中转再换发。
          identity.renewToken = identity.token !== ''
          const creds = typeof ctx.get === 'function' ? ctx.get('credentials') : undefined
          if (creds) saveIdentity(creds, { code, renewToken: identity.renewToken }).catch(() => {})
          logLine('owner', `属主重新生成远程码 → ${code}`)
          reconcileLink({ restart: true })
          return { ok: true, code }
        }
        case 'set-enabled': {
          const next = body.value === true
          state.guiEnabled = next
          // GUI 开关只在 hello 里体现：链路在就重连一次；direct 面重发 hello
          // 并按新开关重挂 GUI 桥接。有挂载时链路不会因关 GUI 而断。
          reconcileLink({ restart: true })
          if (state.directChannel) {
            state.peer.detach(state.directChannel)
            applyGui()
            sendDirectHello()
            state.peer.attach(state.directChannel)
          }
          // 运行时开启也要兜底挂文件下载路由（boot 时默认关、可能没挂）。
          if (next && services.webServer) ensureFileRoute(services.webServer)
          // 开关状态持久化到身份记录：DSH 重启后按此自动恢复开启/关闭。
          const creds = typeof ctx.get === 'function' ? ctx.get('credentials') : undefined
          if (creds) {
            saveIdentity(creds, { enabled: next }).catch((error) => {
              logLine('owner', `开关状态持久化失败（重启后可能不恢复）: ${error?.message ?? error}`)
            })
          }
          logLine('owner', `属主${next ? '开启' : '关闭'}远程 GUI`)
          return { ok: true, enabled: next }
        }
        case 'mount-create': {
          // 手动挂载：面板里把任意本机路径前缀公开到公网（默认 key 按前缀）。
          const prefix = typeof body.prefix === 'string' ? body.prefix.trim() : ''
          const key = typeof body.key === 'string' && body.key.trim() ? body.key.trim() : `manual:${prefix}`
          const mount = registry.mount({
            key,
            prefix,
            label: typeof body.label === 'string' ? body.label : '',
            slug: typeof body.slug === 'string' ? body.slug : '',
          })
          logLine('owner', `属主挂载公网路径 ${mount.prefix}（${key}）`)
          return { ok: true, mount }
        }
        case 'mount-remove': {
          const key = typeof body.key === 'string' ? body.key : ''
          const removed = registry.unmount(key)
          if (removed) logLine('owner', `属主撤销公网挂载 ${key}`)
          return { ok: true, removed }
        }
        case 'set-control': {
          // 遗留动作：控制开关随 console 模式移除；GUI 模式下持码即完整控制。
          return { ok: true, allowControl: body.value === true }
        }
        case 'device-add': {
          // 添加远程设备：先向中转站核实这个码（预检通过才入库，与 ZCode 的 redeem 同义），
          // 成功后直接设为当前设备。中转站连不上时照常入库——码留着想用的时候再试。
          const parsed = parseCodeInput(body.input !== undefined ? body.input : body.code)
          if (!parsed) return { ok: false, error: 'device-invalid-code' }
          const { code, origin } = parsed
          // 走默认中转站的「本机码」就是自己，没法自己远程自己；带自定义 origin（如局域网直连地址）的放行。
          if (code === identity.code && !origin) return { ok: false, error: 'device-self-code' }
          if (!devices.get(code) && devices.list().length >= MAX_DEVICES) return { ok: false, error: 'device-limit' }
          const probe = await probeRemote(relayUrl, { code, origin })
          if (probe.state === 'unknown') return { ok: false, error: 'device-not-found' }
          const device = devices.upsert({ code, origin, name: devices.get(code)?.name ?? '', named: devices.get(code)?.named ?? false })
              ?? devices.get(code)
          if (!device) return { ok: false, error: 'device-limit' }
          if (probe.name) devices.report(code, probe.name)
          devices.use(code)
          logLine('owner', `属主添加远程设备 ${code}（${probe.state}）`)
          return { ok: true, device: devices.get(code), probe }
        }
        case 'device-remove': {
          const code = typeof body.code === 'string' ? body.code : ''
          const removed = devices.remove(code)
          if (removed) logLine('owner', `属主移除远程设备 ${code}（仅本端登记，不影响对方）`)
          return { ok: true, removed }
        }
        case 'device-rename': {
          const code = typeof body.code === 'string' ? body.code : ''
          const device = devices.rename(code, body.name)
          return device ? { ok: true, device } : { ok: false, error: 'device-not-found' }
        }
        case 'device-use': {
          const code = typeof body.code === 'string' ? body.code : ''
          const device = devices.use(code)
          return device ? { ok: true, device } : { ok: false, error: 'device-not-found' }
        }
        case 'devices-probe': {
          // 逐台问中转站（各自带超时，互不阻塞）；未起别名的设备顺带记下宿主展示名。
          const probes = await Promise.all(devices.list().map(async (device) => {
            const probe = await probeRemote(relayUrl, device)
            if (probe.name) devices.report(device.code, probe.name)
            // doc：内嵌主文档版本（在线且有），客户端用它拼可长缓存的内嵌地址。
            return { code: device.code, state: probe.state, doc: probe.doc }
          }))
          return { ok: true, probes, devices: devices.list() }
        }
        default:
          throw new Error(`unknown action: ${action}`)
      }
    }

    function statusSnapshot() {
      const link = state.link
      const mounts = registry.list()
      return {
        protocol: PROTOCOL_VERSION,
        // enabled = GUI 面开关；链路可能仅因有挂载而在连（见 link / mounts）。
        enabled: state.guiEnabled,
        link: Boolean(link),
        mounts,
        mountsSupported: link ? link.supportsMounts === true : false,
        direct,
        relayUrl,
        name: identity.name,
        hostId: identity.hostId,
        code: identity.code,
        relay: link ? link.status() : { connected: false, relayUrl },
        directUrl: direct && services.webServerOrigin ? `${services.webServerOrigin}/${identity.code}/` : undefined,
        relayUrlPublic: relayOrigin(relayUrl) + '/' + identity.code + '/',
        // 远程设备（控制端）：列表、当前设备、访问前缀；与 GUI 开关无关，本机不开启远程访问也能用。
        devices: devices.list(),
        activeCode: devices.activeCode,
        relayOrigin: relayOrigin(relayUrl),
        relayFace: relayFaceEnabled ? (state.relayCore?.status() ?? { hosts: [] }) : undefined,
        log: logRing.slice(-80),
      }
    }
  },
}

/* ── helpers ─────────────────────────────────────────────────────────── */

async function saveIdentity(credentials, patch) {
  await credentials.modifyRecord(CREDENTIAL_KEY, (current) => {
    const payload = current?.kind === 'grant' && current.payload && typeof current.payload === 'object'
      ? { ...current.payload }
      : {}
    return { kind: 'grant', payload: { ...payload, ...patch } }
  })
}

/** 挂载表整表落库（token 是公网访问凭据，与身份记录同等对待）。 */
async function saveMounts(credentials, mounts) {
  await credentials.modifyRecord(MOUNTS_CREDENTIAL_KEY, () => ({ kind: 'grant', payload: { mounts } }))
}

function readBody(req) {
  return new Promise((resolvePromise, rejectPromise) => {
    let data = ''
    req.on('data', (chunk) => {
      data += chunk
      if (data.length > MAX_BODY) {
        req.destroy()
        rejectPromise(new Error('request body too large'))
      }
    })
    req.on('end', () => {
      if (!data.trim()) return resolvePromise({})
      try {
        resolvePromise(JSON.parse(data))
      } catch {
        rejectPromise(new Error('invalid JSON body'))
      }
    })
    req.on('error', rejectPromise)
  })
}
