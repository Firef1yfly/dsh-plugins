/**
 * dsh-remote-relay — outbound control link (host role).
 *
 * Dials `relayUrl + HOST_UPGRADE_PATH` over one WebSocket, registers the
 * 8-digit code and identity, and feeds every splice frame to the GUI bridge.
 * Reconnects with jittered backoff; mints/re-persists the token
 * whenever the relay hands one back (first registration, or after the relay
 * lost its registry).
 *
 * 空闲判定与重连节奏（均为线上日志实测后的修正）：
 * - 任何中转帧都续期空闲计时（不只 hb 回声）；上行繁忙时顺延，但最多 3 次。
 * - 判定超时后直接 terminate()：对端假死时 close() 会白等 30s 关闭握手。
 * - 退避只在链路稳定运行过之后才复位；系统休眠导致的定时器迟到则立即重连并复位。
 */
import WebSocket from 'ws'
import { HOST_UPGRADE_PATH, PROTOCOL_VERSION } from './protocol.js'
import { adaptSocket } from './ws-adapter.js'

const BACKOFF_INITIAL_MS = 1_000
const BACKOFF_MAX_MS = 30_000
const HEARTBEAT_MS = 15_000
const IDLE_TIMEOUT_MS = 45_000
/** 空闲超时因「上行繁忙」顺延的最多次数，防止对端假死时永远不断开。 */
const IDLE_MAX_EXTENDS = 3
/** 链路连续在线超过这个时长才算稳定：之后掉线才把重连退避复位到初值。 */
const STABLE_LINK_MS = 60_000
/**
 * 定时器比计划晚触发超过这个时长，视为进程被挂起过（系统休眠 / 唤醒）。
 * 实测：休眠期间重连定时器被冻住，退避一路翻到 30–45s；人回到电脑前后还要再等
 * 100 秒才连上。唤醒后一律按初始退避立即重连。
 */
const SUSPEND_GRACE_MS = 5_000

export class RelayLink {
  /**
   * @param identity { hostId, code, token, name, dsh } — read live via getters
   * @param onToken (token) — persist a relay-minted token
   * @param peer { attach(channel), detach(channel) } — the GUI bridge or
   *        command engine; attached on a healthy link
   * @param gui — 是否把 GUI 面挂到 `/<code>/`（false 时链路只跑受限挂载；
   *        只在 hello 时生效，切换要重连）
   * @param mounts () → [{ token, prefix }] — 当前挂载表，随 hello 全量上报
   * @param onFeatures (features) — 中转面在 hello 确认里通告的能力
   * @param onMounts (results) — 中转面对挂载表的确认 [{ token, ok, error? }]
   * @param onConnect () — 链路健康（收到 ok 的 hello）时回调一次
   * @param timings { heartbeatMs, idleTimeoutMs, stableLinkMs, suspendGraceMs } — 可选，冒烟测试里缩短
   */
  constructor({ relayUrl, identity, onToken, peer, log = () => {}, gui = true, mounts = () => [], onFeatures, onMounts, onConnect, timings = {} }) {
    this.relayUrl = relayUrl
    this.identity = identity
    this.onToken = onToken
    this.peer = peer
    this.log = log
    this.gui = gui
    this.mounts = mounts
    this.onFeatures = onFeatures
    this.onMounts = onMounts
    this.onConnect = onConnect
    this.heartbeatMs = timings.heartbeatMs ?? HEARTBEAT_MS
    this.idleTimeoutMs = timings.idleTimeoutMs ?? IDLE_TIMEOUT_MS
    this.stableLinkMs = timings.stableLinkMs ?? STABLE_LINK_MS
    this.suspendGraceMs = timings.suspendGraceMs ?? SUSPEND_GRACE_MS
    /** 中转面是否支持受限挂载（hello 确认里的 features 含 mounts） */
    this.supportsMounts = false
    this.raw = undefined
    this.backoffMs = BACKOFF_INITIAL_MS
    this.retryTimer = undefined
    this.retryDueAt = 0
    this.hbTimer = undefined
    this.idleTimer = undefined
    this.lastRxAt = 0
    this.idleExtends = 0
    this.lastTxAt = 0
    this.stopped = true
    this.connectedSince = undefined
    this.lastError = undefined
  }

  get connected() {
    return this.raw !== undefined && this.connectedSince !== undefined
  }

  start() {
    if (!this.stopped) return
    this.stopped = false
    this.connect()
  }

  stop() {
    this.stopped = true
    this.clearTimers()
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = undefined }
    this.detachPeer()
    if (this.raw) {
      try { this.raw.close(1000) } catch { /* already gone */ }
      this.raw = undefined
    }
    this.connectedSince = undefined
  }

  clearTimers() {
    if (this.hbTimer) { clearInterval(this.hbTimer); this.hbTimer = undefined }
    if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = undefined }
  }

  detachPeer() {
    if (this.peer && this.adapter) this.peer.detach(this.adapter)
    this.adapter = undefined
  }

  /** 当前挂载表的线上形态（订阅方异常时按空表处理）。 */
  mountList() {
    let list
    try { list = this.mounts() } catch (error) {
      this.log('relay', `读取挂载表失败: ${error?.message ?? error}`)
      return []
    }
    return Array.isArray(list) ? list.filter((item) => item && typeof item.token === 'string' && typeof item.prefix === 'string') : []
  }

  /** 链路健康时把挂载表全量重发（中转面按全量对账：多退少补）。 */
  syncMounts() {
    if (!this.connected || !this.supportsMounts || this.raw?.readyState !== 1) return false
    try { this.raw.send(JSON.stringify({ t: 'mounts', list: this.mountList() })) } catch { return false }
    return true
  }

  connect() {
    if (this.stopped) return
    const url = new URL(this.relayUrl)
    url.protocol = url.protocol === 'http:' ? 'ws:' : url.protocol === 'https:' ? 'wss:' : url.protocol
    url.pathname = HOST_UPGRADE_PATH
    let raw
    try {
      raw = new WebSocket(url, { handshakeTimeout: 10_000 })
    } catch (error) {
      this.lastError = error?.message ?? String(error)
      this.scheduleRetry()
      return
    }
    this.raw = raw
    raw.on('open', () => {
      // open 之前就被 stop()：这条连接不再属于任何人，别再拿身份去注册。
      if (this.stopped || this.raw !== raw) { try { raw.close() } catch { /* noop */ } return }
      raw.send(JSON.stringify({
        t: 'hello',
        v: PROTOCOL_VERSION,
        hostId: this.identity.hostId,
        code: this.identity.code,
        token: this.identity.token ?? '',
        name: this.identity.name,
        dsh: this.identity.dsh,
        gui: this.gui !== false,
        // 属主重新生成远程码后申请换发 token（旧中转不认就忽略；换发成功后清掉 identity.renewToken）。
        ...(this.identity.renewToken === true ? { renewToken: true } : {}),
        mounts: this.mountList(),
      }))
    })
    raw.on('message', (data) => {
      // 已 stop()（this.raw 已清空）之后迟到的帧一律丢弃：hello 确认会给 socket 装适配器，
      // socket 没了就是 TypeError；异常冒泡出 ws 监听器 = 宿主进程退出。
      if (this.stopped || this.raw !== raw) return
      try { this.onFrame(String(data)) } catch (error) { this.log('relay', `处理中转帧异常: ${error?.message ?? error}`) }
    })
    raw.on('close', () => {
      const wasConnected = this.connected
      const since = this.connectedSince
      this.clearTimers()
      this.detachPeer()
      this.raw = undefined
      this.connectedSince = undefined
      this.supportsMounts = false
      if (this.stopped) return
      if (wasConnected) this.log('relay', '中转连接断开，准备重连')
      // 只有稳定运行过的链路才复位退避：连上就掉（中转抖动 / 本机网络不稳）时
      // 退避继续翻倍，不会每次都从 1 秒起蜂拥重连。
      if (wasConnected && since !== undefined && Date.now() - since >= this.stableLinkMs) this.backoffMs = BACKOFF_INITIAL_MS
      this.scheduleRetry()
    })
    raw.on('error', (error) => {
      this.lastError = error?.message ?? String(error)
    })
  }

  scheduleRetry() {
    if (this.stopped || this.retryTimer) return
    const jitter = Math.floor(Math.random() * this.backoffMs * 0.5)
    const delay = this.backoffMs + jitter
    this.backoffMs = Math.min(this.backoffMs * 2, BACKOFF_MAX_MS)
    this.retryDueAt = Date.now() + delay
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined
      // 定时器迟到太久 = 进程被挂起过（系统休眠）。此刻就要连，且退避从初值重新算起：
      // 唤醒后网络往往还没就绪，第一次会失败，1s/2s/4s 的重试远快于卡住的 30–45s。
      if (Date.now() - this.retryDueAt > this.suspendGraceMs) {
        this.backoffMs = BACKOFF_INITIAL_MS
        this.log('relay', '检测到系统挂起，立即重连中转')
      }
      this.connect()
    }, delay)
    this.log('relay', `将在 ${Math.round(delay / 100) / 10}s 后重连中转`)
  }

  onFrame(text) {
    let frame
    try { frame = JSON.parse(text) } catch { return }
    if (!frame || typeof frame !== 'object') return
    // 任何中转帧都证明链路在线：空闲计时一律续期（以前只认 hb 回声）。
    if (this.connected) { this.touchIdle(); this.armIdle() }
    if (frame.t === 'hello') {
      if (frame.ok !== true) {
        this.lastError = frame.error ?? 'relay rejected registration'
        this.log('relay', `中转拒绝注册: ${this.lastError}`)
        // Registration refused (e.g. code taken): back off like a network failure.
        try { this.raw?.close() } catch { /* noop */ }
        return
      }
      this.connectedSince = Date.now()
      this.lastError = undefined
      if (typeof frame.token === 'string' && frame.token !== this.identity.token) {
        this.identity.token = frame.token
        try { this.onToken?.(frame.token) } catch (error) {
          this.log('relay', `token 持久化失败: ${error?.message ?? error}`)
        }
      }
      const features = Array.isArray(frame.features) ? frame.features.map(String) : []
      this.supportsMounts = features.includes('mounts')
      this.touchIdle()
      this.armIdle()
      this.adapter = this.trackTx(adaptSocket(this.raw))
      this.peer.attach(this.adapter)
      this.hbTimer = setInterval(() => {
        if (this.raw?.readyState === 1) this.raw.send(JSON.stringify({ t: 'hb' }))
      }, this.heartbeatMs)
      this.log('relay', `已连接中转，远程码 ${this.identity.code} 生效${this.gui === false ? '（仅挂载）' : ''}`)
      if (Array.isArray(frame.mounts)) this.noteMounts(frame.mounts)
      try { this.onFeatures?.(features) } catch (error) { this.log('relay', `onFeatures 异常: ${error?.message ?? error}`) }
      try { this.onConnect?.() } catch (error) { this.log('relay', `onConnect 异常: ${error?.message ?? error}`) }
      return
    }
    if (frame.t === 'mounts') {
      this.noteMounts(frame.mounts)
      return
    }
    // res/push frames belong to the engine's channel adapter; its own
    // onMessage handler consumed them already (adapter shares this socket).
  }

  /** 给适配器的发送方法打点：记录最近一次业务写入时间，供空闲判定区分「没收到」和「在忙」。 */
  trackTx(adapter) {
    const self = this
    for (const method of ['send', 'sendRaw', 'sendText']) {
      const inner = adapter[method]
      if (typeof inner !== 'function') continue
      adapter[method] = function (...args) {
        self.lastTxAt = Date.now()
        return inner.apply(this, args)
      }
    }
    return adapter
  }

  noteMounts(results) {
    try { this.onMounts?.(Array.isArray(results) ? results : []) } catch (error) {
      this.log('relay', `onMounts 异常: ${error?.message ?? error}`)
    }
  }

  /** 收到中转帧：只记时间戳、清零顺延计数，不碰定时器——高帧率下零开销。 */
  touchIdle() {
    this.lastRxAt = Date.now()
    this.idleExtends = 0
  }

  /**
   * 空闲超时 = 「IDLE_TIMEOUT_MS 内没有收到任何中转帧」。回声与本机上行走同一条 TCP：
   * 大响应 / 上传占满带宽时回声会被排在后面，链路明明在正常工作却曾被判超时断开
   * 重连（断开即全部访客请求失败、页面载入中断）。
   *
   * 判定方式：定时器到点时看最近一帧是多久以前到的——不足一个窗口就按剩余时间再等，
   * 所以帧流不停就永远不会误判，也不必逐帧 clearTimeout/setTimeout。
   * （曾改成「每半个窗口才允许重设一次定时器」：帧间隔≈半个窗口时两段间隔一相加就越过
   * 到点，照样误判，冒烟里偶发红——判空闲不能靠「重设定时器」，要靠最近一帧的时间戳。）
   * 到点时如果上行仍有数据在排队、或刚写过业务帧，再顺延一个完整窗口，最多 IDLE_MAX_EXTENDS 次。
   * @param fullWindow 顺延场景：从现在起重新给一个完整窗口
   */
  armIdle(fullWindow = false) {
    if (this.idleTimer) return
    const idleFor = fullWindow ? 0 : Date.now() - this.lastRxAt
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined
      if (Date.now() - this.lastRxAt < this.idleTimeoutMs) {
        // 计时期间来过帧：按剩余时间续等（不重置整窗，停帧后最多一个窗口就断开）。
        this.armIdle()
        return
      }
      const busy = (this.adapter?.bufferedAmount() ?? 0) > 0 || Date.now() - this.lastTxAt < 5_000
      if (busy && this.idleExtends < IDLE_MAX_EXTENDS) {
        this.idleExtends += 1
        this.log('relay', '链路上行繁忙，空闲计时顺延')
        this.armIdle(true)
        return
      }
      this.log('relay', '中转心跳超时，主动断开')
      // 对端已经 45s 没有任何回声，关闭握手多半等不来：close() 会白等 30s 才触发
      // close 事件（线上日志实测「超时」到「断开」相隔 30.0s），直接掐断立刻重连。
      this.terminate()
    }, Math.max(this.idleTimeoutMs - idleFor, 0))
  }

  /** 不等关闭握手直接掐断 socket；没有 terminate（非 ws 对象）时退回 close()。 */
  terminate() {
    const raw = this.raw
    if (!raw) return
    try {
      if (typeof raw.terminate === 'function') raw.terminate()
      else raw.close()
    } catch { /* already gone */ }
  }

  status() {
    return {
      relayUrl: this.relayUrl,
      connected: this.connected,
      connectedSince: this.connectedSince,
      lastError: this.lastError,
      supportsMounts: this.connected && this.supportsMounts,
    }
  }
}
