/**
 * dsh-remote-relay — 0.3.x 宿主上的访客准入（owner Peer + AuthenticationProvider）。
 *
 * 0.2.x 宿主：桥接用 `connection.authenticatedUrl` 铸一枚属主会话 cookie（见 bridge.js 的
 * ensureSession）。0.3.0-rc.2 起 Connection 移除了 BrowserAuth / authenticatedUrl
 * （迁移指南 v0.2.2-rc.2/connection-page-peer），换成「验证器 + Peer」：WebServer 对
 * required 路由调用 `webserver/authorize`，Connection 逐个询问已登记的 AuthenticationProvider，
 * 第一个返回存活 PeerScope 的验证器决定这次请求代表谁。
 *
 * 做法：本模块建一个 owner Peer 并登记一个验证器，只认带「本进程内存里的随机密钥」的请求；
 * 桥接在剥掉访客请求头之后把密钥头加到回环请求上。密钥不下发给访客、不写日志、不进响应，
 * 访客与本机其它进程都拿不到——等价于旧方案里「只有桥接自己持有属主 cookie」。
 * 「只属主可用」的接口依旧靠桥接另加的访客标记头在宿主路由上拒绝。
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'

/** 桥接回环请求上的准入头；bridge 的 sanitizeHeaders 必须剥掉访客带来的同名头。 */
export const BRIDGE_AUTH_HEADER = 'x-dsh-remote-relay-bridge-auth'

/** 请求头可能是 Headers 实例，也可能是 Node 风格的小写普通对象。 */
function readHeader(headers) {
  if (!headers) return undefined
  if (typeof headers.get === 'function') return headers.get(BRIDGE_AUTH_HEADER) ?? undefined
  const name = Object.keys(headers).find((key) => key.toLowerCase() === BRIDGE_AUTH_HEADER)
  const value = name === undefined ? undefined : headers[name]
  return Array.isArray(value) ? value[0] : value
}

/** 常量时间比较；长度不同直接判否。 */
function secretEquals(actual, expected) {
  if (typeof actual !== 'string' || actual.length !== expected.length) return false
  return timingSafeEqual(Buffer.from(actual), Buffer.from(expected))
}

/**
 * @param services { connection(): object|undefined, authentication(): object|undefined }
 * @param log fn(kind, text)
 */
export function createPeerAdmission({ services, log = () => {} }) {
  const secret = randomBytes(32).toString('base64url')
  /** 当前登记 { peer, withdraw }；被撤掉或 Peer 释放后置空，下次请求重新登记。 */
  let current

  /**
   * 0.3.x 的 connection.authentication 是子服务：未注入的上下文直接读属性会被 cordis 拦
   * （cannot get property "connection.authentication" without inject），所以优先按服务名惰性取。
   */
  function authenticationOf(connection) {
    let direct
    try { direct = services.authentication?.() } catch { direct = undefined }
    if (typeof direct?.register === 'function') return direct
    try { return connection.authentication } catch { return undefined }
  }

  function withdraw() {
    const previous = current
    current = undefined
    if (!previous) return
    try { void previous.withdraw?.() } catch { /* 登记表已随宿主作用域释放 */ }
    try { void previous.peer?.dispose?.() } catch { /* Peer 已释放 */ }
  }

  function register() {
    if (current && !current.peer.signal.aborted) return
    withdraw()
    const connection = services.connection?.()
    if (!connection) throw new Error('connection 服务不可用')
    const authentication = authenticationOf(connection)
    if (typeof connection.createPeer !== 'function' || typeof authentication?.register !== 'function') {
      throw new Error('connection 服务不支持 Peer 准入')
    }
    const peer = connection.createPeer({ principal: { kind: 'owner' } })
    const withdrawProvider = authentication.register({
      authenticate: (request) => (peer.signal.aborted || !secretEquals(readHeader(request?.headers), secret) ? undefined : peer),
    })
    current = { peer, withdraw: withdrawProvider }
    log('bridge', '已登记访客准入（owner Peer）')
    return current
  }

  return {
    /**
     * 启动时预登记（仅 0.3.x 宿主）：还留着 authenticatedUrl 的旧宿主照旧走 cookie，
     * 这里返回 false 且不记错误；登记失败也只记日志，首个访客请求时会再试。
     * @returns 是否已登记
     */
    prime() {
      const connection = services.connection?.()
      if (typeof connection?.authenticatedUrl === 'function') return false
      if (typeof connection?.createPeer !== 'function') return false
      try {
        register()
        return true
      } catch (error) {
        log('bridge', `访客准入登记失败（首个访客请求时重试）: ${error?.message ?? error}`)
        return false
      }
    },

    /**
     * 桥接每次发请求前调用，得到要附在回环请求上的准入头；拿不到准入就抛错（桥接转成 hfail/wfail）。
     * @param force 收到 401 后为 true：撤掉旧登记、换新 Peer 重登一次。
     */
    headers(force = false) {
      if (force) withdraw()
      register()
      return { [BRIDGE_AUTH_HEADER]: secret }
    },

    /** 插件卸载：撤掉验证器并释放 Peer。 */
    dispose: withdraw,
  }
}
