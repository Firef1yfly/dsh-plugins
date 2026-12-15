/**
 * dsh-skillpie — client half.
 *
 * 「插件」页里「发现」右边的「技能派」tab(plugins.tab list 槽,order:1;不再注册侧栏面板):
 * - 市场:搜索 / 分类 / 排序 / 免费·付费筛选,卡片行与「发现」同观感;点标题看详情
 * - 登录走配对:宿主 openapi/auth/start 并打开系统浏览器到官网登录页,面板轮询 poll,
 *   令牌落宿主凭据(进程重启不丢);面板只拿到用户信息,拿不到令牌
 * - 付费技能:点「¥价格解锁」→(未登录先登录)→ 官网技能页购买 → 面板每 3s 试一次
 *   install-if-unlocked,买到就装;进行中的等待记在 sessionStorage,切走 tab 再回来接着等
 *   (插件页只挂载当前 tab)
 * - 已安装:DSH 技能目录($DSH_AGENTS_HOME/skills 与 $DSH_HOME/skills)里的技能,可看 SKILL.md、更新(本插件装的)
 *
 * 样式只用 --dsw-alias-* 主题 token;可见文字走 ctx.locale。
 */
window.__ModuleLoader__.load({
  id: 'dsh-skillpie',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef } = React
    const NS = 'dsh-skillpie'
    const ROUTE = '/dsh-skillpie/api'
    const TAB_SLOT = 'plugins.tab'
    const TAB_ID = 'skillpie'
    const TAB_ORDER = 1 // 「发现」不传 order(默认 0),这里排它右边
    const PAGE_SIZE = 24
    /** 「最近收录」一页的张数(一屏三张 → 四屏)。 */
    const LATEST_PAGE = 9 // 「最近收录」固定 3 屏(每屏 3 张),不再滚动加载
    const RAIL_TICK_MS = 5000 // 自动翻页间隔
    const PAIR_TICK_MS = 2000
    const UNLOCK_TICK_MS = 3000
    const FLOW_TTL_MS = 15 * 60 * 1000
    const NOTICE_TTL_MS = 6000
    const STORAGE_FLOW = 'dsh-skillpie.flow'
    const SORTS = ['comprehensive', 'latest', 'downloads', 'likes', 'updated']
    const FILTERS = ['all', 'free', 'paid']

    const zh = {
      tabTitle: '技能派',
      searchPlaceholder: '搜索技能',
      searchLabel: '搜索技能',
      categoryLabel: '分类',
      allCategories: '全部',
      categoryCount: '{name}({n})',
      latestTitle: '最近收录',
      railPrev: '向左翻',
      railNext: '向右翻',
      invokeHint: '在对话里输入 {cmd} 调用这个技能',
      sortLabel: '排序',
      sortComprehensive: '综合排序',
      sortLatest: '最新上架',
      sortDownloads: '最多下载',
      sortLikes: '最多点赞',
      sortUpdated: '最近更新',
      filterLabel: '价格筛选',
      filterAll: '全部',
      filterFree: '免费',
      filterPaid: '付费',
      paid: '付费',
      purchased: '已购买',
      featured: '精选',
      installedTag: '已安装',
      login: '登录 SkillPie',
      logout: '退出登录',
      enterSite: '进入官网',
      loggedIn: '{name}',
      loading: '加载中…',
      loadMore: '加载更多',
      endOfList: '没有更多了',
      retry: '重试',
      refresh: '刷新',
      resultCount: '共 {n} 个技能',
      emptyTitle: '没有匹配的技能',
      emptyHint: '换个关键词或分类试试',
      install: '安装',
      installing: '安装中…',
      installed: '已安装',
      update: '更新',
      updating: '更新中…',
      unlockInstall: '{price}解锁',
      openSite: '在官网打开',
      pairStarting: '正在发起登录…',
      pairWaiting: '已打开浏览器,请在官网完成登录;完成后这里会自动继续',
      pairWaitingWithNext: '请先在浏览器里完成登录,登录后会自动打开「{title}」的购买页',
      pairNotOpened: '浏览器没有自动打开?点这里',
      pairOpen: '没有自动打开?点这里',
      cancel: '取消',
      pairExpired: '登录等待超时,请重新登录',
      pairFailed: '登录失败:{error}',
      loginAgain: '重新登录',
      unlockWaiting: '已打开「{title}」的官网页面,完成购买后会自动安装',
      unlockOpen: '没有打开?点这里前往购买',
      unlockCancel: '取消等待',
      unlockExpired: '等待购买超时;买好后回技能派点「安装」即可',
      loginDone: '登录成功',
      logoutDone: '已退出登录',
      noticeInstalled: '已安装「{title}」到 {path}',
      noticeUpdated: '已更新「{title}」',
      noticeLimit: '今日下载次数已用完,可在官网开通会员或明天再试',
      errorNetwork: '连不上 skillpie.cn,请检查网络后重试',
      errorGeneric: '出错了:{error}',
      downloads: '{n} 次下载',
      likes: '{n} 个赞',
      versionStat: '版本 {version}',
      updatedAt: '更新于 {date}',
      version: '版本 {version}',
      size: '大小 {size}',
      installedTitle: '已安装技能',
      installedEmpty: '还没有安装技能',
      installedEmptyHint: '回到技能派挑一个试试',
      managed: '技能派安装',
      unmanaged: '手动安装',
      viewFile: '查看 SKILL.md',
      uninstall: '卸载',
      uninstallConfirm: '确认卸载',
      uninstalling: '卸载中…',
      uninstallHint: '再点一次确认:删除本机技能目录',
      noticeUninstalled: '已卸载 {title}',
      pathLabel: '位置',
      back: '返回技能派',
      backList: '返回已安装',
      descriptionTitle: '技能介绍',
      usageTitle: '使用说明',
      documentTitle: 'SKILL.md',
      paidHint: '付费技能,购买后可查看完整 SKILL.md',
      authorLabel: '作者',
      categoryField: '分类',
      dismiss: '关闭',
      unknownAuthor: '未知',
      publish: '发布技能',
      publishTitle: '发布技能',
      publishStepSelect: '选择本地技能',
      publishStepForm: '确认信息',
      publishStepDone: '发布完成',
      publishSearch: '搜索本地技能',
      publishSearchLabel: '搜索本地技能',
      publishEmpty: '本地技能库里没有匹配的技能',
      publishAllExists: '本地技能都已发布到技能派',
      publishNoSkills: '本地技能库是空的,先安装或创建一个技能',
      publishCheckingAll: '正在检查本地技能…',
      publishReady: '可发布',
      publishExists: '技能派已存在',
      publishExistsBy: '{name} 发布的 v{version}',
      publishNoSkillMd: '缺少 SKILL.md',
      publishBroken: '无法打包',
      publishUnchecked: '未检查',
      publishFiles: '{n} 个文件 · {size}',
      publishExcluded: '已排除 {n} 个无关文件(.env、node_modules、软链等)',
      publishName: '技能名称',
      publishSlug: '技能标识 /{slug}',
      publishCategory: '分类',
      publishDescription: '简介',
      publishDescriptionHint: '默认取 SKILL.md 的 description',
      publishUsage: '使用说明',
      publishUsageHint: '可选;展示在详情页,告诉用户什么时候、怎么用',
      publishFree: '发布后是免费技能;要改成付费请到技能派后台',
      publishPricing: '定价',
      publishFreeHint: '任何人都能免费安装',
      publishPricingFree: '免费',
      publishTabFree: '免费技能',
      publishTabPaid: '付费技能',
      publishPrice: '价格',
      publishPriceUnit: '积分',
      publishPriceHint: '1 元 = 10 积分,用户付费后可下载',
      publishPriceInvalid: '付费技能的价格须是 1 ~ 9999 的整数积分',
      publishPaidSummary: '{price} 积分',
      publishSubmit: '发布',
      publishSubmitting: '打包并发布中…',
      publishBack: '返回',
      publishCancel: '取消',
      publishClose: '关闭',
      publishView: '查看',
      publishDoneText: '「{name}」已发布到技能派(v{version}),刷新列表即可看到。',
      publishNeedLogin: '登录状态已失效,请重新登录后再发布。',
      publishFailed: '发布失败',
      pairWaitingForPublish: '请先在浏览器里完成登录,登录后会自动打开发布窗口',
    }
    const en = {
      tabTitle: 'SkillPie',
      searchPlaceholder: 'Search skills',
      searchLabel: 'Search skills',
      categoryLabel: 'Category',
      allCategories: 'All',
      categoryCount: '{name}({n})',
      latestTitle: 'Recently added',
      railPrev: 'Scroll left',
      railNext: 'Scroll right',
      invokeHint: 'Type {cmd} in a conversation to use this skill',
      sortLabel: 'Sort',
      sortComprehensive: 'Recommended',
      sortLatest: 'Newest',
      sortDownloads: 'Most downloaded',
      sortLikes: 'Most liked',
      sortUpdated: 'Recently updated',
      filterLabel: 'Price filter',
      filterAll: 'All',
      filterFree: 'Free',
      filterPaid: 'Paid',
      paid: 'Paid',
      purchased: 'Purchased',
      featured: 'Featured',
      installedTag: 'Installed',
      login: 'Sign in to SkillPie',
      logout: 'Sign out',
      enterSite: 'Open skillpie.cn',
      loggedIn: '{name}',
      loading: 'Loading…',
      loadMore: 'Load more',
      endOfList: 'End of list',
      retry: 'Retry',
      refresh: 'Refresh',
      resultCount: '{n} skills',
      emptyTitle: 'No matching skills',
      emptyHint: 'Try another keyword or category',
      install: 'Install',
      installing: 'Installing…',
      installed: 'Installed',
      update: 'Update',
      updating: 'Updating…',
      unlockInstall: 'Unlock {price}',
      openSite: 'Open on skillpie.cn',
      pairStarting: 'Starting sign-in…',
      pairWaiting: 'Finish signing in within the browser; this continues automatically',
      pairWaitingWithNext: 'Sign in within the browser first; the purchase page for "{title}" opens afterwards',
      pairNotOpened: 'Browser did not open? Click here',
      pairOpen: 'Did not open? Click here',
      cancel: 'Cancel',
      pairExpired: 'Sign-in timed out, please try again',
      pairFailed: 'Sign-in failed: {error}',
      loginAgain: 'Sign in again',
      unlockWaiting: 'The official page for "{title}" is open; it installs automatically once purchased',
      unlockOpen: 'Did not open? Go to the purchase page',
      unlockCancel: 'Stop waiting',
      unlockExpired: 'Timed out waiting for the purchase; install from SkillPie once it is done',
      loginDone: 'Signed in',
      logoutDone: 'Signed out',
      noticeInstalled: 'Installed "{title}" to {path}',
      noticeUpdated: 'Updated "{title}"',
      noticeLimit: 'Daily download quota used up; join membership on the site or try again tomorrow',
      errorNetwork: 'Cannot reach skillpie.cn; check the network and retry',
      errorGeneric: 'Something went wrong: {error}',
      downloads: '{n} downloads',
      likes: '{n} likes',
      versionStat: 'Version {version}',
      updatedAt: 'Updated {date}',
      version: 'Version {version}',
      size: 'Size {size}',
      installedTitle: 'Installed skills',
      installedEmpty: 'No skills installed yet',
      installedEmptyHint: 'Pick one from the SkillPie tab',
      managed: 'Installed by SkillPie',
      unmanaged: 'Installed manually',
      viewFile: 'View SKILL.md',
      uninstall: 'Uninstall',
      uninstallConfirm: 'Confirm uninstall',
      uninstalling: 'Uninstalling…',
      uninstallHint: 'Click again to confirm: deletes the skill folder on this machine',
      noticeUninstalled: 'Uninstalled {title}',
      pathLabel: 'Location',
      back: 'Back to SkillPie',
      backList: 'Back to installed',
      descriptionTitle: 'About',
      usageTitle: 'Usage',
      documentTitle: 'SKILL.md',
      paidHint: 'Paid skill; the full SKILL.md is available after purchase',
      authorLabel: 'Author',
      categoryField: 'Category',
      dismiss: 'Dismiss',
      unknownAuthor: 'Unknown',
      publish: 'Publish',
      publishTitle: 'Publish a skill',
      publishStepSelect: 'Choose a local skill',
      publishStepForm: 'Confirm details',
      publishStepDone: 'Published',
      publishSearch: 'Search local skills',
      publishSearchLabel: 'Search local skills',
      publishEmpty: 'No local skill matches',
      publishAllExists: 'Every local skill is already on SkillPie',
      publishNoSkills: 'Your local skill library is empty. Install or create a skill first.',
      publishCheckingAll: 'Checking local skills…',
      publishReady: 'Ready',
      publishExists: 'Already on SkillPie',
      publishExistsBy: 'v{version} by {name}',
      publishNoSkillMd: 'Missing SKILL.md',
      publishBroken: 'Cannot package',
      publishUnchecked: 'Not checked',
      publishFiles: '{n} files · {size}',
      publishExcluded: '{n} irrelevant files (.env, node_modules, symlinks…) were left out',
      publishName: 'Skill name',
      publishSlug: 'Skill id /{slug}',
      publishCategory: 'Category',
      publishDescription: 'Description',
      publishDescriptionHint: 'Defaults to the description in SKILL.md',
      publishUsage: 'Usage instructions',
      publishUsageHint: 'Optional; shown on the detail page',
      publishFree: 'Published skills are free; set a price on skillpie.cn afterwards if needed',
      publishPricing: 'Price setting',
      publishFreeHint: 'Anyone can install it for free',
      publishPricingFree: 'Free',
      publishTabFree: 'Free',
      publishTabPaid: 'Paid',
      publishPrice: 'Price',
      publishPriceUnit: 'points',
      publishPriceHint: '1 CNY = 10 points; users pay before they can download',
      publishPriceInvalid: 'A paid skill needs an integer price between 1 and 9999 points',
      publishPaidSummary: '{price} points',
      publishSubmit: 'Publish',
      publishSubmitting: 'Packaging and publishing…',
      publishBack: 'Back',
      publishCancel: 'Cancel',
      publishClose: 'Close',
      publishView: 'View',
      publishDoneText: '"{name}" is now on SkillPie (v{version}). Refresh the list to see it.',
      publishNeedLogin: 'Your sign-in has expired. Sign in again before publishing.',
      publishFailed: 'Publish failed',
      pairWaitingForPublish: 'Sign in within the browser first; the publish dialog opens afterwards',
    }

    /** 宿主 locale 的 bind(NS):按当前语言取模板并插值 {name}。apply 时绑定。 */
    let T = (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key)

    // ── 小工具 ─────────────────────────────────────────────────────────────
    const cap = (value) => value.charAt(0).toUpperCase() + value.slice(1)
    const PRICE = (cents) => (Number(cents) > 0 ? `¥${(Number(cents) / 100).toFixed(2)}` : '')
    // 下载量、结果数按千分位显示(技能市场里的量级都不大,「1,234 次」比「1.2K 次」直观)
    const count = (() => {
      try { return new Intl.NumberFormat(undefined).format } catch { return (v) => String(v) }
    })()
    const DATE = (ms) => {
      const value = Number(ms)
      if (!Number.isFinite(value) || value <= 0) return ''
      try { return new Date(value).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) } catch { return '' }
    }
    const SIZE = (bytes) => {
      const value = Number(bytes)
      if (!Number.isFinite(value) || value <= 0) return ''
      if (value < 1024) return `${value} B`
      if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
      return `${(value / 1024 / 1024).toFixed(1)} MB`
    }
    const authorOf = (skill) => skill?.ownerDisplayName || skill?.author || ''
    const strOf = (value) => (value == null ? '' : String(value))
    /** 分类计数:1000 以上写成 16.6k 这种形式,1000 以下原样;没有计数返回空串。 */
    const kCount = (value) => {
      const n = Number(value)
      if (!Number.isFinite(n) || n <= 0) return ''
      if (n >= 1e6) return compactStat(n)
      return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)
    }
    /** 翻页追加:同一技能可能出现在相邻两页(排序按热度时会有移动),按 normalizedName 去重。 */
    function appendUnique(items, incoming) {
      const seen = new Set(items.map((item) => item.normalizedName))
      return [...items, ...(Array.isArray(incoming) ? incoming : []).filter((item) => item && !seen.has(item.normalizedName) && seen.add(item.normalizedName))]
    }
    /** 卡片上的下载/点赞数:9.4k、4.2M 这种紧凑写法(一位小数,.0 省略),1000 以下原样。 */
    function compactStat(value) {
      const n = Math.max(0, Math.trunc(Number(value) || 0))
      const trim = (x) => x.toFixed(1).replace(/\.0$/, '')
      if (n < 1000) return String(n)
      if (n < 1e6) return `${trim(n / 1000)}k`
      if (n < 1e9) return `${trim(n / 1e6)}M`
      return `${trim(n / 1e9)}B`
    }

    function readFlow() {
      try {
        const raw = sessionStorage.getItem(STORAGE_FLOW)
        const value = raw ? JSON.parse(raw) : null
        if (!value || typeof value !== 'object') return null
        if (value.type === 'pair' && typeof value.code === 'string') return value
        if (value.type === 'unlock' && typeof value.name === 'string') return value
      } catch { /* 隐私模式等情况 */ }
      return null
    }
    function writeFlow(value) {
      try {
        if (value) sessionStorage.setItem(STORAGE_FLOW, JSON.stringify(value))
        else sessionStorage.removeItem(STORAGE_FLOW)
      } catch { /* 存不了就不持久,本次挂载内照常工作 */ }
    }

    /** 调宿主 API:失败统一抛带 code 的 Error(NETWORK / UNAUTHORIZED / NEED_PURCHASE / DOWNLOAD_LIMITED …)。 */
    async function api(action, payload = {}, signal) {
      let response
      try {
        response = await fetch(ROUTE, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action, ...payload }),
          signal,
        })
      } catch (error) {
        if (error?.name === 'AbortError') throw error
        const failure = new Error('network')
        failure.code = 'NETWORK'
        throw failure
      }
      let data = null
      try { data = await response.json() } catch { data = null }
      if (!response.ok || !data || typeof data !== 'object') {
        const failure = new Error(data?.error || `HTTP ${response.status}`)
        failure.code = data?.code || 'NETWORK'
        throw failure
      }
      if (!data.ok) {
        const failure = new Error(data.error || 'request failed')
        failure.code = data.code || 'INTERNAL'
        throw failure
      }
      return data
    }

    // ── 样式(只用主题 token)────────────────────────────────────────────────
    const STYLES = `
.dsh-skillpie{display:flex;flex-direction:column;gap:16px;min-width:0}
.dsh-skillpie-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.dsh-skillpie-searchbox{position:relative;flex:1 1 220px;min-width:0;display:flex;align-items:center}
.dsh-skillpie-searchbox>svg{position:absolute;left:10px;pointer-events:none;color:var(--dsw-alias-label-tertiary)}
.dsh-skillpie-search{flex:1;min-width:0;height:32px;box-sizing:border-box;padding:0 12px 0 32px;border-radius:var(--dsw-radius-sm);border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;outline:none}
.dsh-skillpie-search::placeholder{color:var(--dsw-alias-label-tertiary)}
.dsh-skillpie-search:focus{border-color:var(--dsw-alias-state-business-primary)}
.dsh-skillpie-selectbox{position:relative;display:inline-flex;align-items:center;flex:none;max-width:100%}
.dsh-skillpie-selectbox>.dsh-skillpie-select-chevron{position:absolute;right:9px;pointer-events:none;color:var(--dsw-alias-label-secondary)}
.dsh-skillpie-select{height:28px;max-width:100%;box-sizing:border-box;padding:0 28px 0 10px;border-radius:var(--dsw-radius-sm);border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;outline:none;cursor:pointer;appearance:none;-webkit-appearance:none}
.dsh-skillpie-select:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-skillpie-select:focus-visible{border-color:var(--dsw-alias-state-business-primary)}
.dsh-skillpie-segment{display:inline-flex;padding:2px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-interactive-bg-hover)}
.dsh-skillpie-pill{height:24px;padding:0 10px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:24px;cursor:pointer}
.dsh-skillpie-pill:hover{color:var(--dsw-alias-label-primary)}
.dsh-skillpie-pill[aria-pressed="true"]{background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary)}
/* 表单里的分段标签(定价「免费技能 / 付费技能」):两段等宽、文字居中,选中段浮起;宽度随文字,放进行里靠左 */
.dsh-skillpie-segtabs{display:flex;padding:2px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-interactive-bg-hover)}
.dsh-skillpie-segtab{flex:1 0 auto;height:28px;padding:0 14px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:28px;text-align:center;white-space:nowrap;cursor:pointer}
.dsh-skillpie-segtab:hover{color:var(--dsw-alias-label-primary)}
.dsh-skillpie-segtab[aria-selected="true"]{background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);font-weight:500}
.dsh-skillpie-segtab:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}
/* 分类平铺在工具条下一行:照宿主 Pill 的观感(圆角胶囊,选中态描边) */
.dsh-skillpie-categories{display:flex;align-items:center;gap:0;margin-top:-8px;min-width:0}
.dsh-skillpie-chip-all{flex:none}
.dsh-skillpie-chip-count{font-family:-apple-system,BlinkMacSystemFont,"Helvetica Neue",Helvetica,Arial,sans-serif}
/* 其余分类的横向滚动条:不换行,宽度不够时滑动;两侧留一点内边距,选中态的描边/悬停底色不被裁掉 */
.dsh-skillpie-category-scroll{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:0;overflow-x:auto;overflow-y:hidden;padding:2px;margin:-2px;scrollbar-width:none;overscroll-behavior-x:contain}
.dsh-skillpie-category-scroll::-webkit-scrollbar{display:none}
.dsh-skillpie-categories-end{margin-left:auto;display:flex;align-items:center;flex:none}
.dsh-skillpie-chip{display:inline-flex;align-items:center;gap:4px;flex:none;height:24px;padding:0 8px;white-space:nowrap;border:0;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:18px;cursor:pointer}
.dsh-skillpie-chip:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-skillpie-chip[aria-pressed="true"]{background:var(--dsw-alias-button-ghost-active-fill,var(--dsw-alias-interactive-bg-hover));color:var(--dsw-alias-label-primary);box-shadow:inset 0 0 0 1px var(--dsw-alias-button-ghost-active-border,transparent)}
.dsh-skillpie-button{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;padding:0 12px;border-radius:var(--dsw-radius-sm);border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;cursor:pointer;white-space:nowrap}
.dsh-skillpie-button:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-skillpie-button:disabled{opacity:.55;cursor:default}
.dsh-skillpie-button-primary{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary-foreground)}
.dsh-skillpie-button-primary:hover{background:var(--dsw-alias-brand-primary);opacity:.9}
.dsh-skillpie-button-sm{height:26px;padding:0 10px;font-size:12px}
.dsh-skillpie-button-icon{width:30px;padding:0}
.dsh-skillpie-button-icon.dsh-skillpie-button-sm{width:26px}
.dsh-skillpie-spacer{flex:1 1 auto}
.dsh-skillpie-account{position:relative;display:inline-flex;max-width:100%}
.dsh-skillpie-account-trigger{display:inline-flex;align-items:center;gap:8px;max-width:100%;height:28px;padding:0 8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font-size:12px;cursor:pointer}
.dsh-skillpie-account-trigger:hover,.dsh-skillpie-account-trigger[aria-expanded="true"]{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-skillpie-avatar{width:20px;height:20px;flex:none;border-radius:50%;object-fit:cover}
.dsh-skillpie-account-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-skillpie-account-chevron{flex:none;color:var(--dsw-alias-label-secondary);transition:transform .12s}
.dsh-skillpie-account-trigger[aria-expanded="true"] .dsh-skillpie-account-chevron{transform:rotate(180deg)}
/* 下拉菜单照宿主 Menu 的观感:半透明面 + 毛玻璃 + 发丝描边投影(深色主题描边用 l3) */
.dsh-skillpie-menu{position:absolute;top:calc(100% + 6px);right:0;z-index:100;min-width:144px;padding:4px;display:flex;flex-direction:column;border:0;border-radius:var(--dsw-radius-lg);background:var(--dsw-menu-surface-fill,var(--dsw-alias-bg-overlay));backdrop-filter:var(--dsw-menu-backdrop-filter,none);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1);box-shadow:var(--dsw-elevation-prominent,0 0 0 .5px var(--dsw-alias-border-l1),0 4px 16px rgba(0,0,0,.08))}
body[data-ds-dark-theme] .dsh-skillpie-menu{--dsw-elevation-stroke-color:var(--dsw-alias-border-l3)}
.dsh-skillpie-menu-item{display:flex;align-items:center;gap:6px;width:100%;min-height:34px;padding:6px 8px;border:0;border-radius:var(--dsw-radius-md);background:transparent;cursor:pointer;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);text-align:left}
@media (hover:hover){.dsh-skillpie-menu-item:hover{background:var(--dsw-alias-interactive-bg-hover)}}
.dsh-skillpie-strip{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin:0;padding:10px 12px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-state-business-tertiary);font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.dsh-skillpie-strip-warn{background:var(--dsw-alias-state-warn-tertiary)}
.dsh-skillpie-strip-error{background:var(--dsw-alias-state-error-secondary);color:var(--dsw-alias-state-error-primary)}
.dsh-skillpie-strip-success{background:var(--dsw-alias-state-success-tertiary);color:var(--dsw-alias-state-success-primary)}
.dsh-skillpie-strip-text{flex:1 1 240px;min-width:0;overflow-wrap:anywhere}
.dsh-skillpie-link{background:none;border:0;padding:0;color:var(--dsw-alias-state-business-primary);font:inherit;font-size:12px;text-decoration:none;cursor:pointer;white-space:nowrap}
.dsh-skillpie-link:hover{text-decoration:underline}
.dsh-skillpie-link-strong{font-weight:500}
.dsh-skillpie-cards{display:flex;flex-direction:column;gap:2px;margin:0;padding:0;list-style:none}
.dsh-skillpie-card{position:relative;display:flex;align-items:center;gap:14px;margin:0 -8px;padding:8px;border-radius:var(--dsw-radius-xl)}
.dsh-skillpie-card:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-skillpie-card-main{display:flex;flex:1;flex-direction:column;gap:4px;min-width:0}
.dsh-skillpie-card-title{display:flex;align-items:flex-start;gap:8px;min-width:0}
.dsh-skillpie-card-lead{display:flex;flex:1;flex-wrap:wrap;align-items:center;gap:4px 8px;min-width:0}
.dsh-skillpie-card-title>.dsh-skillpie-card-end{margin-top:-3px}
.dsh-skillpie-card-title>.dsh-skillpie-card-end .dsh-skillpie-tag{margin-top:4px}
.dsh-skillpie-card-name{padding:0;border:0;background:none;font:inherit;font-size:14px;line-height:20px;font-weight:500;color:var(--dsw-alias-label-primary);cursor:pointer;text-align:left;overflow-wrap:anywhere}
.dsh-skillpie-card-name::after{content:'';position:absolute;inset:0;border-radius:var(--dsw-radius-xl)}
.dsh-skillpie-card-name:focus-visible{outline:none}
.dsh-skillpie-card-name:focus-visible::after{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
.dsh-skillpie-desc{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:1;overflow:hidden;font-size:13px;line-height:18px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}
.dsh-skillpie-meta{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.dsh-skillpie-card-end{position:relative;z-index:1;display:inline-flex;flex:none;align-items:center;gap:8px}
.dsh-skillpie-tag{display:inline-flex;align-items:center;height:18px;padding:0 6px;border-radius:5px;font-size:11px;line-height:18px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);white-space:nowrap}
.dsh-skillpie-tag-paid{background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-state-warn-label)}
.dsh-skillpie-tag-done{background:var(--dsw-alias-state-success-tertiary);color:var(--dsw-alias-state-success-primary)}
.dsh-skillpie-tag-feature{background:var(--dsw-alias-state-business-tertiary);color:var(--dsw-alias-state-business-primary)}
/* 调用标签(/skillpie)、作者头像、带标签的一行元信息 */
.dsh-skillpie-invoke{display:inline-flex;align-items:center;height:18px;padding:0 6px;border-radius:5px;font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:11px;line-height:18px;color:var(--dsw-alias-label-tertiary);background:var(--dsw-alias-bg-layer-2);white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.dsh-skillpie-meta-row{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;min-width:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.dsh-skillpie-stats{display:inline-flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;white-space:nowrap}
.dsh-skillpie-meta-sep{color:var(--dsw-alias-label-tertiary)}
.dsh-skillpie-author{display:inline-flex;align-items:center;gap:6px;min-width:0;max-width:100%}
.dsh-skillpie-avatar{flex:none;width:16px;height:16px;border-radius:50%;object-fit:cover;background:var(--dsw-alias-bg-layer-2)}
.dsh-skillpie-avatar-fallback{display:inline-flex;align-items:center;justify-content:center;font-size:10px;line-height:1;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-3)}
.dsh-skillpie-author-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-skillpie-button-danger{color:var(--dsw-alias-state-error-primary)}
.dsh-skillpie-button-danger:hover{background:var(--dsw-alias-state-error-tertiary)}
.dsh-skillpie-flip{display:inline-flex;transform:scaleX(-1)}
/* 「最近收录」:横向滚动,一屏三张,滚到末尾自动取下一页 */
.dsh-skillpie-latest{display:flex;flex-direction:column;gap:8px}
.dsh-skillpie-rail-head{display:flex;align-items:center;gap:8px}
.dsh-skillpie-rail{display:flex;gap:12px;margin:-2px -2px 0;padding:2px 2px 8px;overflow-x:auto;overscroll-behavior-x:contain;scroll-snap-type:x proximity;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l3) transparent;container-type:inline-size;list-style:none}
.dsh-skillpie-rail:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
.dsh-skillpie-rail-card{position:relative;box-sizing:border-box;flex:0 0 calc((100% - 24px) / 3);min-width:0;display:flex;flex-direction:column;gap:6px;padding:12px 14px;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);scroll-snap-align:start}
@container (max-width:760px){.dsh-skillpie-rail-card{flex-basis:calc((100% - 12px) / 2)}}
@container (max-width:520px){.dsh-skillpie-rail-card{flex-basis:100%}}
/* 小卡各行不换行:名字单行省略、按钮与标题精确垂直居中;小字行(标签 · 作者 · 下载 · 赞)超出时作者名省略;简介固定两行高 */
.dsh-skillpie-rail-card .dsh-skillpie-card-title{align-items:center}
.dsh-skillpie-rail-card .dsh-skillpie-card-title>.dsh-skillpie-card-end{margin-top:0}
.dsh-skillpie-rail-card .dsh-skillpie-card-title>.dsh-skillpie-card-end .dsh-skillpie-tag{margin-top:0}
.dsh-skillpie-rail-card .dsh-skillpie-card-lead{flex-wrap:nowrap}
.dsh-skillpie-rail-card .dsh-skillpie-card-name{min-width:0;flex:0 1 auto;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsh-skillpie-rail-card .dsh-skillpie-meta-row{flex-wrap:nowrap;gap:6px}
.dsh-skillpie-rail-card .dsh-skillpie-meta-row>.dsh-skillpie-tag{flex:none}
.dsh-skillpie-rail-card .dsh-skillpie-meta-row>.dsh-skillpie-stats{flex:none}
.dsh-skillpie-rail-card .dsh-skillpie-desc{-webkit-line-clamp:2;min-height:36px}
.dsh-skillpie-muted{margin:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-tertiary)}
.dsh-skillpie-state{display:flex;flex-direction:column;align-items:center;gap:8px;padding:48px 0;text-align:center}
.dsh-skillpie-state-title{margin:0;font-size:14px;line-height:20px;font-weight:500;color:var(--dsw-alias-label-primary)}
.dsh-skillpie-spinner{flex:none;width:14px;height:14px;border-radius:50%;border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-state-business-primary);animation:dsh-skillpie-spin .8s linear infinite}
@keyframes dsh-skillpie-spin{to{transform:rotate(360deg)}}
.dsh-skillpie-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.dsh-skillpie-title{margin:0;font-size:16px;line-height:24px;font-weight:600;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.dsh-skillpie-paragraph{margin:0;font-size:14px;line-height:22px;color:var(--dsw-alias-label-secondary);white-space:pre-wrap;overflow-wrap:anywhere}
.dsh-skillpie-doc{margin:0;padding:12px 14px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-base);font:12px/18px ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--dsw-alias-label-secondary);white-space:pre-wrap;overflow-wrap:anywhere;max-height:520px;overflow:auto}
.dsh-skillpie-section-title{margin:0;font-size:14px;line-height:20px;font-weight:500;color:var(--dsw-alias-label-primary)}
.dsh-skillpie-section{display:flex;flex-direction:column;gap:8px}
.dsh-skillpie-sentinel{height:1px}
.dsh-skillpie-list-foot{display:flex;justify-content:center;align-items:center;gap:8px;padding:16px 0 8px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.dsh-skillpie-facts{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 12px;margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.dsh-skillpie-facts dt{color:var(--dsw-alias-label-tertiary)}
.dsh-skillpie-facts dd{margin:0;overflow-wrap:anywhere}
.dsh-skillpie-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.dsh-skillpie-overlay{position:fixed;inset:0;z-index:1200;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;background:color-mix(in srgb,var(--dsw-alias-label-primary) 32%,transparent)}
.dsh-skillpie-dialog{display:flex;flex-direction:column;width:min(680px,100%);max-height:100%;box-sizing:border-box;background:var(--dsw-alias-bg-overlay);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-xl);box-shadow:var(--dsw-elevation-prominent,0 18px 48px rgba(0,0,0,.24));outline:none}
.dsh-skillpie-dialog-head{display:flex;align-items:center;gap:12px;padding:14px 16px 10px 20px}
.dsh-skillpie-dialog-title{flex:1;min-width:0;margin:0;font-size:16px;line-height:24px;font-weight:600}
.dsh-skillpie-dialog-step{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.dsh-skillpie-dialog-body{flex:1;min-height:0;overflow-y:auto;padding:4px 20px 16px;display:flex;flex-direction:column;gap:10px}
.dsh-skillpie-dialog-search{flex:0 0 auto}
/* 定价一行:分段标签靠左定宽,价格框 + 提示靠右;窗口窄放不下时提示折到下一行 */
.dsh-skillpie-pricing{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px}
.dsh-skillpie-pricing>.dsh-skillpie-segtabs{flex:0 0 auto}
.dsh-skillpie-pricebox{display:flex;flex:1 1 0;min-width:0;align-items:center;gap:8px}
.dsh-skillpie-pricebox>.dsh-skillpie-input{flex:0 0 160px;width:160px}
.dsh-skillpie-price-hint{flex:1 1 auto;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsh-skillpie-price-unit{font-size:13px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.dsh-skillpie-dialog-select{flex:0 0 auto;display:flex;flex-direction:column;gap:10px}
.dsh-skillpie-dialog-foot{display:flex;align-items:center;gap:8px;padding:12px 20px 16px;border-top:1px solid var(--dsw-alias-border-l1)}
.dsh-skillpie-publish-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px}
.dsh-skillpie-publish-row{display:flex;align-items:center;gap:12px;width:100%;box-sizing:border-box;padding:8px 10px;border:0;border-radius:var(--dsw-radius-lg);background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.dsh-skillpie-publish-row:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.dsh-skillpie-publish-row:disabled{cursor:default;opacity:.72}
.dsh-skillpie-publish-main{display:flex;flex:1;flex-direction:column;gap:2px;min-width:0}
.dsh-skillpie-publish-name{display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:14px;line-height:20px;font-weight:500}
.dsh-skillpie-publish-desc{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-skillpie-publish-status{display:inline-flex;align-items:center;gap:6px;flex:none;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.dsh-skillpie-field{display:flex;flex-direction:column;gap:6px}
.dsh-skillpie-field-label{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.dsh-skillpie-field-hint{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.dsh-skillpie-input,.dsh-skillpie-textarea{box-sizing:border-box;width:100%;padding:6px 10px;border:1px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:18px;outline:none}
.dsh-skillpie-textarea{resize:vertical;min-height:66px}
.dsh-skillpie-input:focus,.dsh-skillpie-textarea:focus{border-color:var(--dsw-alias-state-business-primary)}
.dsh-skillpie-selectbox-field{width:100%}
.dsh-skillpie-selectbox-field>.dsh-skillpie-select{width:100%;height:30px;border-color:var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-1)}
.dsh-skillpie-error{font-size:13px;line-height:20px;color:var(--dsw-alias-state-error-primary)}
.dsh-skillpie-dialog-done{display:flex;flex-direction:column;gap:8px;padding:8px 0 16px;font-size:14px;line-height:22px;color:var(--dsw-alias-label-secondary)}
`
    function installStyles(doc) {
      if (doc.getElementById('dsh-skillpie-style')) return () => {}
      const element = doc.createElement('style')
      element.id = 'dsh-skillpie-style'
      element.textContent = STYLES
      doc.head.appendChild(element)
      return () => element.remove()
    }

    const ICON_SEARCH = h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'aria-hidden': 'true' },
      h('circle', { cx: 7, cy: 7, r: 4.5 }), h('path', { d: 'M10.5 10.5L14 14', strokeLinecap: 'round' }))
    const ICON_REFRESH = h('svg', { width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'aria-hidden': 'true' },
      h('path', { d: 'M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3h-3', strokeLinecap: 'round', strokeLinejoin: 'round' }))
    const ICON_BACK = h('svg', { width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'aria-hidden': 'true' },
      h('path', { d: 'M10 3L5 8l5 5', strokeLinecap: 'round', strokeLinejoin: 'round' }))
    const ICON_CHEVRON = h('svg', { className: 'dsh-skillpie-account-chevron', width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'aria-hidden': 'true' },
      h('path', { d: 'M4 6l4 4 4-4', strokeLinecap: 'round', strokeLinejoin: 'round' }))
    // 排序下拉框自绘的下拉箭头:select 关掉原生外观后由容器绝对定位在右侧,与文字留出间距
    const SELECT_CHEVRON = h('svg', { className: 'dsh-skillpie-select-chevron', width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'aria-hidden': 'true' },
      h('path', { d: 'M4 6l4 4 4-4', strokeLinecap: 'round', strokeLinejoin: 'round' }))
    const SPINNER = h('span', { className: 'dsh-skillpie-spinner', 'aria-hidden': 'true' })

    // ── 展示组件 ───────────────────────────────────────────────────────────
    function Tag({ tone = '', children }) {
      return h('span', { className: `dsh-skillpie-tag${tone ? ` dsh-skillpie-tag-${tone}` : ''}` }, children)
    }

    function State({ title, hint, children }) {
      return h('div', { className: 'dsh-skillpie-state' },
        children,
        title ? h('p', { className: 'dsh-skillpie-state-title' }, title) : null,
        hint ? h('p', { className: 'dsh-skillpie-muted' }, hint) : null)
    }

    /** 作者:头像 + 名字(站点没给头像时退回首字圆点)。 */
    function Author({ name, avatarUrl }) {
      if (!name) return null
      const src = typeof avatarUrl === 'string' && /^https?:\/\//i.test(avatarUrl) ? avatarUrl : ''
      return h('span', { className: 'dsh-skillpie-author' },
        src
          ? h('img', { className: 'dsh-skillpie-avatar', src, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer' })
          : h('span', { className: 'dsh-skillpie-avatar dsh-skillpie-avatar-fallback', 'aria-hidden': 'true' }, Array.from(name)[0] || '?'),
        h('span', { className: 'dsh-skillpie-author-name' }, name))
    }

    /** 调用标签:技能在对话里的调用名 /<normalizedName>。 */
    function InvokeLabel({ skill }) {
      const cmd = `/${skill.normalizedName}`
      return h('code', { className: 'dsh-skillpie-invoke', title: T('invokeHint', { cmd }) }, cmd)
    }

    /** 卡片 / 详情 / 最近收录共用:已安装 → ¥价格解锁 → 安装。 */
    function SkillAction({ skill, view, onInstall, small = true }) {
      const paid = !skill.isFree && Number(skill.price) > 0
      const className = `dsh-skillpie-button dsh-skillpie-button-primary${small ? ' dsh-skillpie-button-sm' : ''}`
      if (view.installed) return h(Tag, { tone: 'done' }, T('installedTag'))
      if (paid && view.purchased === false) {
        return h('button', { type: 'button', className, disabled: view.busy, onClick: () => onInstall(skill) }, T('unlockInstall', { price: PRICE(skill.price) }))
      }
      return h('button', { type: 'button', className, disabled: view.busy, onClick: () => onInstall(skill) }, T(view.busy ? 'installing' : 'install'))
    }

    /** 版本 · ↓下载数 · ★点赞数(v0.1.219 · ↓ 4.2M · ★ 9.4k 这种紧凑写法;哪项没有就省略,悬停看完整数字)。 */
    function Stats({ skill, version = true }) {
      const downloads = Math.trunc(Number(skill.downloadCount) || 0)
      const likes = Math.trunc(Number(skill.likeCount) || 0)
      const versionNo = version ? strOf(skill.versionNo) : ''
      const items = [
        versionNo ? h('span', { key: 'v', title: T('versionStat', { version: versionNo }) }, `v${versionNo}`) : null,
        h('span', { key: 'd', title: T('downloads', { n: count(downloads) }) }, `↓ ${compactStat(downloads)}`),
        h('span', { key: 'l', title: T('likes', { n: count(likes) }) }, `★ ${compactStat(likes)}`),
      ].filter(Boolean)
      return h('span', { className: 'dsh-skillpie-stats' },
        items.map((item, index) => [index > 0 ? h('span', { key: `sep${index}`, className: 'dsh-skillpie-meta-sep' }, '·') : null, item]))
    }

    /** 一行元信息:分类标签 · 作者头像与名字 · 版本/下载/点赞 · 日期(哪项没有就省略);tags 是排在最前面的标签(价格 / 精选等)。 */
    function MetaRow({ skill, date = true, version = true, category = true, tags = null }) {
      return h('div', { className: 'dsh-skillpie-meta-row' },
        category && skill.category ? h(Tag, null, skill.category) : null,
        tags,
        h(Author, { name: authorOf(skill), avatarUrl: skill.ownerAvatarUrl }),
        h(Stats, { skill, version }),
        date && DATE(skill.updatedAt) ? h('span', null, T('updatedAt', { date: DATE(skill.updatedAt) })) : null)
    }

    /** 卡片 / 详情共用的标签:已购、精选;价格不单独标(「解锁安装 ¥x.xx」按钮里已带),「免费」也不标。 */
    function cardTags(skill, view) {
      return [
        view?.purchased ? h(Tag, { key: 'purchased' }, T('purchased')) : null,
        skill.isFeatured ? h(Tag, { key: 'featured', tone: 'feature' }, T('featured')) : null,
      ]
    }

    /**
     * 一行技能卡片。标题行 = 技能名 + 调用标签 + 标签 … 操作按钮(与标题垂直居中);
     * 作者 · 下载 · 点赞用小字紧随标题行其下作次要信息,再往下是简介(与「发现」同结构)。
     */
    function SkillCard({ skill, view, onOpen, onInstall }) {
      return h('li', { className: 'dsh-skillpie-card', 'data-skill-name': skill.normalizedName },
        h('div', { className: 'dsh-skillpie-card-main' },
          h('div', { className: 'dsh-skillpie-card-title' },
            h('div', { className: 'dsh-skillpie-card-lead' },
              h('button', { type: 'button', className: 'dsh-skillpie-card-name', onClick: () => onOpen(skill), title: skill.description || '' }, skill.name),
              h(InvokeLabel, { skill }),
              cardTags(skill, view)),
            h('div', { className: 'dsh-skillpie-card-end' }, h(SkillAction, { skill, view, onInstall }))),
          h(MetaRow, { skill }),
          skill.description ? h('div', { className: 'dsh-skillpie-desc', title: skill.description }, skill.description) : null))
    }

    /**
     * 「最近收录」横向栏里的一张卡(三张一屏)。窄卡里每行都不换行:标题行只有名字(超长省略)+ 按钮,
     * 价格 / 精选标签挪到小字行最前,简介固定占两行 —— 三张卡结构一致、等高,短的也不会在底部留白。
     * 小卡不放调用指令,列表卡和详情页才有。
     */
    function RailCard({ skill, view, onOpen, onInstall }) {
      return h('li', { className: 'dsh-skillpie-rail-card', 'data-skill-name': skill.normalizedName },
        h('div', { className: 'dsh-skillpie-card-title' },
          h('div', { className: 'dsh-skillpie-card-lead' },
            h('button', { type: 'button', className: 'dsh-skillpie-card-name', onClick: () => onOpen(skill), title: skill.description || '' }, skill.name)),
          h('div', { className: 'dsh-skillpie-card-end' }, h(SkillAction, { skill, view, onInstall }))),
        h(MetaRow, { skill, date: false, category: false, tags: cardTags(skill, view) }),
        skill.description ? h('div', { className: 'dsh-skillpie-desc', title: skill.description }, skill.description) : null)
    }

    /** 「最近收录」的翻页几何:量出当前屏、总屏数(按卡片宽+间距对齐),算出目标屏的 scrollLeft;末屏不满时贴到末尾。direction 为 null 是自动翻页(末屏绕回第一屏),±1 是手动(到头就停)。 */
    function railMetrics(el) {
      const items = el.querySelectorAll ? el.querySelectorAll('[data-skill-name]') : []
      const first = items[0]
      if (!first) return null
      let gap = 0
      try { gap = Number.parseFloat(getComputedStyle(el).columnGap) || 0 } catch { gap = 0 }
      return { scrollLeft: el.scrollLeft, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, cardWidth: first.getBoundingClientRect().width, gap, count: items.length }
    }
    function railPageOffset(metrics, direction) {
      if (!metrics || !metrics.clientWidth || !metrics.cardWidth || metrics.count <= 0) return null
      const stride = metrics.cardWidth + metrics.gap
      const perPage = Math.max(1, Math.round((metrics.clientWidth + metrics.gap) / stride))
      const pages = Math.ceil(metrics.count / perPage)
      if (pages <= 1) return null
      const stepWidth = stride * perPage
      const maxLeft = Math.max(0, metrics.scrollWidth - metrics.clientWidth)
      const current = metrics.scrollLeft >= maxLeft - 1 ? pages - 1 : Math.min(pages - 1, Math.round(metrics.scrollLeft / stepWidth))
      const target = direction === null ? (current + 1) % pages : Math.min(pages - 1, Math.max(0, current + direction))
      if (target === current) return null
      return target === pages - 1 ? maxLeft : Math.min(maxLeft, target * stepWidth)
    }

    /** 「最近收录」:固定 3 屏,每 5 秒自动翻到下一屏、末屏绕回第一屏;鼠标悬停/键盘聚焦在里面时暂停,头部左右按钮手动翻屏。 */
    function LatestRail({ latest, view, onOpen, onInstall, onRetry }) {
      const railRef = useRef(null)
      const pausedRef = useRef(false)
      const scrollToPage = (direction) => {
        const el = railRef.current
        if (!el || typeof el.scrollTo !== 'function') return
        const left = railPageOffset(railMetrics(el), direction)
        if (left !== null) el.scrollTo({ left, behavior: 'smooth' })
      }
      // 自动翻页:元素在每次到点时才从 ref 取(列表晚于挂载到达);切走 tab 即卸载,定时器随之清掉
      useEffect(() => {
        const timer = setInterval(() => {
          if (pausedRef.current || document.hidden) return
          scrollToPage(null)
        }, RAIL_TICK_MS)
        return () => clearInterval(timer)
      }, [])
      let body = null
      if (latest.status === 'loading' || latest.status === 'idle') body = h(State, { title: T('loading') }, SPINNER)
      else if (latest.status === 'error') {
        body = h(State, { title: latest.error }, h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-sm', onClick: onRetry }, T('retry')))
      } else if (latest.items.length > 0) {
        body = h('ul', { className: 'dsh-skillpie-rail', ref: railRef, tabIndex: 0, 'aria-label': T('latestTitle'),
          onMouseEnter: () => { pausedRef.current = true }, onMouseLeave: () => { pausedRef.current = false },
          onFocus: () => { pausedRef.current = true }, onBlur: () => { pausedRef.current = false } },
          latest.items.map((skill) => h(RailCard, { key: skill.normalizedName, skill, view: view(skill), onOpen, onInstall })))
      }
      if (!body) return null
      const nav = 'dsh-skillpie-button dsh-skillpie-button-sm dsh-skillpie-button-icon'
      return h('section', { className: 'dsh-skillpie-latest', 'aria-label': T('latestTitle') },
        h('div', { className: 'dsh-skillpie-rail-head' },
          h('h3', { className: 'dsh-skillpie-section-title' }, T('latestTitle')),
          h('div', { className: 'dsh-skillpie-spacer' }),
          latest.items.length > 0 ? h('button', { type: 'button', className: nav, 'aria-label': T('railPrev'), title: T('railPrev'), onClick: () => scrollToPage(-1) }, ICON_BACK) : null,
          latest.items.length > 0 ? h('button', { type: 'button', className: nav, 'aria-label': T('railNext'), title: T('railNext'), onClick: () => scrollToPage(1) }, h('span', { className: 'dsh-skillpie-flip', 'aria-hidden': 'true' }, ICON_BACK)) : null),
        body)
    }

    /** 技能详情:介绍 / 使用说明 / SKILL.md(付费未解锁不给全文)+ 右上角安装。 */
    function SkillDetail({ detail, view, onBack, onInstall, onOpenSite }) {
      const skill = detail.data
      const head = h('div', { className: 'dsh-skillpie-toolbar' },
        h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-sm dsh-skillpie-button-icon', 'aria-label': T('back'), title: T('back'), onClick: onBack }, ICON_BACK),
        h('div', { className: 'dsh-skillpie-spacer' }),
        h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-sm', onClick: () => onOpenSite('skill', detail.name) }, T('openSite')))
      if (detail.status === 'loading') return h('div', { className: 'dsh-skillpie-section' }, head, h(State, { title: T('loading') }, SPINNER))
      if (detail.status === 'error' || !skill) {
        return h('div', { className: 'dsh-skillpie-section' }, head,
          h(State, { title: detail.error || T('errorGeneric', { error: '' }), hint: T('emptyHint') },
            h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-sm', onClick: onBack }, T('back'))))
      }
      const action = h(SkillAction, { skill, view, onInstall, small: false })
      // 站点与本地 SKILL.md 多为 CRLF,<pre> 会把 \r 也当成换行而出现双倍空行
      const document = (skill.skillMd || '').replace(/\r\n?/g, '\n')
      return h('div', { className: 'dsh-skillpie' },
        head,
        h('div', { className: 'dsh-skillpie-head' },
          h('h2', { className: 'dsh-skillpie-title' }, skill.name),
          h(InvokeLabel, { skill }),
          cardTags(skill, view),
          h('div', { className: 'dsh-skillpie-spacer' }),
          action),
        h(MetaRow, { skill, date: false, version: false }),
        skill.description ? h('div', { className: 'dsh-skillpie-section' }, h('h3', { className: 'dsh-skillpie-section-title' }, T('descriptionTitle')), h('p', { className: 'dsh-skillpie-paragraph' }, skill.description)) : null,
        skill.usageInstructions ? h('div', { className: 'dsh-skillpie-section' }, h('h3', { className: 'dsh-skillpie-section-title' }, T('usageTitle')), h('p', { className: 'dsh-skillpie-paragraph' }, skill.usageInstructions)) : null,
        h('div', { className: 'dsh-skillpie-section' },
          h('h3', { className: 'dsh-skillpie-section-title' }, T('documentTitle')),
          document ? h('pre', { className: 'dsh-skillpie-doc' }, document) : h('p', { className: 'dsh-skillpie-muted' }, T('paidHint'))),
        h('dl', { className: 'dsh-skillpie-facts' },
          h('dt', null, T('authorLabel')), h('dd', null, authorOf(skill) || T('unknownAuthor')),
          h('dt', null, T('categoryField')), h('dd', null, skill.category || '—'),
          skill.version?.versionNo ? [h('dt', { key: 'v' }, T('version', { version: '' }).trim()), h('dd', { key: 'vd' }, String(skill.version.versionNo))] : null,
          SIZE(skill.version?.packageSize) ? [h('dt', { key: 's' }, T('size', { size: '' }).trim()), h('dd', { key: 'sd' }, SIZE(skill.version.packageSize))] : null,
          DATE(skill.updatedAt) ? [h('dt', { key: 'u' }, T('updatedAt', { date: '' }).trim()), h('dd', { key: 'ud' }, DATE(skill.updatedAt))] : null))
    }

    /** 「卸载」两步确认:第一下变成「确认卸载」,4 秒内再点一下才真删;点别处/超时自动复位。 */
    function UninstallButton({ skill, busy, onUninstall }) {
      const [confirming, setConfirming] = useState(false)
      const timer = useRef(null)
      useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
      const onClick = () => {
        if (busy) return
        if (!confirming) {
          setConfirming(true)
          timer.current = setTimeout(() => { timer.current = null; setConfirming(false) }, 4000)
          return
        }
        if (timer.current) { clearTimeout(timer.current); timer.current = null }
        setConfirming(false)
        onUninstall(skill)
      }
      return h('button', {
        type: 'button',
        className: `dsh-skillpie-button dsh-skillpie-button-sm${confirming ? ' dsh-skillpie-button-danger' : ''}`,
        title: T(confirming ? 'uninstallHint' : 'uninstall'),
        disabled: busy,
        onClick,
      }, T(busy ? 'uninstalling' : confirming ? 'uninstallConfirm' : 'uninstall'))
    }

    /** 已安装技能列表:点整行看 SKILL.md;行尾是「更新」(技能派装的才有)和「卸载」。 */
    function InstalledList({ skills, busy, onOpenFile, onUpdate, onUninstall, onBack }) {
      return h('div', { className: 'dsh-skillpie' },
        h('div', { className: 'dsh-skillpie-toolbar' },
          h('span', { className: 'dsh-skillpie-title' }, T('installedTitle')),
          skills.length ? h('span', { className: 'dsh-skillpie-meta' }, T('resultCount', { n: skills.length })) : null,
          h('div', { className: 'dsh-skillpie-spacer' }),
          h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-sm', onClick: onBack }, T('back'))),
        skills.length === 0
          ? h(State, { title: T('installedEmpty'), hint: T('installedEmptyHint') })
          : h('ul', { className: 'dsh-skillpie-cards' }, skills.map((skill) => {
            const isBusy = busy.includes(skill.normalizedName)
            const facts = [skill.category || '', DATE(skill.installedAt) ? T('updatedAt', { date: DATE(skill.installedAt) }) : '', skill.path ? `${T('pathLabel')} ${skill.path}` : ''].filter(Boolean).join(' · ')
            return h('li', { key: skill.normalizedName, className: 'dsh-skillpie-card', 'data-skill-name': skill.normalizedName },
              h('div', { className: 'dsh-skillpie-card-main' },
                h('div', { className: 'dsh-skillpie-card-title' },
                  h('div', { className: 'dsh-skillpie-card-lead' },
                    h('button', { type: 'button', className: 'dsh-skillpie-card-name', onClick: () => onOpenFile(skill), title: T('viewFile') }, skill.title || skill.normalizedName),
                    h(InvokeLabel, { skill }),
                    h(Tag, { tone: skill.managed ? 'done' : '' }, T(skill.managed ? 'managed' : 'unmanaged'))),
                  h('div', { className: 'dsh-skillpie-card-end' },
                    skill.managed ? h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-sm', disabled: isBusy, onClick: () => onUpdate(skill) }, T(isBusy ? 'updating' : 'update')) : null,
                    h(UninstallButton, { skill, busy: isBusy, onUninstall }))),
                h('div', { className: 'dsh-skillpie-meta', title: skill.path }, facts),
                skill.description ? h('div', { className: 'dsh-skillpie-desc', title: skill.description }, skill.description) : null))
          })))
    }

    // ── tab 根组件 ─────────────────────────────────────────────────────────
    /**
     * 已登录后的账户入口:头像 + 昵称,点开一个下拉菜单(目前只有「退出登录」)。
     * 点外面 / Esc / 窗口失焦都会收起;Esc 收起后焦点回到触发器。
     */
    /** 发布技能弹窗:选本地技能 → 确认信息(frontmatter 自动预填)→ 发布;技能派上已有的技能不列出来(检查完成后从列表里消失)。 */
    /** 把宿主「批量检查本地技能」的结果整理成弹窗用的逐技能状态:能发布的 / 技能派上已有的 / 坏包的;没有结果的按坏包处理。 */
    function publishChecks(names, results) {
      const broken = (error) => {
        const code = error?.code
        return { status: code === 'NO_SKILL_MD' ? 'no-skill-md' : 'broken', error: code === 'NETWORK' ? T('errorNetwork') : error?.message || T('publishFailed') }
      }
      return Object.fromEntries(names.map((name) => {
        const result = results[name]
        if (!result) return [name, broken(null)]
        if (result.error) return [name, broken(result.error)]
        return [name, result.existing ? { status: 'exists', skill: result.skill, existing: result.existing } : { status: 'ready', skill: result.skill }]
      }))
    }

    function PublishDialog({ categories, skills, checks, onClose, onPublished, onNeedLogin, onOpenDetail }) {
      const [step, setStep] = useState('select') // select | form | done
      const [query, setQuery] = useState('')
      // checks:打开前就检查完的逐技能结果 normalizedName → { status: ready|exists|no-skill-md|broken, skill?, existing?, error? }
      // (「发布技能」按钮上检查,检查完才打开弹窗,所以弹窗里没有检查中状态)
      const [form, setForm] = useState(null)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [result, setResult] = useState(null)
      const overlayRef = useRef(null)
      const dialogRef = useRef(null)
      const closeRef = useRef(onClose)
      closeRef.current = onClose

      // Esc 关闭;遮罩上拦住滚轮,不让页面在弹窗底下跟着滚
      useEffect(() => {
        const onKey = (event) => { if (event.key === 'Escape' && !busy) { event.stopPropagation(); closeRef.current() } }
        const overlay = overlayRef.current
        const dialog = dialogRef.current
        const onWheel = (event) => { if (!dialog || !dialog.contains(event.target)) event.preventDefault() }
        document.addEventListener('keydown', onKey)
        if (overlay) overlay.addEventListener('wheel', onWheel, { passive: false })
        return () => {
          document.removeEventListener('keydown', onKey)
          if (overlay) overlay.removeEventListener('wheel', onWheel)
        }
      }, [busy])

      const pick = (skill, check) => {
        const info = check.skill
        const wanted = String(info.categoryText || '').trim().toLowerCase()
        const matched = wanted
          ? categories.find((item) => { const display = String(item.displayName || '').toLowerCase(); const name = String(item.name || '').toLowerCase(); return display === wanted || name === wanted || wanted.includes(display) || display.includes(wanted) })
          : undefined
        const fallback = categories.find((item) => item.name === 'common') ?? categories[0]
        setForm({
          name: info.normalizedName,
          slug: info.slug,
          displayName: info.displayName || info.normalizedName,
          categoryId: (matched ?? fallback)?.id ?? '',
          description: info.description || '',
          usageInstructions: '',
          isFree: true,
          price: '',
          files: info.files,
          sizeText: info.sizeText,
          excluded: (info.excluded || []).length,
        })
        setError('')
        setStep('form')
      }

      const submit = async () => {
        // 收费时价格必须是 1 ~ 9999 的整数积分(与技能派后台同一规则),不合格就地提示、不发请求
        const price = String(form.price ?? '').trim()
        const priceNumber = Number(price)
        if (!form.isFree && !(price !== '' && Number.isInteger(priceNumber) && priceNumber >= 1 && priceNumber <= 9999)) {
          setError(T('publishPriceInvalid'))
          return
        }
        setBusy(true)
        setError('')
        try {
          const data = await api('publish', { name: form.name, displayName: form.displayName, categoryId: form.categoryId, description: form.description, usageInstructions: form.usageInstructions, isFree: !!form.isFree, price: form.isFree ? null : priceNumber })
          setResult(data.result ?? null)
          setStep('done')
          onPublished(data.result ?? null)
        } catch (failure) {
          if (failure?.code === 'UNAUTHORIZED') onNeedLogin()
          else setError(failure?.code === 'NETWORK' ? T('errorNetwork') : failure?.message || T('publishFailed'))
        } finally { setBusy(false) }
      }

      const statusOf = (check) => {
        // 弹窗打开前检查就做完了;没有结果只可能是检查之后新装进来的技能,标成「未检查」而不是永远转圈
        if (!check || check.status === 'checking') return h('span', { className: 'dsh-skillpie-publish-status', title: T('publishUnchecked') }, h(Tag, null, T('publishUnchecked')))
        if (check.status === 'ready') {
          return h('span', { className: 'dsh-skillpie-publish-status' },
            h(Tag, { tone: 'done' }, T('publishReady')),
            h('span', { className: 'dsh-skillpie-muted' }, T('publishFiles', { n: check.skill.files, size: check.skill.sizeText })))
        }
        if (check.status === 'exists') {
          return h('span', { className: 'dsh-skillpie-publish-status', title: T('publishExistsBy', { name: check.existing.ownerDisplayName || T('unknownAuthor'), version: check.existing.versionNo ?? 1 }) },
            h(Tag, { tone: 'paid' }, T('publishExists')))
        }
        return h('span', { className: 'dsh-skillpie-publish-status', title: check.error || '' }, h(Tag, null, check.status === 'no-skill-md' ? T('publishNoSkillMd') : T('publishBroken')))
      }

      let content
      let foot
      if (step === 'select') {
        const needle = query.trim().toLowerCase()
        // 技能派上已存在的直接不展示
        const shown = (skill) => checks[skill.normalizedName]?.status !== 'exists'
        const visible = skills.filter((skill) => shown(skill) && (!needle
          || skill.normalizedName.toLowerCase().includes(needle)
          || String(skill.title || '').toLowerCase().includes(needle)
          || String(skill.description || '').toLowerCase().includes(needle)))
        const allPublished = skills.length > 0 && skills.every((skill) => checks[skill.normalizedName]?.status === 'exists')
        content = [h('div', { className: 'dsh-skillpie-dialog-select' },
          skills.length
            ? h('div', { className: 'dsh-skillpie-searchbox dsh-skillpie-dialog-search' }, ICON_SEARCH,
              h('input', { type: 'search', className: 'dsh-skillpie-search', value: query, placeholder: T('publishSearch'), 'aria-label': T('publishSearchLabel'), autoFocus: true, onChange: (event) => setQuery(event.target.value) }))
            : null,
          skills.length === 0
            ? h(State, { title: T('publishNoSkills') })
            : visible.length === 0
              ? h(State, { title: needle || !allPublished ? T('publishEmpty') : T('publishAllExists') })
              : h('ul', { className: 'dsh-skillpie-publish-list', role: 'list' }, visible.map((skill) => {
                const check = checks[skill.normalizedName]
                const disabled = !check || check.status !== 'ready'
                return h('li', { key: skill.normalizedName },
                  h('button', { type: 'button', className: 'dsh-skillpie-publish-row', disabled, 'aria-disabled': disabled ? 'true' : 'false', onClick: () => pick(skill, check) },
                    h('div', { className: 'dsh-skillpie-publish-main' },
                      h('div', { className: 'dsh-skillpie-publish-name' }, skill.title || skill.normalizedName, h(InvokeLabel, { skill })),
                      h('div', { className: 'dsh-skillpie-publish-desc' }, skill.description || (check?.skill ? T('publishFiles', { n: check.skill.files, size: check.skill.sizeText }) : ''))),
                    statusOf(check)))
              })))]
        foot = [h('div', { className: 'dsh-skillpie-spacer' }), h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-sm', onClick: onClose }, T('publishCancel'))]
      } else if (step === 'form') {
        const field = (label, control, hint) => h('div', { className: 'dsh-skillpie-field' },
          label ? h('label', { className: 'dsh-skillpie-field-label' }, label) : null,
          control,
          hint ? h('div', { className: 'dsh-skillpie-field-hint' }, hint) : null)
        content = [
          field(T('publishName'),
            h('input', { className: 'dsh-skillpie-input', value: form.displayName, autoFocus: true, onChange: (event) => setForm({ ...form, displayName: event.target.value }) }),
            T('publishSlug', { slug: form.slug })),
          field(T('publishCategory'),
            h('div', { className: 'dsh-skillpie-selectbox dsh-skillpie-selectbox-field' },
              h('select', { className: 'dsh-skillpie-select', value: form.categoryId, 'aria-label': T('publishCategory'), disabled: !categories.length, onChange: (event) => setForm({ ...form, categoryId: event.target.value }) },
                categories.map((item) => h('option', { key: item.id, value: item.id }, item.displayName))),
              SELECT_CHEVRON)),
          field(T('publishDescription'),
            h('textarea', { className: 'dsh-skillpie-textarea', rows: 3, value: form.description, placeholder: T('publishDescriptionHint'), onChange: (event) => setForm({ ...form, description: event.target.value }) })),
          // 定价一行:左边分段标签「免费技能 / 付费技能」,右边价格框 + 提示(免费时是免费说明);不另加字段标签
          field(null,
            h('div', { className: 'dsh-skillpie-pricing' },
              h('div', { className: 'dsh-skillpie-segtabs', role: 'tablist', 'aria-label': T('publishPricing') },
                h('button', { type: 'button', role: 'tab', className: 'dsh-skillpie-segtab', 'aria-selected': form.isFree ? 'true' : 'false', onClick: () => setForm({ ...form, isFree: true }) }, T('publishTabFree')),
                h('button', { type: 'button', role: 'tab', className: 'dsh-skillpie-segtab', 'aria-selected': form.isFree ? 'false' : 'true', onClick: () => setForm({ ...form, isFree: false }) }, T('publishTabPaid'))),
              form.isFree
                ? h('span', { className: 'dsh-skillpie-field-hint' }, T('publishFreeHint'))
                : h('div', { className: 'dsh-skillpie-pricebox' },
                  h('input', { className: 'dsh-skillpie-input', type: 'number', min: 1, max: 9999, step: 1, inputMode: 'numeric', value: form.price, placeholder: '1 ~ 9999', 'aria-label': T('publishPrice'), onChange: (event) => setForm({ ...form, price: event.target.value }) }),
                  h('span', { className: 'dsh-skillpie-price-unit' }, T('publishPriceUnit')),
                  h('span', { className: 'dsh-skillpie-field-hint dsh-skillpie-price-hint', title: T('publishPriceHint') }, T('publishPriceHint'))))),
          field(T('publishUsage'),
            h('textarea', { className: 'dsh-skillpie-textarea', rows: 4, value: form.usageInstructions, placeholder: T('publishUsageHint'), onChange: (event) => setForm({ ...form, usageInstructions: event.target.value }) }),
            T('publishUsageHint')),
          h('div', { className: 'dsh-skillpie-field-hint' },
            T('publishFiles', { n: form.files, size: form.sizeText }),
            form.excluded ? ` · ${T('publishExcluded', { n: form.excluded })}` : '',
            ` · ${form.isFree ? T('publishPricingFree') : T('publishPaidSummary', { price: String(form.price ?? '').trim() || '?' })}`),
          error ? h('div', { className: 'dsh-skillpie-error', role: 'alert' }, error) : null,
        ]
        foot = [
          h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-sm', disabled: busy, onClick: () => setStep('select') }, T('publishBack')),
          h('div', { className: 'dsh-skillpie-spacer' }),
          h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-primary', disabled: busy || !form.displayName.trim() || !form.description.trim(), onClick: submit },
            busy ? T('publishSubmitting') : T('publishSubmit')),
        ]
      } else {
        content = [h('div', { className: 'dsh-skillpie-dialog-done' }, T('publishDoneText', { name: result?.skill?.name ?? form.displayName, version: result?.version?.versionNo ?? 1 }))]
        foot = [
          h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-sm', onClick: onClose }, T('publishClose')),
          h('div', { className: 'dsh-skillpie-spacer' }),
          h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-primary', onClick: () => { onClose(); onOpenDetail(result?.skill?.normalizedName) } }, T('publishView')),
        ]
      }
      const stepLabel = step === 'select' ? T('publishStepSelect') : step === 'form' ? T('publishStepForm') : T('publishStepDone')
      return h('div', { className: 'dsh-skillpie-overlay', ref: overlayRef, onMouseDown: (event) => { if (event.target === event.currentTarget && !busy) onClose() } },
        h('div', { className: 'dsh-skillpie-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'dsh-skillpie-publish-title', ref: dialogRef, tabIndex: -1 },
          h('div', { className: 'dsh-skillpie-dialog-head' },
            h('h2', { id: 'dsh-skillpie-publish-title', className: 'dsh-skillpie-dialog-title' }, T('publishTitle')),
            h('span', { className: 'dsh-skillpie-dialog-step' }, stepLabel),
            h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-sm dsh-skillpie-button-icon', 'aria-label': T('publishClose'), title: T('publishClose'), disabled: busy, onClick: onClose }, '×')),
          h('div', { className: 'dsh-skillpie-dialog-body' }, content),
          h('div', { className: 'dsh-skillpie-dialog-foot' }, foot)))
    }

    function AccountMenu({ user, onLogout, onOpenSite }) {
      const name = T('loggedIn', { name: user?.displayName || user?.username || '' })
      const [open, setOpen] = useState(false)
      const rootRef = useRef(null)
      const triggerRef = useRef(null)
      useEffect(() => {
        if (!open) return undefined
        const onPointerDown = (event) => { if (!rootRef.current?.contains(event.target)) setOpen(false) }
        const onKeyDown = (event) => {
          if (event.key !== 'Escape') return
          setOpen(false)
          triggerRef.current?.focus()
        }
        const onBlur = () => setOpen(false)
        document.addEventListener('pointerdown', onPointerDown)
        document.addEventListener('keydown', onKeyDown)
        window.addEventListener('blur', onBlur)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown)
          document.removeEventListener('keydown', onKeyDown)
          window.removeEventListener('blur', onBlur)
        }
      }, [open])
      return h('div', { className: 'dsh-skillpie-account', ref: rootRef },
        h('button', { type: 'button', className: 'dsh-skillpie-account-trigger', ref: triggerRef, title: name, 'aria-haspopup': 'menu', 'aria-expanded': open, onClick: () => setOpen(!open) },
          user?.avatarUrl ? h('img', { className: 'dsh-skillpie-avatar', src: user.avatarUrl, alt: '' }) : null,
          h('span', { className: 'dsh-skillpie-account-name' }, name),
          ICON_CHEVRON),
        open
          ? h('div', { className: 'dsh-skillpie-menu', role: 'menu' },
            h('button', { type: 'button', className: 'dsh-skillpie-menu-item', role: 'menuitem', onClick: () => { setOpen(false); onOpenSite() } }, T('enterSite')),
            h('button', { type: 'button', className: 'dsh-skillpie-menu-item', role: 'menuitem', onClick: () => { setOpen(false); onLogout() } }, T('logout')))
          : null)
    }

    function SkillpieSection() {
      // 账户与目录
      const [me, setMe] = useState(null) // null = 未登录;{ user, expiresAt, loggedInAt }
      const [purchases, setPurchases] = useState(null) // null = 未知;Set<normalizedName>
      const [categories, setCategories] = useState([])
      const [installedList, setInstalledList] = useState([])
      const [installedNames, setInstalledNames] = useState([])
      // 视图:market / installed / detail(name) / file(name)
      const [view, setView] = useState({ mode: 'market' })
      // 筛选与列表
      const [query, setQuery] = useState('')
      const [debounced, setDebounced] = useState('')
      const [categoryId, setCategoryId] = useState('')
      const [sort, setSort] = useState('comprehensive')
      const [filter, setFilter] = useState('all')
      const [reloadKey, setReloadKey] = useState(0)
      const [listing, setListing] = useState({ status: 'idle', skills: [], nextCursor: null, totalCount: 0, error: '' })
      const [busy, setBusy] = useState([])
      // 进行中的流程:配对登录 / 等购买(sessionStorage 里恢复,插件页切 tab 会卸载)
      const [flow, setFlow] = useState(readFlow)
      const [flowState, setFlowState] = useState(readFlow ? 'waiting' : 'idle') // idle | starting | waiting | expired | error
      const [flowError, setFlowError] = useState('')
      const [notice, setNotice] = useState(null) // { kind: info|warn|error|success, text, link? }
      const [detail, setDetail] = useState(null)
      const [file, setFile] = useState(null)
      const [detailTick, setDetailTick] = useState(0)
      // 「最近收录」横向栏:sort=latest 的独立一串,滚到末尾续取
      const [latest, setLatest] = useState({ status: 'idle', items: [], error: '' })
      // 本次挂载里发起的流程 key:它们的首轮轮询稍等再查;其余都是恢复的,立刻查
      const freshFlows = useRef(new Set())
      const [publishOpen, setPublishOpen] = useState(false)
      // 「发布技能」:先在按钮上检查本地技能(能不能打包、技能派上有没有),检查完再弹窗;checks 是弹窗要用的逐技能结果
      const [publishPrep, setPublishPrep] = useState({ status: 'idle', checks: {} }) // idle | checking
      const prepSeq = useRef(0)
      // 挂载那次账户请求:落地前 me 为 null 只说明「还不知道」,「发布技能」要先等它,否则已登录的用户会被白白送去配对登录
      const meLoadedRef = useRef(false)
      const meTaskRef = useRef(null) // resolve 成账户值(null = 未登录)
      // 登录流程的轮询回调拿着旧闭包,检查时要从 ref 读最新的本地技能列表
      const installedRef = useRef(installedList)
      installedRef.current = installedList
      useEffect(() => () => { prepSeq.current += 1 }, [])
      const listKey = `${debounced}\u0000${categoryId}\u0000${sort}\u0000${filter}`
      const flowKey = flow ? (flow.type === 'pair' ? `pair:${flow.code}` : `unlock:${flow.name}`) : ''
      const detailName = view.mode === 'detail' || view.mode === 'file' ? view.name : ''

      const reloadMe = () => api('me')
        .then((data) => setMe(data.user ? data : null))
        .catch(() => {})
      const loadInstalled = () => api('installed')
        .then((data) => {
          const skills = Array.isArray(data.skills) ? data.skills : []
          setInstalledList(skills)
          setInstalledNames(skills.map((skill) => skill.normalizedName))
        })
        .catch(() => {})

      const onInstalled = (result, title) => {
        const name = result?.normalizedName
        setNotice({
          kind: 'success',
          text: T(result?.status === 'updated' ? 'noticeUpdated' : 'noticeInstalled', { title, path: result?.path ?? '' }),
        })
        loadInstalled()
        setMe((prev) => (prev ? { ...prev } : prev)) // 重取购买列表
        if (detail && detail.name === name) setDetailTick((n) => n + 1)
      }

      const dismissFlow = () => { writeFlow(null); setFlow(null); setFlowState('idle'); setFlowError('') }

      const startPair = async (next = null) => {
        setFlowError('')
        setFlowState('starting')
        setFlow({ type: 'pair', code: '', loginUrl: '', startedAt: Date.now(), next, opened: true })
        try {
          const data = await api('pair-start')
          const entry = { type: 'pair', code: data.code, loginUrl: data.loginUrl, startedAt: Date.now(), next, opened: data.opened !== false }
          freshFlows.current.add(`pair:${data.code}`)
          writeFlow(entry)
          setFlow(entry)
          setFlowState('waiting')
        } catch (error) {
          setFlowError(error.code === 'NETWORK' ? T('errorNetwork') : error.message)
          setFlowState('error')
        }
      }

      const startUnlock = async (target) => {
        const name = target.name ?? target.normalizedName
        const entry = { type: 'unlock', name, title: target.title ?? target.name ?? name, startedAt: Date.now() }
        freshFlows.current.add(`unlock:${name}`)
        setFlowError('')
        writeFlow(entry)
        setFlow(entry)
        setFlowState('waiting')
        try { await api('open-external', { kind: 'skill', name }) } catch (error) {
          // 打不开官网不中断等待:条幅上另有链接兜底
          setFlowError(error.code === 'NETWORK' ? T('errorNetwork') : error.message)
        }
      }

      // 发布技能:没登录先走配对登录,登录后(next.type === 'publish')自动接着检查。页面刚打开账户信息还没回来时
      // 先让按钮转圈等它,再决定是去登录还是检查(不弹窗)
      const openPublish = () => {
        if (meLoadedRef.current) {
          if (!me) startPair({ type: 'publish' })
          else runPublishCheck()
          return
        }
        const seq = ++prepSeq.current
        setView({ mode: 'market' })
        setPublishPrep({ status: 'checking', checks: {} })
        meTaskRef.current.then((account) => {
          if (seq !== prepSeq.current) return
          setPublishPrep({ status: 'idle', checks: {} })
          if (!account) startPair({ type: 'publish' })
          else runPublishCheck()
        })
      }

      // 检查本地技能:按钮转圈期间不弹窗;检查完弹窗一打开就是最终列表。整体失败(宿主/网络不通)不弹窗,原因放提示条
      const runPublishCheck = () => {
        setView({ mode: 'market' })
        const seq = ++prepSeq.current
        const names = installedRef.current.map((skill) => skill.normalizedName)
        if (names.length === 0) { setPublishPrep({ status: 'idle', checks: {} }); setPublishOpen(true); return }
        setPublishPrep({ status: 'checking', checks: {} })
        api('publish-inspect-all', { names })
          .then((data) => {
            if (seq !== prepSeq.current) return
            setPublishPrep({ status: 'idle', checks: publishChecks(names, data.result?.results ?? {}) })
            setPublishOpen(true)
          })
          .catch((failure) => {
            if (seq !== prepSeq.current) return
            setPublishPrep({ status: 'idle', checks: {} })
            setNotice({ kind: 'error', text: failure?.code === 'NETWORK' ? T('errorNetwork') : T('errorGeneric', { error: failure?.message || T('publishFailed') }) })
          })
      }

      const handleInstallError = async (error, skill) => {
        const next = { name: skill.normalizedName, title: skill.name }
        if (error.code === 'UNAUTHORIZED') { setMe(null); await startPair(next); return }
        if (error.code === 'NEED_PURCHASE') {
          if (!me) await startPair(next)
          else await startUnlock({ ...next, price: skill.price })
          return
        }
        if (error.code === 'DOWNLOAD_LIMITED') {
          setNotice({ kind: 'warn', text: T('noticeLimit'), link: { kind: 'skill', name: skill.normalizedName } })
          return
        }
        setNotice({ kind: 'error', text: error.code === 'NETWORK' ? T('errorNetwork') : T('errorGeneric', { error: error.message }) })
      }

      const installSkill = async (skill) => {
        const name = skill.normalizedName
        if (busy.includes(name)) return
        setBusy((list) => [...list, name])
        try {
          const data = await api('install', { name, update: installedNames.includes(name) })
          onInstalled(data.result, skill.name)
        } catch (error) {
          await handleInstallError(error, skill)
        } finally {
          setBusy((list) => list.filter((item) => item !== name))
        }
      }

      const openSite = async (kind, name) => {
        try { await api('open-external', kind === 'skill' ? { kind, name } : { kind }) } catch (error) {
          setNotice({ kind: 'error', text: error.code === 'NETWORK' ? T('errorNetwork') : T('errorGeneric', { error: error.message }) })
        }
      }

      const uninstallSkill = async (skill) => {
        const name = skill.normalizedName
        if (busy.includes(name)) return
        setBusy((list) => [...list, name])
        try {
          await api('uninstall', { name })
          setNotice({ kind: 'success', text: T('noticeUninstalled', { title: skill.title || name }) })
          loadInstalled()
          if (view.mode === 'file' && view.name === name) setView({ mode: 'installed' })
        } catch (error) {
          setNotice({ kind: 'error', text: error.code === 'NETWORK' ? T('errorNetwork') : T('errorGeneric', { error: error.message }) })
        } finally {
          setBusy((list) => list.filter((item) => item !== name))
        }
      }

      const logout = async () => {
        try { await api('logout') } catch { /* 本地照常退出 */ }
        setMe(null)
        setPurchases(null)
        dismissFlow()
        setNotice({ kind: 'info', text: T('logoutDone') })
      }

      // 挂载:账户 / 分类 / 已安装
      useEffect(() => {
        let cancelled = false
        meLoadedRef.current = false
        meTaskRef.current = api('me')
          .then((data) => { const account = data.user ? data : null; if (!cancelled) setMe(account); return account })
          .catch(() => { if (!cancelled) setMe(null); return null })
          .finally(() => { if (!cancelled) meLoadedRef.current = true })
        api('categories').then((data) => { if (!cancelled) setCategories(Array.isArray(data.categories) ? data.categories : []) }).catch(() => {})
        loadInstalled()
        return () => { cancelled = true }
      }, [])

      // 登录后取购买列表(me 每次刷新都重取)
      useEffect(() => {
        if (!me) { setPurchases(null); return undefined }
        let cancelled = false
        api('purchases').then((data) => {
          if (cancelled) return
          setPurchases(new Set((Array.isArray(data.purchases) ? data.purchases : []).map((item) => item.normalizedName)))
        }).catch(() => { if (!cancelled) setPurchases(new Set()) })
        return () => { cancelled = true }
      }, [me])

      // 搜索防抖
      useEffect(() => {
        const timer = setTimeout(() => setDebounced(query.trim()), 300)
        return () => clearTimeout(timer)
      }, [query])

      // 市场列表(筛选变化整表重取)
      useEffect(() => {
        if (view.mode !== 'market') return undefined
        let cancelled = false
        setListing({ status: 'loading', skills: [], nextCursor: null, totalCount: 0, error: '' })
        api('list', { query: debounced, categoryId: categoryId || undefined, sort, filter: filter === 'all' ? undefined : filter, limit: PAGE_SIZE })
          .then((data) => {
            if (cancelled) return
            setListing({ status: 'ready', skills: Array.isArray(data.skills) ? data.skills : [], nextCursor: data.nextCursor ?? null, totalCount: data.totalCount ?? 0, error: '' })
          })
          .catch((error) => {
            if (cancelled) return
            setListing({ status: 'error', skills: [], nextCursor: null, totalCount: 0, error: error.code === 'NETWORK' ? T('errorNetwork') : error.message })
          })
        return () => { cancelled = true }
      }, [listKey, view.mode === 'market', reloadKey])

      // 「最近收录」只在无条件浏览(无搜索、全部分类、全部价格、默认排序)时出现;刷新按钮也重取
      const latestVisible = view.mode === 'market' && debounced === '' && categoryId === '' && filter === 'all' && sort === SORTS[0]
      useEffect(() => {
        if (!latestVisible) return undefined
        let cancelled = false
        setLatest({ status: 'loading', items: [], error: '' })
        api('list', { sort: 'latest', limit: LATEST_PAGE })
          .then((data) => {
            if (cancelled) return
            setLatest({ status: 'ready', items: Array.isArray(data.skills) ? data.skills : [], error: '' })
          })
          .catch((error) => {
            if (cancelled) return
            setLatest({ status: 'error', items: [], error: error.code === 'NETWORK' ? T('errorNetwork') : error.message })
          })
        return () => { cancelled = true }
      }, [latestVisible, reloadKey])


      // 进入已安装视图时重取
      useEffect(() => {
        if (view.mode === 'installed') loadInstalled()
      }, [view.mode === 'installed'])

      // 详情
      useEffect(() => {
        if (view.mode !== 'detail') return undefined
        let cancelled = false
        setDetail({ name: view.name, status: 'loading', data: null, error: '' })
        api('detail', { name: view.name })
          .then((data) => { if (!cancelled) setDetail({ name: view.name, status: 'ready', data: data.detail ?? null, error: '' }) })
          .catch((error) => { if (!cancelled) setDetail({ name: view.name, status: 'error', data: null, error: error.code === 'NETWORK' ? T('errorNetwork') : error.message }) })
        return () => { cancelled = true }
      }, [detailName, view.mode === 'detail', detailTick])

      // SKILL.md 查看
      useEffect(() => {
        if (view.mode !== 'file') return undefined
        let cancelled = false
        setFile({ name: view.name, status: 'loading', text: '', error: '' })
        api('skill-file', { name: view.name })
          .then((data) => { if (!cancelled) setFile({ name: view.name, status: 'ready', text: typeof data.text === 'string' ? data.text : '', error: '' }) })
          .catch((error) => { if (!cancelled) setFile({ name: view.name, status: 'error', text: '', error: error.code === 'NETWORK' ? T('errorNetwork') : error.message }) })
        return () => { cancelled = true }
      }, [detailName, view.mode === 'file'])

      // 配对登录:轮询直到 authorized / expired;窗口回到前台立刻查一次
      useEffect(() => {
        if (!flow || flow.type !== 'pair' || flowState !== 'waiting') return undefined
        let cancelled = false
        let timer = null
        let inFlight = false
        const code = flow.code
        const startedAt = Number(flow.startedAt) || Date.now()
        const tick = async () => {
          if (cancelled || inFlight) return
          if (Date.now() - startedAt > FLOW_TTL_MS) { writeFlow(null); setFlowState('expired'); return }
          inFlight = true
          let repeat = true
          try {
            const data = await api('pair-poll', { code })
            if (cancelled) return
            if (data.status === 'authorized') {
              repeat = false
              writeFlow(null)
              setFlowState('idle')
              setFlow(null)
              setMe(data.user ? { user: data.user, expiresAt: null, loggedInAt: Date.now() } : null)
              meLoadedRef.current = true
              setNotice({ kind: 'success', text: T('loginDone') })
              if (flow.next) {
                if (flow.next.type === 'publish') runPublishCheck()
                else startUnlock(flow.next)
              }
              api('me').then((fresh) => { if (!cancelled) setMe(fresh.user ? fresh : null) }).catch(() => {})
              return
            }
            if (data.status === 'expired') { repeat = false; writeFlow(null); setFlowState('expired') }
          } catch (error) {
            if (cancelled) return
            if (error.code !== 'NETWORK') { repeat = false; writeFlow(null); setFlowError(error.message); setFlowState('error') }
          } finally { inFlight = false }
          if (repeat && !cancelled) timer = setTimeout(tick, PAIR_TICK_MS)
        }
        const onFocus = () => { if (timer) { clearTimeout(timer); timer = null }; tick() }
        // 本次挂载里刚发起的等一小会儿再查;从 sessionStorage 恢复的(切 tab 回来)立刻查一次
        timer = setTimeout(tick, freshFlows.current.has(flowKey) ? 600 : 0)
        if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('focus', onFocus)
        return () => {
          cancelled = true
          if (timer) clearTimeout(timer)
          if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('focus', onFocus)
        }
      }, [flowKey, flowState])

      // 等购买:每 3s 试一次 install-if-unlocked,买到就装
      useEffect(() => {
        if (!flow || flow.type !== 'unlock' || flowState !== 'waiting') return undefined
        let cancelled = false
        let timer = null
        let inFlight = false
        const name = flow.name
        const title = flow.title
        const startedAt = Number(flow.startedAt) || Date.now()
        const tick = async () => {
          if (cancelled || inFlight) return
          if (Date.now() - startedAt > FLOW_TTL_MS) { writeFlow(null); setFlowState('expired'); return }
          inFlight = true
          let repeat = true
          try {
            const data = await api('install-if-unlocked', { name })
            if (cancelled) return
            if (data.installed) { repeat = false; writeFlow(null); setFlow(null); setFlowState('idle'); onInstalled(data.result, title); return }
            if (data.reason === 'limit') { repeat = false; writeFlow(null); setFlowError('limit'); setFlowState('error') }
            else if (data.reason === 'login') { repeat = false; writeFlow(null); setFlow(null); setFlowState('idle'); setMe(null); startPair({ name, title }); return }
          } catch (error) {
            if (cancelled) return
            if (error.code !== 'NETWORK') { repeat = false; writeFlow(null); setFlowError(error.message); setFlowState('error') }
          } finally { inFlight = false }
          if (repeat && !cancelled) timer = setTimeout(tick, UNLOCK_TICK_MS)
        }
        const onFocus = () => { if (timer) { clearTimeout(timer); timer = null }; tick() }
        timer = setTimeout(tick, freshFlows.current.has(flowKey) ? 1500 : 0)
        if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('focus', onFocus)
        return () => {
          cancelled = true
          if (timer) clearTimeout(timer)
          if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('focus', onFocus)
        }
      }, [flowKey, flowState])

      // 成功提示 6s 自动收起
      useEffect(() => {
        if (!notice || notice.kind !== 'success') return undefined
        const timer = setTimeout(() => setNotice(null), NOTICE_TTL_MS)
        return () => clearTimeout(timer)
      }, [notice])

      // 刷新:列表整表重取,账户与已安装目录也顺手对一遍
      const refresh = () => {
        setReloadKey((n) => n + 1)
        reloadMe()
        loadInstalled()
      }

      const moreInFlight = useRef(false)
      const loadMore = () => {
        if (moreInFlight.current || listing.status !== 'ready' || !listing.nextCursor) return
        const cursor = listing.nextCursor
        moreInFlight.current = true
        setListing((prev) => ({ ...prev, status: 'more' }))
        api('list', { query: debounced, categoryId: categoryId || undefined, sort, filter: filter === 'all' ? undefined : filter, cursor, limit: PAGE_SIZE })
          .then((data) => {
            setListing((prev) => ({
              status: 'ready',
              skills: appendUnique(prev.skills, data.skills),
              nextCursor: data.nextCursor ?? null,
              totalCount: data.totalCount ?? prev.totalCount,
              error: '',
            }))
          })
          .catch((error) => {
            setListing((prev) => ({ ...prev, status: 'ready' }))
            setNotice({ kind: 'error', text: error.code === 'NETWORK' ? T('errorNetwork') : T('errorGeneric', { error: error.message }) })
          })
          .finally(() => { moreInFlight.current = false })
      }

      // 滚到底自动取下一页:列表末尾放一个哨兵,进入视口(提前 240px)就加载。换了一批列表、翻了一页都重挂观察器——
      // 新观察器会立刻回调一次,首屏没铺满时能接着往下取;环境没有 IntersectionObserver 时退回「加载更多」按钮。
      const sentinelRef = useRef(null)
      const loadMoreRef = useRef(null)
      loadMoreRef.current = loadMore
      const hasMore = !!listing.nextCursor
      const marketVisible = view.mode === 'market'
      const autoPaging = typeof IntersectionObserver !== 'undefined'
      useEffect(() => {
        if (!hasMore || !marketVisible || !autoPaging) return undefined
        const observer = new IntersectionObserver((entries) => {
          if (entries.some((entry) => entry.isIntersecting)) loadMoreRef.current()
        }, { rootMargin: '240px 0px' })
        if (sentinelRef.current) observer.observe(sentinelRef.current)
        return () => observer.disconnect()
      }, [hasMore, marketVisible, autoPaging, listKey, reloadKey, listing.nextCursor, listing.skills.length])

      // ── 渲染 ──
      // 未登录/购买清单还没回来时一律按「未购买」处理:付费技能显示「¥价格解锁」,点了先登录再解锁
      const cardView = (skill) => ({ busy: busy.includes(skill.normalizedName), installed: installedNames.includes(skill.normalizedName), purchased: purchases ? purchases.has(skill.normalizedName) : false })
      const account = me
        ? h(AccountMenu, { user: me.user, onLogout: logout, onOpenSite: () => openSite('site') })
        : h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-sm', disabled: flowState === 'starting', onClick: () => startPair(null) }, T('login'))

      const flowStrip = (() => {
        if (!flow) return null
        if (flow.type === 'pair') {
          if (flowState === 'starting') return h('div', { className: 'dsh-skillpie-strip', role: 'status' }, SPINNER, h('span', { className: 'dsh-skillpie-strip-text' }, T('pairStarting')))
          if (flowState === 'waiting') {
            const text = flow.next ? (flow.next.type === 'publish' ? T('pairWaitingForPublish') : T('pairWaitingWithNext', { title: flow.next.title })) : T('pairWaiting')
            return h('div', { className: 'dsh-skillpie-strip', role: 'status' },
              SPINNER,
              h('span', { className: 'dsh-skillpie-strip-text' }, text),
              flow.loginUrl ? h('a', { className: `dsh-skillpie-link${flow.opened ? '' : ' dsh-skillpie-link-strong'}`, href: flow.loginUrl, target: '_blank', rel: 'noreferrer noopener' }, T(flow.opened ? 'pairOpen' : 'pairNotOpened')) : null,
              h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-sm', onClick: dismissFlow }, T('cancel')))
          }
          return h('div', { className: `dsh-skillpie-strip${flowState === 'error' ? ' dsh-skillpie-strip-error' : ' dsh-skillpie-strip-warn'}`, role: 'status' },
            h('span', { className: 'dsh-skillpie-strip-text' }, flowState === 'error' ? T('pairFailed', { error: flowError }) : T('pairExpired')),
            h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-sm', onClick: () => startPair(flow.next) }, T('loginAgain')),
            h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-sm dsh-skillpie-button-icon', 'aria-label': T('dismiss'), title: T('dismiss'), onClick: dismissFlow }, '×'))
        }
        if (flowState === 'error') {
          return h('div', { className: 'dsh-skillpie-strip dsh-skillpie-strip-warn', role: 'status' },
            h('span', { className: 'dsh-skillpie-strip-text' }, flowError === 'limit' ? T('noticeLimit') : T('errorGeneric', { error: flowError })),
            h('a', { className: 'dsh-skillpie-link', href: '#', onClick: (event) => { event.preventDefault(); openSite('skill', flow.name) } }, T('openSite')),
            h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-sm dsh-skillpie-button-icon', 'aria-label': T('dismiss'), title: T('dismiss'), onClick: dismissFlow }, '×'))
        }
        if (flowState === 'expired') {
          return h('div', { className: 'dsh-skillpie-strip dsh-skillpie-strip-warn', role: 'status' },
            h('span', { className: 'dsh-skillpie-strip-text' }, T('unlockExpired')),
            h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-sm dsh-skillpie-button-icon', 'aria-label': T('dismiss'), title: T('dismiss'), onClick: dismissFlow }, '×'))
        }
        return h('div', { className: 'dsh-skillpie-strip', role: 'status' },
          SPINNER,
          h('span', { className: 'dsh-skillpie-strip-text' }, T('unlockWaiting', { title: flow.title }), flowError ? ` (${flowError})` : ''),
          h('a', { className: 'dsh-skillpie-link', href: '#', onClick: (event) => { event.preventDefault(); openSite('skill', flow.name) } }, T('unlockOpen')),
          h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-sm', onClick: dismissFlow }, T('unlockCancel')))
      })()

      const noticeStrip = notice
        ? h('div', { className: `dsh-skillpie-strip dsh-skillpie-strip-${notice.kind}`, role: 'status' },
          h('span', { className: 'dsh-skillpie-strip-text' }, notice.text),
          notice.link ? h('a', { className: 'dsh-skillpie-link', href: '#', onClick: (event) => { event.preventDefault(); openSite(notice.link.kind, notice.link.name) } }, T('openSite')) : null,
          notice.kind === 'success' ? null : h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-sm dsh-skillpie-button-icon', 'aria-label': T('dismiss'), title: T('dismiss'), onClick: () => setNotice(null) }, '×'))
        : null

      let body
      if (view.mode === 'detail') {
        body = detail && detail.name === view.name
          ? h(SkillDetail, { detail, view: { busy: busy.includes(view.name), installed: installedNames.includes(view.name), purchased: purchases ? purchases.has(view.name) : false }, onBack: () => setView({ mode: 'market' }), onInstall: installSkill, onOpenSite: openSite })
          : h(State, { title: T('loading') }, SPINNER)
      } else if (view.mode === 'file') {
        const back = h('div', { className: 'dsh-skillpie-toolbar' },
          h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-sm', onClick: () => setView({ mode: 'installed' }) }, ICON_BACK, T('backList')),
          h('div', { className: 'dsh-skillpie-spacer' }))
        body = h('div', { className: 'dsh-skillpie' }, back,
          h('div', { className: 'dsh-skillpie-head' }, h('h2', { className: 'dsh-skillpie-title' }, `${view.name} · ${T('documentTitle')}`), h(InvokeLabel, { skill: { normalizedName: view.name } })),
          file && file.name === view.name
            ? (file.status === 'loading' ? h(State, { title: T('loading') }, SPINNER)
              : file.status === 'error' ? h(State, { title: file.error }, h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-sm', onClick: () => setView({ mode: 'installed' }) }, T('backList')))
                : h('pre', { className: 'dsh-skillpie-doc' }, String(file.text || '').replace(/\r\n?/g, '\n')))
            : h(State, { title: T('loading') }, SPINNER))
      } else if (view.mode === 'installed') {
        body = h(InstalledList, { skills: installedList, busy, onOpenFile: (skill) => setView({ mode: 'file', name: skill.normalizedName }), onUpdate: (skill) => installSkill({ normalizedName: skill.normalizedName, name: skill.title || skill.normalizedName, price: 0, isFree: false }), onUninstall: uninstallSkill, onBack: () => setView({ mode: 'market' }) })
      } else {
        const toolbar = h('div', { className: 'dsh-skillpie-toolbar', role: 'search' },
          h('div', { className: 'dsh-skillpie-searchbox' }, ICON_SEARCH,
            h('input', { type: 'search', className: 'dsh-skillpie-search', value: query, placeholder: T('searchPlaceholder'), 'aria-label': T('searchLabel'), onChange: (event) => setQuery(event.target.value) })),
          // 刷新紧跟搜索框;搜索框吃掉工具条剩余宽度(不再放 spacer 与它分摊)
          h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-sm dsh-skillpie-button-icon', 'aria-label': T('refresh'), title: T('refresh'), disabled: listing.status === 'loading' || listing.status === 'more', onClick: refresh }, ICON_REFRESH),
          h('div', { className: 'dsh-skillpie-segment', role: 'group', 'aria-label': T('filterLabel') },
            FILTERS.map((item) => h('button', { key: item, type: 'button', className: 'dsh-skillpie-pill', 'aria-pressed': filter === item ? 'true' : 'false', onClick: () => setFilter(item) }, T(`filter${cap(item)}`)))),
          h('div', { className: 'dsh-skillpie-segment', role: 'group', 'aria-label': T('installedTitle') },
            h('button', { type: 'button', className: 'dsh-skillpie-pill', onClick: () => setView({ mode: 'installed' }) }, T('installedTitle'))),
          h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-sm dsh-skillpie-button-primary', disabled: flowState === 'starting' || publishPrep.status === 'checking', 'aria-busy': publishPrep.status === 'checking' ? 'true' : 'false', onClick: openPublish },
            publishPrep.status === 'checking' ? SPINNER : T('publish'),
            publishPrep.status === 'checking' ? T('publishCheckingAll') : null),
          account)
        // 分类不用下拉,直接平铺在工具条下一行;站点给了计数就带在名字后面(通用技能(1.2k)),「全部」是各分类之和
        // 胶囊文字 = 分类名 + 半角括号的计数。括号单独放 span、标 lang="en" 并把西文字体排前面:
        // 在中文环境里系统会按中文标点渲染半角括号(两侧留白大、看着像全角),这样才是紧凑的西文括号
        const chipLabel = (name, n) => {
          const k = kCount(n)
          if (!k) return name
          const [open, close] = T('categoryCount', { name: '\u0000', n: '\u0001' }).split('\u0000')
          const [before, after] = (close || '').split('\u0001')
          return [
            name,
            h('span', { key: 'count', className: 'dsh-skillpie-chip-count', lang: 'en' }, `${before}${k}${after}`),
          ]
        }
        // 分类行:「全部」固定在左端不参与滚动,其余分类放在横向滚动条里(宽度不够时滑动,不换行);排序入口在行最右侧
        const sortBox = h('div', { className: 'dsh-skillpie-selectbox' },
          h('select', { className: 'dsh-skillpie-select', value: sort, 'aria-label': T('sortLabel'), onChange: (event) => setSort(event.target.value) },
            SORTS.map((item) => h('option', { key: item, value: item }, T(`sort${cap(item)}`)))),
          SELECT_CHEVRON)
        const categoryRow = h('div', { className: 'dsh-skillpie-categories', role: 'group', 'aria-label': T('categoryLabel') },
          categories.length
            ? [
              h('button', { key: 'all', type: 'button', className: 'dsh-skillpie-chip dsh-skillpie-chip-all', 'aria-pressed': categoryId === '' ? 'true' : 'false', onClick: () => setCategoryId('') }, chipLabel(T('allCategories'), categories.reduce((sum, item) => sum + (Number(item.skillCount) || 0), 0))),
              h('div', { key: 'scroll', className: 'dsh-skillpie-category-scroll' },
                categories.map((item) => h('button', { key: item.id, type: 'button', className: 'dsh-skillpie-chip', 'aria-pressed': categoryId === item.id ? 'true' : 'false', onClick: () => setCategoryId(item.id) }, chipLabel(item.displayName || item.name, item.skillCount)))),
            ]
            : null,
          h('div', { className: 'dsh-skillpie-categories-end' }, sortBox))
        // 「最近收录」横向栏(只在无条件浏览时出现)
        const rail = latestVisible
          ? h(LatestRail, { latest, view: cardView, onOpen: (item) => setView({ mode: 'detail', name: item.normalizedName }), onInstall: installSkill, onRetry: () => setReloadKey((n) => n + 1) })
          : null
        let content
        if (listing.status === 'loading' || listing.status === 'idle') content = h(State, { title: T('loading') }, SPINNER)
        else if (listing.status === 'error') {
          content = h(State, { title: listing.error, hint: T('errorNetwork') },
            h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-sm', onClick: () => setReloadKey((n) => n + 1) }, T('retry')))
        } else if (listing.skills.length === 0) content = h(State, { title: T('emptyTitle'), hint: T('emptyHint') })
        else {
          content = h('div', { className: 'dsh-skillpie-section' },
            h('ul', { className: 'dsh-skillpie-cards', 'aria-busy': listing.status === 'more' ? 'true' : 'false' },
              listing.skills.map((skill) => h(SkillCard, { key: skill.normalizedName, skill, view: cardView(skill), onOpen: (item) => setView({ mode: 'detail', name: item.normalizedName }), onInstall: installSkill }))),
            hasMore
              ? (autoPaging
                ? [
                  h('div', { key: 'sentinel', ref: sentinelRef, className: 'dsh-skillpie-sentinel', 'aria-hidden': 'true' }),
                  listing.status === 'more' ? h('div', { key: 'more', className: 'dsh-skillpie-list-foot' }, SPINNER, T('loading')) : null,
                ]
                : h('button', { type: 'button', className: 'dsh-skillpie-button dsh-skillpie-button-sm', disabled: listing.status === 'more', onClick: loadMore }, T(listing.status === 'more' ? 'loading' : 'loadMore')))
              : h('div', { className: 'dsh-skillpie-list-foot' }, T('endOfList')))
        }
        body = [toolbar, categoryRow, rail, content]
      }

      const publishDialog = publishOpen
        ? h(PublishDialog, {
          categories,
          skills: installedList,
          checks: publishPrep.checks,
          onClose: () => setPublishOpen(false),
          onPublished: () => { setReloadKey((n) => n + 1); loadInstalled() },
          onNeedLogin: () => { setPublishOpen(false); setMe(null); startPair({ type: 'publish' }) },
          onOpenDetail: (name) => { if (name) setView({ mode: 'detail', name }) },
        })
        : null

      // 市场视图:工具条 → 分类行 → 流程/提示条 → 最新发布 → 列表;其余视图自带头部行,提示条放在内容后面。
      if (view.mode === 'market') {
        const [marketToolbar, marketCategories, marketRail, marketContent] = body
        return h('div', { className: 'dsh-skillpie', 'data-plugin-tab': TAB_ID }, marketToolbar, marketCategories, flowStrip, noticeStrip, marketRail, marketContent, publishDialog)
      }
      return h('div', { className: 'dsh-skillpie', 'data-plugin-tab': TAB_ID }, body, flowStrip, noticeStrip, publishDialog)
    }

    return {
      name: NS,
      inject: ['slots', 'locale'],
      apply(ctx) {
        T = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-skillpie: dictionaries')
        ctx.effect(() => installStyles(typeof document !== 'undefined' ? document : { getElementById: () => ({}), createElement: () => ({}), head: { appendChild: () => {} } }), 'dsh-skillpie: styles')
        // 「插件」页「发现」右边的「技能派」tab
        ctx.slots.inject(TAB_SLOT, () => ctx.slots.register({
          name: TAB_SLOT,
          id: TAB_ID,
          order: TAB_ORDER,
          label: () => T('tabTitle'),
          locale: NS,
        }, SkillpieSection))
      },
    }
  },
})
