export function renderManifestJson(): string {
  return JSON.stringify(
    {
      name: "AgentMesh Console",
      short_name: "AgentMesh",
      description: "双黑苹果多 Agent 远程实时汇总与调度控制台",
      start_url: "/",
      display: "standalone",
      background_color: "#0b0f17",
      theme_color: "#2563eb",
      icons: [
        {
          src: "/apple-touch-icon.svg",
          sizes: "180x180",
          type: "image/svg+xml",
          purpose: "any maskable",
        },
      ],
    },
    null,
    2,
  );
}

export function renderTouchIconSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 180">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#3b82f6"/>
      <stop offset="100%" stop-color="#1d4ed8"/>
    </linearGradient>
  </defs>
  <rect width="180" height="180" rx="40" fill="url(#g)"/>
  <circle cx="56" cy="90" r="18" fill="#ffffff"/>
  <circle cx="124" cy="56" r="16" fill="#dbeafe"/>
  <circle cx="124" cy="124" r="16" fill="#dbeafe"/>
  <line x1="72" y1="82" x2="110" y2="63" stroke="#ffffff" stroke-width="8" stroke-linecap="round"/>
  <line x1="72" y1="98" x2="110" y2="117" stroke="#ffffff" stroke-width="8" stroke-linecap="round"/>
  <line x1="124" y1="72" x2="124" y2="108" stroke="#93c5fd" stroke-width="6" stroke-linecap="round"/>
</svg>`;
}

export function renderMobileHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <meta name="apple-mobile-web-app-title" content="AgentMesh" />
  <meta name="theme-color" content="#0f172a" />
  <link rel="manifest" href="/manifest.webmanifest" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.svg" />
  <title>AgentMesh 协作控制台</title>
  <style>
    :root {
      --bg: #f3f5f9;
      --surface: #ffffff;
      --surface-2: #f8fafc;
      --text: #0f172a;
      --muted: #64748b;
      --border: #e2e8f0;
      --accent: #2563eb;
      --accent-soft: #dbeafe;
      --accent-text: #1d4ed8;
      --ok: #16a34a;
      --ok-soft: #dcfce7;
      --warn: #d97706;
      --warn-soft: #fef3c7;
      --err: #dc2626;
      --err-soft: #fee2e2;
      --radius: 16px;
      --shadow: 0 2px 10px rgba(15, 23, 42, 0.05);
      --nav-h: 64px;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0b0f17;
        --surface: #131a27;
        --surface-2: #192233;
        --text: #f1f5f9;
        --muted: #94a3b8;
        --border: #253147;
        --accent: #3b82f6;
        --accent-soft: rgba(59, 130, 246, 0.18);
        --accent-text: #93c5fd;
        --ok: #22c55e;
        --ok-soft: rgba(34, 197, 94, 0.16);
        --warn: #f59e0b;
        --warn-soft: rgba(245, 158, 11, 0.16);
        --err: #ef4444;
        --err-soft: rgba(239, 68, 68, 0.18);
        --shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
      }
    }
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    html, body {
      margin: 0;
      padding: 0;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif;
      font-size: 15px;
      line-height: 1.45;
      min-height: 100vh;
    }
    .app-header {
      position: sticky;
      top: 0;
      z-index: 20;
      background: var(--surface);
      border-bottom: 1px solid var(--border);
      padding: calc(env(safe-area-inset-top) + 10px) 14px 10px;
    }
    .header-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 8px;
      font-weight: 700;
      font-size: 17px;
      letter-spacing: -0.01em;
    }
    .brand-dot {
      width: 10px;
      height: 10px;
      border-radius: 50%;
      background: var(--warn);
      box-shadow: 0 0 0 3px var(--warn-soft);
      flex-shrink: 0;
    }
    .brand-dot.live {
      background: var(--ok);
      box-shadow: 0 0 0 3px var(--ok-soft);
    }
    .live-label {
      font-size: 12px;
      font-weight: 500;
      color: var(--muted);
    }
    .header-actions {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .icon-btn {
      border: 1px solid var(--border);
      background: var(--surface-2);
      color: var(--text);
      border-radius: 10px;
      padding: 6px 10px;
      font-size: 13px;
      font-weight: 500;
      min-height: 34px;
      cursor: pointer;
    }
    .node-pills {
      display: flex;
      gap: 8px;
      margin-top: 8px;
      overflow-x: auto;
      padding-bottom: 2px;
    }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      background: var(--surface-2);
      border: 1px solid var(--border);
      white-space: nowrap;
    }
    .dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--ok);
    }
    .dot.off { background: var(--muted); }
    main {
      padding: 12px 14px calc(var(--nav-h) + env(safe-area-inset-bottom) + 24px);
      max-width: 760px;
      margin: 0 auto;
    }
    .filters {
      display: flex;
      gap: 8px;
      overflow-x: auto;
      margin-bottom: 12px;
      padding-bottom: 2px;
    }
    .chip {
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--muted);
      padding: 7px 14px;
      border-radius: 999px;
      font-size: 13px;
      font-weight: 600;
      white-space: nowrap;
      cursor: pointer;
    }
    .chip.active {
      background: var(--accent);
      color: #fff;
      border-color: var(--accent);
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 14px;
      margin-bottom: 12px;
      box-shadow: var(--shadow);
    }
    .card-head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 8px;
    }
    .meta-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      color: var(--muted);
    }
    .badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
    }
    .badge-info { background: var(--accent-soft); color: var(--accent-text); }
    .badge-ok { background: var(--ok-soft); color: var(--ok); }
    .badge-warn { background: var(--warn-soft); color: var(--warn); }
    .badge-err { background: var(--err-soft); color: var(--err); }
    .badge-muted { background: var(--surface-2); color: var(--muted); border: 1px solid var(--border); }
    .card-title {
      font-size: 15px;
      font-weight: 600;
      margin: 4px 0 8px;
      word-break: break-word;
    }
    .subtask-list {
      display: flex;
      flex-direction: column;
      gap: 8px;
      margin-top: 8px;
    }
    .subtask {
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 10px 11px;
    }
    .subtask-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      flex-wrap: wrap;
    }
    .subtask-who {
      font-size: 13px;
      font-weight: 700;
    }
    .subtask-summary {
      font-size: 13px;
      color: var(--muted);
      margin-top: 5px;
      word-break: break-word;
      white-space: pre-wrap;
    }
    details {
      margin-top: 8px;
    }
    summary {
      cursor: pointer;
      color: var(--accent-text);
      font-size: 13px;
      font-weight: 600;
      user-select: none;
    }
    pre.block {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 10px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      white-space: pre-wrap;
      word-break: break-word;
      max-height: 300px;
      overflow: auto;
      margin: 6px 0 0;
    }
    .btn-row {
      display: flex;
      gap: 8px;
      margin-top: 8px;
      flex-wrap: wrap;
    }
    .btn-sm {
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text);
      border-radius: 9px;
      padding: 6px 11px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .btn-danger {
      color: var(--err);
      border-color: var(--err);
      background: var(--err-soft);
    }
    .conflict-box {
      margin-top: 10px;
      padding: 9px 11px;
      border-radius: 10px;
      background: var(--warn-soft);
      color: var(--warn);
      font-size: 12px;
      font-weight: 600;
    }
    .seg {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 3px;
      margin-bottom: 14px;
      gap: 3px;
    }
    .seg button {
      border: none;
      background: transparent;
      color: var(--muted);
      padding: 9px 6px;
      border-radius: 9px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .seg button.active {
      background: var(--surface);
      color: var(--text);
      box-shadow: var(--shadow);
    }
    label.field {
      display: block;
      font-size: 13px;
      font-weight: 600;
      margin: 10px 0 5px;
    }
    input[type="text"], input[type="password"], input[type="number"], select, textarea {
      width: 100%;
      border: 1px solid var(--border);
      border-radius: 12px;
      background: var(--surface-2);
      color: var(--text);
      padding: 11px 12px;
      font-size: 16px;
      font-family: inherit;
      outline: none;
    }
    textarea { min-height: 104px; resize: vertical; }
    input:focus, select:focus, textarea:focus { border-color: var(--accent); }
    .primary-btn {
      width: 100%;
      margin-top: 14px;
      border: none;
      border-radius: 13px;
      background: var(--accent);
      color: #fff;
      padding: 13px 16px;
      font-size: 16px;
      font-weight: 700;
      min-height: 48px;
      cursor: pointer;
    }
    .primary-btn:disabled { opacity: 0.6; cursor: not-allowed; }
    .check-row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 4px;
    }
    .check-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: var(--surface-2);
      border: 1px solid var(--border);
      padding: 8px 12px;
      border-radius: 10px;
      font-size: 14px;
      font-weight: 500;
    }
    .batch-row {
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 10px;
      background: var(--surface-2);
      margin-top: 10px;
    }
    .batch-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
      margin-bottom: 8px;
    }
    .agent-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 10px 0;
      border-top: 1px solid var(--border);
    }
    .agent-item:first-child { border-top: none; padding-top: 4px; }
    .empty {
      text-align: center;
      color: var(--muted);
      padding: 36px 16px;
      font-size: 14px;
    }
    .bottom-nav {
      position: fixed;
      left: 0;
      right: 0;
      bottom: 0;
      height: calc(var(--nav-h) + env(safe-area-inset-bottom));
      padding-bottom: env(safe-area-inset-bottom);
      background: var(--surface);
      border-top: 1px solid var(--border);
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      z-index: 30;
    }
    .nav-btn {
      border: none;
      background: transparent;
      color: var(--muted);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 3px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .nav-btn.active { color: var(--accent); }
    .nav-icon { font-size: 18px; line-height: 1; }
    .login-mask {
      position: fixed;
      inset: 0;
      z-index: 100;
      background: var(--bg);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .login-card {
      width: 100%;
      max-width: 390px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 20px;
      padding: 24px 20px;
      box-shadow: var(--shadow);
    }
    .toast {
      position: fixed;
      top: calc(env(safe-area-inset-top) + 14px);
      left: 50%;
      transform: translateX(-50%);
      z-index: 120;
      background: #0f172a;
      color: #fff;
      padding: 9px 16px;
      border-radius: 999px;
      font-size: 13px;
      font-weight: 600;
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.25);
      display: none;
    }
    .hidden { display: none !important; }
    .err-text { color: var(--err); font-size: 13px; margin-top: 8px; }
    .hint { color: var(--muted); font-size: 12px; margin-top: 6px; }
  </style>
</head>
<body>
  <div id="toast" class="toast"></div>

  <div id="login-view" class="login-mask hidden">
    <div class="login-card">
      <h2 style="margin:0 0 6px;font-size:21px;">AgentMesh 手机控制台</h2>
      <p class="hint" style="margin:0 0 14px;">输入电脑 A 生成的 <strong>Mobile Token</strong>，实时汇总双机所有 Agent 消息与分工。</p>
      <label class="field" for="token-input">访问令牌 (Mobile Token)</label>
      <input id="token-input" type="password" autocomplete="current-password" placeholder="粘贴令牌..." />
      <div id="login-err" class="err-text hidden"></div>
      <button id="login-btn" class="primary-btn" type="button">进入控制台</button>
      <p class="hint" style="margin-top:14px;">小提示：在 iPhone Safari 点底部「分享 → 添加到主屏幕」，可获得全屏 App 体验。</p>
    </div>
  </div>

  <div id="app-shell" class="hidden">
    <header class="app-header">
      <div class="header-top">
        <div class="brand">
          <span id="live-dot" class="brand-dot"></span>
          <span>AgentMesh</span>
          <span id="live-label" class="live-label">连接中</span>
        </div>
        <div class="header-actions">
          <button id="refresh-btn" class="icon-btn" type="button">刷新</button>
          <button id="logout-btn" class="icon-btn hidden" type="button">退出</button>
        </div>
      </div>
      <div id="node-pills" class="node-pills"></div>
    </header>

    <main>
      <section id="tab-feed">
        <div class="filters">
          <button class="chip active" data-filter="all" type="button">全部</button>
          <button class="chip" data-filter="active" type="button">进行中</button>
          <button class="chip" data-filter="batch" type="button">协作批次</button>
          <button class="chip" data-filter="single" type="button">单任务</button>
        </div>
        <div id="feed-list"></div>
      </section>

      <section id="tab-dispatch" class="hidden">
        <div class="card">
          <div class="seg">
            <button data-mode="plan" class="active" type="button">自动分工</button>
            <button data-mode="single" type="button">点名呼叫</button>
            <button data-mode="batch" type="button">双机自定义</button>
          </div>

          <div id="form-plan">
            <label class="field" for="plan-goal">任务目标（自动拆给在线电脑并行执行）</label>
            <textarea id="plan-goal" placeholder="例如：审查当前项目的登录鉴权逻辑，一边找边界漏洞一边补单测方案"></textarea>
            <label class="field">参与电脑</label>
            <div id="plan-nodes" class="check-row"></div>
            <button id="submit-plan" class="primary-btn" type="button">发起自动分工</button>
          </div>

          <div id="form-single" class="hidden">
            <label class="field" for="single-node">目标电脑</label>
            <select id="single-node"></select>
            <label class="field" for="single-agent">目标 Agent</label>
            <select id="single-agent"></select>
            <label class="field" for="single-prompt">提示词</label>
            <textarea id="single-prompt" placeholder="输入你要发给该 Agent 的任务..."></textarea>
            <label class="field" for="single-timeout">超时时间（秒）</label>
            <input id="single-timeout" type="number" min="10" max="900" value="180" />
            <button id="submit-single" class="primary-btn" type="button">立即发送</button>
          </div>

          <div id="form-batch" class="hidden">
            <label class="field" for="batch-goal">总目标（可选）</label>
            <input id="batch-goal" type="text" placeholder="例如：前后端联调检查" />
            <div id="batch-rows"></div>
            <button id="add-batch-row" class="btn-sm" style="margin-top:10px;" type="button">+ 添加一条子任务</button>
            <button id="submit-batch" class="primary-btn" type="button">派发自定义协作</button>
          </div>
          <p class="hint">发送后会自动切回「动态汇总」页面实时观看两台电脑执行与回复。</p>
        </div>
      </section>

      <section id="tab-nodes" class="hidden">
        <div id="nodes-list"></div>
      </section>
    </main>

    <nav class="bottom-nav">
      <button class="nav-btn active" data-tab="feed" type="button">
        <span class="nav-icon">◉</span>
        <span>动态汇总</span>
      </button>
      <button class="nav-btn" data-tab="dispatch" type="button">
        <span class="nav-icon">✦</span>
        <span>发请求</span>
      </button>
      <button class="nav-btn" data-tab="nodes" type="button">
        <span class="nav-icon">⬡</span>
        <span>电脑节点</span>
      </button>
    </nav>
  </div>

  <script>
    (function () {
      var state = {
        requireAuth: false,
        sessionToken: localStorage.getItem("agent_mesh_session") || "",
        filter: "all",
        mode: "plan",
        health: null,
        nodes: [],
        activity: { batches: [], standaloneTasks: [], recentEvents: [] },
        batchRows: [],
        sseController: null,
        sseTimer: null,
      };

      function $(id) { return document.getElementById(id); }

      function esc(val) {
        return String(val == null ? "" : val)
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;")
          .replace(/'/g, "&#39;");
      }

      function toast(msg) {
        var el = $("toast");
        el.textContent = msg;
        el.style.display = "block";
        clearTimeout(toast._t);
        toast._t = setTimeout(function () { el.style.display = "none"; }, 2200);
      }

      function copyText(text) {
        if (navigator.clipboard && window.isSecureContext) {
          navigator.clipboard.writeText(text).then(function () { toast("已复制"); }).catch(function () { fallbackCopy(text); });
          return;
        }
        fallbackCopy(text);
      }

      function fallbackCopy(text) {
        var ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        try {
          document.execCommand("copy");
          toast("已复制");
        } catch (e) {
          toast("复制失败，请长按选择");
        }
        document.body.removeChild(ta);
      }

      function statusBadge(st) {
        var map = {
          running: ["执行中", "badge-info"],
          queued: ["排队中", "badge-muted"],
          awaiting_approval: ["等待审批", "badge-warn"],
          completed: ["已完成", "badge-ok"],
          all_succeeded: ["全部完成", "badge-ok"],
          partial_succeeded: ["部分完成", "badge-warn"],
          failed: ["失败", "badge-err"],
          cancelled: ["已取消", "badge-muted"],
          timeout: ["超时", "badge-err"],
          rejected: ["已拒绝", "badge-err"],
        };
        var item = map[st] || [st || "未知", "badge-muted"];
        return '<span class="badge ' + item[1] + '">' + esc(item[0]) + "</span>";
      }

      function fmtTime(iso) {
        if (!iso) return "";
        try {
          var d = new Date(iso);
          return d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
        } catch (e) {
          return iso;
        }
      }

      function initiatorLabel(init) {
        if (init === "iphone") return "iPhone";
        return init || "未知";
      }

      function planModeLabel(m) {
        var map = { lead: "主Agent编排", llm: "LLM规划", deterministic: "自动分工", single: "单任务" };
        return map[m] || m || "";
      }

      async function api(method, path, body) {
        var headers = { "content-type": "application/json" };
        if (state.sessionToken) headers.authorization = "Bearer " + state.sessionToken;
        var res = await fetch(path, {
          method: method,
          headers: headers,
          credentials: "same-origin",
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        if (res.status === 401) {
          showLogin();
          throw new Error("未登录或会话已过期");
        }
        var text = await res.text();
        var json = {};
        try { json = text ? JSON.parse(text) : {}; } catch (e) { json = { error: text }; }
        if (!res.ok) throw new Error(json.error || ("HTTP " + res.status));
        return json;
      }

      function setLive(ok, label) {
        var dot = $("live-dot");
        dot.classList.toggle("live", !!ok);
        $("live-label").textContent = label;
      }

      function showLogin() {
        stopSse();
        $("app-shell").classList.add("hidden");
        $("login-view").classList.remove("hidden");
      }

      function showApp() {
        $("login-view").classList.add("hidden");
        $("app-shell").classList.remove("hidden");
        $("logout-btn").classList.toggle("hidden", !state.requireAuth);
      }

      function stopSse() {
        clearTimeout(state.sseTimer);
        state.sseTimer = null;
        if (state.sseController) {
          try { state.sseController.abort(); } catch (e) {}
          state.sseController = null;
        }
      }

      function scheduleSseReconnect() {
        if (state.sseTimer) return;
        setLive(false, "重连中");
        state.sseTimer = setTimeout(function () {
          state.sseTimer = null;
          startSse();
        }, 2500);
      }

      async function startSse() {
        stopSse();
        var url = "/api/mobile/events";
        if (state.requireAuth) {
          try {
            var ticketRes = await api("POST", "/api/mobile/sse-ticket");
            url += "?ticket=" + encodeURIComponent(ticketRes.ticket);
          } catch (e) {
            return;
          }
        }
        var ctrl = new AbortController();
        state.sseController = ctrl;
        try {
          var headers = {};
          if (state.sessionToken) headers.authorization = "Bearer " + state.sessionToken;
          var res = await fetch(url, { signal: ctrl.signal, credentials: "same-origin", headers: headers });
          if (res.status === 401) { showLogin(); return; }
          if (!res.ok || !res.body) throw new Error("SSE unavailable");
          setLive(true, "实时同步");
          var reader = res.body.getReader();
          var decoder = new TextDecoder("utf-8");
          var buf = "";
          while (true) {
            var chunk = await reader.read();
            if (chunk.done) break;
            buf += decoder.decode(chunk.value, { stream: true });
            var parts = buf.split("\\n\\n");
            buf = parts.pop() || "";
            for (var i = 0; i < parts.length; i++) {
              handleSseBlock(parts[i]);
            }
          }
          if (!ctrl.signal.aborted) scheduleSseReconnect();
        } catch (e) {
          if (!ctrl.signal.aborted) scheduleSseReconnect();
        }
      }

      function handleSseBlock(block) {
        if (!block || block.charAt(0) === ":") return;
        var eventName = "message";
        var dataLines = [];
        var lines = block.split("\\n");
        for (var i = 0; i < lines.length; i++) {
          var line = lines[i];
          if (line.indexOf("event:") === 0) eventName = line.slice(6).trim();
          else if (line.indexOf("data:") === 0) dataLines.push(line.slice(5).trim());
        }
        if (dataLines.length === 0) return;
        var payload;
        try { payload = JSON.parse(dataLines.join("\\n")); } catch (e) { return; }
        if (eventName === "snapshot") {
          state.health = payload.health;
          state.nodes = payload.nodes || [];
          state.activity = payload.activity || { batches: [], standaloneTasks: [], recentEvents: [] };
          renderAll();
        } else if (eventName === "roster") {
          state.health = payload.health;
          state.nodes = payload.nodes || [];
          renderHeader();
          renderNodes();
          syncDispatchSelectors();
        } else if (eventName === "activity") {
          if (payload.activity) {
            state.activity = payload.activity;
            renderFeed();
          } else {
            refreshSnapshot();
          }
        }
      }

      async function refreshSnapshot() {
        try {
          var data = await api("GET", "/api/mobile/activity");
          state.health = data.health;
          state.nodes = data.nodes || [];
          state.activity = data.activity || { batches: [], standaloneTasks: [], recentEvents: [] };
          renderAll();
        } catch (e) {
          toast(e.message || "刷新失败");
        }
      }

      function renderHeader() {
        var html = "";
        for (var i = 0; i < state.nodes.length; i++) {
          var n = state.nodes[i];
          html += '<span class="pill"><span class="dot"></span>' + esc(n.nodeId) + " · " + n.agents.length + " Agents</span>";
        }
        if (!html) html = '<span class="pill"><span class="dot off"></span>暂无在线节点</span>';
        $("node-pills").innerHTML = html;
      }

      function renderSubtask(t) {
        var isActive = t.state === "queued" || t.state === "running" || t.state === "awaiting_approval";
        var deps = t.dependsOn && t.dependsOn.length ? '<span class="badge badge-muted">依赖 ' + esc(t.dependsOn.join(",")) + "</span>" : "";
        var summary = t.result ? (t.result.summary || t.result.error || "") : (t.logs && t.logs.length ? t.logs[t.logs.length - 1] : "等待输出...");
        var output = t.result ? (t.result.output || t.result.error || "") : "";
        var logs = (t.logs || []).join("\\n");
        var diffHtml = "";
        if (t.result && t.result.artifacts && t.result.artifacts.length) {
          for (var j = 0; j < t.result.artifacts.length; j++) {
            var a = t.result.artifacts[j];
            diffHtml += '<details><summary>产物: ' + esc(a.name) + '</summary><pre class="block">' + esc(a.content) + "</pre></details>";
          }
        }
        var actions = '<div class="btn-row">';
        if (output) actions += '<button class="btn-sm" data-copy="' + esc(encodeURIComponent(output)) + '" type="button">复制回复</button>';
        if (isActive) actions += '<button class="btn-sm btn-danger" data-cancel="' + esc(t.taskId) + '" type="button">取消</button>';
        actions += "</div>";
        var dur = t.result && t.result.metrics ? (t.result.metrics.durationMs + "ms") : "";
        return (
          '<div class="subtask">' +
            '<div class="subtask-head">' +
              '<span class="subtask-who">' + esc(t.nodeId) + " / " + esc(t.agentId) + "</span>" +
              '<span style="display:flex;gap:4px;align-items:center;">' + deps + statusBadge(t.state) + "</span>" +
            "</div>" +
            '<div class="subtask-summary">' + esc(summary) + (dur ? " (" + esc(dur) + ")" : "") + "</div>" +
            (t.prompt ? '<details><summary>查看完整提示词</summary><pre class="block">' + esc(t.prompt) + "</pre></details>" : "") +
            (output ? '<details><summary>查看完整回复</summary><pre class="block">' + esc(output) + "</pre></details>" : "") +
            (logs ? '<details><summary>查看实时日志 (' + t.logs.length + ')</summary><pre class="block">' + esc(logs) + "</pre></details>" : "") +
            diffHtml +
            actions +
          "</div>"
        );
      }

      function renderFeed() {
        var items = [];
        var batches = state.activity.batches || [];
        var singles = state.activity.standaloneTasks || [];
        for (var i = 0; i < batches.length; i++) items.push({ kind: "batch", ts: batches[i].updatedAt, data: batches[i] });
        for (var j = 0; j < singles.length; j++) items.push({ kind: "single", ts: singles[j].updatedAt, data: singles[j] });
        items.sort(function (a, b) { return String(b.ts).localeCompare(String(a.ts)); });

        items = items.filter(function (item) {
          if (state.filter === "batch") return item.kind === "batch";
          if (state.filter === "single") return item.kind === "single";
          if (state.filter === "active") {
            if (item.kind === "batch") return item.data.status === "running";
            return item.data.state === "queued" || item.data.state === "running" || item.data.state === "awaiting_approval";
          }
          return true;
        });

        if (items.length === 0) {
          $("feed-list").innerHTML = '<div class="empty">暂无匹配记录。去「发请求」发起第一条跨机协作吧。</div>';
          return;
        }

        var html = "";
        for (var k = 0; k < items.length; k++) {
          var item = items[k];
          if (item.kind === "batch") {
            var b = item.data;
            var subHtml = "";
            for (var s = 0; s < (b.tasks || []).length; s++) subHtml += renderSubtask(b.tasks[s]);
            var conflictHtml = "";
            if (b.report && b.report.conflicts && b.report.conflicts.length) {
              conflictHtml = '<div class="conflict-box">冲突提示：' + esc(b.report.conflicts.map(function (c) { return c.description; }).join("；")) + "</div>";
            }
            var degradedHtml = "";
            if (b.report && b.report.degradedNotes && b.report.degradedNotes.length) {
              degradedHtml = '<div class="hint" style="color:var(--err);margin-top:8px;">降级/异常：' + esc(b.report.degradedNotes.join("；")) + "</div>";
            }
            html +=
              '<div class="card">' +
                '<div class="card-head">' +
                  '<div class="meta-row">' +
                    '<span class="badge badge-info">来自 ' + esc(initiatorLabel(b.initiator)) + "</span>" +
                    (b.planMode ? '<span class="badge badge-muted">' + esc(planModeLabel(b.planMode)) + "</span>" : "") +
                    "<span>" + esc(fmtTime(b.updatedAt)) + "</span>" +
                  "</div>" +
                  statusBadge(b.status) +
                "</div>" +
                '<div class="card-title">' + esc(b.goal || ("协作批次 " + b.batchId)) + "</div>" +
                '<div class="subtask-list">' + subHtml + "</div>" +
                conflictHtml +
                degradedHtml +
                (b.report && b.report.summary ? '<details><summary>汇总报告</summary><pre class="block">' + esc(b.report.summary) + "</pre></details>" : "") +
              "</div>";
          } else {
            var t = item.data;
            html +=
              '<div class="card">' +
                '<div class="card-head">' +
                  '<div class="meta-row">' +
                    '<span class="badge badge-info">来自 ' + esc(initiatorLabel(t.initiator)) + "</span>" +
                    '<span class="badge badge-muted">单任务</span>' +
                    "<span>" + esc(fmtTime(t.updatedAt)) + "</span>" +
                  "</div>" +
                  statusBadge(t.state) +
                "</div>" +
                '<div class="card-title">' + esc((t.prompt || "").slice(0, 120) || t.taskId) + "</div>" +
                renderSubtask(t) +
              "</div>";
          }
        }
        $("feed-list").innerHTML = html;
      }

      function renderNodes() {
        if (!state.nodes.length) {
          $("nodes-list").innerHTML = '<div class="empty">当前没有在线电脑节点</div>';
          return;
        }
        var html = "";
        for (var i = 0; i < state.nodes.length; i++) {
          var n = state.nodes[i];
          var agentsHtml = "";
          for (var j = 0; j < n.agents.length; j++) {
            var a = n.agents[j];
            agentsHtml +=
              '<div class="agent-item">' +
                "<div>" +
                  '<div style="font-weight:700;font-size:14px;">' + esc(a.id) + ' <span class="badge badge-muted">' + esc(a.permissionMode) + "</span></div>" +
                  '<div class="hint" style="margin-top:2px;">' + esc(a.adapter) + " · 并发 " + a.activeTasks + "/" + a.maxConcurrency + (a.tags && a.tags.length ? " · " + esc(a.tags.join("/")) : "") + "</div>" +
                "</div>" +
                '<button class="btn-sm" data-quick-call="' + esc(n.nodeId) + "::" + esc(a.id) + '" type="button">呼叫</button>' +
              "</div>";
          }
          html +=
            '<div class="card">' +
              '<div class="card-head">' +
                '<div><div style="font-weight:700;font-size:16px;">' + esc(n.nodeId) + '</div><div class="hint" style="margin-top:2px;">' + esc(n.displayName) + " · " + esc(n.platform.os + "/" + n.platform.arch) + "</div></div>" +
                '<span class="badge badge-ok">在线</span>' +
              "</div>" +
              agentsHtml +
            "</div>";
        }
        $("nodes-list").innerHTML = html;
      }

      function ensureDefaultBatchRows() {
        if (state.batchRows.length > 0 || state.nodes.length === 0) return;
        for (var i = 0; i < Math.min(2, state.nodes.length); i++) {
          var n = state.nodes[i];
          state.batchRows.push({
            nodeId: n.nodeId,
            agentId: (n.agents[0] && n.agents[0].id) || "",
            prompt: "",
            waitPrev: false,
          });
        }
      }

      function syncDispatchSelectors() {
        var planNodesEl = $("plan-nodes");
        var prevChecked = {};
        var oldChecks = planNodesEl.querySelectorAll("input[type=checkbox]");
        for (var c = 0; c < oldChecks.length; c++) prevChecked[oldChecks[c].value] = oldChecks[c].checked;
        var hasPrev = oldChecks.length > 0;
        var pnHtml = "";
        for (var i = 0; i < state.nodes.length; i++) {
          var nid = state.nodes[i].nodeId;
          var checked = hasPrev ? (prevChecked[nid] !== false) : true;
          pnHtml += '<label class="check-pill"><input type="checkbox" value="' + esc(nid) + '"' + (checked ? " checked" : "") + " />" + esc(nid) + "</label>";
        }
        planNodesEl.innerHTML = pnHtml || '<span class="hint">暂无在线节点</span>';

        var sNode = $("single-node");
        var prevNode = sNode.value;
        var optHtml = "";
        for (var j = 0; j < state.nodes.length; j++) {
          optHtml += '<option value="' + esc(state.nodes[j].nodeId) + '">' + esc(state.nodes[j].nodeId) + "</option>";
        }
        sNode.innerHTML = optHtml;
        if (prevNode && state.nodes.some(function (n) { return n.nodeId === prevNode; })) sNode.value = prevNode;
        syncSingleAgents();

        ensureDefaultBatchRows();
        renderBatchRows();
      }

      function syncSingleAgents() {
        var nid = $("single-node").value;
        var sAgent = $("single-agent");
        var prevAgent = sAgent.value;
        var node = state.nodes.find(function (n) { return n.nodeId === nid; });
        var html = "";
        if (node) {
          for (var i = 0; i < node.agents.length; i++) {
            var a = node.agents[i];
            html += '<option value="' + esc(a.id) + '">' + esc(a.id + " (" + a.permissionMode + ")") + "</option>";
          }
        }
        sAgent.innerHTML = html;
        if (prevAgent && node && node.agents.some(function (a) { return a.id === prevAgent; })) sAgent.value = prevAgent;
      }

      function renderBatchRows() {
        var container = $("batch-rows");
        var html = "";
        for (var i = 0; i < state.batchRows.length; i++) {
          var row = state.batchRows[i];
          var nodeOpts = state.nodes.map(function (n) {
            return '<option value="' + esc(n.nodeId) + '"' + (n.nodeId === row.nodeId ? " selected" : "") + ">" + esc(n.nodeId) + "</option>";
          }).join("");
          var activeNode = state.nodes.find(function (n) { return n.nodeId === row.nodeId; }) || state.nodes[0];
          var agentOpts = activeNode ? activeNode.agents.map(function (a) {
            return '<option value="' + esc(a.id) + '"' + (a.id === row.agentId ? " selected" : "") + ">" + esc(a.id) + "</option>";
          }).join("") : "";
          html +=
            '<div class="batch-row" data-row-idx="' + i + '">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">' +
                '<strong style="font-size:13px;">子任务 ' + (i + 1) + "</strong>" +
                (state.batchRows.length > 1 ? '<button class="btn-sm" data-del-row="' + i + '" type="button">删除</button>' : "") +
              "</div>" +
              '<div class="batch-grid">' +
                '<select data-row-node="' + i + '">' + nodeOpts + "</select>" +
                '<select data-row-agent="' + i + '">' + agentOpts + "</select>" +
              "</div>" +
              '<textarea data-row-prompt="' + i + '" style="min-height:70px;" placeholder="该子任务的提示词...">' + esc(row.prompt) + "</textarea>" +
              (i > 0 ? '<label class="hint" style="display:flex;align-items:center;gap:6px;margin-top:6px;"><input type="checkbox" data-row-wait="' + i + '"' + (row.waitPrev ? " checked" : "") + " /> 等待上一条子任务完成后再执行（自动注入上游结果）</label>" : "") +
            "</div>";
        }
        container.innerHTML = html;
      }

      function renderAll() {
        renderHeader();
        renderFeed();
        renderNodes();
        syncDispatchSelectors();
      }

      function switchTab(tab) {
        var btns = document.querySelectorAll(".nav-btn");
        for (var i = 0; i < btns.length; i++) btns[i].classList.toggle("active", btns[i].dataset.tab === tab);
        $("tab-feed").classList.toggle("hidden", tab !== "feed");
        $("tab-dispatch").classList.toggle("hidden", tab !== "dispatch");
        $("tab-nodes").classList.toggle("hidden", tab !== "nodes");
      }

      function switchMode(mode) {
        state.mode = mode;
        var btns = document.querySelectorAll(".seg button");
        for (var i = 0; i < btns.length; i++) btns[i].classList.toggle("active", btns[i].dataset.mode === mode);
        $("form-plan").classList.toggle("hidden", mode !== "plan");
        $("form-single").classList.toggle("hidden", mode !== "single");
        $("form-batch").classList.toggle("hidden", mode !== "batch");
      }

      // Wire static listeners
      $("login-btn").addEventListener("click", async function () {
        var token = $("token-input").value.trim();
        var errEl = $("login-err");
        errEl.classList.add("hidden");
        if (!token) { errEl.textContent = "请输入访问令牌"; errEl.classList.remove("hidden"); return; }
        try {
          var res = await fetch("/api/mobile/login", {
            method: "POST",
            headers: { "content-type": "application/json" },
            credentials: "same-origin",
            body: JSON.stringify({ token: token }),
          });
          var data = await res.json();
          if (!res.ok) throw new Error(data.error || "登录失败");
          state.sessionToken = data.sessionToken || "";
          localStorage.setItem("agent_mesh_session", state.sessionToken);
          $("token-input").value = "";
          showApp();
          await refreshSnapshot();
          startSse();
        } catch (e) {
          errEl.textContent = e.message || "登录失败";
          errEl.classList.remove("hidden");
        }
      });

      $("logout-btn").addEventListener("click", async function () {
        try { await api("POST", "/api/mobile/logout"); } catch (e) {}
        state.sessionToken = "";
        localStorage.removeItem("agent_mesh_session");
        showLogin();
      });

      $("refresh-btn").addEventListener("click", function () { refreshSnapshot(); toast("已刷新"); });
      $("single-node").addEventListener("change", syncSingleAgents);

      document.querySelector(".bottom-nav").addEventListener("click", function (e) {
        var btn = e.target.closest(".nav-btn");
        if (btn) switchTab(btn.dataset.tab);
      });
      document.querySelector(".filters").addEventListener("click", function (e) {
        var btn = e.target.closest(".chip");
        if (!btn) return;
        state.filter = btn.dataset.filter;
        var chips = document.querySelectorAll(".chip");
        for (var i = 0; i < chips.length; i++) chips[i].classList.toggle("active", chips[i] === btn);
        renderFeed();
      });
      document.querySelector(".seg").addEventListener("click", function (e) {
        var btn = e.target.closest("button[data-mode]");
        if (btn) switchMode(btn.dataset.mode);
      });

      document.body.addEventListener("click", async function (e) {
        var copyBtn = e.target.closest("button[data-copy]");
        if (copyBtn) {
          copyText(decodeURIComponent(copyBtn.dataset.copy));
          return;
        }
        var cancelBtn = e.target.closest("button[data-cancel]");
        if (cancelBtn) {
          try {
            await api("POST", "/api/mobile/tasks/" + encodeURIComponent(cancelBtn.dataset.cancel) + "/cancel", { reason: "Cancelled from iPhone" });
            toast("已发送取消指令");
          } catch (err) { toast(err.message); }
          return;
        }
        var quickBtn = e.target.closest("button[data-quick-call]");
        if (quickBtn) {
          var parts = quickBtn.dataset.quickCall.split("::");
          switchTab("dispatch");
          switchMode("single");
          $("single-node").value = parts[0];
          syncSingleAgents();
          $("single-agent").value = parts[1];
          $("single-prompt").focus();
          return;
        }
        var delBtn = e.target.closest("button[data-del-row]");
        if (delBtn) {
          state.batchRows.splice(Number(delBtn.dataset.delRow), 1);
          renderBatchRows();
        }
      });

      $("batch-rows").addEventListener("input", function (e) {
        var t = e.target;
        if (t.dataset.rowPrompt !== undefined) state.batchRows[Number(t.dataset.rowPrompt)].prompt = t.value;
      });
      $("batch-rows").addEventListener("change", function (e) {
        var t = e.target;
        if (t.dataset.rowNode !== undefined) {
          var idx = Number(t.dataset.rowNode);
          state.batchRows[idx].nodeId = t.value;
          var n = state.nodes.find(function (x) { return x.nodeId === t.value; });
          state.batchRows[idx].agentId = n && n.agents[0] ? n.agents[0].id : "";
          renderBatchRows();
        } else if (t.dataset.rowAgent !== undefined) {
          state.batchRows[Number(t.dataset.rowAgent)].agentId = t.value;
        } else if (t.dataset.rowWait !== undefined) {
          state.batchRows[Number(t.dataset.rowWait)].waitPrev = t.checked;
        }
      });

      $("add-batch-row").addEventListener("click", function () {
        var n = state.nodes[state.batchRows.length % Math.max(1, state.nodes.length)];
        state.batchRows.push({
          nodeId: n ? n.nodeId : "",
          agentId: n && n.agents[0] ? n.agents[0].id : "",
          prompt: "",
          waitPrev: false,
        });
        renderBatchRows();
      });

      $("submit-plan").addEventListener("click", async function () {
        var goal = $("plan-goal").value.trim();
        if (!goal) { toast("请输入任务目标"); return; }
        var checks = $("plan-nodes").querySelectorAll("input[type=checkbox]:checked");
        var preferredNodes = [];
        for (var i = 0; i < checks.length; i++) preferredNodes.push(checks[i].value);
        try {
          $("submit-plan").disabled = true;
          await api("POST", "/api/mobile/dispatch/plan", {
            goal: goal,
            preferredNodes: preferredNodes.length ? preferredNodes : undefined,
            async: true,
          });
          $("plan-goal").value = "";
          toast("已发起自动分工");
          switchTab("feed");
        } catch (e) { toast(e.message); }
        finally { $("submit-plan").disabled = false; }
      });

      $("submit-single").addEventListener("click", async function () {
        var nodeId = $("single-node").value;
        var agentId = $("single-agent").value;
        var prompt = $("single-prompt").value.trim();
        var timeoutSec = Number($("single-timeout").value) || 180;
        if (!nodeId || !agentId || !prompt) { toast("请填写完整信息"); return; }
        try {
          $("submit-single").disabled = true;
          await api("POST", "/api/mobile/dispatch/task", { nodeId: nodeId, agentId: agentId, prompt: prompt, timeoutSec: timeoutSec, async: true });
          $("single-prompt").value = "";
          toast("已发送给 " + nodeId + "/" + agentId);
          switchTab("feed");
        } catch (e) { toast(e.message); }
        finally { $("submit-single").disabled = false; }
      });

      $("submit-batch").addEventListener("click", async function () {
        var tasks = [];
        for (var i = 0; i < state.batchRows.length; i++) {
          var r = state.batchRows[i];
          if (!r.nodeId || !r.agentId || !r.prompt.trim()) continue;
          var item = { id: "s" + (i + 1), nodeId: r.nodeId, agentId: r.agentId, prompt: r.prompt.trim() };
          if (i > 0 && r.waitPrev && tasks.length > 0) item.dependsOn = [tasks[tasks.length - 1].id];
          tasks.push(item);
        }
        if (!tasks.length) { toast("请至少填写一条子任务"); return; }
        try {
          $("submit-batch").disabled = true;
          await api("POST", "/api/mobile/dispatch/batch", {
            goal: $("batch-goal").value.trim() || undefined,
            tasks: tasks,
            async: true,
          });
          $("batch-goal").value = "";
          for (var j = 0; j < state.batchRows.length; j++) state.batchRows[j].prompt = "";
          renderBatchRows();
          toast("已派发自定义协作");
          switchTab("feed");
        } catch (e) { toast(e.message); }
        finally { $("submit-batch").disabled = false; }
      });

      async function boot() {
        try {
          var authRes = await fetch("/api/mobile/auth-status", {
            credentials: "same-origin",
            headers: state.sessionToken ? { authorization: "Bearer " + state.sessionToken } : {},
          });
          var auth = await authRes.json();
          state.requireAuth = !!auth.requireAuth;
          if (state.requireAuth && !auth.authenticated) {
            showLogin();
            return;
          }
          showApp();
          await refreshSnapshot();
          startSse();
        } catch (e) {
          showLogin();
        }
      }

      boot();
    })();
  </script>
</body>
</html>`;
}
