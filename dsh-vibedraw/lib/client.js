window.__ModuleLoader__.load({
  id: "dsh-vibedraw",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    var React = require("react");
    var ReactDOM = null;
    try { ReactDOM = require("react-dom"); } catch (error) { ReactDOM = null; }
    var h = React.createElement;
    var NS = "dsh-vibedraw";
    var API = "/dsh-vibedraw/api";
    var PANEL = "vibedraw";
    var VIEW_STORAGE = "dsh-vibedraw:view";
    // 总览每 20 秒轮询一次：助手在对话里收录了新图、或改写了 SVG 文件，面板不用手动刷新就能跟上
    var POLL_MS = 20000;
    var SVG_MIME = "image/svg+xml;charset=utf-8";
    // SVG 没写尺寸时的兜底画幅
    var FALLBACK_SIZE = { width: 960, height: 600 };

    // ── copy ────────────────────────────────────────────────────────────
    // 约定：值里用 {name} 这样的占位符传参。
    var zh = {
      sidebarLabel: "流程中心",
      panelTitle: "流程中心",
      panelSubtitle: "一句话画出架构图、流程图、时序图，画好的图都收在这里",
      publishButton: "收录绘图",
      publishTitle: "收录到「{panel}」",
      publishBody: "这个文件已经收录过：再次收录就是更新，名称和类型沿用下面的设置。",
      pathLabel: "SVG 文件",
      pathPlaceholder: "SVG 文件的本机绝对路径",
      pathHint: "填入 SVG 文件的本机路径后自动检查；同一个文件再次收录就是更新。",
      pathMissing: "找不到 SVG 文件：{path}",
      notSvg: "不是 SVG 文件：根元素需要是 <svg>。",
      fileMissingShort: "文件不在了",
      loadFailedShort: "读取失败",
      nameLabel: "名称",
      nameMissing: "名称不能为空",
      kindLabel: "类型",
      kindNone: "不显示类型",
      fileLabel: "文件",
      revealInFinder: "在 Finder 中显示",
      openDrawing: "打开{name}",
      drawingCount: "{count} 张图",
      viewCards: "卡片",
      viewList: "列表",
      emptyTitle: "还没有收录的图",
      emptyBody: "在对话里说一句「画一张 XX 架构图」，或输入 /vibedraw：助手画好、验证通过后会自动收录到这里。也可以点「补齐示例图」把预置的十一种图找回来。",
      restoreSamples: "补齐示例图",
      copyPrompt: "复制提示词模板",
      copyPromptHint: "复制一份提示词：粘到对话里，改掉【】里的内容，就能让助手照这张图画一张同类型的",
      copyPromptCopied: "提示词已复制，粘到对话里改一改就能用",
      copyPromptFailed: "复制失败：请手动选中复制",
      copyPromptMissing: "这张图还没有可用的提示词模板",
      restoreDone: "已补齐：找回 {restored} 张，新收录 {added} 张",
      restoreNothing: "示例图都在，不需要补",
      back: "返回",
      rename: "改名",
      refresh: "重新读取",
      zoomIn: "放大",
      zoomOut: "缩小",
      zoomFit: "适应窗口",
      mmCollapse: "收起「{name}」",
      mmExpand: "展开「{name}」",
      mmHint: "点分支上的圆钮可以收起、展开",
      copySvg: "复制 SVG 代码",
      downloadSvg: "下载 SVG",
      exportPng: "导出 PNG",
      settings: "绘图设置",
      copied: "已复制 SVG 代码",
      saved: "已保存：{path}",
      actionFailed: "操作失败：{error}",
      fileMissing: "找不到 SVG 文件：{path}",
      fileMissingHint: "文件可能被移动、改名或删除了。可以点右上角「收录绘图」重新收录，或在设置里移除这条记录。",
      loadFailed: "读取失败：{error}",
      loadFailedTitle: "「{panel}」加载失败：{error}",
      retry: "重试",
      settingsTitle: "绘图设置",
      remove: "移除",
      removeAsk: "只是从「{panel}」里移除，不会删除 SVG 文件。",
      keep: "保留",
      save: "保存",
      cancel: "取消",
      close: "关闭",
      dismiss: "关闭提示",
      toolsNotRegistered: "助手的绘图工具没有注册成功（{error}），技能没法自动收录：可以先在这里点「收录绘图」手动收录，再重载一次 dsh-vibedraw 插件。",
      justNow: "刚刚",
      secondsAgo: "{count} 秒前",
      minutesAgo: "{count} 分钟前",
      hoursAgo: "{count} 小时前",
      daysAgo: "{count} 天前",
      pngUnsupported: "当前环境不支持导出 PNG",
      pngRenderFailed: "SVG 渲染失败（可能引用了外部资源）",
      publicLink: "公网链接",
      publicLinkHint: "拿到链接的人只能看到这张图：看不到会话、其它图和文件。",
      publicLinkEnable: "开启公网链接",
      publicLinkSyncName: "同步名称",
      publicLinkSyncNameHint: "图改过名，分享页上还是旧名字。同步后公网地址里的图名也会跟着变，之前发出去的地址会打不开，需要重新发。",
      publicLinkRevoke: "撤销链接",
      publicLinkRevokeAsk: "撤销后这个链接立即失效，确定？",
      publicLinkConfirmRevoke: "确认撤销",
      publicLinkCopy: "复制链接",
      publicLinkCopied: "已复制",
      publicLinkOpen: "打开",
      publicLinkLocal: "本机链接",
      publicLinkHits: "{count} 次访问",
      publicLinkLastAccess: "上次访问 {when}",
      publicLinkNoAccess: "还没有人访问过",
      shareState_online: "公网可访问",
      shareState_offline: "等待公网通道连上中转，连上后自动上线",
      shareState_unsupported: "中转站版本过旧，不支持公网挂载，需要升级服务端",
      shareState_disabled: "公网通道没有启动，请在「远程控制」面板里检查",
      shareState_error: "中转站拒绝了这条挂载",
      shareState_none: "没有安装 dsh-remote-relay，目前只有本机地址",
    };
    var en = {
      sidebarLabel: "Flow Center",
      panelTitle: "Flow Center",
      panelSubtitle: "Describe it in one sentence — architecture, flow, sequence — and every diagram you make lands here",
      publishButton: "Add diagram",
      publishTitle: "Add to {panel}",
      publishBody: "This file is already here: adding it again updates the entry with the name and type below.",
      pathLabel: "SVG file",
      pathPlaceholder: "Absolute path of the SVG file on this computer",
      pathHint: "Enter the local path of the SVG file and it is checked automatically; adding the same file again updates it.",
      pathMissing: "SVG file not found: {path}",
      notSvg: "Not an SVG file: the root element must be <svg>.",
      fileMissingShort: "File missing",
      loadFailedShort: "Could not read",
      nameLabel: "Name",
      nameMissing: "The name cannot be empty",
      kindLabel: "Type",
      kindNone: "No type",
      fileLabel: "File",
      revealInFinder: "Reveal in Finder",
      openDrawing: "Open {name}",
      drawingCount: "{count} diagrams",
      viewCards: "Cards",
      viewList: "List",
      emptyTitle: "No diagrams yet",
      emptyBody: "Say \"draw an architecture diagram of …\" in the chat, or type /vibedraw: once the assistant has drawn and validated it, the diagram lands here automatically. Restore sample diagrams brings back the eleven preset ones.",
      restoreSamples: "Restore sample diagrams",
      copyPrompt: "Copy prompt template",
      copyPromptHint: "Copy a prompt: paste it into the chat, fill in the 【】 parts, and the assistant draws a diagram of the same type",
      copyPromptCopied: "Prompt copied — paste it into the chat and edit it",
      copyPromptFailed: "Could not copy — select the text and copy it manually",
      copyPromptMissing: "No prompt template for this diagram yet",
      restoreDone: "Restored {restored} and added {added} sample diagrams",
      restoreNothing: "All sample diagrams are present",
      back: "Back",
      rename: "Rename",
      refresh: "Re-read file",
      zoomIn: "Zoom in",
      zoomOut: "Zoom out",
      zoomFit: "Fit",
      mmCollapse: "Collapse \"{name}\"",
      mmExpand: "Expand \"{name}\"",
      mmHint: "Use the round buttons on a branch to collapse or expand it",
      copySvg: "Copy SVG code",
      downloadSvg: "Download SVG",
      exportPng: "Export PNG",
      settings: "Diagram settings",
      copied: "SVG code copied",
      saved: "Saved: {path}",
      actionFailed: "Action failed: {error}",
      fileMissing: "SVG file not found: {path}",
      fileMissingHint: "The file may have been moved, renamed or deleted. Add it again with Add diagram at the top right, or remove the entry in Settings.",
      loadFailed: "Could not read the file: {error}",
      loadFailedTitle: "Could not load {panel}: {error}",
      retry: "Retry",
      settingsTitle: "Diagram settings",
      remove: "Remove",
      removeAsk: "It is only removed from {panel}; the SVG file is kept.",
      keep: "Keep",
      save: "Save",
      cancel: "Cancel",
      close: "Close",
      dismiss: "Dismiss",
      toolsNotRegistered: "The assistant's diagram tools did not register ({error}), so the skill cannot add diagrams automatically. Use Add diagram here, then reload the dsh-vibedraw plugin.",
      justNow: "just now",
      secondsAgo: "{count} s ago",
      minutesAgo: "{count} min ago",
      hoursAgo: "{count} h ago",
      daysAgo: "{count} d ago",
      pngUnsupported: "Exporting PNG is not supported in this environment",
      pngRenderFailed: "The SVG could not be rendered (it may reference external resources)",
      publicLink: "Public link",
      publicLinkHint: "Anyone with the link sees only this diagram: no sessions, other diagrams, or files.",
      publicLinkEnable: "Enable public link",
      publicLinkSyncName: "Sync name",
      publicLinkSyncNameHint: "The diagram was renamed; the shared page still shows the old name. Syncing also changes the name in the public address, so links already sent stop working and must be sent again.",
      publicLinkRevoke: "Revoke link",
      publicLinkRevokeAsk: "The link stops working immediately. Revoke it?",
      publicLinkConfirmRevoke: "Revoke",
      publicLinkCopy: "Copy link",
      publicLinkCopied: "Copied",
      publicLinkOpen: "Open",
      publicLinkLocal: "Local URL",
      publicLinkHits: "{count} views",
      publicLinkLastAccess: "Last viewed {when}",
      publicLinkNoAccess: "No views yet",
      shareState_online: "Live on the public link",
      shareState_offline: "Waiting for the relay link; goes live automatically",
      shareState_unsupported: "The relay server is too old to support public mounts; it needs an upgrade",
      shareState_disabled: "The relay link is not running; check the Remote panel",
      shareState_error: "The relay server rejected this mount",
      shareState_none: "dsh-remote-relay is not installed; only the local URL is available",
    };

    var css = `
.dsd-page{height:100%;min-height:0;display:flex;flex-direction:column;box-sizing:border-box;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}
.dsd-header{display:flex;align-items:center;gap:12px;padding:14px 20px 12px;border-bottom:1px solid var(--dsw-alias-border-l1);flex:0 0 auto}
[data-sidebar-drawer] .dsd-header{padding-inline-start:max(20px, var(--dsh-frame-leading-clearance, 0px))}
.dsd-titlemark{display:inline-flex;color:var(--dsw-alias-label-secondary);flex:0 0 auto}
.dsd-headings{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 auto}
.dsd-title{font-size:15px;font-weight:600;line-height:1.3}
.dsd-subtitle{font-size:12px;line-height:1.45;color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsd-headactions{display:flex;align-items:center;gap:8px;margin-left:auto}
.dsd-body{flex:1 1 auto;min-height:0;overflow:auto;padding:20px;box-sizing:border-box}
.dsd-body-focus{padding:0;overflow:hidden;display:flex}

.dsd-btn{appearance:none;font:inherit;font-size:13px;font-weight:500;line-height:1;display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;padding:0 12px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;white-space:nowrap;transition:background .15s ease,border-color .15s ease,color .15s ease}
.dsd-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dsd-btn:focus-visible,.dsd-iconbtn:focus-visible,.dsd-seg-tab:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dsd-btn:disabled{opacity:.5;cursor:default}
.dsd-btn-primary{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary-foreground,#fff)}
.dsd-btn-primary:hover:not(:disabled){background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary-foreground,#fff);filter:brightness(1.06)}
.dsd-btn-ghost{border-color:transparent}
.dsd-btn-danger{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 35%,var(--dsw-alias-border-l2))}
.dsd-btn-sm{height:26px;padding:0 9px;border-radius:7px;font-size:12px}
.dsd-btn-icon{display:inline-flex;flex:0 0 auto}
.dsd-iconbtn{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-tertiary);width:30px;height:30px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex:0 0 auto;transition:background .15s ease,color .15s ease}
.dsd-iconbtn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dsd-iconbtn:disabled{opacity:.5;cursor:default}

.dsd-seg{display:inline-flex;align-items:center;gap:2px;padding:3px;border-radius:10px;background:var(--dsw-alias-bg-layer-2)}
.dsd-seg-tab{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;font-weight:500;height:26px;padding:0 9px;border-radius:8px;display:inline-flex;align-items:center;gap:5px;cursor:pointer;transition:background .15s ease,color .15s ease}
.dsd-seg-tab:hover{color:var(--dsw-alias-label-primary)}
.dsd-seg-tab[aria-selected="true"]{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);box-shadow:0 0 0 1px var(--dsw-alias-border-l2),0 1px 2px rgba(0,0,0,.08)}

.dsd-select{appearance:none;font:inherit;font-size:12.5px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;height:30px;padding:0 26px 0 10px;cursor:pointer;max-width:100%}
.dsd-select:focus-visible,.dsd-input:focus-visible{outline:none;border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 18%,transparent)}
.dsd-select:disabled{opacity:.6;cursor:default}
.dsd-input{appearance:none;font:inherit;font-size:13px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:7px 10px;box-sizing:border-box;width:100%}
.dsd-input::placeholder{color:var(--dsw-alias-label-caption)}
.dsd-field{display:flex;flex-direction:column;gap:6px;margin-bottom:14px}
.dsd-fieldlabel{font-size:12px;font-weight:550;color:var(--dsw-alias-label-secondary)}
.dsd-fieldhint{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary)}
.dsd-mono{font-family:var(--dsw-font-family-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:12px;word-break:break-all}

.dsd-badge{display:inline-flex;align-items:center;gap:4px;font-size:10.5px;font-weight:600;line-height:1.3;padding:2px 6px;border-radius:5px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-tertiary);border:1px solid var(--dsw-alias-border-l2);white-space:nowrap}

.dsd-spinner{width:16px;height:16px;border-radius:50%;border:2px solid var(--dsw-alias-border-l3);border-top-color:var(--dsw-alias-brand-primary);display:inline-block;animation:dsd-spin .8s linear infinite;flex:0 0 auto}
@keyframes dsd-spin{to{transform:rotate(360deg)}}

.dsd-toolbar{display:flex;align-items:center;gap:12px;margin-bottom:16px;flex-wrap:wrap}
.dsd-toolbar-meta{font-size:12.5px;color:var(--dsw-alias-label-secondary);flex:1 1 auto}
.dsd-toolbar-actions{display:flex;align-items:center;gap:8px}
.dsd-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:14px}
.dsd-card{position:relative;font:inherit;text-align:left;color:inherit;border:1px solid var(--dsw-alias-border-l2);border-radius:14px;background:var(--dsw-alias-bg-layer-1);overflow:hidden;transition:border-color .15s ease,box-shadow .15s ease,transform .15s ease}
.dsd-card:hover{border-color:var(--dsw-alias-border-selected,var(--dsw-alias-brand-primary));box-shadow:0 6px 18px rgba(0,0,0,.08);transform:translateY(-1px)}
.dsd-card-open{appearance:none;font:inherit;text-align:left;color:inherit;display:flex;flex-direction:column;width:100%;height:100%;padding:0;border:0;background:transparent;cursor:pointer}
.dsd-card-open:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.dsd-cardcopy{position:absolute;right:10px;bottom:10px;z-index:2;display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-secondary);cursor:pointer;opacity:.78;transition:opacity .15s ease,background .15s ease,color .15s ease,border-color .15s ease}
.dsd-cardcopy:hover{opacity:1;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-selected,var(--dsw-alias-brand-primary))}
.dsd-cardcopy:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;opacity:1}
.dsd-cardcopy:disabled{opacity:.5;cursor:default}
.dsd-cardcopy.is-copied{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 40%,var(--dsw-alias-border-l2));opacity:1}
.dsd-cardart{height:168px;display:flex;align-items:center;justify-content:center;padding:10px;box-sizing:border-box;position:relative;background:#fff;border-bottom:1px solid var(--dsw-alias-border-l1)}
.dsd-cardart-img{display:block;max-width:100%;max-height:100%;width:auto;height:auto;object-fit:contain}
.dsd-artstate{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-tertiary);background:#fff;text-align:center;padding:8px}
.dsd-cardbody{display:flex;flex-direction:column;gap:8px;padding:12px 44px 12px 14px;min-width:0}
.dsd-cardname{font-size:13.5px;font-weight:600;line-height:1.35;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsd-cardmeta{display:flex;align-items:center;gap:8px;min-width:0;max-width:100%;overflow:hidden;font-size:11.5px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}
.dsd-list{display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l2);border-radius:14px;overflow:hidden;background:var(--dsw-alias-bg-layer-1)}
.dsd-row{appearance:none;font:inherit;text-align:left;color:inherit;display:grid;grid-template-columns:minmax(0,2.2fr) minmax(0,0.8fr) auto auto;align-items:center;gap:14px;padding:11px 16px;background:transparent;border:0;border-bottom:1px solid var(--dsw-alias-border-l1);cursor:pointer;transition:background .15s ease;width:100%}
.dsd-row:last-child{border-bottom:0}
.dsd-row:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsd-row:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.dsd-rowname{font-size:13.5px;font-weight:600;line-height:1.35;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsd-rowpath{font-size:11.5px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px}
.dsd-rowmeta{font-size:12px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsd-rowtime{font-size:12px;color:var(--dsw-alias-label-caption);white-space:nowrap}
.dsd-rowchev{display:inline-flex;color:var(--dsw-alias-label-caption)}
.dsd-flip{transform:scaleX(-1)}
@media (max-width:860px){.dsd-row{grid-template-columns:minmax(0,1fr) auto auto}.dsd-rowmeta{display:none}}

.dsd-state{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;text-align:center;padding:56px 24px;color:var(--dsw-alias-label-secondary)}
.dsd-state-title{font-size:15px;font-weight:600;color:var(--dsw-alias-label-primary)}
.dsd-state-body{font-size:13px;line-height:1.6;max-width:440px;color:var(--dsw-alias-label-secondary)}
.dsd-state-actions{display:flex;align-items:center;gap:8px;margin-top:6px;flex-wrap:wrap;justify-content:center}
.dsd-state-notice{width:min(520px,100%);text-align:left}.dsd-state-notice .dsd-banner{margin-bottom:0}
.dsd-emptyart{width:132px;height:92px;color:var(--dsw-alias-label-tertiary);margin-bottom:8px}
.dsd-banner{display:flex;align-items:flex-start;gap:8px;padding:9px 12px;border-radius:10px;font-size:12.5px;line-height:1.55;margin-bottom:12px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.dsd-banner-warn{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 35%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 8%,transparent)}
.dsd-banner-error{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 35%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 7%,transparent)}
.dsd-banner-ok{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 35%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 8%,transparent)}
.dsd-banner-icon{display:inline-flex;flex:0 0 auto;margin-top:1px;color:var(--dsw-alias-label-tertiary)}
.dsd-banner-warn .dsd-banner-icon{color:var(--dsw-alias-state-warn-primary)}
.dsd-banner-error .dsd-banner-icon{color:var(--dsw-alias-state-error-primary)}
.dsd-banner-ok .dsd-banner-icon{color:var(--dsw-alias-state-success-primary)}
.dsd-banner-text{flex:1 1 auto;min-width:0;word-break:break-word}

.dsd-view{flex:1 1 auto;min-width:0;min-height:0;display:flex;flex-direction:column;position:relative}
.dsd-viewbar{display:flex;align-items:center;gap:10px;padding:10px 16px 10px 8px;border-bottom:1px solid var(--dsw-alias-border-l1);flex:0 0 auto;flex-wrap:wrap}
.dsd-viewtitle{flex:1 1 auto;min-width:160px}
.dsd-viewname-row{display:flex;align-items:center;gap:2px;min-width:0}
.dsd-nameinput{width:min(100%,360px);max-width:360px;font-size:16px;font-weight:600;padding:2px 8px;height:28px}
.dsd-viewname{font-size:16px;font-weight:600;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsd-viewmeta{font-size:12px;color:var(--dsw-alias-label-tertiary);line-height:1.4;margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsd-viewactions{display:flex;align-items:center;gap:4px;flex:0 0 auto}
.dsd-zoom{display:inline-flex;align-items:center;gap:2px;padding:2px;border:1px solid var(--dsw-alias-border-l2);border-radius:9px;margin-right:6px}
.dsd-zoom-label{appearance:none;border:0;background:transparent;font:inherit;font-size:12px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary);min-width:84px;height:24px;border-radius:6px;cursor:pointer;padding:0 6px;display:inline-flex;align-items:center;justify-content:center;gap:4px}
.dsd-zoom-label:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dsd-stage{flex:1 1 auto;min-height:0;overflow:auto;display:flex;padding:20px;box-sizing:border-box;background:var(--dsw-alias-bg-layer-2)}
.dsd-paper{flex:0 0 auto;margin:auto;background:#fff;border-radius:6px;box-shadow:0 1px 2px rgba(15,23,42,.14),0 10px 30px rgba(15,23,42,.10);overflow:hidden}
.dsd-paper-img{display:block;width:100%;height:100%}
.dsd-mindmap{display:block;width:100%;height:100%;user-select:none}
.dsd-mindmap [data-mindmap]{transition:opacity .22s ease}
.dsd-mindmap .dsd-mm-hidden{opacity:0;pointer-events:none}
.dsd-mindmap .dsd-mm-line{transition:opacity .22s ease,d .22s ease}
.dsd-mindmap .dsd-mm-node{transition:opacity .22s ease,transform .22s ease}
.dsd-mm-btn{cursor:pointer;outline:none}
.dsd-mm-btn circle.dsd-mm-btn-bg{fill:var(--dsw-alias-bg-base,#fff);transition:transform .15s ease;filter:drop-shadow(0 1px 1.5px rgba(15,23,42,.18))}
.dsd-mm-btn:hover circle.dsd-mm-btn-bg,.dsd-mm-btn:focus-visible circle.dsd-mm-btn-bg{transform:scale(1.18)}
.dsd-mm-btn:focus-visible circle.dsd-mm-btn-bg{stroke-width:2.5}
.dsd-mm-btn text{font:700 13px/1 system-ui,-apple-system,sans-serif;fill:currentColor;pointer-events:none;stroke:none}
.dsd-mm-btn .dsd-mm-minus{display:block}.dsd-mm-btn .dsd-mm-plus{display:none}
.dsd-mm-btn[aria-expanded="false"] .dsd-mm-minus{display:none}.dsd-mm-btn[aria-expanded="false"] .dsd-mm-plus{display:block}
.dsd-mm-hint{font-size:12px;color:var(--dsw-alias-label-tertiary)}
.dsd-stage-center{margin:auto;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;max-width:520px;text-align:center;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1.6}
.dsd-float{position:absolute;left:50%;transform:translateX(-50%);z-index:5;width:min(640px,92%);pointer-events:none}
.dsd-float .dsd-banner{margin:0;box-shadow:0 8px 24px rgba(15,23,42,.18);pointer-events:auto}
.dsd-float-top{top:12px}
.dsd-float-bottom{bottom:18px}

.dsd-overlay{position:fixed;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;background:rgba(18,20,26,.4);backdrop-filter:blur(3px);animation:dsd-fade .15s ease}
@keyframes dsd-fade{from{opacity:0}to{opacity:1}}
.dsd-dialog{width:min(520px,100%);max-height:calc(100vh - 48px);display:flex;flex-direction:column;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l2);border-radius:16px;box-shadow:var(--dsw-elevation-prominent,0 18px 48px rgba(0,0,0,.28));animation:dsd-rise .18s ease}
@keyframes dsd-rise{from{transform:translateY(6px);opacity:0}to{transform:none;opacity:1}}
.dsd-dialoghead{display:flex;align-items:center;gap:8px;padding:16px 16px 0 20px}
.dsd-dialogtitle{flex:1 1 auto;font-size:15px;font-weight:600;line-height:1.3}
.dsd-dialogdesc{padding:6px 20px 14px;font-size:12.5px;line-height:1.6;color:var(--dsw-alias-label-secondary)}
.dsd-dialogbody{flex:1 1 auto;min-height:0;overflow:auto;padding:4px 20px 16px}
.dsd-dialogfoot{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:12px 20px 16px;border-top:1px solid var(--dsw-alias-border-l1)}
.dsd-dialogfoot-start{margin-right:auto}
.dsd-formerror{display:flex;gap:8px;align-items:flex-start;padding:9px 12px;border-radius:10px;font-size:12.5px;line-height:1.55;margin-bottom:12px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 35%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 7%,transparent);color:var(--dsw-alias-label-primary)}
.dsd-formerror-icon{display:inline-flex;flex:0 0 auto;color:var(--dsw-alias-state-error-primary);margin-top:2px}
.dsd-filerow{display:flex;align-items:center;gap:8px;min-width:0}
.dsd-filerow .dsd-mono{flex:1 1 auto;min-width:0;color:var(--dsw-alias-label-tertiary);word-break:break-all}
.dsd-linkrow{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dsd-linkdot{flex:none;width:8px;height:8px;border-radius:4px}
.dsd-linkstate{font-size:12px;font-weight:550}
.dsd-linkspacer{flex:1 1 auto}
.dsd-linkurl{flex:1 1 160px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary)}
.dsd-field .dsd-fieldhint + .dsd-fieldhint{margin-top:4px}
`;

    function installStyles(ctx) {
      ctx.effect(function () {
        var style = document.createElement("style");
        style.setAttribute("data-plugin-css", "dsh-vibedraw/client.css");
        style.textContent = css;
        document.head.appendChild(style);
        return function () {
          style.remove();
        };
      }, "dsh-vibedraw: styles");
    }

    // ── icons ──────────────────────────────────────────────────────────
    // 纯 path 描边图标：跟随 currentColor，不需要主题类名。
    function icon(paths) {
      return function Icon(props) {
        var size = (props && props.size) || 18;
        return h(
          "svg",
          {
            width: size,
            height: size,
            viewBox: "0 0 24 24",
            fill: "none",
            stroke: "currentColor",
            strokeWidth: 1.8,
            strokeLinecap: "round",
            strokeLinejoin: "round",
            "aria-hidden": "true",
            className: props && props.className,
          },
          paths.map(function (d, index) {
            return h("path", { key: index, d: d });
          })
        );
      };
    }
    var DrawIcon = icon([
      "M8.5 4.5h7A1.5 1.5 0 0 1 17 6v3a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 7 9V6a1.5 1.5 0 0 1 1.5-1.5z",
      "M4.5 15.5h5A1.5 1.5 0 0 1 11 17v1.5a1.5 1.5 0 0 1-1.5 1.5h-5A1.5 1.5 0 0 1 3 18.5V17a1.5 1.5 0 0 1 1.5-1.5z",
      "M14.5 15.5h5a1.5 1.5 0 0 1 1.5 1.5v1.5a1.5 1.5 0 0 1-1.5 1.5h-5a1.5 1.5 0 0 1-1.5-1.5V17a1.5 1.5 0 0 1 1.5-1.5z",
      "M12 10.5V13",
      "M6.5 15.5V14a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v1.5",
    ]);
    var EditIcon = icon([
      "M4 20h4.5L19.5 9a2.1 2.1 0 0 0-3-3L5.5 17 4 20z",
      "M13.5 6.5l3 3",
    ]);
    var CardsIcon = icon(["M4 4h6v6H4z", "M14 4h6v6h-6z", "M4 14h6v6H4z", "M14 14h6v6h-6z"]);
    var ListIcon = icon(["M9 6h11", "M9 12h11", "M9 18h11", "M4 6h.01", "M4 12h.01", "M4 18h.01"]);
    var BackIcon = icon(["M14.5 5.5L8 12l6.5 6.5"]);
    var CloseIcon = icon(["M6 6l12 12", "M18 6L6 18"]);
    var PublishIcon = icon(["M12 15V4.5", "M7.5 9L12 4.5L16.5 9", "M4.5 15v3.5A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5V15"]);
    var RefreshIcon = icon(["M20 12a8 8 0 1 1-2.3-5.7", "M20 4v5h-5"]);
    var DownloadIcon = icon(["M12 4.5v10", "M7.5 10.5L12 15l4.5-4.5", "M5 19.5h14"]);
    var CopyIcon = icon(["M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1", "M9 21h9a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2H9a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2z"]);
    var ImageIcon = icon(["M4 5.5a1.5 1.5 0 0 1 1.5-1.5h13A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5z", "M4.5 15.5l4-4 3.5 3.5 3.5-3.5 4 4", "M9 9.5h.01"]);
    var SettingsIcon = icon(["M4 7h8", "M18.5 7H20", "M4 17h2.5", "M13 17h7", "M18 7a2.5 2.5 0 1 1-5 0a2.5 2.5 0 1 1 5 0z", "M11 17a2.5 2.5 0 1 1-5 0a2.5 2.5 0 1 1 5 0z"]);
    var TrashIcon = icon(["M4 7h16", "M9.5 7V4.5h5V7", "M6.5 7l1 12.5h9l1-12.5", "M10 11v5", "M14 11v5"]);
    var WarningIcon = icon(["M12 4.5l9 15.5H3z", "M12 10.5v4", "M12 17.2h.01"]);
    var CheckIcon = icon(["M5 12.5l4.5 4.5L19 7.5"]);
    var ZoomInIcon = icon(["M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14", "M16.5 16.5L20 20", "M11 8v6", "M8 11h6"]);
    var ZoomOutIcon = icon(["M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14", "M16.5 16.5L20 20", "M8 11h6"]);
    var FitIcon = icon(["M8.5 3.5h-3A1.5 1.5 0 0 0 4 5v3", "M15.5 3.5h3A1.5 1.5 0 0 1 20 5v3", "M8.5 20.5h-3A1.5 1.5 0 0 1 4 19v-3", "M15.5 20.5h3a1.5 1.5 0 0 0 1.5-1.5v-3"]);
    var FolderIcon = icon(["M3.5 7a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"]);
    var LinkIcon = icon(["M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71", "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"]);
    var SparkleIcon = icon(["M12 4l1.9 4.6L18.5 10.5l-4.6 1.9L12 17l-1.9-4.6L5.5 10.5l4.6-1.9z", "M18.5 15.5l.8 1.9 1.9.8-1.9.8-.8 1.9-.8-1.9-1.9-.8 1.9-.8z"]);

    // ── controls ───────────────────────────────────────────────────────
    // 不引入宿主的 primitives 包（插件间禁止跨包 require），控件按宿主观感自写。
    var DOM_PROPS = ["onClick", "onKeyDown", "disabled", "title", "autoFocus", "id", "style"];

    function pick(source, keys) {
      var out = {};
      for (var index = 0; index < keys.length; index++) {
        if (source[keys[index]] !== undefined) out[keys[index]] = source[keys[index]];
      }
      return out;
    }

    function Button(props) {
      var className = "dsd-btn" + (props.variant ? " dsd-btn-" + props.variant : "") + (props.size ? " dsd-btn-" + props.size : "");
      return h(
        "button",
        Object.assign({ type: "button", className: className }, pick(props, DOM_PROPS)),
        props.icon ? h("span", { className: "dsd-btn-icon" }, props.icon) : null,
        props.children
      );
    }

    function IconButton(props) {
      return h(
        "button",
        Object.assign(
          { type: "button", className: "dsd-iconbtn", "aria-label": props.label, title: props.label },
          pick(props, DOM_PROPS)
        ),
        props.children
      );
    }

    /** 卡片 / 列表切换：分段控件（role=tablist），只用于切换展示方式。 */
    function Segmented(props) {
      return h(
        "div",
        { className: "dsd-seg", role: "tablist", "aria-label": props.label },
        (props.options || []).map(function (option) {
          var selected = option.value === props.value;
          return h(
            "button",
            {
              key: option.value,
              type: "button",
              role: "tab",
              "aria-selected": selected,
              className: "dsd-seg-tab",
              onClick: function () {
                if (!selected) props.onChange(option.value);
              },
            },
            option.icon,
            h("span", null, option.label)
          );
        })
      );
    }

    function Select(props) {
      return h(
        "select",
        {
          className: "dsd-select",
          value: props.value,
          disabled: props.disabled,
          "aria-label": props.label,
          onChange: function (event) {
            props.onChange(event.target.value);
          },
        },
        props.children
      );
    }

    function TextField(props) {
      return h(
        "input",
        Object.assign(
          {
            className: "dsd-input",
            type: "text",
            value: props.value,
            placeholder: props.placeholder,
            disabled: props.disabled,
            "aria-label": props.label,
            onChange: function (event) {
              props.onChange(event.target.value);
            },
          },
          pick(props, ["id", "autoFocus", "onKeyDown", "spellCheck"])
        )
      );
    }

    function Field(props) {
      return h(
        "label",
        { className: "dsd-field" },
        h("span", { className: "dsd-fieldlabel" }, props.label),
        props.children,
        props.hint ? h("span", { className: "dsd-fieldhint" }, props.hint) : null
      );
    }

    function Badge(props) {
      return h("span", { className: "dsd-badge" }, props.children);
    }

    function Banner(props) {
      return h(
        "div",
        { className: "dsd-banner dsd-banner-" + (props.tone || "info"), role: props.tone === "error" ? "alert" : undefined },
        props.icon === null ? null : h("span", { className: "dsd-banner-icon" }, props.icon || h(WarningIcon, { size: 15 })),
        h("div", { className: "dsd-banner-text" }, props.children),
        // 右侧的操作区（如撤销确认里的「保留 / 确认撤销」）
        props.action || null,
        props.onDismiss
          ? h(IconButton, { label: t("dismiss"), onClick: props.onDismiss }, h(CloseIcon, { size: 14 }))
          : null
      );
    }

    function ErrorNote(props) {
      return h(
        "div",
        { className: "dsd-formerror", role: "alert" },
        h("span", { className: "dsd-formerror-icon" }, h(WarningIcon, { size: 15 })),
        h("div", null, props.children)
      );
    }

    function Dialog(props) {
      React.useEffect(
        function () {
          if (!props.open) return undefined;
          var onKey = function (event) {
            if (event.key === "Escape" && !event.defaultPrevented) {
              event.preventDefault();
              props.onClose();
            }
          };
          window.addEventListener("keydown", onKey, true);
          return function () {
            window.removeEventListener("keydown", onKey, true);
          };
        },
        [props.open, props.onClose]
      );
      if (!props.open || !ReactDOM || typeof document === "undefined") return null;
      return ReactDOM.createPortal(
        h(
          "div",
          {
            className: "dsd-overlay",
            onMouseDown: function (event) {
              if (event.target === event.currentTarget && !props.busy) props.onClose();
            },
          },
          h(
            "div",
            { className: "dsd-dialog", role: "dialog", "aria-modal": "true", "aria-label": props.title },
            h(
              "div",
              { className: "dsd-dialoghead" },
              h("div", { className: "dsd-dialogtitle" }, props.title),
              h(IconButton, { label: t("close"), onClick: props.onClose, disabled: props.busy }, h(CloseIcon, { size: 16 }))
            ),
            props.description ? h("div", { className: "dsd-dialogdesc" }, props.description) : null,
            h("div", { className: "dsd-dialogbody" }, props.children),
            props.footer ? h("div", { className: "dsd-dialogfoot" }, props.footer) : null
          )
        ),
        document.body
      );
    }

    // ── text ───────────────────────────────────────────────────────────
    function interpolate(text, params) {
      if (!params) return text;
      return String(text).replace(/\{(\w+)\}/g, function (whole, key) {
        return params[key] === undefined ? whole : String(params[key]);
      });
    }

    function messageOf(error) {
      return error && error.message ? String(error.message) : String(error);
    }

    var APP_CTX = null;
    var T = function (key) { return key; };
    function t(key, params) {
      return interpolate(T(key), params);
    }

    function relativeTime(iso) {
      var stamp = new Date(iso).getTime();
      if (!Number.isFinite(stamp)) return "";
      var seconds = Math.max(0, Math.round((Date.now() - stamp) / 1000));
      if (seconds < 10) return t("justNow");
      if (seconds < 60) return t("secondsAgo", { count: seconds });
      if (seconds < 3600) return t("minutesAgo", { count: Math.round(seconds / 60) });
      if (seconds < 86400) return t("hoursAgo", { count: Math.round(seconds / 3600) });
      return t("daysAgo", { count: Math.round(seconds / 86400) });
    }

    /** 路径最后一段：`/work/diagrams/订单.svg` → `订单.svg`。 */
    function fileLabel(path) {
      var parts = String(path || "").split(/[\\/]/);
      return parts[parts.length - 1] || path;
    }

    /** 去掉扩展名的文件名，用作下载文件名的前缀。 */
    function fileBaseName(path) {
      return fileLabel(path).replace(/\.svg$/i, "") || "diagram";
    }

    // ── data ───────────────────────────────────────────────────────────
    function api(body) {
      return fetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
        .then(function (response) {
          return response.json();
        })
        .then(function (payload) {
          if (!payload || payload.ok !== true) {
            throw new Error((payload && payload.error) || "request failed: " + body.action);
          }
          return payload;
        });
    }

    function readStoredView() {
      try {
        var stored = localStorage.getItem(VIEW_STORAGE);
        return stored === "list" || stored === "cards" ? stored : "cards";
      } catch (error) {
        return "cards";
      }
    }

    var state = { overview: null, loading: false, error: "", view: readStoredView(), activeId: null };
    var subscribers = new Set();
    var inflight = null;

    function setState(patch) {
      var changed = false;
      Object.keys(patch).forEach(function (key) {
        if (!Object.is(state[key], patch[key])) {
          state[key] = patch[key];
          changed = true;
        }
      });
      if (changed) subscribers.forEach(function (listener) { listener(); });
    }

    function selectOverview() { return state.overview; }
    function selectLoading() { return state.loading; }
    function selectError() { return state.error; }
    function selectView() { return state.view; }
    function selectActiveId() { return state.activeId; }

    function useStore(selector) {
      var pair = React.useState(function () { return selector(state); });
      var setValue = pair[1];
      React.useEffect(
        function () {
          var update = function () {
            var next = selector(state);
            setValue(function (prev) { return Object.is(prev, next) ? prev : next; });
          };
          subscribers.add(update);
          update();
          return function () { subscribers.delete(update); };
        },
        [selector]
      );
      return pair[0];
    }

    /** 拉一次总览；在途请求复用，列表页轮询与各处「改完刷新」都走这里。 */
    function loadOverview() {
      if (inflight) return inflight;
      setState({ loading: true, error: "" });
      inflight = api({ action: "overview" })
        .then(function (payload) {
          setState({ overview: payload, loading: false });
        })
        .catch(function (error) {
          setState({ error: messageOf(error), loading: false });
        })
        .then(function () {
          inflight = null;
        });
      return inflight;
    }

    // ── SVG 内容 ───────────────────────────────────────────────────────
    // 每张图的 SVG 文本按「id + 文件版本」缓存成 blob 地址：缩略图和详情共用一份，
    // 文件在磁盘上变了（版本号变）才重新取。SVG 一律走 <img> 显示——图片里的脚本不会执行。
    var svgCache = new Map();
    var svgInflight = new Map();
    var LOADING_VIEW = { status: "loading", url: "", svg: "", info: null, hash: "", error: "" };

    function releaseCached(id) {
      var entry = svgCache.get(id);
      if (entry && entry.url) URL.revokeObjectURL(entry.url);
      svgCache.delete(id);
    }

    function loadDrawing(id, stamp) {
      var cached = svgCache.get(id);
      if (cached && cached.stamp === stamp) return Promise.resolve(cached);
      var key = id + ":" + stamp;
      var pending = svgInflight.get(key);
      if (pending) return pending;
      var request = api({ action: "drawing-open", id: id })
        .then(function (payload) {
          if (payload.missing) {
            return { id: id, stamp: stamp, status: "missing", url: "", svg: "", info: null, hash: "", error: "" };
          }
          var entry = {
            id: id,
            stamp: stamp,
            status: "ready",
            url: URL.createObjectURL(new Blob([payload.svg], { type: SVG_MIME })),
            svg: payload.svg,
            info: payload.info,
            hash: payload.hash,
            error: "",
          };
          releaseCached(id);
          svgCache.set(id, entry);
          return entry;
        })
        .catch(function (error) {
          return { id: id, stamp: stamp, status: "error", url: "", svg: "", info: null, hash: "", error: messageOf(error) };
        })
        .then(function (entry) {
          svgInflight.delete(key);
          return entry;
        });
      svgInflight.set(key, request);
      return request;
    }

    function viewOf(entry) {
      return { status: entry.status, url: entry.url, svg: entry.svg, info: entry.info, hash: entry.hash, error: entry.error || "" };
    }

    /** 一张图的 SVG（status：loading | ready | missing | error）。文件版本变了自动重新取。 */
    function useDrawing(drawing) {
      var id = drawing.id;
      var stamp = drawing.file || drawing.updatedAt || "";
      var pair = React.useState(function () {
        var cached = svgCache.get(id);
        return cached && cached.stamp === stamp ? viewOf(cached) : LOADING_VIEW;
      });
      React.useEffect(
        function () {
          var alive = true;
          var cached = svgCache.get(id);
          if (cached && cached.stamp === stamp) return undefined;
          pair[1](LOADING_VIEW);
          loadDrawing(id, stamp).then(function (entry) {
            if (alive) pair[1](viewOf(entry));
          });
          return function () {
            alive = false;
          };
        },
        [id, stamp]
      );
      return pair[0];
    }

    /** 量一块区域的可视尺寸（随窗口变化重测）；量不到（还没挂进文档）时是 0。 */
    function useElementSize(ref) {
      var pair = React.useState({ width: 0, height: 0 });
      React.useEffect(
        function () {
          var measure = function () {
            var element = ref.current;
            if (!element) return;
            pair[1](function (prev) {
              var next = { width: element.clientWidth || 0, height: element.clientHeight || 0 };
              return prev.width === next.width && prev.height === next.height ? prev : next;
            });
          };
          measure();
          var observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
          if (observer && ref.current) observer.observe(ref.current);
          window.addEventListener("resize", measure);
          return function () {
            if (observer) observer.disconnect();
            window.removeEventListener("resize", measure);
          };
        },
        []
      );
      return pair[0];
    }

    /** SVG 的固有尺寸（px）；没写尺寸的按兜底画幅。 */
    function intrinsicSize(info) {
      return { width: (info && info.width) || FALLBACK_SIZE.width, height: (info && info.height) || FALLBACK_SIZE.height };
    }

    /** 「适应窗口」的缩放：整张图放得下，小图不放大。 */
    function fitScale(size, intrinsic) {
      if (!(size.width > 0) || !(size.height > 0)) return 1;
      var scale = Math.min((size.width - 40) / intrinsic.width, (size.height - 40) / intrinsic.height, 1);
      return Math.max(Math.round(scale * 100) / 100, 0.05);
    }

    function roundZoom(value) {
      return Math.round(value * 100) / 100;
    }

    // ── 文件 ───────────────────────────────────────────────────────────
    // 可选服务按需取（不进 inject 依赖：缺了也不影响面板激活）。
    function optionalService(name) {
      try {
        return APP_CTX && typeof APP_CTX.get === "function" ? APP_CTX.get(name) : null;
      } catch (error) {
        return null;
      }
    }

    function triggerDownload(blob, name) {
      var url = URL.createObjectURL(blob);
      var link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.rel = "noopener";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }

    /** 把文件存下来：优先走宿主的保存对话框（桌面端可以自己挑目录），没有宿主能力时退回浏览器的下载。 */
    async function saveBlob(blob, name, mediaType) {
      var actions = optionalService("fileActions");
      if (actions && typeof actions.save === "function") {
        return await actions.save({ read: async function () { return blob; }, name: name, mediaType: mediaType }, actions.canSaveAs ? "saveAs" : "download");
      }
      triggerDownload(blob, name);
      return { status: "requested" };
    }

    /**
     * 「在 Finder 中显示」靠宿主的 remote.session 服务。这个服务只在显式 inject 了它的上下文里才取得到：
     * 惰性 ctx.get('remote') 读它的子属性会抛 "cannot get property ... without inject"，
     * 而在渲染期间抛这种错会把整个面板槽打崩——所以任何触碰都放在 try 里，拿不到就不给这个入口。
     */
    function canReveal() {
      try {
        var remote = optionalService("remote");
        return !!(remote && typeof remote.session === "object" && remote.session && typeof remote.session.openWorkspacePath === "function");
      } catch (error) {
        return false;
      }
    }

    async function revealPath(path) {
      var remote = optionalService("remote");
      var opened = await remote.session.openWorkspacePath({ path: path, action: "reveal" }, AbortSignal.timeout(5000));
      if (!opened || !opened.ok) throw new Error("reveal failed");
    }

    async function copyText(text) {
      if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        return true;
      }
      var area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      var copied = document.execCommand("copy");
      area.remove();
      return copied;
    }

    /**
     * 把 SVG 光栅化成 PNG 存下来。导出的是「画完」的样子：
     * 入场动画停在第一帧就是一片空白，所以先把动画一律缩到 1ms 走到终态，再去掉 SMIL 动画元素。
     */
    async function exportPng(entry, name, scale) {
      if (typeof DOMParser === "undefined" || typeof XMLSerializer === "undefined") throw new Error(t("pngUnsupported"));
      var factor = scale || 2;
      var size = intrinsicSize(entry.info);
      var doc = new DOMParser().parseFromString(entry.svg, "image/svg+xml");
      var root = doc.documentElement;
      if (!root || root.nodeName.toLowerCase() !== "svg") throw new Error(t("pngRenderFailed"));
      // 透明底的图铺在白纸上：深色面板下、聊天工具里都能看清
      var background = doc.createElementNS("http://www.w3.org/2000/svg", "rect");
      background.setAttribute("width", "100%");
      background.setAttribute("height", "100%");
      background.setAttribute("fill", "#ffffff");
      root.insertBefore(background, root.firstChild);
      var freeze = doc.createElementNS("http://www.w3.org/2000/svg", "style");
      freeze.textContent = "*,*::before,*::after{animation-duration:1ms!important;animation-delay:0s!important;animation-iteration-count:1!important}";
      root.insertBefore(freeze, root.firstChild);
      for (var index = 0; index < SMIL_TAGS.length; index++) {
        var elements = root.getElementsByTagName(SMIL_TAGS[index]);
        for (var at = elements.length - 1; at >= 0; at--) elements[at].parentNode.removeChild(elements[at]);
      }
      root.setAttribute("width", String(size.width));
      root.setAttribute("height", String(size.height));
      var url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(doc)], { type: SVG_MIME }));
      try {
        var image = new Image();
        var loaded = new Promise(function (resolve, reject) {
          image.onload = resolve;
          image.onerror = function () { reject(new Error(t("pngRenderFailed"))); };
        });
        image.src = url;
        await loaded;
        // 等 1ms 的动画走到终态
        await new Promise(function (resolve) { setTimeout(resolve, 60); });
        var canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(size.width * factor));
        canvas.height = Math.max(1, Math.round(size.height * factor));
        var context = canvas.getContext("2d");
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        var blob = await new Promise(function (resolve, reject) {
          canvas.toBlob(function (value) { value ? resolve(value) : reject(new Error(t("pngRenderFailed"))); }, "image/png");
        });
        return await saveBlob(blob, name, "image/png");
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    var SMIL_TAGS = ["animate", "animateTransform", "animateMotion", "set"];

    // ── components ─────────────────────────────────────────────────────
    /** Sidebar glyph（18px），与宿主侧栏图标同尺寸。 */
    function DrawGlyph(props) {
      return h(DrawIcon, { size: props.size || 18 });
    }

    function EmptyArt() {
      return h(
        "svg",
        { className: "dsd-emptyart", viewBox: "0 0 132 92", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
        h("rect", { x: 47, y: 8, width: 38, height: 22, rx: 6 }),
        h("rect", { x: 10, y: 62, width: 38, height: 22, rx: 6 }),
        h("rect", { x: 84, y: 62, width: 38, height: 22, rx: 6 }),
        h("path", { d: "M66 30v12M29 62V50a4 4 0 0 1 4-4h66a4 4 0 0 1 4 4v12", opacity: "0.55" })
      );
    }

    function ArtState(props) {
      return h("div", { className: "dsd-artstate" }, props.icon, props.text ? h("span", null, props.text) : null);
    }

    /** 缩略图：SVG 当图片放进白底画板，等比缩放；读取中 / 文件不在 / 读失败各有占位。 */
    function DrawingArt(props) {
      if (props.entry.status === "ready") return h("img", { className: "dsd-cardart-img", src: props.entry.url, alt: "", draggable: false });
      if (props.entry.status === "missing") return h(ArtState, { icon: h(WarningIcon, { size: 26 }), text: t("fileMissingShort") });
      if (props.entry.status === "error") return h(ArtState, { icon: h(WarningIcon, { size: 26 }), text: t("loadFailedShort") });
      return h(ArtState, { icon: h(SpinnerIcon) });
    }

    function SpinnerIcon() {
      return h("span", { className: "dsd-spinner" });
    }

    /**
     * 卡片右下角的「复制提示词」：复制一份填空式的提问，用户粘到对话里改一改，
     * /vibedraw 就照同类型的示例画一张新图。复制成功后按钮短暂变成「已复制」。
     * 带 hooks，必须 h(CopyPromptButton, props) 渲染。
     */
    function CopyPromptButton(props) {
      var pair = React.useState({ copied: false, failed: false, busy: false });
      var ui = pair[0];
      var patch = function (partial) { pair[1](function (prev) { return Object.assign({}, prev, partial); }); };
      var timer = React.useRef(null);
      React.useEffect(function () { return function () { if (timer.current) clearTimeout(timer.current); }; }, []);
      var reset = function () {
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(function () {
          timer.current = null;
          patch({ copied: false, failed: false });
        }, 1800);
      };
      var label = ui.copied ? t("copyPromptCopied") : ui.failed ? t("copyPromptFailed") : t("copyPromptHint");
      return h(
        "button",
        {
          type: "button",
          className: "dsd-cardcopy" + (ui.copied ? " is-copied" : ""),
          title: label,
          "aria-label": t("copyPrompt"),
          disabled: ui.busy,
          onClick: function (event) {
            // 卡片本身点一下是打开：这里不能让点击冒泡上去
            if (event && typeof event.stopPropagation === "function") event.stopPropagation();
            if (ui.busy) return;
            patch({ busy: true, copied: false, failed: false });
            copyText(props.prompt).then(
              function (ok) {
                patch({ busy: false, copied: ok === true, failed: ok !== true });
                reset();
              },
              function () {
                patch({ busy: false, copied: false, failed: true });
                reset();
              },
            );
          },
        },
        // 只有图标：含义靠悬停提示与无障碍标签；复制成功后短暂变成对勾
        h(ui.copied ? CheckIcon : SparkleIcon, { size: 14 })
      );
    }

    // 卡片：缩略图 + 标题，右下角一个「复制提示词」。路径留在悬停提示里。
    // 卡片是容器（div）而不是按钮：里面要再放一个按钮，按钮里不能嵌按钮。
    function DrawingCard(props) {
      var drawing = props.drawing;
      var entry = useDrawing(drawing);
      var prompt = promptOf(props.overview, drawing);
      return h(
        "div",
        {
          className: "dsd-card",
          title: drawing.svgPath,
          // 两个按钮各自处理点击（「打开」直接开，「复制提示词」会阻止冒泡）；这里只管点到卡片空白处的情况
          onClick: function (event) {
            var target = event && event.target;
            if (target && typeof target.closest === "function" && target.closest("button")) return;
            props.onOpen();
          },
        },
        h(
          "button",
          { type: "button", className: "dsd-card-open", "aria-label": t("openDrawing", { name: drawing.name }), onClick: props.onOpen },
          h("div", { className: "dsd-cardart" }, h(DrawingArt, { entry: entry })),
          h(
            "div",
            { className: "dsd-cardbody" },
            h("div", { className: "dsd-cardname" }, drawing.name),
            h("div", { className: "dsd-cardmeta" }, drawing.kind ? h(Badge, null, drawing.kind) : null, h("span", null, relativeTime(drawing.updatedAt)))
          )
        ),
        prompt
          ? h(CopyPromptButton, { prompt: prompt })
          : null
      );
    }

    function DrawingRow(props) {
      var drawing = props.drawing;
      var missing = drawing.file === null || drawing.file === undefined;
      return h(
        "button",
        { type: "button", className: "dsd-row", title: drawing.svgPath, "aria-label": t("openDrawing", { name: drawing.name }), onClick: props.onOpen },
        h(
          "div",
          { style: { minWidth: 0 } },
          h("div", { className: "dsd-rowname" }, drawing.name),
          h("div", { className: "dsd-rowpath" }, fileLabel(drawing.svgPath))
        ),
        h("div", { className: "dsd-rowmeta" }, missing ? h(Badge, null, t("fileMissingShort")) : drawing.kind || ""),
        h("div", { className: "dsd-rowtime" }, relativeTime(drawing.updatedAt)),
        h("span", { className: "dsd-rowchev", "aria-hidden": "true" }, h(BackIcon, { size: 15, className: "dsd-flip" }))
      );
    }

    /**
     * 一张图的提示词：按类型取模板，`{sample}` 换成这张图自己的名称（用户给预置图改过名，提示词里也跟着叫新名字）。
     * 总览里没带模板（旧宿主）或类型没有专属模板时退回通用的一份；连通用都没有就返回空串（按钮不出现）。
     */
    function promptOf(overview, drawing) {
      var templates = overview && overview.promptTemplates;
      if (!templates || typeof templates !== "object") return "";
      var template = (drawing.kind && templates[drawing.kind]) || templates.__fallback;
      if (typeof template !== "string" || template === "") return "";
      // 参照物：同类型的预置图（名称以「模板」结尾的那个）；这张图自己就是模板时就是它自己
      var sample = drawing.name;
      if (!/模板$/.test(sample)) {
        var presets = (overview.drawings || []).filter(function (item) {
          return item.kind === drawing.kind && /模板$/.test(item.name);
        });
        if (presets.length > 0) sample = presets[0].name;
      }
      return template.split("{sample}").join(sample);
    }

    function toolsIssueOf(overview) {
      var tools = overview && overview.tools;
      if (!tools || tools.state === "registered" || tools.state === "pending") return "";
      return tools.reason || (tools.errors || []).map(function (item) { return item.name + "：" + item.error; }).join("；");
    }

    function Overview(props) {
      if (props.error && !props.overview) {
        return h(
          "div",
          { className: "dsd-state" },
          h(WarningIcon, { size: 30 }),
          h("div", { className: "dsd-state-title" }, t("loadFailedTitle", { panel: t("panelTitle"), error: props.error })),
          h(Button, { variant: "outline", onClick: props.onRetry }, t("retry"))
        );
      }
      if (!props.overview) {
        return h("div", { className: "dsd-state" }, h(SpinnerIcon));
      }
      var overview = props.overview;
      var drawings = overview.drawings.slice().sort(function (a, b) { return a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0; });
      // 助手工具没注册成功时技能没法自动收录：把原因亮出来，并指路到面板里的手动入口
      var toolsIssue = toolsIssueOf(overview);
      if (!drawings.length) {
        return h(
          "div",
          { className: "dsd-state" },
          props.notice
            ? h(
                "div",
                { className: "dsd-state-notice" },
                h(Banner, { tone: props.notice.tone, onDismiss: props.onDismissNotice }, props.notice.text)
              )
            : null,
          toolsIssue ? h(Banner, { tone: "warn" }, t("toolsNotRegistered", { error: toolsIssue })) : null,
          h(EmptyArt),
          h("div", { className: "dsd-state-title" }, t("emptyTitle")),
          h("div", { className: "dsd-state-body" }, t("emptyBody")),
          h("div", { className: "dsd-state-actions" },
            h(Button, { variant: "primary", icon: props.busy ? h(SpinnerIcon) : h(DrawIcon, { size: 15 }), disabled: props.busy, onClick: props.onRestore }, t("restoreSamples")))
        );
      }
      var notice = props.notice;
      return h(
        "div",
        null,
        notice
          ? h(
              Banner,
              { tone: notice.tone, icon: notice.tone === "ok" ? h(CheckIcon, { size: 15 }) : undefined, onDismiss: props.onDismissNotice },
              notice.text
            )
          : null,
        toolsIssue ? h(Banner, { tone: "warn" }, t("toolsNotRegistered", { error: toolsIssue })) : null,
        h(
          "div",
          { className: "dsd-toolbar" },
          h("span", { className: "dsd-toolbar-meta" }, t("drawingCount", { count: formatCount(drawings.length) })),
          h("div", { className: "dsd-toolbar-actions" },
            h(Segmented, {
              label: t("viewCards") + " / " + t("viewList"),
              value: props.view,
              onChange: props.onView,
              options: [
                { value: "cards", label: t("viewCards"), icon: h(CardsIcon, { size: 14 }) },
                { value: "list", label: t("viewList"), icon: h(ListIcon, { size: 14 }) },
              ],
            }),
            h(Button, { size: "sm", variant: "ghost", icon: h(RefreshIcon, { size: 14 }), disabled: props.busy, onClick: props.onRestore }, t("restoreSamples"))
          )
        ),
        props.view === "list"
          ? h("div", { className: "dsd-list" }, drawings.map(function (drawing) { return h(DrawingRow, { key: drawing.id, drawing: drawing, onOpen: function () { props.onOpen(drawing.id); } }); }))
          : h("div", { className: "dsd-grid" }, drawings.map(function (drawing) { return h(DrawingCard, { key: drawing.id, drawing: drawing, overview: overview, onOpen: function () { props.onOpen(drawing.id); } }); }))
      );
    }

    function formatCount(value) {
      var number = Number(value);
      return Number.isFinite(number) ? number.toLocaleString() : String(value);
    }

    // ── 思维导图交互 ────────────────────────────────────────────────────
    // 面板平时把 SVG 当图片显示（<img>：文件里的脚本不执行）。思维导图需要「点击收起 / 展开」，
    // 所以这一类图改为内联显示：先解析成 DOM、剥掉脚本 / 事件属性 / 外部引用，再挂进页面。
    // 只对带 data-mindmap 标记、且确实有分支的图启用；其它图照旧是图片。

    var MM_FORBIDDEN_TAGS = ["script", "foreignObject", "iframe", "object", "embed", "audio", "video", "link", "meta", "base"];
    var MM_URL_ATTR = /^(?:href|xlink:href|src|action|formaction)$/i;

    /** 这张图是不是可以交互的思维导图：带根标记、至少一个主分支。 */
    function mindMapBranches(svgText) {
      if (typeof svgText !== "string" || svgText.indexOf('data-mindmap="root"') === -1) return null;
      if (typeof DOMParser === "undefined") return null;
      var doc;
      try {
        doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
      } catch (error) {
        return null;
      }
      var root = doc.documentElement;
      if (!root || root.nodeName.toLowerCase() !== "svg" || root.querySelector("parsererror")) return null;
      var nodes = Array.from(root.querySelectorAll('[data-mindmap="branch"]'));
      if (nodes.length === 0) return null;
      // 分支编号 → 名称（取主分支框里第一行文字）
      return nodes.map(function (node) {
        var first = node.querySelector("text");
        return { id: node.getAttribute("data-mindmap-branch") || "", name: first ? first.textContent.trim() : "" };
      });
    }

    /** 解析并清洗：返回可以安全挂进页面的 <svg> 元素。 */
    function sanitizeMindMap(svgText) {
      var doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
      var root = doc.documentElement;
      for (var i = 0; i < MM_FORBIDDEN_TAGS.length; i++) {
        var bad = root.querySelectorAll(MM_FORBIDDEN_TAGS[i]);
        for (var j = bad.length - 1; j >= 0; j--) bad[j].parentNode.removeChild(bad[j]);
      }
      var all = Array.from(root.querySelectorAll("*"));
      all.push(root);
      all.forEach(function (el) {
        Array.from(el.attributes).forEach(function (attr) {
          var name = attr.name.toLowerCase();
          if (name.indexOf("on") === 0 || MM_URL_ATTR.test(name) || (name === "style" && /url\s*\(|expression|javascript:/i.test(attr.value))) el.removeAttribute(attr.name);
        });
      });
      // 入场动画在面板里不需要（文件每次打开都重放会干扰交互），去掉 animation 相关
      Array.from(root.querySelectorAll("style")).forEach(function (style) {
        if (/animation|@keyframes/i.test(style.textContent)) style.textContent = style.textContent.replace(/@keyframes[^}]*\}\s*\}/g, "").replace(/animation[^;]*;/g, "").replace(/opacity\s*:\s*0\s*;/g, "");
      });
      root.removeAttribute("width");
      root.removeAttribute("height");
      root.setAttribute("class", "dsd-mindmap");
      return root;
    }

    /**
     * 可交互的思维导图。带 hooks，必须 h(MindMap, props) 渲染。
     *
     * 布局按「内容堆叠」算：每个主分支占一块高度 = 它的叶子展开时需要的总高度（收起时只占框高），
     * 同一侧的分支块从上到下堆叠、整体在该侧垂直居中。收起某个分支后它的高度变小，同侧其余分支自然靠拢。
     * 叶子的横向位置、文字、线宽、颜色都用文件里的原始值——这里只改纵向坐标与连线的路径。
     */
    function MindMap(props) {
      var holderRef = React.useRef(null);
      var modelRef = React.useRef(null);
      // 分支编号 → 是否收起；收起状态只存在面板里，不改文件
      var collapsedRef = React.useRef({});
      var [, force] = React.useState(0);

      /** 读一遍文件里的结构：分支、叶子、连线的原始纵向位置（后续重排只改 y）。 */
      function readModel(svg) {
        var vb = (svg.getAttribute("viewBox") || "0 0 1000 1000").split(/[\s,]+/).map(Number);
        var W = vb[2], H = vb[3];
        var cx0 = vb[0] + W / 2, cy0 = vb[1] + H / 2;
        var center = svg.querySelector('[data-mindmap="center"] rect');
        var cb = center ? center.getBBox() : { x: cx0 - 60, y: cy0 - 30, width: 120, height: 60 };
        var branches = Array.from(svg.querySelectorAll('[data-mindmap="branch"]')).map(function (node) {
          var r = node.querySelector("rect");
          var rb = r.getBBox();
          var firstText = node.querySelector("text");
          var id = node.getAttribute("data-mindmap-branch") || "";
          var right = rb.x > cx0;
          var leaves = Array.from(svg.querySelectorAll('[data-mindmap="leaf"][data-mindmap-branch="' + id + '"]')).map(function (leaf) {
            var t = leaf.querySelector("text");
            return { node: leaf, text: t, x: t ? Number(t.getAttribute("x")) : 0, y: t ? Number(t.getAttribute("y")) : 0 };
          });
          var line = svg.querySelector('[data-mindmap="branch-line"][data-mindmap-branch="' + id + '"]');
          var subLines = Array.from(svg.querySelectorAll('[data-mindmap="leaf-line"][data-mindmap-branch="' + id + '"]'));
          // 叶子的行高与间距：从文件里相邻两个叶子的纵向距离推出来（只有一片叶子时用默认值）
          var pitch = leaves.length > 1 ? Math.abs(leaves[1].y - leaves[0].y) : 40;
          return {
            id: id, node: node, rect: r, name: firstText ? firstText.textContent.trim() : "", side: right ? "R" : "L",
            x: rb.x, w: rb.width, h: rb.height, leaves: leaves, line: line, subLines: subLines, pitch: pitch,
          };
        });
        return { vb: vb, W: W, H: H, cx: cx0, cy: cy0, cb: cb, branches: branches, top: vb[1] + 70, bottom: vb[1] + H - 30 };
      }

      var layout = function () {
        var svg = holderRef.current && holderRef.current.querySelector("svg");
        var model = modelRef.current;
        if (!svg || !model) return;
        var curve = function (x1, y1, x2, y2) { var mx = (x1 + x2) / 2; return "M" + x1 + " " + y1 + " C" + mx + " " + y1 + " " + mx + " " + y2 + " " + x2 + " " + y2; };
        ["L", "R"].forEach(function (side) {
          var list = model.branches.filter(function (b) { return b.side === side; });
          if (list.length === 0) return;
          var dir = side === "R" ? 1 : -1;
          // 每个分支块需要的高度：展开 = 叶子总高（上下各留半行余量）；收起 = 主分支框高 + 行距
          var blocks = list.map(function (b) {
            var collapsed = collapsedRef.current[b.id] === true;
            var inner = collapsed ? b.h + b.pitch : b.leaves.length * b.pitch;
            return { b: b, h: Math.max(inner, 70), collapsed: collapsed };
          });
          var total = blocks.reduce(function (sum, item) { return sum + item.h; }, 0);
          var gap = 24;
          total += gap * (blocks.length - 1);
          // 整体在该侧可用范围里垂直居中；超高时从顶部开始排（不缩小，宁可超出底部）
          var avail = model.bottom - model.top;
          var cursor = total <= avail ? model.top + (avail - total) / 2 : model.top;
          blocks.forEach(function (item) {
            var b = item.b;
            var by = cursor + item.h / 2;
            cursor += item.h + gap;
            // 主分支框与两行文字
            b.rect.setAttribute("y", by - b.h / 2);
            Array.from(b.node.querySelectorAll("text")).forEach(function (t, k) { t.setAttribute("y", by + (k === 0 ? -8 : 12)); });
            // 中心 → 主分支：两端精确落在框边
            if (b.line) { b.line.classList.add("dsd-mm-line"); b.line.setAttribute("d", curve(model.cx + dir * model.cb.width / 2, model.cy, b.x + (dir === 1 ? 0 : b.w), by)); }
            // 叶子
            var hidden = item.collapsed;
            var lx = b.x + (dir === 1 ? b.w : 0);
            b.leaves.forEach(function (leaf, k) {
              leaf.node.classList.add("dsd-mm-node");
              leaf.node.classList.toggle("dsd-mm-hidden", hidden);
              // 叶子连线与叶子一起显隐——要在「收起就返回」之前处理，否则连线会留在原地
              var sl = b.subLines[k];
              if (sl) {
                sl.classList.add("dsd-mm-line");
                sl.classList.toggle("dsd-mm-hidden", hidden);
              }
              if (hidden) return;
              var sy = by - ((b.leaves.length - 1) * b.pitch) / 2 + k * b.pitch;
              leaf.text.setAttribute("y", sy);
              var ul = leaf.node.querySelector("path");
              if (ul) {
                var tw = leaf.text.getComputedTextLength ? leaf.text.getComputedTextLength() : 0;
                var x0 = leaf.text.getAttribute("text-anchor") === "end" ? leaf.x - tw : leaf.x;
                ul.setAttribute("d", "M" + x0 + " " + (sy + 11) + " H" + (x0 + tw));
              }
              if (sl) sl.setAttribute("d", curve(lx, by, lx + dir * 40, sy));
            });
            // 圆钮：主分支框朝向中心一侧的边中点上
            var btn = svg.querySelector('.dsd-mm-btn[data-mindmap-branch="' + b.id + '"]');
            if (btn) {
              btn.setAttribute("transform", "translate(" + (b.x + (dir === 1 ? 0 : b.w)) + " " + by + ")");
              btn.setAttribute("aria-expanded", hidden ? "false" : "true");
              btn.setAttribute("aria-label", hidden ? t("mmExpand", { name: b.name }) : t("mmCollapse", { name: b.name }));
            }
          });
        });
      };

      React.useEffect(
        function () {
          var holder = holderRef.current;
          if (!holder) return undefined;
          holder.textContent = "";
          collapsedRef.current = {};
          var svg;
          try {
            svg = sanitizeMindMap(props.svg);
          } catch (error) {
            return undefined;
          }
          holder.appendChild(svg);
          modelRef.current = readModel(svg);
          // 每个主分支一个圆钮：＋ / −，颜色同分支
          modelRef.current.branches.forEach(function (b) {
            var g = document.createElementNS("http://www.w3.org/2000/svg", "g");
            g.setAttribute("class", "dsd-mm-btn");
            g.setAttribute("data-mindmap-branch", b.id);
            g.setAttribute("tabindex", "0");
            g.setAttribute("role", "button");
            var stroke = b.rect.getAttribute("stroke") || "#5f5e5a";
            g.setAttribute("color", stroke);
            g.innerHTML = '<circle class="dsd-mm-btn-bg" r="8" fill="#fff" stroke="' + stroke + '" stroke-width="1.5"/><text class="dsd-mm-minus" text-anchor="middle" dominant-baseline="central" y="0.5">&#8722;</text><text class="dsd-mm-plus" text-anchor="middle" dominant-baseline="central" y="0.5">+</text>';
            var toggle = function () {
              collapsedRef.current[b.id] = collapsedRef.current[b.id] !== true;
              layout();
              force(function (n) { return n + 1; });
            };
            g.addEventListener("click", toggle);
            g.addEventListener("keydown", function (event) { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); toggle(); } });
            svg.appendChild(g);
          });
          layout();
          return function () { holder.textContent = ""; modelRef.current = null; };
        },
        [props.svg]
      );

      return h("div", { className: "dsd-mindmap-holder", ref: holderRef, style: { width: "100%", height: "100%" } });
    }

    /** 看图页：SVG 铺在白纸上，可缩放；每次打开都重新读文件（文件版本变了自动跟着变）。 */
    function DrawingView(props) {
      var drawing = props.drawing;
      var entry = useDrawing(drawing);
      var stageRef = React.useRef(null);
      var size = useElementSize(stageRef);
      var pair = React.useState({ zoom: "fit", busy: "", notice: null, settings: false });
      var ui = pair[0];
      var patch = function (partial) { pair[1](function (prev) { return Object.assign({}, prev, partial); }); };

      var intrinsic = intrinsicSize(entry.info);
      var zoom = ui.zoom === "fit" ? fitScale(size, intrinsic) : ui.zoom;
      var paperStyle = { width: Math.round(intrinsic.width * zoom), height: Math.round(intrinsic.height * zoom) };
      var dims = entry.info && entry.info.width && entry.info.height ? entry.info.width + " × " + entry.info.height : "";
      var metaParts = [drawing.kind, fileLabel(drawing.svgPath), dims, relativeTime(drawing.updatedAt)].filter(Boolean).join("  ·  ");
      // 思维导图：提示可以点圆钮收起、展开
      var mmHint = entry.status === "ready" && mindMapBranches(entry.svg) !== null ? t("mmHint") : "";
      var baseName = fileBaseName(drawing.svgPath);

      var run = function (label, work) {
        patch({ busy: label, notice: null });
        return Promise.resolve()
          .then(work)
          .then(function (notice) {
            patch({ busy: "", notice: notice || null });
            if (notice) setTimeout(function () { patch({ notice: null }); }, 2400);
          })
          .catch(function (error) {
            patch({ busy: "", notice: { tone: "error", text: t("actionFailed", { error: messageOf(error) }) } });
          });
      };
      // 内联改名（与数据看板详情页一致）：回车 / 失焦保存，Esc 取消
      var renameBusy = React.useRef(false);
      var cancelRename = function () { renameBusy.current = false; patch({ renaming: null }); };
      var commitRename = function () {
        if (!ui.renaming) return;
        var name = String(ui.renaming.value || "").replace(/\s+/g, " ").trim();
        // 空名或没改：直接收起
        if (!name || name === drawing.name) { cancelRename(); return; }
        // 回车会触发保存，随后输入框被禁用又会触发失焦：用 ref 挡住第二次
        if (renameBusy.current) return;
        renameBusy.current = true;
        patch({ renaming: { value: ui.renaming.value, saving: true } });
        api({ action: "drawing-save", id: drawing.id, name: name })
          .then(function () { return props.onRefresh(); })
          .then(function () { cancelRename(); })
          .catch(function (error) { cancelRename(); patch({ notice: { tone: "error", text: t("actionFailed", { error: messageOf(error) }) } }); });
      };

      var savedNotice = function (result) {
        return result && result.status === "saved" && result.path ? { tone: "ok", text: t("saved", { path: result.path }) } : null;
      };

      var stage;
      if (entry.status === "ready") {
        // 思维导图：内联显示，支持点圆钮收起 / 展开；其它图照旧当图片显示
        var isMindMap = mindMapBranches(entry.svg) !== null;
        stage = h(
          "div",
          { className: "dsd-stage", ref: stageRef },
          h(
            "div",
            { className: "dsd-paper", style: paperStyle },
            isMindMap ? h(MindMap, { svg: entry.svg }) : h("img", { className: "dsd-paper-img", src: entry.url, alt: drawing.name, draggable: false })
          )
        );
      } else {
        var center =
          entry.status === "missing"
            ? [h(WarningIcon, { size: 28 }), h("div", { className: "dsd-state-title" }, t("fileMissing", { path: drawing.svgPath })), h("div", null, t("fileMissingHint"))]
            : entry.status === "error"
              ? [h(WarningIcon, { size: 28 }), h("div", { className: "dsd-state-title" }, t("loadFailed", { error: entry.error }))]
              : [h(SpinnerIcon)];
        stage = h("div", { className: "dsd-stage", ref: stageRef }, h("div", { className: "dsd-stage-center" }, center));
      }

      return h(
        "div",
        { className: "dsd-view" },
        h(
          "div",
          { className: "dsd-viewbar" },
          h(IconButton, { label: t("back"), onClick: props.onBack }, h(BackIcon)),
          h(
            "div",
            { className: "dsd-viewtitle" },
            ui.renaming
              ? h("input", {
                  className: "dsd-input dsd-nameinput",
                  "aria-label": t("rename"),
                  value: ui.renaming.value,
                  disabled: ui.renaming.saving,
                  ref: function (node) {
                    // 挂载时全选名称，直接输入就是改名
                    if (node && !node.dataset.focused) {
                      node.dataset.focused = "1";
                      try { node.focus(); node.select(); } catch (error) { /* 没有焦点 API 的环境忽略 */ }
                    }
                  },
                  onChange: function (event) { patch({ renaming: { value: event.target.value, saving: false } }); },
                  onBlur: commitRename,
                  onKeyDown: function (event) {
                    if (event.key === "Enter") { event.preventDefault(); commitRename(); }
                    else if (event.key === "Escape") { event.preventDefault(); cancelRename(); }
                  },
                })
              : h(
                  "div",
                  { className: "dsd-viewname-row" },
                  h("div", { className: "dsd-viewname", title: drawing.name }, drawing.name),
                  h(IconButton, { label: t("rename"), small: true, onClick: function () { patch({ renaming: { value: drawing.name, saving: false } }); } }, h(EditIcon, { size: 14 }))
                ),
            h("div", { className: "dsd-viewmeta", title: metaParts }, metaParts, mmHint ? h("span", { className: "dsd-mm-hint" }, "  ·  ", mmHint) : null)
          ),
          h(
            "div",
            { className: "dsd-viewactions" },
            h(
              "div",
              { className: "dsd-zoom" },
              h(IconButton, { label: t("zoomOut"), disabled: entry.status !== "ready", onClick: function () { patch({ zoom: Math.max(0.1, roundZoom(zoom * 0.8)) }); } }, h(ZoomOutIcon, { size: 15 })),
              h(
                "button",
                { type: "button", className: "dsd-zoom-label", title: t("zoomFit"), "aria-label": t("zoomFit"), onClick: function () { patch({ zoom: "fit" }); } },
                ui.zoom === "fit" ? [h(FitIcon, { size: 13 }), h("span", null, t("zoomFit"))] : Math.round(ui.zoom * 100) + "%"
              ),
              h(IconButton, { label: t("zoomIn"), disabled: entry.status !== "ready", onClick: function () { patch({ zoom: Math.min(8, roundZoom(zoom * 1.25)) }); } }, h(ZoomInIcon, { size: 15 }))
            ),
            h(IconButton, { label: t("refresh"), disabled: ui.busy !== "", onClick: props.onRefresh }, h(RefreshIcon, { size: 16 })),
            entry.status === "ready"
              ? h(IconButton, { label: t("copySvg"), disabled: ui.busy !== "", onClick: function () { run("copy", async function () { var ok = await copyText(entry.svg); return ok ? { tone: "ok", text: t("copied") } : null; }); } }, h(CopyIcon, { size: 16 }))
              : null,
            entry.status === "ready"
              ? h(IconButton, { label: t("downloadSvg"), disabled: ui.busy !== "", onClick: function () { run("download", async function () { return savedNotice(await saveBlob(new Blob([entry.svg], { type: SVG_MIME }), baseName + ".svg", "image/svg+xml")); }); } }, h(DownloadIcon, { size: 16 }))
              : null,
            entry.status === "ready"
              ? h(IconButton, { label: t("exportPng"), disabled: ui.busy !== "", onClick: function () { run("png", async function () { return savedNotice(await exportPng(entry, baseName + ".png", 2)); }); } }, h(ImageIcon, { size: 16 }))
              : null,
            h(IconButton, { label: t("settings"), disabled: ui.busy !== "", onClick: function () { patch({ settings: true }); } }, h(SettingsIcon, { size: 16 }))
          )
        ),
        stage,
        ui.notice && ui.notice.tone !== "ok"
          ? h("div", { className: "dsd-float dsd-float-top" }, h(Banner, { tone: "error", onDismiss: function () { patch({ notice: null }); } }, ui.notice.text))
          : null,
        ui.notice && ui.notice.tone === "ok"
          ? h("div", { className: "dsd-float dsd-float-bottom" }, h(Banner, { tone: "ok", icon: h(CheckIcon, { size: 15 }) }, ui.notice.text))
          : null,
        ui.settings
          ? h(SettingsDialog, {
              drawing: drawing,
              overview: props.overview,
              onClose: function () { patch({ settings: false }); },
              onRemoved: props.onRemoved,
            })
          : null
      );
    }

    function kindOptions(kinds, value) {
      var list = (kinds || []).slice();
      if (value && list.indexOf(value) === -1) list.unshift(value);
      return list;
    }

    // 分享通道状态 → 颜色 token
    var SHARE_STATE_COLORS = {
      online: "var(--dsw-alias-state-success-primary)",
      offline: "var(--dsw-alias-state-warn-primary)",
      unsupported: "var(--dsw-alias-state-warn-primary)",
      disabled: "var(--dsw-alias-label-tertiary)",
      error: "var(--dsw-alias-state-error-primary)",
      none: "var(--dsw-alias-label-tertiary)",
    };

    /** 复制按钮：复制成功后短暂变成对勾。 */
    function CopyButton(props) {
      var pair = React.useState(false);
      var copied = pair[0];
      return h(
        IconButton,
        {
          label: copied ? t("publicLinkCopied") : t("publicLinkCopy"),
          onClick: function () {
            copyText(props.text).then(
              function (ok) {
                if (!ok) return;
                pair[1](true);
                setTimeout(function () { pair[1](false); }, 1500);
              },
              function () {
                // 复制失败（浏览器不让写剪贴板）：按钮不变，用户还可以选中地址手动复制
              },
            );
          },
        },
        copied ? h(CheckIcon, { size: 14 }) : h(CopyIcon, { size: 14 })
      );
    }

    /**
     * 绘图设置里的「公网链接」：开启、复制 / 打开、同步名称、撤销。
     * 分享本身存在宿主半（shares.json），公网地址由 dsh-remote-relay 的 publicMount 服务给出；
     * 没装它时只展示本机地址。带 hooks，必须 h(PublicLinkSection, props) 渲染。
     */
    function PublicLinkSection(props) {
      var drawing = props.drawing;
      var overview = props.overview;
      var shares = overview && Array.isArray(overview.shares) ? overview.shares : [];
      var share = null;
      for (var i = 0; i < shares.length; i++) {
        if (shares[i].drawingId === drawing.id) {
          share = shares[i];
          break;
        }
      }
      var pair = React.useState({ busy: false, error: "", confirmRevoke: false });
      var ui = pair[0];
      var patch = function (partial) {
        pair[1](function (prev) { return Object.assign({}, prev, partial); });
      };

      var run = function (body) {
        patch({ busy: true, error: "" });
        api(body)
          .then(function () { return loadOverview(); })
          .then(function () { patch({ busy: false, confirmRevoke: false }); })
          .catch(function (error) { patch({ busy: false, error: messageOf(error) }); });
      };
      // 开启与「同步名称」是同一个幂等动作：已有分享只更新名称与类型。
      var sync = function () {
        run({ action: "share-create", id: drawing.id });
      };

      if (!share) {
        return h(
          "div",
          { className: "dsd-field" },
          h("span", { className: "dsd-fieldlabel" }, t("publicLink")),
          h(
            "div",
            { className: "dsd-linkrow" },
            h("span", { className: "dsd-fieldhint" }, t("publicLinkHint")),
            h(Button, { size: "sm", variant: "outline", icon: h(LinkIcon, { size: 14 }), disabled: ui.busy, onClick: sync }, ui.busy ? h(SpinnerIcon) : null, t("publicLinkEnable"))
          ),
          ui.error ? h(ErrorNote, null, ui.error) : null
        );
      }

      var linkState = share.state || "none";
      var url = share.url || share.localUrl || "";
      var isLocal = !share.url && !!share.localUrl;
      // 图改过名：分享页上还是旧名字，给一个显式的同步入口（同步会改公网地址里的图名，所以不自动做）
      var renamed = share.name !== drawing.name;
      return h(
        "div",
        { className: "dsd-field" },
        h("span", { className: "dsd-fieldlabel" }, t("publicLink")),
        h(
          "div",
          { className: "dsd-linkrow" },
          h("span", { className: "dsd-linkdot", style: { background: SHARE_STATE_COLORS[linkState] || SHARE_STATE_COLORS.none } }),
          h("span", { className: "dsd-linkstate", title: share.reason || "" }, t("shareState_" + linkState)),
          h("span", { className: "dsd-linkspacer" }),
          renamed ? h(Button, { size: "sm", variant: "ghost", disabled: ui.busy, onClick: sync }, t("publicLinkSyncName")) : null,
          h(Button, { size: "sm", variant: "ghost", disabled: ui.busy, onClick: function () { patch({ confirmRevoke: true, error: "" }); } }, t("publicLinkRevoke"))
        ),
        h(
          "div",
          { className: "dsd-linkrow" },
          isLocal ? h("span", { className: "dsd-fieldhint" }, t("publicLinkLocal") + "：") : null,
          h("code", { className: "dsd-mono dsd-linkurl", title: url }, url),
          h(CopyButton, { text: url }),
          h(Button, { size: "sm", variant: "ghost", disabled: !url, onClick: function () { window.open(url, "_blank", "noopener"); } }, t("publicLinkOpen"))
        ),
        h(
          "div",
          { className: "dsd-fieldhint" },
          t("publicLinkHits", { count: formatCount(share.hits || 0) }),
          " · ",
          share.lastAccessAt ? t("publicLinkLastAccess", { when: relativeTime(share.lastAccessAt) }) : t("publicLinkNoAccess")
        ),
        renamed ? h("div", { className: "dsd-fieldhint" }, t("publicLinkSyncNameHint")) : null,
        ui.confirmRevoke
          ? h(
              Banner,
              {
                tone: "warn",
                action: h(
                  "div",
                  { className: "dsd-linkrow", style: { flex: "0 0 auto" } },
                  h(Button, { size: "sm", variant: "ghost", disabled: ui.busy, onClick: function () { patch({ confirmRevoke: false }); } }, t("keep")),
                  h(Button, { size: "sm", variant: "danger", disabled: ui.busy, autoFocus: true, onClick: function () { run({ action: "share-revoke", id: share.id }); } }, t("publicLinkConfirmRevoke"))
                ),
              },
              t("publicLinkRevokeAsk")
            )
          : null,
        ui.error ? h(ErrorNote, null, ui.error) : null
      );
    }

    /** 绘图设置：改名、改类型、看文件位置、公网链接、移除。 */
    function SettingsDialog(props) {
      var drawing = props.drawing;
      var pair = React.useState({ name: drawing.name, kind: drawing.kind || "", busy: false, error: "", confirmRemove: false });
      var form = pair[0];
      var patch = function (partial) { pair[1](function (prev) { return Object.assign({}, prev, partial); }); };
      var kinds = kindOptions(props.overview && props.overview.kinds, form.kind);
      var missing = drawing.file === null || drawing.file === undefined;

      var save = function () {
        if (form.busy) return;
        var name = form.name.trim();
        if (!name) {
          patch({ error: t("nameMissing") });
          return;
        }
        patch({ busy: true, error: "" });
        api({ action: "drawing-save", id: drawing.id, name: name, kind: form.kind })
          .then(function () { return loadOverview(); })
          .then(function () { props.onClose(); })
          .catch(function (error) { patch({ busy: false, error: messageOf(error) }); });
      };
      var remove = function () {
        if (form.busy) return;
        if (!form.confirmRemove) {
          patch({ confirmRemove: true });
          return;
        }
        patch({ busy: true, error: "" });
        api({ action: "drawing-remove", id: drawing.id })
          .then(function () { return loadOverview(); })
          .then(function () { props.onRemoved(); })
          .catch(function (error) { patch({ busy: false, error: messageOf(error) }); });
      };

      var footer = form.confirmRemove
        ? [
            h("span", { key: "ask", className: "dsd-dialogfoot-start dsd-fieldhint" }, t("removeAsk", { panel: t("panelTitle") })),
            h(Button, { key: "keep", disabled: form.busy, autoFocus: true, onClick: function () { patch({ confirmRemove: false }); } }, t("keep")),
            h(Button, { key: "remove", variant: "danger", disabled: form.busy, onClick: remove }, form.busy ? h(SpinnerIcon) : null, t("remove")),
          ]
        : [
            h(Button, { key: "remove", variant: "danger", className: "dsd-dialogfoot-start", icon: h(TrashIcon, { size: 14 }), disabled: form.busy, onClick: remove }, t("remove")),
            h(Button, { key: "cancel", disabled: form.busy, onClick: props.onClose }, t("cancel")),
            h(Button, { key: "save", variant: "primary", disabled: form.busy || !form.name.trim(), onClick: save }, form.busy ? h(SpinnerIcon) : null, t("save")),
          ];

      return h(
        Dialog,
        { open: true, title: t("settingsTitle"), onClose: props.onClose, busy: form.busy, footer: footer },
        form.error ? h(ErrorNote, null, form.error) : null,
        missing ? h(Banner, { tone: "warn" }, t("fileMissing", { path: drawing.svgPath })) : null,
        h(Field, { label: t("nameLabel") }, h(TextField, { value: form.name, label: t("nameLabel"), disabled: form.busy, autoFocus: true, spellCheck: false, onChange: function (value) { patch({ name: value, error: "" }); } })),
        h(Field, { label: t("kindLabel") }, h(Select, { label: t("kindLabel"), value: form.kind, disabled: form.busy, onChange: function (value) { patch({ kind: value }); } },
          h("option", { key: "", value: "" }, t("kindNone")),
          kinds.map(function (kind) { return h("option", { key: kind, value: kind }, kind); }))),
        h(Field, { label: t("fileLabel") },
          h("div", { className: "dsd-filerow" },
            h("span", { className: "dsd-mono" }, drawing.svgPath),
            canReveal() ? h(IconButton, { label: t("revealInFinder"), onClick: function () { revealPath(drawing.svgPath).catch(function () {}); } }, h(FolderIcon, { size: 16 })) : null)),
        h(PublicLinkSection, { drawing: drawing, overview: props.overview })
      );
    }

    /** 收录对话框：面板页头的「收录绘图」进来，填 SVG 路径后自动检查，再确认名称与类型。 */
    function PublishDialog(props) {
      var overview = useStore(selectOverview);
      var pathPair = React.useState("");
      var path = pathPair[0].trim();
      var infoPair = React.useState({ status: "idle", check: null, error: "" });
      var formPair = React.useState({ ready: false, busy: false, error: "", name: "", kind: "" });
      var info = infoPair[0];
      var form = formPair[0];
      var patchForm = function (partial) { formPair[1](function (prev) { return Object.assign({}, prev, partial); }); };

      React.useEffect(
        function () {
          if (!path) {
            infoPair[1]({ status: "idle", check: null, error: "" });
            return undefined;
          }
          var alive = true;
          var timer = setTimeout(function () {
            api({ action: "drawing-check", path: path })
              .then(function (check) { if (alive) infoPair[1]({ status: "ready", check: check, error: "" }); })
              .catch(function (error) { if (alive) infoPair[1]({ status: "failed", check: null, error: messageOf(error) }); });
          }, 250);
          infoPair[1]({ status: "checking", check: null, error: "" });
          return function () {
            alive = false;
            clearTimeout(timer);
          };
        },
        [path]
      );
      var check = info.check;
      React.useEffect(
        function () {
          if (!check || !check.exists || !check.isSvg) return;
          var existing = check.drawings && check.drawings.length ? check.drawings[0] : null;
          formPair[1]({
            ready: true,
            busy: false,
            error: "",
            name: existing ? existing.name : (check.info && check.info.title) || fileBaseName(check.path),
            kind: existing && existing.kind ? existing.kind : "",
          });
        },
        [check]
      );

      var submit = function () {
        if (!form.ready || form.busy) return;
        var name = form.name.trim();
        if (!name) {
          patchForm({ error: t("nameMissing") });
          return;
        }
        patchForm({ busy: true, error: "" });
        api({ action: "drawing-save", path: path, name: name, kind: form.kind })
          .then(function (payload) {
            return loadOverview().then(function () { props.onDone(payload.drawing); });
          })
          .catch(function (error) { patchForm({ busy: false, error: messageOf(error) }); });
      };

      var pathField = h(
        Field,
        { label: t("pathLabel"), hint: path ? undefined : t("pathHint") },
        h(TextField, {
          value: pathPair[0],
          label: t("pathLabel"),
          placeholder: t("pathPlaceholder"),
          disabled: form.busy,
          autoFocus: true,
          spellCheck: false,
          onChange: function (value) { pathPair[1](value); },
        })
      );
      var existing = check && check.exists && check.isSvg && check.drawings && check.drawings.length ? check.drawings[0] : null;
      var body;
      var footer;
      if (!path) {
        body = h("div", null, pathField);
        footer = [h(Button, { key: "cancel", onClick: props.onClose }, t("cancel"))];
      } else if (info.status === "idle" || info.status === "checking") {
        // 路径刚填进来时 effect 还没把状态切成「检查中」：这一帧 check 是空的，按检查中处理
        body = h("div", null, pathField, h("div", { className: "dsd-state", style: { padding: "24px" } }, h(SpinnerIcon)));
      } else if (info.status === "failed") {
        body = h("div", null, pathField, h(ErrorNote, null, info.error));
        footer = [h(Button, { key: "cancel", onClick: props.onClose }, t("cancel"))];
      } else if (!check.exists) {
        body = h("div", null, pathField, h(ErrorNote, null, t("pathMissing", { path: check.path })));
        footer = [h(Button, { key: "cancel", onClick: props.onClose }, t("cancel"))];
      } else if (!check.isSvg) {
        body = h("div", null, pathField, h(ErrorNote, null, t("notSvg")));
        footer = [h(Button, { key: "cancel", onClick: props.onClose }, t("cancel"))];
      } else {
        body = h(
          "div",
          null,
          pathField,
          existing ? h(Banner, null, t("publishBody")) : null,
          form.error ? h(ErrorNote, null, form.error) : null,
          h(Field, { label: t("nameLabel") }, h(TextField, { value: form.name, label: t("nameLabel"), disabled: form.busy, spellCheck: false, onChange: function (value) { patchForm({ name: value, error: "" }); } })),
          h(Field, { label: t("kindLabel") }, h(Select, { label: t("kindLabel"), value: form.kind, disabled: form.busy, onChange: function (value) { patchForm({ kind: value }); } },
            h("option", { key: "", value: "" }, t("kindNone")),
            kindOptions(overview && overview.kinds, form.kind).map(function (kind) { return h("option", { key: kind, value: kind }, kind); })))
        );
        footer = [
          h(Button, { key: "cancel", disabled: form.busy, onClick: props.onClose }, t("cancel")),
          h(Button, { key: "publish", variant: "primary", disabled: !form.ready || form.busy || !form.name.trim(), onClick: submit }, form.busy ? h(SpinnerIcon) : null, existing ? t("save") : t("publishButton")),
        ];
      }

      return h(
        Dialog,
        { open: true, title: t("publishTitle", { panel: t("panelTitle") }), onClose: props.onClose, busy: form.busy, footer: footer },
        body
      );
    }

    function DrawPage() {
      var overview = useStore(selectOverview);
      var loading = useStore(selectLoading);
      var error = useStore(selectError);
      var activeId = useStore(selectActiveId);
      var view = useStore(selectView);
      var pair = React.useState({ publish: false, restoreBusy: false, restoreNotice: null });
      var dialogs = pair[0];
      var patchDialogs = function (partial) { pair[1](function (prev) { return Object.assign({}, prev, partial); }); };

      React.useEffect(
        function () {
          loadOverview();
          var onVisible = function () { if (document.visibilityState === "visible") loadOverview(); };
          var timer = setInterval(function () { if (document.visibilityState === "visible") loadOverview(); }, POLL_MS);
          document.addEventListener("visibilitychange", onVisible);
          return function () {
            clearInterval(timer);
            document.removeEventListener("visibilitychange", onVisible);
          };
        },
        []
      );

      var drawing = overview && activeId ? overview.drawings.find(function (item) { return item.id === activeId; }) : null;
      // 「补齐示例图」：找回被删掉的预置图；补没补上都给一句结果。
      // 成功提示 4 秒后自动消失，失败提示留到用户关掉；全程只有一个自动关闭计时器（noticeTimer.current）。
      var noticeTimer = React.useRef(null);
      var clearNoticeTimer = function () {
        if (noticeTimer.current) clearTimeout(noticeTimer.current);
        noticeTimer.current = null;
      };
      var showNotice = function (notice) {
        clearNoticeTimer();
        patchDialogs({ restoreNotice: notice });
        if (notice.tone !== "error") {
          noticeTimer.current = setTimeout(function () {
            noticeTimer.current = null;
            patchDialogs({ restoreNotice: null });
          }, 4000);
        }
      };
      React.useEffect(function () { return clearNoticeTimer; }, []);
      var restoreSamples = function () {
        patchDialogs({ restoreBusy: true, restoreNotice: null });
        clearNoticeTimer();
        api({ action: "samples-restore" })
          .then(function (payload) {
            return loadOverview().then(function () {
              var added = payload.added || 0;
              var restored = payload.restored || 0;
              var some = added + restored > 0;
              showNotice({ tone: some ? "ok" : "info", text: some ? t("restoreDone", { added: added, restored: restored }) : t("restoreNothing") });
            });
          })
          .catch(function (err) { showNotice({ tone: "error", text: t("actionFailed", { error: messageOf(err) }) }); })
          .then(function () { patchDialogs({ restoreBusy: false }); });
      };

      return h(
        "div",
        { className: "dsd-page" },
        // 看图页只有一行页头（返回 + 名称 + 操作，见 DrawingView），不再叠加面板级的页头
        drawing
          ? null
          : h(
              "header",
              { className: "dsd-header" },
              h("span", { className: "dsd-titlemark" }, h(DrawIcon, { size: 18 })),
              h("div", { className: "dsd-headings" },
                h("div", { className: "dsd-title" }, t("panelTitle")),
                h("div", { className: "dsd-subtitle" }, t("panelSubtitle"))),
              h("div", { className: "dsd-headactions" },
                h(Button, { size: "sm", variant: "outline", icon: h(PublishIcon, { size: 14 }), onClick: function () { patchDialogs({ publish: true }); } }, t("publishButton")),
                loading ? h(SpinnerIcon) : null)
            ),
        h(
          "div",
          { className: "dsd-body" + (drawing ? " dsd-body-focus" : "") },
          drawing
            ? h(DrawingView, {
                drawing: drawing,
                overview: overview,
                onBack: function () { setState({ activeId: null }); },
                onRefresh: loadOverview,
                onRemoved: function () { setState({ activeId: null }); },
              })
            : h(Overview, {
                overview: overview,
                error: error,
                view: view,
                busy: dialogs.restoreBusy,
                notice: dialogs.restoreNotice,
                onDismissNotice: function () {
                  clearNoticeTimer();
                  patchDialogs({ restoreNotice: null });
                },
                onRetry: loadOverview,
                onView: function (next) {
                  setState({ view: next });
                  try { localStorage.setItem(VIEW_STORAGE, next); } catch (error) { /* 存不下就用默认 */ }
                },
                onOpen: function (id) { setState({ activeId: id }); },
                onRestore: restoreSamples,
              })
        ),
        dialogs.publish
          ? h(PublishDialog, {
              onClose: function () { patchDialogs({ publish: false }); },
              onDone: function (saved) {
                patchDialogs({ publish: false });
                setState({ activeId: saved.id });
              },
            })
          : null
      );
    }

    exports.name = "dsh-vibedraw";
    exports.inject = ["slots", "layout", "locale"];
    exports.apply = function (ctx) {
      APP_CTX = ctx;
      installStyles(ctx);
      ctx.effect(function () {
        return ctx.locale.register(NS, { zh: zh, en: en });
      }, "dsh-vibedraw: dictionaries");
      T = ctx.locale.bind(NS);

      ctx.slots.inject("main", function () {
        return ctx.slots.register({ name: "main", key: PANEL, locale: NS }, DrawPage);
      });
      ctx.slots.inject("sidebar.panellist", function () {
        return ctx.slots.register({ name: "sidebar.panellist", id: PANEL, order: 22, locale: NS, label: function () { return t("sidebarLabel"); } }, DrawGlyph);
      });
    };

    return module.exports;
  }
});
