# 樱花 FRP 双黑苹果部署与三大 Agent 接入指南

本指南带你和朋友在**两台无公网 IP 的 `x86_64` 黑苹果（兼容 NullMoth 1401 N 卡适配环境）**上，用最省事的**单端樱花 FRP（仅电脑 A 开隧道，电脑 B 免装穿透）**跑通 AgentMesh，并接入 **Codex**、**Antigravity** 与 **DeepSeek Harness (`dsh`)**。

---

## 0. 准备工作（两台电脑都做）

两台黑苹果均安装 **Node.js 22+** 与 **pnpm**（纯原生运行，无需 Docker、无需 `NetworkExtension`）：

```bash
brew install node@22 pnpm
git clone https://github.com/WuChen33417/agent-mesh.git
cd agent-mesh
pnpm install && pnpm build
```

> 确认 `node -v` 为 `v22.x` 以上，`pnpm build` 成功无报错。

---

## 1. 电脑 A（宿主机）：配置樱花 FRP TCP 隧道

只需要**你或朋友中任意一人**（下面称为 **电脑 A**）配置樱花 FRP：

1. 登录樱花 FRP 控制台，创建一个 **TCP 隧道**：
   - **本地 IP**：`127.0.0.1`
   - **本地端口**：`8787`
   - **远程端口**：随意选择可用端口（假设分配为 `12345`，节点域名假设为 `cn-example.natfrp.cloud`）
2. 在电脑 A 下载或启动 `darwin-amd64` 版樱花 `frpc` 客户端（或官方桌面客户端），启动刚才创建的隧道。
   - **不要映射 18787 控制端口**！`18787` 是给本机 MCP Server 用的本地 IPC，只需映射 `8787` 即可。

---

## 2. 电脑 A：生成宿主机配置并启动

```bash
pnpm agent-mesh init --role host --name mac-a
```

执行后会在当前目录生成 `agent-mesh.local.yaml`（已被 `.gitignore` 忽略，**不会**误提交密钥），终端会打印：
- `roomId`（例如 `room-xxxxxxxx`）
- `roomSecret`（高熵随机密钥，**通过微信/私信发给朋友，勿发到公开群**）

启动电脑 A 守护进程（会自动拉起内嵌 `MeshHub` 监听 `127.0.0.1:8787`，并连接自己）：

```bash
pnpm agent-mesh start
```

验证本机状态（新开终端）：

```bash
pnpm agent-mesh status
```

> **提示**：可以在朋友连接前，用浏览器打开 `http://<樱花节点域名>:<远程端口>/health`，看到 `{"ok":true,...}` 说明樱花 FRP 隧道已打通！

---

## 3. 电脑 B（朋友机）：免装穿透直接连入

朋友**不需要安装樱花 FRP**，直接执行（把占位符替换成真实值）：

```bash
pnpm agent-mesh init --role peer --name mac-b \
  --hub-url ws://<樱花节点域名>:<远程端口>/ws \
  --room <电脑A给的ROOM_ID> \
  --secret <电脑A给的ROOM_SECRET>

pnpm agent-mesh start
```

两边终端都会看到 `Roster updated` 和对端 `manifest.sync`，表示两台黑苹果已建立 **X25519 + AES-256-GCM 端到端加密通道**并互见对方 Agent！

---

## 4. 按需编辑本机可用 Agent 与目录白名单

打开各自的 `agent-mesh.local.yaml`，按自己电脑上实际安装的 CLI 和协作仓库路径调整：

```yaml
agents:
  - id: codex
    adapter: codex
    command: codex
    cwd: /Users/你的用户名/Projects/shared-repo
    allowedPaths:
      - /Users/你的用户名/Projects/shared-repo
    permissionMode: readonly   # 默认只读，信任后可改为 ask 或 auto

  - id: antigravity
    adapter: antigravity
    command: agy
    cwd: /Users/你的用户名/Projects/shared-repo
    allowedPaths:
      - /Users/你的用户名/Projects/shared-repo
    permissionMode: readonly

  - id: deepseek-harness
    adapter: deepseek-harness
    command: dsh
    cwd: /Users/你的用户名/Projects/shared-repo
    allowedPaths:
      - /Users/你的用户名/Projects/shared-repo
    permissionMode: readonly
```

> 也可以添加 `adapter: openai-http` 对接本地 Ollama / LM Studio，充分利用 1401 适配后的 N 卡推理能力。

---

## 5. 一键接入三大主 Agent（MCP Server）

运行以下命令，自动生成带有当前机器绝对路径的接入片段：

```bash
pnpm agent-mesh mcp-config
```

输出会包含以下三份配置：
1. **Codex**：`codex mcp add agent-mesh --env AGENT_MESH_CONTROL_URL=http://127.0.0.1:18787 -- node /path/to/agent-mesh/packages/mcp-server/dist/index.js`
2. **Antigravity**：标准 `mcpServers.agent-mesh` JSON 片段
3. **DeepSeek Harness (`dsh`)**：`@deepseek-ai/dsh-mcp-client` stdio 注册配置

挂载完成后，任意一端的主 Agent 都能直接调用：
- `mesh_list_agents` — 查看自己和朋友机器上在线的 Agent
- `mesh_plan_and_dispatch` — 一句话自动跨机分工并汇总
- `mesh_dispatch_batch` — 显式并行派发多子任务（支持 `dependsOn` DAG）
- `mesh_send_task` / `mesh_get_task_status` / `mesh_cancel_task`

快速 CLI 联调（不经主 Agent 也可测）：

```bash
pnpm agent-mesh dispatch --goal "检查当前 API 参数校验并补充边界测试建议"
```

---

## 6. 免费 TCP 隧道安全说明

免费樱花 FRP 隧道传输的是原始 TCP，且公网端口可能被扫描器碰到。AgentMesh 内置四层防护确保安全：

1. **HMAC-SHA256 挑战-应答**：连接建立后先发随机 `challenge`，未持 `roomSecret` 的任何连接会在握手阶段以 `4001` 强制断开，不会收到任何节点信息。
2. **端到端加密（E2EE）**：提示词、代码片段、日志与结果全部在发送端用 `X25519 + HKDF-SHA256 + AES-256-GCM` 加密，**樱花节点和 `MeshHub` 只看到不可读密文**。
3. **本机权限与目录白名单**：对方不能越权把 `readonly` 提升为 `auto`，且工作目录经过 `realpathSync` 校验，防止 `../` 越界与软链逃逸；`ask` 模式下会弹出 macOS 原生确认弹窗。
4. **敏感信息正则脱敏**：回传内容中的常见 API Key、Token、PEM 私钥会自动替换为 `[REDACTED]`。

---

## 7. 以后想切换 P2P（EasyTier / IPv6）怎么办？

只需在电脑 B 的 `agent-mesh.local.yaml` 修改两行：

```yaml
hub:
  enabled: false
  url: "ws://10.144.144.1:8787/ws" # 例如 EasyTier 虚拟内网 IP 或 IPv6 地址
  fallbackUrls:
    - "ws://<樱花节点域名>:<远程端口>/ws" # P2P 不通时自动回退樱花 FRP
```

无需改任何业务代码或 MCP 配置！

---

## 8. iPhone 手机端实时汇总控制台（复用 8787 隧道）

电脑 A 宿主机已内置针对 iPhone 优化的 Web 控制台（PWA）：

- 新执行 `pnpm agent-mesh init --role host` 会默认启用并生成 `Mobile Token`；
- 已有旧配置时运行 `pnpm agent-mesh mobile-enable` 并重启 `pnpm agent-mesh start` 即可开启（不影响原有 `room.secret`）；
- iPhone Safari 打开 `http://<樱花节点域名>:<远程端口>/`，输入 `Mobile Token` 登录，点「分享 → 添加到主屏幕」；
- 可实时汇总查看双机所有 Agent 的消息、分工与日志（跨机经 E2EE `activity.event` 同步），并直接从手机向 `mac-a`、`mac-b` 或自动分工派发任务。
