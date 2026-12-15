# dsh-skillpie

DeepSeek Harness(DSH)插件:在「插件」页「发现」旁边加一个「技能派」tab,搜索、查看、一键安装 [SkillPie](https://skillpie.cn) 技能库里的 Agent 技能到 DSH 的用户级技能目录(`$DSH_AGENTS_HOME/skills/<normalizedName>`,默认 `~/.agents/skills`),新开会话即可使用。

登录走**配对**:点一下,系统浏览器打开官网登录页,登录并确认授权后回到 DSH 即已登录——登录态存在 DSH 凭据存储里,重启不丢。付费技能**跳官网**购买或用会员解锁,回到 DSH 后自动继续安装。本地技能也能直接从 DSH 发布到技能派(免费或收费)。

## 功能

- **技能派 tab**:搜索框(占满工具条剩余宽度)、刷新、价格筛选(全部 / 免费 / 付费);分类胶囊在工具条下一行,带技能数(`全部(1.2k)`、`通用技能(1.2k)`,半角括号、名字与括号之间不留空格),「全部」固定在左端,其余分类放在横向滚动条里——窗口不够宽时滑动(不显示滚动条),不换行,胶囊之间不留间距(胶囊自带左右内边距);排序下拉(综合 / 下载最多 / 点赞最多 / 最近更新 / 最新上架,常态无边框)放在分类行最右侧;列表滚到底部自动加载下一页(提前 240px 预取,取完在末尾提示「没有更多了」;环境不支持 IntersectionObserver 时退回「加载更多」按钮)。
- **卡片**:标题行 = 技能名 + 调用指令(`/normalizedName`,在对话里输入即可调用)+ 精选标签 + 右侧「安装」按钮(与标题垂直居中;付费未解锁的技能按钮是「¥价格解锁」,价格只出现在按钮里,不再单独挂价签);标题行下方用小字显示作者(头像 + 昵称)、`↓ 下载数 · ★ 点赞数`(站点给了版本号时再加 `vN`),再往下是简介。免费技能不单独标「免费」。
- **最近收录**:无条件浏览(无搜索、全部分类、全部价格、默认排序)时,分类行下面有一栏横向滚动的「最近收录」,一屏三张,滚到接近末尾自动取下一页,头部按钮可左右翻页。小卡片不放调用指令,标题行只有名字和按钮(按钮与标题垂直居中),精选标签放在小字行最前(价格同样只在按钮里)、简介固定占两行——三张卡等高,内容短的也不会在底部留白;名字超长时省略。
- **详情**:介绍、使用说明、SKILL.md(付费技能未解锁前只给介绍)、「在官网打开」。
- **安装**:免费技能点「安装」即落盘,宿主自动发现,新会话生效;已安装的技能可「更新」(先解到暂存目录校验,再整目录原子替换,失败不影响已装版本)。
- **已安装技能**:按 DSH 自己的规则列出技能目录——`$DSH_AGENTS_HOME/skills`(默认 `~/.agents/skills`)和 `$DSH_HOME/skills`(默认 `~/.dsh/skills`,两个是同一目录时只列一次;环境变量与 `skill-filesystem` 一致,装在别处的 `DSH_HOME` 也能认出来)下的全部技能(指向目录的软链照常列出),区分「技能派安装」与「手动安装»;点技能名即查看 SKILL.md;技能派装的可「更新」;任何技能都可「卸载」——点一下变红色「确认卸载」,再点一下才删。
- **登录(配对)**:「登录 SkillPie」→ 系统浏览器打开官网登录页(微信 / 邮箱均可)→ 确认授权 → DSH 自动完成登录;DSH 里显示等待条与「点此打开」兜底,15 分钟内有效。令牌为 CLI 访问令牌,有效期 180 天,存 DSH 凭据存储(`dsh-skillpie/identity`);面板只拿到用户名、显示名、会员等级,不接触 appKey 与邮箱。登录后工具条右侧显示头像与昵称,点开的下拉菜单里是「退出登录」。
- **付费技能**:卡片与详情上的按钮写「¥x.xx解锁」→ 未登录先配对 → 系统浏览器打开官网该技能页 → 购买或用会员解锁 → 回到 DSH 每 3 秒查一次,解锁即自动安装(可「取消等待」);每日下载配额用完会提示去官网开通会员。DSH 内不发生任何支付。
- **发布技能**:工具条右侧「发布技能」→ 按钮原地转圈「正在检查本地技能…」,先把这些技能目录下每个技能检查一遍(能不能打包、技能派上有没有同标识的)再弹窗——弹窗一打开就是最终列表:可发布的(带文件数与体积)能点,技能派上已存在的直接不列,缺 `SKILL.md` 或打包不了的标出原因并禁用。表单预填 `SKILL.md` 的 frontmatter(名称 / 分类 / 简介 / 使用说明),定价放在一行(不另加字段标签):左边分段标签「免费技能 / 付费技能」,右边是价格框与提示——「免费技能」提示任何人都能免费安装,「付费技能」填 1 ~ 9999 积分,提示「1 元 = 10 积分,用户付费后可下载」;点「发布」把该技能目录打成 zip(zip 根级就是 `SKILL.md`)经 CLI 上传接口发出。没登录先走配对,登录后自动接着检查、弹窗;页面刚打开账户信息还没回来时按钮也会先等一下;配对登录的等待状态记在页面会话里,切走再切回「技能派」tab(或从浏览器回到 DSH)会接着轮询,不会丢,不会把已登录的用户送去登录。
- 桌面端与纯 Web GUI 都可用(不再内嵌网页,也不依赖桌面桥)。
- 顺带把 SkillPie 精选插件索引源幂等加进「发现」tab(`lib/integrate-market.js`)。

## 截图

| 技能派 tab(「发现」右边) | 详情 |
| --- | --- |
| ![技能派 tab](docs/skills-tab.png) | ![技能详情](docs/skills-detail.png) |

| 付费技能(未解锁只给介绍) | 已安装技能(点名字看 SKILL.md,可卸载) |
| --- | --- |
| ![付费技能](docs/skills-paid.png) | ![已安装技能](docs/skills-installed.png) |

登录后工具条右侧是头像与昵称,点开的下拉菜单里是「退出登录」:![账户菜单](docs/skills-account.png)

深色主题同样跟随宿主:![深色主题](docs/skills-dark.png)

「发布技能」在按钮上检查本地技能,检查完弹出可发布的技能列表:![发布技能](docs/skills-publish.png)

确认信息(表单预填 `SKILL.md` 的 frontmatter;定价一行:左边分段标签「免费技能 / 付费技能」,右边是价格框与提示):![发布表单](docs/skills-publish-form.png)

## Host API

`POST /dsh-skillpie/api`,JSON 请求 `{ action, ...参数 }`,成功回 `{ ok: true, ... }`,失败回 `{ ok: false, error, code }`(`BAD_REQUEST` / `UNAUTHORIZED` / `NEED_PURCHASE` / `DOWNLOAD_LIMITED` / `NOT_FOUND` / `UPSTREAM` / `NETWORK` …)。仅属主同源可用,供面板或后续对话工具复用。

| action | 参数 | 返回 |
| --- | --- | --- |
| `ping` | — | `{ ok, time }` |
| `me` | — | `{ ok, user, expiresAt, loggedInAt }`(未登录 `user: null`) |
| `pair-start` | — | `{ ok, code, loginUrl, expiresAt, opened, openError }`,同时用系统浏览器打开 `loginUrl` |
| `pair-poll` | `code` | `{ ok, status: 'pending' \| 'authorized' \| 'expired', user? }` |
| `logout` | — | `{ ok }` |
| `list` | `query`, `categoryId`, `sort`, `filter`, `cursor`, `limit` | `{ ok, skills, nextCursor, totalCount }` |
| `categories` | — | `{ ok, categories }` |
| `detail` | `name` | `{ ok, detail }`(付费未装不下发 `skillMd`) |
| `installed` | — | `{ ok, skills }` |
| `install` | `name`, `update` | `{ ok, result: { status: 'installed' \| 'updated' \| 'already-installed', path } }` |
| `uninstall` | `name` | `{ ok, result: { normalizedName, path, symlink? } }` |
| `install-if-unlocked` | `name` | `{ ok, installed, result? , reason?: 'login' \| 'purchase' \| 'limit' }` |
| `purchases` | — | `{ ok, purchases }`(需登录) |
| `skill-file` | `name` | `{ ok, normalizedName, text }` |
| `open-external` | `kind: 'skill' \| 'site'`, `name` | `{ ok, url }`,用系统浏览器打开官网 |
| `publish-inspect-all` | `names`(一次最多 1000 个) | `{ ok, result: { results } }`,`results[<name>]` 是 `{ skill, existing }` 或 `{ error: { code, message } }`,一个失败不影响其它 |
| `publish-inspect` | `name` | `{ ok, result: { skill, existing } }`(`existing` = 技能派上已有的同标识技能) |
| `publish` | `name`, `displayName`, `categoryId`, `description`, `usageInstructions`, `isFree`, `price` | `{ ok, result: { skill, version, sizeText } }`(需登录;收费时 `price` 须是 1 ~ 9999 的整数积分;技能派上已存在一律拦下不上传) |

复用的官网接口:`POST /openapi/auth/start`、`GET /openapi/auth/poll`(配对登录),`GET /api/user/me`、`GET /api/user/me/purchases`,`GET /api/skills`、`GET /api/categories`、`GET /api/skills/by-normalized-name/<name>`、`…/download-url`、`GET /api/uploads/skills/<file>`,发布用 `POST /api/skills/exists`(批量查重,每批 100 个)与 `POST /openapi/skills/upload`;身份一律 `Authorization: Bearer <CLI token>`。

列表与分类接口的 `ownerAvatarUrl`(作者头像)、`versionNo`(当前版本号)、`skillCount`(分类下的技能数)是可选字段:站点没给时自动降级(头像用昵称首字、不显示版本号、胶囊不带计数)。

## 安全

- Host API 同源限定(校验 `Origin` 与 `Host`),并拒绝中转隧道的访客请求(`x-dsh-remote-relay-visitor` 标记头)。
- 访问令牌只存在 DSH 凭据存储,由宿主侧读写;请求 `me` 时服务端不认就清掉本地登录态;过期时间落盘并同步从令牌里解出校验。
- 下载两步(取地址、下载 zip)带同一身份;zip 逐条目校验路径安全,拒绝绝对路径与 `..` 穿越;包体积、解压总量、条目数均有上限;解到暂存目录确认有且只有一个技能目录(含 `SKILL.md`)后才整目录替换,目标目录名只允许单个安全路径段。
- 卸载只删技能根目录下**含 `SKILL.md` 的直接子目录**;技能位置是软链时只摘掉链接本身、不动链接指向的目录;其余目录、文件与非法名字一律拒删。
- 配对登录地址必须与 `baseUrl` 同源;`open-external` 只放行 http(s) 的官网地址。
- 发布只打包选中的那一个技能目录:`node_modules`、`.git` 等不进包,`.env`、`*.pem`、`id_rsa*`、`credentials.json` 这类可能带密钥的文件不进包;单文件 8MB、整包 10MB、2000 个条目的上限;技能派上已存在同标识的技能一律拦下,不上传。

## 安装

```sh
dsh plugin install dsh-skillpie
```

要求:dsh ≥ 0.2.1-rc.3,Node ≥ 22.13。

## 配置

在 profile 的 `cordis.patch.yml` 覆盖该行 `config`:

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `skillRoot` | (空) | 自定义技能目录:留空按 DSH 规则(`$DSH_AGENTS_HOME/skills`,默认 `~/.agents/skills`;列表同时扫 `$DSH_HOME/skills`),填了就只认这一个目录 |
| `baseUrl` | `https://skillpie.cn` | SkillPie 服务地址(自部署可覆盖) |

## 测试

```sh
npm test   # node --test test/market.test.mjs test/publish.test.mjs && node test/smoke.mjs && node test/client-smoke.mjs
```

不依赖 DSH 进程、不连外网:上游接口用假 fetch / 本机 http 桩顶替,技能根用临时目录。

## License

MIT
