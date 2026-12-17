// peer-admission.js 冒烟：不依赖 DSH 进程，验证「只认自己的密钥头、按需重登、卸载即撤」。
import test from 'node:test'
 import assert from 'node:assert/strict'
import { BRIDGE_AUTH_HEADER, createPeerAdmission } from '../lib/peer-admission.js'

/** 仿 0.3.x：Connection 的验证器登记表 + createPeer（返回带可中止 signal 的 Peer）。 */
function fakeConnection() {
  const peers = []
  const providers = new Set()
  return {
    peers,
    providers,
    createPeer(options) {
      const controller = new AbortController()
      const peer = { ...options, signal: controller.signal, disposed: 0, dispose: async () => { peer.disposed++; controller.abort() } }
      peers.push(peer)
      return peer
    },
    authentication: {
      register(provider) { providers.add(provider); return () => providers.delete(provider) },
    },
  }
}

test('登记后只认带密钥头的请求（Headers 与普通对象都行）', () => {
  const connection = fakeConnection()
  const logs = []
  const admission = createPeerAdmission({ services: { connection: () => connection }, log: (_kind, text) => logs.push(text) })
  const headers = admission.headers()
  const [provider] = connection.providers
  assert.equal(connection.peers.length, 1)
  assert.deepEqual(connection.peers[0].principal, { kind: 'owner' })
  assert.ok(logs.some((text) => text.includes('已登记访客准入')))
  assert.equal(provider.authenticate({ headers }), connection.peers[0])
  assert.equal(provider.authenticate({ headers: new Headers(Object.entries(headers)) }), connection.peers[0])
  assert.equal(provider.authenticate({ headers: { [BRIDGE_AUTH_HEADER]: '' } }), undefined)
  const wrong = headers[BRIDGE_AUTH_HEADER].split('').reverse().join('')
  assert.equal(provider.authenticate({ headers: { [BRIDGE_AUTH_HEADER]: wrong } }), undefined)
  assert.equal(provider.authenticate({ headers: {} }), undefined)
  assert.equal(provider.authenticate({}), undefined)
})

test('headers() 复用登记；Peer 释放后下一次重登换新 Peer；force 重登；dispose 撤登记并释放 Peer', async () => {
  const connection = fakeConnection()
  const admission = createPeerAdmission({ services: { connection: () => connection } })
  const first = admission.headers()
  assert.deepEqual(admission.headers(), first)
  assert.equal(connection.peers.length, 1)
  assert.equal(connection.providers.size, 1)

  // 宿主把 Peer 释放了（signal 中止）：验证器不再认，headers() 发现后换新 Peer 重登。
  await connection.peers[0].dispose()
  const [provider] = connection.providers
  assert.equal(provider.authenticate({ headers: first }), undefined)
  admission.headers()
  assert.equal(connection.peers.length, 2)
  assert.equal(connection.providers.size, 1)
  assert.equal([...connection.providers][0].authenticate({ headers: first }), connection.peers[1])

  // 401 后的 force：撤旧登记、换新 Peer；密钥不变。
  const forced = admission.headers(true)
  assert.equal(connection.peers.length, 3)
  assert.equal(connection.providers.size, 1)
  assert.equal(connection.peers[1].disposed, 1)
  assert.deepEqual(forced, first)
  assert.equal([...connection.providers][0].authenticate({ headers: forced }), connection.peers[2])

  // 插件卸载：验证器撤掉、Peer 释放。
  admission.dispose()
  assert.equal(connection.providers.size, 0)
  assert.equal(connection.peers[2].disposed, 1)
  admission.dispose()
})

test('旧宿主（还有 authenticatedUrl）不登记；connection 不可用时 headers() 抛错、prime 只记日志', () => {
  const logs = []
  const legacy = createPeerAdmission({ services: { connection: () => ({ authenticatedUrl: () => '' }) }, log: (_kind, text) => logs.push(text) })
  assert.equal(legacy.prime(), false)
  assert.equal(logs.length, 0)
  const logs2 = []
  const offline = createPeerAdmission({ services: { connection: () => undefined }, log: (_kind, text) => logs2.push(text) })
  assert.equal(offline.prime(), false)
  assert.equal(logs2.length, 0)
  assert.throws(() => offline.headers(), /connection 服务不可用/)
  const logs3 = []
  const broken = createPeerAdmission({ services: { connection: () => ({ createPeer() {} }) }, log: (_kind, text) => logs3.push(text) })
  assert.equal(broken.prime(), false)
  assert.equal(logs3.length, 1)
  assert.throws(() => broken.headers(), /不支持 Peer 准入/)
})

test('authentication 优先按服务名取：直接读属性被 cordis 拦（without inject）也能登记', () => {
  const peers = []
  const providers = new Set()
  const registry = { register(provider) { providers.add(provider); return () => providers.delete(provider) } }
  const guarded = {
    createPeer(options) { const peer = { ...options, signal: new AbortController().signal, dispose: async () => {} }; peers.push(peer); return peer },
    get authentication() { throw new Error('cannot get property "connection.authentication" without inject') },
  }
  const admission = createPeerAdmission({ services: { connection: () => guarded, authentication: () => registry } })
  assert.equal(admission.prime(), true)
  const headers = admission.headers()
  assert.equal([...providers][0].authenticate({ headers }), peers[0])
  admission.dispose()
  assert.equal(providers.size, 0)

  // 没有按名取的入口时读属性被拦 → 当作宿主不支持 Peer 准入（旧宿主照旧走 cookie）。
  const logs = []
  const none = createPeerAdmission({ services: { connection: () => guarded }, log: (_kind, text) => logs.push(text) })
  assert.equal(none.prime(), false)
  assert.match(logs[0] ?? '', /不支持 Peer 准入/)
  assert.throws(() => none.headers(), /不支持 Peer 准入/)
})
