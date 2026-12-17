/**
 * dsh-coupons 客户端半：左侧栏「查券助手」面板。
 * 多租户形态：绑定（skillpie 微信登录 + ClawBot 扫码）在网页端完成，
 * 面板展示全部已绑定 bot（含绑定的 skillpie 账号）、运行状态、欢迎语和解绑入口。
 */
window.__ModuleLoader__.load({
  id: "dsh-coupons",
  factory: (require) => {
    const React = require("react");
    const h = React.createElement;
    const exports = {};
    const NS = "dsh-coupons";
    const API = "/dsh-coupons/api";
    const PANEL = "coupons";
    const POLL_MS = 3000;
    const POLL_LOGIN_MS = 1500;
    const MAX_WELCOME = 500;

    const zh = {
      sidebarLabel: "查券助手",
      title: "神券派",
      subtitle: "微信列表里的神券管家",
      pointsTitle: "我的积分",
      pointsHint: "100 积分 = 1 元，在官网兑换到微信零钱",
      redeemBtn: "兑换到微信零钱",
      redeemPlaceholder: "兑换积分数（100 的整数倍）",
      redeemAll: "全部兑换",
      redeemNeedAuth: "需在微信内打开官网开启「自动到账」后，才能在这里直接兑换到微信零钱",
      redeemNeedOpenid: "未绑定微信支付，暂不能兑换",
      redeemInvalid: "请输入 100 的整数倍积分数",
      redeemTooMuch: "可兑换积分不足",
      redeemFailed: "兑换失败：",
      ptRedeemable: "可兑换",
      ptPending: "待结算",
      ptReceived: "已结算",
      ptRedeemed: "已兑换",
      pointsUnit: "积分",
      guidesTitle: "快捷指令",
      guidesIntro: "在微信里给 ClawBot 发这些消息",
      guidePoints: "积分",
      guidePointsDesc: "查看积分与最近账单",
      guideWithdraw: "提现",
      guideWithdrawDesc: "获取提现链接，一键兑换到微信零钱",
      guideLink: "商品链接 / 口令",
      guideLinkDesc: "自动查可用优惠券，下单自动攒积分",
      ordersTitle: "我的订单",
      platformTaobao: "淘宝",
      platformJd: "京东",
      ordersEmpty: "还没有订单记录",
      ordersCount: "共 {n} 笔",
      overviewEmpty: "加载中…",
      enterSite: "进入官网",
      logout: "退出登录",
      unbindMenu: "解绑机器人",
      unbinding: "解绑中…",
      loading: "正在连接服务端…",
      hostError: "服务端接口不可用：",
      bindTitle: "绑定新的微信 ClawBot",
      bindIntro: "在网页端完成两步：先用微信登录 SkillPie 账号，再扫码绑定 ClawBot。每个账号绑定一台机器人。",
      openBind: "打开绑定页",
      bindNote: "绑定页会先让你登录 SkillPie（新微信自动注册），登录后再出现 ClawBot 绑定二维码。",
      noBots: "还没有任何绑定的机器人。点上面的「打开绑定页」完成登录和扫码。",
      loginActive: "有账号正在网页端扫码绑定（不显示二维码，扫码在绑定页完成）",
      accountLabel: "SkillPie 账号",
      accountNone: "—",
      botId: "机器人 ID",
      boundUser: "绑定用户",
      endpoint: "接入点",
      boundAt: "绑定时间",
      monitorOn: "监听中",
      monitorPaused: "已暂停",
      monitorOff: "未运行",
      statInbound: "已收消息",
      statOutbound: "已回复",
      statPolls: "轮询次数",
      statUsers: "已欢迎用户",
      lastError: "最近错误：",
      resendWelcome: "重发欢迎语",
      unbind: "解除绑定",
      unbindConfirm: "确认解除绑定？清掉服务端登录态后该账号需要重新扫码，欢迎语会随 bot 记录删除。",
      confirmUnbind: "确认解绑",
      proactiveNote: "微信限制：机器人只能回复最近给它发过消息的用户；用户发来的第一条消息会收到欢迎语。",
      settingsTitle: "欢迎语",
      settingsIntro: "该机器人：新用户发来的第一条消息会收到这段文字；非文字消息也会收到它。",
      welcomeLabel: "欢迎语内容",
      save: "保存",
      saved: "已保存",
      logsTitle: "运行日志",
      logsEmpty: "还没有日志",
      chars: "字",
      actionFailed: "操作失败：",
      welcomeSent: "欢迎语已重发",
      welcomeQueued: "暂时发不出去：用户先给机器人发一条消息即可收到欢迎语",
    };
    const en = {
      sidebarLabel: "Coupons",
      title: "ShenQuanPai",
      subtitle: "Coupon butler in your WeChat list",
      pointsTitle: "My points",
      pointsHint: "100 points = ¥1, redeem to your WeChat wallet on the website",
      redeemBtn: "Redeem to WeChat wallet",
      redeemPlaceholder: "Points to redeem (multiples of 100)",
      redeemAll: "Redeem all",
      redeemNeedAuth: "Enable auto-receipt on the website inside WeChat first to redeem here",
      redeemNeedOpenid: "WeChat Pay is not bound yet, cannot redeem",
      redeemInvalid: "Enter a multiple of 100 points",
      redeemTooMuch: "Not enough redeemable points",
      redeemFailed: "Redeem failed: ",
      ptRedeemable: "Redeemable",
      ptPending: "Pending",
      ptReceived: "Settled",
      ptRedeemed: "Redeemed",
      pointsUnit: "pts",
      guidesTitle: "Quick commands",
      guidesIntro: "Send these to ClawBot in WeChat",
      guidePoints: "Points",
      guidePointsDesc: "Check points and recent bills",
      guideWithdraw: "Withdraw",
      guideWithdrawDesc: "Get a link to redeem to your WeChat wallet",
      guideLink: "Product link / code",
      guideLinkDesc: "Find coupons and earn points automatically",
      ordersTitle: "My orders",
      platformTaobao: "Taobao",
      platformJd: "JD",
      ordersEmpty: "No orders yet",
      ordersCount: "{n} orders",
      overviewEmpty: "Loading…",
      enterSite: "Open website",
      logout: "Sign out",
      unbindMenu: "Unbind bot",
      unbinding: "Unbinding…",
      loading: "Connecting to server…",
      hostError: "Server API unavailable: ",
      bindTitle: "Bind a new WeChat ClawBot",
      bindIntro: "Two steps on the web page: sign in with WeChat (SkillPie account), then scan to bind a ClawBot. One bot per account.",
      openBind: "Open binding page",
      bindNote: "The binding page first asks you to sign in to SkillPie (new WeChat users are registered automatically), then shows the ClawBot QR code.",
      noBots: "No bots bound yet. Use \"Open binding page\" above to sign in and scan.",
      loginActive: "Someone is binding on the web page right now (the QR code only shows there)",
      accountLabel: "SkillPie account",
      accountNone: "—",
      botId: "Bot ID",
      boundUser: "Bound user",
      endpoint: "Endpoint",
      boundAt: "Bound at",
      monitorOn: "Listening",
      monitorPaused: "Paused",
      monitorOff: "Stopped",
      statInbound: "Received",
      statOutbound: "Replied",
      statPolls: "Polls",
      statUsers: "Welcomed users",
      lastError: "Last error: ",
      resendWelcome: "Resend welcome",
      unbind: "Unbind",
      unbindConfirm: "Unbind this bot? Server-side credentials are cleared and the account has to scan again. The welcome text is removed with the bot record.",
      confirmUnbind: "Confirm unbind",
      proactiveNote: "WeChat restriction: the bot can only reply to users who messaged it recently. The first message from a user gets the welcome text below.",
      settingsTitle: "Welcome message",
      settingsIntro: "For this bot: sent on a user's first message; non-text messages get it too.",
      welcomeLabel: "Welcome text",
      save: "Save",
      saved: "Saved",
      logsTitle: "Logs",
      logsEmpty: "No logs yet",
      chars: " chars",
      actionFailed: "Action failed: ",
      welcomeSent: "Welcome message resent",
      welcomeQueued: "Cannot deliver right now: it will be sent once the user messages the bot",
    };

    const css = `
.cpn-page{padding:24px;max-width:none;display:flex;flex-direction:column;gap:16px;color:var(--dsw-alias-label-primary)}
.cpn-title{font-size:20px;font-weight:600;margin:0}
.cpn-sub{font-size:13px;color:var(--dsw-alias-label-secondary);margin:4px 0 0;line-height:1.6}
.cpn-head{display:flex;align-items:center;gap:10px;padding:14px 20px 12px;border-bottom:1px solid var(--dsw-alias-border-l1);flex:0 0 auto;margin:-24px -24px 16px}
[data-sidebar-drawer] .cpn-head{padding-inline-start:max(20px, var(--dsh-frame-leading-clearance, 0px))}
.cpn-headMark{display:inline-flex;flex:none;color:var(--dsw-alias-state-business-primary)}
.cpn-headTitle{font-size:15px;line-height:20px;font-weight:600;color:var(--dsw-alias-label-primary);margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cpn-headSubtitle{font-size:12px;line-height:20px;color:var(--dsw-alias-label-secondary);margin:0;white-space:nowrap}
.cpn-account{margin-left:auto}
.cpn-account{position:relative;display:inline-flex;align-items:center}
.cpn-accountTrigger{display:inline-flex;align-items:center;gap:8px;max-width:180px;height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;background:transparent;color:var(--dsw-alias-label-primary);font-size:12px;cursor:pointer;font-family:inherit}
.cpn-accountTrigger:hover,.cpn-accountTrigger[aria-expanded="true"]{background:var(--dsw-alias-interactive-bg-hover)}
.cpn-avatar{width:20px;height:20px;flex:none;border-radius:50%;object-fit:cover}
.cpnAvatarFallback{display:inline-flex;align-items:center;justify-content:center;font-size:10px;line-height:1;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-3)}
.cpn-accountName{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cpn-accountChevron{flex:none;color:var(--dsw-alias-label-secondary);transition:transform .12s}
.cpn-accountTrigger[aria-expanded="true"] .cpn-accountChevron{transform:rotate(180deg)}
.cpn-menu{position:absolute;top:calc(100% + 6px);right:0;z-index:100;min-width:144px;padding:4px;display:flex;flex-direction:column;border:0;border-radius:var(--dsw-radius-lg);background:var(--dsw-menu-surface-fill,var(--dsw-alias-bg-overlay));backdrop-filter:var(--dsw-menu-backdrop-filter,none);box-shadow:var(--dsw-elevation-prominent,0 0 0 .5px var(--dsw-alias-border-l1),0 4px 16px rgba(0,0,0,.08))}
.cpn-menuItem{display:flex;align-items:center;gap:6px;width:100%;min-height:34px;padding:6px 8px;border:0;border-radius:var(--dsw-radius-md);background:transparent;cursor:pointer;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);text-align:left;font-family:inherit}
@media (hover:hover){.cpn-menuItem:hover{background:var(--dsw-alias-interactive-bg-hover)}}
.cpn-card{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);padding:20px;display:flex;flex-direction:column;gap:14px}
.cpn-cardTitle{font-size:15px;font-weight:600;margin:0}
.cpn-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.cpn-between{justify-content:space-between}
.cpn-muted{color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1.6;margin:0}
.cpn-mono{font-family:var(--dsw-font-mono,ui-monospace,monospace);font-size:12px;word-break:break-all}
.cpn-pill{display:inline-flex;align-items:center;gap:6px;padding:2px 10px;border-radius:999px;font-size:12px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.cpn-pillOk{background:var(--dsw-alias-state-success-tertiary);color:var(--dsw-alias-state-success-primary)}
.cpn-pillWarn{background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-state-warn-primary)}
.cpn-pillErr{background:var(--dsw-alias-state-error-tertiary);color:var(--dsw-alias-state-error-primary)}
.cpn-pillBiz{background:var(--dsw-alias-state-business-tertiary);color:var(--dsw-alias-state-business-primary)}
.cpn-btn{appearance:none;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-primary);border-radius:var(--dsw-radius-sm);padding:7px 14px;font-size:13px;cursor:pointer;font-family:inherit}
.cpn-btn:hover{background:var(--dsw-alias-interactive-bg-hover)}
.cpn-btn[disabled]{opacity:.55;cursor:default}
.cpnBtnPrimary{background:var(--dsw-alias-brand-primary);border-color:transparent;color:var(--dsw-alias-label-primary-foreground)}
.cpnBtnPrimary:hover{opacity:.9}
.cpnBtnDanger{color:var(--dsw-alias-state-error-primary)}
.cpnBtnDanger:hover{background:var(--dsw-alias-state-error-tertiary)}
.cpn-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
.cpn-stat{border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);padding:10px 12px;display:flex;flex-direction:column;gap:2px}
.cpnStatValue{font-size:18px;font-weight:600;font-variant-numeric:tabular-nums}
.cpnStatLabel{font-size:12px;color:var(--dsw-alias-label-secondary)}
.cpn-logs{max-height:280px;overflow:auto;display:flex;flex-direction:column;gap:4px;font-size:12px}
.cpn-log{display:flex;gap:8px;align-items:baseline}
.cpnLogTime{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;flex:none}
.cpn-logWarn{color:var(--dsw-alias-state-warn-primary)}
.cpn-logError{color:var(--dsw-alias-state-error-primary)}
.cpn-kv{display:grid;grid-template-columns:88px 1fr;gap:6px 12px;font-size:13px;align-items:baseline}
.cpn-kv dt{color:var(--dsw-alias-label-secondary)}
.cpn-kv dd{margin:0}
.cpn-empty{padding:12px;text-align:center;color:var(--dsw-alias-label-tertiary);font-size:12px;border:1px dashed var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm)}
.cpn-banner{padding:10px 12px;border-radius:var(--dsw-radius-sm);font-size:13px;line-height:1.5}
.cpn-bannerErr{background:var(--dsw-alias-state-error-tertiary);color:var(--dsw-alias-state-error-primary)}
.cpn-bannerWarn{background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-state-warn-primary)}
.cpn-bannerOk{background:var(--dsw-alias-state-success-tertiary);color:var(--dsw-alias-state-success-primary)}
.cpn-textarea{width:100%;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);border-radius:var(--dsw-radius-sm);padding:8px 10px;font-size:13px;font-family:inherit;min-height:104px;resize:vertical;line-height:1.6}
.cpn-overview{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.35fr);gap:16px;align-items:start}
.cpn-col{display:flex;flex-direction:column;gap:16px;min-width:0}
@media (max-width:900px){.cpn-overview{grid-template-columns:minmax(0,1fr)}}
.cpn-pointsGrid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.cpn-redeemRow{display:flex;gap:8px;align-items:center}
.cpn-redeemInput{flex:1;min-width:0;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);border-radius:var(--dsw-radius-sm);padding:7px 10px;font-size:13px;font-family:inherit}
.cpn-point{border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);padding:10px 4px;text-align:center;display:flex;flex-direction:column;gap:2px}
.cpnPointValue{font-size:18px;font-weight:600;font-variant-numeric:tabular-nums}
.cpnPointLabel{font-size:12px;color:var(--dsw-alias-label-secondary)}
.cpn-guide{display:grid;gap:10px}
.cpn-guideItem{display:flex;align-items:center;gap:10px;font-size:13px;color:var(--dsw-alias-label-secondary)}
.cpn-guideChip{flex:none;font-family:inherit;font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);border-radius:6px;padding:3px 8px}
.cpn-orders{display:grid;max-height:420px;overflow-y:auto;overscroll-behavior:contain;padding-right:4px;scrollbar-width:thin}
.cpn-order{display:flex;align-items:center;gap:10px;padding:10px 0;border-top:1px solid var(--dsw-alias-border-l1)}
.cpn-order:first-child{border-top:0;padding-top:2px}
.cpn-orderThumb{width:40px;height:40px;border-radius:8px;flex:none;object-fit:cover;background:var(--dsw-alias-bg-layer-2);display:flex;align-items:center;justify-content:center;font-size:18px;overflow:hidden}
.cpn-orderMain{flex:1;min-width:0}
.cpn-orderTitle{font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cpn-orderMeta{font-size:12px;color:var(--dsw-alias-label-secondary);margin-top:3px}
.cpn-orderSide{flex:none;text-align:right;display:flex;flex-direction:column;align-items:flex-end;gap:3px}
.cpn-orderPts{font-size:12px;font-weight:600;font-variant-numeric:tabular-nums}
`;

    let T = (key) => key;
    /** 取文案：宿主 locale 不可用时退回内置中文表。 */
    function t(key) {
      const text = T(key);
      return text === key ? zh[key] || key : text;
    }

    function installStyles(ctx) {
      ctx.effect(
        () => {
          const style = document.createElement("style");
          style.setAttribute("data-plugin-css", "dsh-coupons/client.css");
          style.textContent = css;
          document.head.appendChild(style);
          return () => style.remove();
        },
        "dsh-coupons: styles",
      );
    }

    function api(body) {
      return fetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
        .then((response) => response.json())
        .then((payload) => {
          if (!payload || payload.ok !== true) {
            throw new Error((payload && payload.error) || `request failed: ${body.action}`);
          }
          return payload;
        });
    }

    function fmtTime(ms) {
      if (!ms) return "—";
      try {
        return new Date(ms).toLocaleString();
      } catch {
        return String(ms);
      }
    }

    /* ── 侧栏图标（票券轮廓 + 虚线撕口） ───────────────────────────── */

    function Glyph(props) {
      const size = (props && props.size) || 18;
      return h(
        "svg",
        { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true },
        h("path", { d: "M3 9V7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a3 3 0 0 0 0 6v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a3 3 0 0 0 0-6z" }),
        h("path", { d: "M14 6v2.5M14 11v2M14 15.5V18", strokeDasharray: "1.5 2.5" }),
      );
    }

    /* ── 页头账户下拉（头像 + 昵称 → 官网 / 退出登录） ──────────────── */

    function AccountMenu({ account }) {
      const [open, setOpen] = React.useState(false);
      const rootRef = React.useRef(null);
      const name = account.displayName || account.username || account.userId;
      React.useEffect(() => {
        if (!open) return;
        const onDown = (event) => {
          if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
        };
        const onKey = (event) => {
          if (event.key === "Escape") setOpen(false);
        };
        document.addEventListener("pointerdown", onDown);
        document.addEventListener("keydown", onKey);
        return () => {
          document.removeEventListener("pointerdown", onDown);
          document.removeEventListener("keydown", onKey);
        };
      }, [open]);
      const avatar = /^https?:\/\//i.test(account.avatarUrl || "")
        ? h("img", { className: "cpn-avatar", src: account.avatarUrl, alt: "", referrerPolicy: "no-referrer" })
        : h("span", { className: "cpn-avatar cpnAvatarFallback", "aria-hidden": true }, Array.from(name)[0] || "?");
      return h(
        "div",
        { className: "cpn-account", ref: rootRef },
        h(
          "button",
          { type: "button", className: "cpn-accountTrigger", title: name, "aria-haspopup": "menu", "aria-expanded": open, onClick: () => setOpen(!open) },
          avatar,
          h("span", { className: "cpn-accountName" }, name),
          h("svg", { className: "cpn-accountChevron", width: 12, height: 12, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", "stroke-width": 1.5, "aria-hidden": true }, h("path", { d: "m4 6 4 4 4-4" })),
        ),
        open
          ? h(
              "div",
              { className: "cpn-menu", role: "menu" },
              h("button", { type: "button", className: "cpn-menuItem", role: "menuitem", onClick: () => { setOpen(false); window.open("https://coupons.skillpie.cn/", "_blank", "noopener"); } }, t("enterSite")),
              h("button", { type: "button", className: "cpn-menuItem", role: "menuitem", onClick: () => { setOpen(false); api({ action: "logout" }).catch(() => {}); } }, t("logout")),
            )
          : null,
      );
    }

    /* 官网同款彩色 Logo:绿渐变圆角方块 + 白「券」字,仅用于页头。 */
    function BrandLogo({ size = 22 }) {
      const id = "dsh-coupons-logo";
      return h(
        "svg",
        { width: size, height: size, viewBox: "0 0 64 64", fill: "none", "aria-hidden": true, style: { display: "block", flex: "none" } },
        h(
          "defs",
          null,
          h(
            "linearGradient",
            { id: `${id}-g`, x1: "0%", y1: "0%", x2: "100%", y2: "100%" },
            h("stop", { offset: "0%", stopColor: "#4ce08a" }),
            h("stop", { offset: "52%", stopColor: "#07c160" }),
            h("stop", { offset: "100%", stopColor: "#049a4c" }),
          ),
        ),
        h("rect", { width: 64, height: 64, rx: 15, fill: `url(#${id}-g)` }),
        h("ellipse", { cx: 20, cy: 13, rx: 18, ry: 10, fill: "#ffffff", opacity: 0.28 }),
        h("text", { x: 32, y: 46, fontSize: 38, fontFamily: "'PingFang SC','Microsoft YaHei',sans-serif", fontWeight: 700, fill: "#fff", textAnchor: "middle" }, "券"),
      );
    }

    /* ── 小部件 ───────────────────────────────────────────────────── */

    function Pill({ kind, children }) {
      return h("span", { className: `cpn-pill${kind ? ` cpn-pill${kind}` : ""}` }, children);
    }

    function Banner({ kind, children }) {
      return h("div", { className: `cpn-banner cpn-banner${kind}`, role: kind === "Err" ? "alert" : undefined }, children);
    }

    function Btn(props) {
      const { variant, ...rest } = props;
      return h("button", { type: "button", ...rest, className: `cpn-btn${variant ? ` cpnBtn${variant}` : ""}` });
    }

    function Stat({ label, value }) {
      return h("div", { className: "cpn-stat" }, h("div", { className: "cpnStatValue" }, value), h("div", { className: "cpnStatLabel" }, label));
    }

    function useStatus() {
      const [data, setData] = React.useState({ status: null, logs: [], accounts: [], bindUrl: "", error: "", loading: true });
      const delayRef = React.useRef(POLL_MS);
      React.useEffect(() => {
        let cancelled = false;
        let timer = 0;
        async function run() {
          try {
            const [statusRes, logsRes, meRes] = await Promise.all([api({ action: "status" }), api({ action: "logs" }), api({ action: "me" }).catch(() => ({}))]);
            if (cancelled) return;
            const logins = (statusRes.status && statusRes.status.logins) || [];
            delayRef.current = logins.length ? POLL_LOGIN_MS : POLL_MS;
            setData((prev) => ({
              ...prev,
              status: statusRes.status,
              logs: logsRes.logs || [],
              accounts: meRes.accounts || prev.accounts,
              bindUrl: prev.bindUrl,
              error: "",
              loading: false,
            }));
          } catch (error) {
            if (cancelled) return;
            setData((prev) => ({ ...prev, error: String((error && error.message) || error), loading: false }));
          }
          timer = setTimeout(run, delayRef.current);
        }
        run();
        api({ action: "info" })
          .then((res) => setData((prev) => ({ ...prev, bindUrl: res.bindUrl || "" })))
          .catch(() => {});
        return () => {
          cancelled = true;
          clearTimeout(timer);
        };
      }, []);
      return {
        data,
        update(patch) {
          setData((prev) => ({ ...prev, ...patch }));
        },
      };
    }

    /* ── 单个已绑定 bot 卡片 ──────────────────────────────────────── */

    function accountText(account) {
      if (!account) return t("accountNone");
      return account.displayName || account.username || account.userId || t("accountNone");
    }

    function BotCard({ bot, busy, draft, onDraft, onResend, onUnbind, onSave }) {
      const monitor = bot.monitor || {};
      const runtime = bot.runtime || {};
      const now = Date.now();
      const monitorKind = !monitor.running ? "Err" : monitor.pausedUntil > now ? "Warn" : "Ok";
      const monitorText = !monitor.running ? t("monitorOff") : monitor.pausedUntil > now ? t("monitorPaused") : t("monitorOn");
      return h(
        "section",
        { className: "cpn-card", "aria-labelledby": `cpn-bot-${bot.botId}` },
        h(
          "div",
          { className: "cpn-row cpn-between" },
          h("h3", { id: `cpn-bot-${bot.botId}`, className: "cpn-cardTitle" }, accountText(bot.account)),
          h(Pill, { kind: monitorKind }, monitorText),
        ),
        h(
          "dl",
          { className: "cpn-kv" },
          h("dt", null, t("accountLabel")),
          h("dd", { className: "cpn-mono" }, bot.account ? `${bot.account.username || ""} (${bot.account.userId || ""})` : t("accountNone")),
          h("dt", null, t("botId")),
          h("dd", { className: "cpn-mono" }, bot.botId),
          h("dt", null, t("endpoint")),
          h("dd", { className: "cpn-mono" }, (bot.identity && bot.identity.baseUrl) || "—"),
          h("dt", null, t("boundAt")),
          h("dd", null, fmtTime(bot.identity && bot.identity.boundAt)),
        ),
        h(
          "div",
          { className: "cpn-stats" },
          h(Stat, { label: t("statInbound"), value: runtime.inbound ?? 0 }),
          h(Stat, { label: t("statOutbound"), value: runtime.outbound ?? 0 }),
          h(Stat, { label: t("statPolls"), value: monitor.polls ?? 0 }),
          h(Stat, { label: t("statUsers"), value: runtime.knownUsers ?? 0 }),
        ),
        monitor.lastError && h(Banner, { kind: "Warn" }, t("lastError") + monitor.lastError),
        h("p", { className: "cpn-muted" }, t("proactiveNote")),

      );
    }

    /* ── 官网首页同款卡片：我的积分 / 我的订单 / 快捷指令 ───────────── */

    function PointsCard({ summary, account, onRedeemed }) {
      const s = summary || {};
      const redeemable = Number(s.redeemable ?? 0);
      const [auth, setAuth] = React.useState(null);
      const [amount, setAmount] = React.useState("");
      const [busy, setBusy] = React.useState(false);
      const [note, setNote] = React.useState(null);
      const userId = account && account.userId ? account.userId : "";
      React.useEffect(() => {
        if (!userId) return;
        let alive = true;
        api({ action: "redeem/info", userId })
          .then((res) => { if (alive) setAuth(res.wxAuth || null); })
          .catch(() => {});
        return () => { alive = false; };
      }, [userId]);
      const cells = [
        [t("ptRedeemable"), s.redeemable],
        [t("ptPending"), s.pending],
        [t("ptReceived"), s.received],
        [t("ptRedeemed"), s.redeemed],
      ];
      const active = Boolean(auth && auth.state === "active");
      const maxAll = Math.floor(redeemable / 100) * 100;
      const disabled = busy || !active || maxAll < 100;
      function submit(points) {
        const n = Number(points);
        if (!Number.isFinite(n) || n < 100 || n % 100 !== 0) { setNote({ kind: "Err", text: t("redeemInvalid") }); return; }
        if (n > redeemable) { setNote({ kind: "Err", text: t("redeemTooMuch") }); return; }
        setBusy(true);
        setNote(null);
        api({ action: "redeem", userId, points: n, displayName: (account && account.displayName) || "", username: (account && account.username) || "" })
          .then((res) => {
            setNote({ kind: "Ok", text: res.message || t("redeemBtn") });
            setAmount("");
            if (onRedeemed) onRedeemed();
          })
          .catch((error) => setNote({ kind: "Err", text: t("redeemFailed") + String((error && error.message) || error) }))
          .finally(() => setBusy(false));
      }
      return h(
        "section",
        { className: "cpn-card" },
        h("h3", { className: "cpn-cardTitle" }, t("pointsTitle")),
        h(
          "div",
          { className: "cpn-pointsGrid" },
          ...cells.map(([label, value], index) =>
            h(
              "div",
              { className: "cpn-point", key: `${label}-${index}` },
              h("div", { className: "cpnPointValue" }, value ?? 0),
              h("div", { className: "cpnPointLabel" }, label),
            ),
          ),
        ),
        h("p", { className: "cpn-muted" }, t("pointsHint")),
        !auth
          ? null
          : !active
            ? h("p", { className: "cpn-muted" }, auth.hasOpenid === false ? t("redeemNeedOpenid") : t("redeemNeedAuth"))
            : h(
                "div",
                { className: "cpn-redeemRow" },
                h("input", {
                  className: "cpn-redeemInput",
                  inputMode: "numeric",
                  placeholder: t("redeemPlaceholder"),
                  value: amount,
                  onChange: (event) => setAmount(String(event.target.value || "").replace(/\D/g, "")),
                }),
                h("button", { type: "button", className: "cpn-btn cpnBtnPrimary", disabled: disabled || !amount, onClick: () => submit(amount) }, busy ? t("unbinding") : t("redeemBtn")),
                h("button", { type: "button", className: "cpn-btn", disabled, onClick: () => submit(maxAll) }, t("redeemAll")),
              ),
        note && h(Banner, { kind: note.kind }, note.text),
      );
    }

    function GuideCard() {
      const rows = [
        [t("guidePoints"), t("guidePointsDesc")],
        [t("guideWithdraw"), t("guideWithdrawDesc")],
        [t("guideLink"), t("guideLinkDesc")],
      ];
      return h(
        "section",
        { className: "cpn-card" },
        h("h3", { className: "cpn-cardTitle" }, t("guidesTitle")),
        h("p", { className: "cpn-muted" }, t("guidesIntro")),
        h(
          "div",
          { className: "cpn-guide" },
          ...rows.map(([chip, desc], index) =>
            h("div", { className: "cpn-guideItem", key: `guide-${index}` }, h("code", { className: "cpn-guideChip" }, chip), h("span", null, desc)),
          ),
        ),
      );
    }

    function OrdersCard({ orders }) {
      const list = Array.isArray(orders) ? orders : null;
      return h(
        "section",
        { className: "cpn-card" },
        h(
          "div",
          { className: "cpn-row cpn-between" },
          h("h3", { className: "cpn-cardTitle" }, t("ordersTitle")),
          list && list.length ? h("span", { className: "cpn-muted" }, t("ordersCount").replace("{n}", String(list.length))) : null,
        ),
        list === null
          ? h("div", { className: "cpn-empty" }, t("overviewEmpty"))
          : list.length === 0
            ? h("div", { className: "cpn-empty" }, t("ordersEmpty"))
            : h(
                "div",
                { className: "cpn-orders" },
                ...list.map((o) => {
                  const rawTime = o.payTime || o.createdAt;
                  const date = rawTime ? new Date(rawTime) : null;
                  const dateText = date && !isNaN(date) ? date.toLocaleDateString() : "";
                  const priceText = o.price != null && o.price !== "" ? `¥${Number(o.price).toFixed(2)}` : "";
                  const platformText = o.platform === "jd" ? t("platformJd") : t("platformTaobao");
                  const metaText = [platformText, dateText, priceText].filter(Boolean).join(" · ");
                  const pts = Number(o.rebatePoints) > 0 ? `${Number(o.rebatePoints)} ${t("pointsUnit")}` : "—";
                  const toneKind = o.tone === "ok" ? "Ok" : o.tone === "wait" ? "Warn" : o.tone === "pending" ? "Biz" : "Err";
                  const thumb = /^https?:\/\//i.test(o.img || "")
                    ? h("img", { className: "cpn-orderThumb", src: o.img, alt: "", loading: "lazy", referrerPolicy: "no-referrer" })
                    : h("div", { className: "cpn-orderThumb", "aria-hidden": true }, "🧾");
                  return h(
                    "div",
                    { className: "cpn-order", key: o.id },
                    thumb,
                    h("div", { className: "cpn-orderMain" }, h("div", { className: "cpn-orderTitle" }, o.title || ""), h("div", { className: "cpn-orderMeta" }, metaText)),
                    h("div", { className: "cpn-orderSide" }, h("div", { className: "cpn-orderPts" }, pts), h(Pill, { kind: toneKind }, o.stage || "")),
                  );
                }),
              ),
      );
    }

    /* ── 页面 ─────────────────────────────────────────────────────── */

    function Page() {
      const model = useStatus();
      const data = model.data;
      const status = data.status;
      const me = data.accounts[0] || null;
      const overviewUserId = me ? me.userId : "";
      const [overview, setOverview] = React.useState(null);
      const [refreshKey, setRefreshKey] = React.useState(0);
      const [busy, setBusy] = React.useState("");
      const [toast, setToast] = React.useState(null);
      const [drafts, setDrafts] = React.useState({});
      React.useEffect(() => {
        if (!overviewUserId) return;
        let cancelled = false;
        const load = () =>
          api({ action: "overview", userId: overviewUserId })
            .then((res) => {
              if (!cancelled) setOverview(res);
            })
            .catch(() => {});
        load();
        const timer = setInterval(load, 10000);
        return () => {
          cancelled = true;
          clearInterval(timer);
        };
      }, [overviewUserId, refreshKey]);
      React.useEffect(() => {
        if (!toast) return;
        const timer = setTimeout(() => setToast(null), 5000);
        return () => clearTimeout(timer);
      }, [toast]);

      const logins = (status && status.logins) || [];

      function act(name, body, after) {
        setBusy(name);
        return api(body)
          .then((res) => {
            if (res.status) model.update({ status: res.status });
            if (after) after(res);
          })
          .catch((error) => setToast({ kind: "Err", text: t("actionFailed") + String((error && error.message) || error) }))
          .finally(() => setBusy(""));
      }

      const onResend = (botId) =>
        act(`resend:${botId}`, { action: "bot/welcome/resend", botId }, (res) =>
          setToast({
            kind: res.sent && res.sent.ok !== false ? "Ok" : "Warn",
            text: res.sent && res.sent.ok !== false ? t("welcomeSent") : t("welcomeQueued"),
          }),
        );
      const onUnbind = (botId) =>
        act(`unbind:${botId}`, { action: "bot/unbind", botId }, () => {
          setToast({ kind: "Ok", text: t("saved") });
          setDrafts((prev) => {
            const next = { ...prev };
            delete next[botId];
            return next;
          });
        });
      const onSave = (botId, text) =>
        act(`save:${botId}`, { action: "bot/settings", botId, welcomeText: text }, () => {
          setToast({ kind: "Ok", text: t("saved") });
          setDrafts((prev) => ({ ...prev, [botId]: null }));
        });
      const onDraft = (botId, value) => setDrafts((prev) => ({ ...prev, [botId]: value }));

      return h(
        "div",
        { className: "cpn-page" },
        h(
          "header",
          { className: "cpn-head" },
          h("span", { className: "cpn-headMark" }, h(BrandLogo, { size: 22 })),
          h("h2", { className: "cpn-headTitle" }, t("title")),
          h("p", { className: "cpn-headSubtitle" }, t("subtitle")),
          me ? h(AccountMenu, { account: me }) : null,
        ),
        data.error && !status && h(Banner, { kind: "Err" }, t("hostError") + data.error),
        !status && data.loading && h("p", { className: "cpn-muted" }, t("loading")),
        status && !me && h(
          "section",
          { className: "cpn-card" },
          h("h3", { className: "cpn-cardTitle" }, t("bindTitle")),
          h("p", { className: "cpn-muted" }, t("bindIntro")),
          h("div", { className: "cpn-row" },
            h("button", { type: "button", className: "cpn-btn cpnBtnPrimary", onClick: () => window.open("https://coupons.skillpie.cn/", "_blank", "noopener") }, t("openBind")),
          ),
          h("p", { className: "cpn-muted" }, t("bindNote")),
        ),
        me &&
          h(
            "div",
            { className: "cpn-overview" },
            h("div", { className: "cpn-col" }, h(PointsCard, { summary: overview && overview.summary, account: me, onRedeemed: () => setRefreshKey((key) => key + 1) }), h(GuideCard, null)),
            h(OrdersCard, { orders: overview ? overview.orders : null }),
          ),
        toast && h(Banner, { kind: toast.kind }, toast.text),
      );
    }

    exports.name = "dsh-coupons";
    exports.inject = ["slots", "locale"];
    exports.apply = function (ctx) {
      installStyles(ctx);
      ctx.effect(
        () => ctx.locale.register(NS, { zh, en }),
        "dsh-coupons: dictionaries",
      );
      T = ctx.locale.bind(NS);
      ctx.slots.inject("main", () => ctx.slots.register({ name: "main", key: PANEL, locale: NS }, Page));
      ctx.slots.inject("sidebar.panellist", () =>
        ctx.slots.register({ name: "sidebar.panellist", id: PANEL, order: 23, locale: NS, label: () => t("sidebarLabel") }, Glyph),
      );
    };
    return exports;
  },
});
