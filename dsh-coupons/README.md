# dsh-coupons · AI查券助手（Demo）

扫码绑定微信 ClawBot（微信官方的机器人通道，与 OpenClaw 无关，插件直接实现 iLink bot 协议），
把你的微信消息接进 DSH。当前为 Demo 版：绑定后机器人自动回复欢迎语与占位回复；
查券 / 返利查询将在后续版本接入。

## 使用

1. 左侧栏打开「AI查券助手」面板，点「生成二维码」。
2. 用手机微信扫码，按手机提示确认授权（可能要求输入验证码）。
3. 绑定成功后机器人立刻给你发欢迎语；你再发任意消息会收到 Demo 回复。

## 能力边界

- 只处理**单聊文字消息**；群聊、图片/文件只记日志不回复（语音取转写文本）。
- 微信限制：机器人只能回复**最近给它发过消息**的用户；新用户的第一条消息会收到欢迎语。
- 登录态失效（`ret -14`）时监听自动暂停 1 小时，面板「解除绑定」后重新扫码即可。
- 生成中的半截消息（`message_state=1`）与重复消息（按 `message_id` 去重，24h 窗口）不回复。

## 配置

```yaml
dsh-coupons:
  channelVersion: 3.0.1/dsh-coupons-0.1.0   # 上报给微信后端的通道版本
  baseUrl: https://ilinkai.weixin.qq.com     # iLink API 基地址
```

## 数据与凭据

- 绑定凭据（bot_token）存 DSH credentials 记录 `dsh-coupons/identity`，不落明文配置。
- 游标、去重表、已欢迎用户与欢迎语存 `<DSH home>/dsh-coupons/state.json`（原子写入）。

## HTTP API（属主，面板使用）

- `POST /dsh-coupons/api`，action：`status` / `logs` / `login:start|pin|cancel` / `unbind` / `welcome:resend` / `settings`
- `GET /dsh-coupons/qr.svg`：当前登录会话的二维码（SVG，no-store）

## 开发

```bash
npm test   # 冒烟：桩 iLink 后端 + 真实 http，覆盖绑定/PIN/过期/收发/-14/解绑
npm run check
```
