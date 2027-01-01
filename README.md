# AgentMesh

面向**无公网 IP / 家庭宽带（CGNAT）**与**双黑苹果（macOS x86_64 / 1401 N 卡适配）**环境的跨主机多 Agent 远程协作工具。

默认采用 **樱花 FRP 单端穿透（电脑 A 内嵌 Hub + 樱花 TCP 隧道，朋友机免装穿透直连）**，同时保持**传输无关**设计——只需改一行 `hub.url`，即可无缝切换到 **EasyTier P2P / IPv6 直连 / Tailscale / Cloudflare Tunnel**。

原生双向支持 **Codex（`codex exec`）**、**Antigravity（`agy -p`）** 与 **DeepSeek Harness（`dsh --profile headless`）**：任意一端的任意一个 Agent 都能发起提示词，自动分工派发至双方本机 Agent 并行执行，再将结果聚合（含冲突检测与脱敏）回传给主 Agent 继续处理。

## 核心特性

- **樱花 FRP 开箱即用（兼容 P2P / IPv6）**：电脑 A 启动时直接内嵌 WebSocket Hub 监听 `127.0.0.1:8787`，配合一条樱花 FRP TCP 隧道即可让电脑 B 免装任何穿透软件接入；配置支持 `fallbackUrls`，后续可平滑切换 EasyTier P2P 或公网 IPv6。
- **内置 HMAC 鉴权 + 端到端加密（E2EE）**：针对免费 TCP 隧道明文转发与公网端口扫描风险，内置 `HMAC-SHA256` 挑战-应答房间鉴权与 `X25519 + HKDF-SHA256 + AES-256-GCM` 数据面端到端加密，隧道节点不可见任何明文 Prompt 或代码。
- **黑苹果原生零依赖运行**：纯 Node.js 22+ / TypeScript 开发，**零 Docker、零虚拟化、零系统网络扩展（`NetworkExtension`）**，完美兼容 Intel/AMD `x86_64` 与 NullMoth 1401 N 卡黑苹果环境。
- **Codex / Antigravity / DeepSeek Harness 双向原生集成**：内置三大 Agent 的无头调用适配器（`shell: false` 参数数组安全调用），并通过标准 MCP Server（stdio）让三大 Agent 都能作为主 Agent 发起跨机分工。
- **双模式自动分工与结构化汇总**：既支持主 Agent 自主调用 `mesh_dispatch_batch`（支持 `dependsOn` DAG 波次调度），也支持 `mesh_plan_and_dispatch` 一句话自动拆解跨机并行任务，并附带结果汇总、文件冲突检测与密钥自动脱敏。

## 总体架构（樱花 FRP 单端穿透拓扑）

```mermaid
flowchart TB
    subgraph MachineA["你的黑苹果 mac-a (x86_64 / 1401)"]
        LeadA["主 Agent (Codex / Antigravity / DSH)"]
        MCPA["MCP Server (stdio)"]
        DaemonA["Node Daemon A (内嵌 Hub + 编排/聚合 + E2EE)"]
        FrpcA["樱花 FRP frpc (127.0.0.1:8787 -> TCP 映射)"]
        AgentsA["本机 Workers (codex exec / agy -p / dsh headless)"]
        LeadA <-->|"MCP 工具"| MCPA
        MCPA <-->|"127.0.0.1 IPC"| DaemonA
        DaemonA <--> AgentsA
        DaemonA <-->|"127.0.0.1:8787/ws"| FrpcA
    end

    subgraph Tunnel["传输通道 (可随时替换为 EasyTier P2P / IPv6)"]
        Sakura["樱花 FRP TCP 节点\n(仅转发 HMAC 鉴权 + E2EE 密文)"]
    end

    subgraph MachineB["朋友的黑苹果 mac-b (免装穿透)"]
        DaemonB["Node Daemon B (E2EE + 路径沙箱 + HITL 审批)"]
        AgentsB["本机 Workers (codex exec / agy -p / dsh headless)"]
        DaemonB <--> AgentsB
    end

    FrpcA <-->|"TCP 隧道 (密文)"| Sakura
    Sakura <-->|"出站 WS (密文)"| DaemonB
```

## 详细部署与联调指南（电脑 A / 电脑 B / 单机自测）

### 一、电脑 A（宿主机：开樱花 FRP）配置指南

不用装 Docker，全程终端约 5 分钟搞定，两边都能互相调度对方的 Codex / Antigravity / DeepSeek Harness。

1. **确认环境**（没有的话先装 Node.js 22+ 和 pnpm）：
   ```bash
   brew install node@22 pnpm
   ```
2. **拉取项目并编译**：
   ```bash
   git clone https://github.com/WuChen33417/agent-mesh.git
   cd agent-mesh
   pnpm install && pnpm build
   ```
3. **生成宿主机配置**：
   ```bash
   pnpm agent-mesh init --role host --name mac-a
   ```
   运行后会生成 `agent-mesh.local.yaml`（已加入 `.gitignore`，不会上传），终端会打印 **`Room ID`** 和 **`Room Secret`**（请留存并通过私信发给电脑 B）。
4. **在樱花 FRP 开一条 TCP 隧道并启动 `frpc`**：
   - 隧道类型：`TCP`
   - 本地 IP：`127.0.0.1`
   - 本地端口：`8787`（**注意：只映射 `8787`，不要映射 `18787`**）
   - 记下分配给你的 **「节点域名」** 和 **「远程端口」**（例如 `cn-xxx.natfrp.cloud:12345`）
5. **启动 AgentMesh**（自动拉起内嵌 Hub 监听 `127.0.0.1:8787`，保持窗口别关）：
   ```bash
   pnpm agent-mesh start
   ```
6. **验证外网穿透是否打通**（建议用**手机 4G/5G 异地外网**或浏览器打开）：
   ```text
   http://<你的樱花节点域名>:<远程端口>/health
   ```
   看到 `{"ok":true,...}` 就说明外网已经通了。
7. **把以下 3 样私信发给电脑 B**：
   - 樱花节点域名和远程端口（例如 `cn-xxx.natfrp.cloud:12345`）
   - 第 3 步打印的 `Room ID`
   - 第 3 步打印的 `Room Secret`
8. **挂到本机主 Agent**（新开终端运行）：
   ```bash
   cd agent-mesh
   pnpm agent-mesh mcp-config
   ```
   按输出复制粘贴即可：
   - **Codex**：直接复制运行打印出的 `codex mcp add ...` 命令
   - **Antigravity**：复制 `mcpServers` JSON 贴进 MCP 配置
   - **DeepSeek Harness**：复制 `plugins` YAML 贴进 DSH 配置

> **安全说明**：免费樱花 TCP 隧道不会裸奔——内置 `HMAC-SHA256` 挑战鉴权（公网扫端口直接 `4001` 拒连）+ `X25519 / AES-256-GCM` 端到端加密（穿透节点看不到明文提示词和代码）。宿主机默认 `readonly` 只读模式；如需每次远程调用先弹 macOS 确认框，可将 `agent-mesh.local.yaml` 中对应 Agent 的 `permissionMode` 改为 `ask`，也可修改 `cwd` / `allowedPaths` 限制可访问目录。

---

### 二、电脑 B（朋友机：免装穿透）配置指南

不用装樱花 FRP，也不用装 Docker，全程终端约 3 分钟搞定。

1. **确认环境**（没有的话先装 Node.js 22+ 和 pnpm）：
   ```bash
   brew install node@22 pnpm
   ```
2. **拉取项目并编译**：
   ```bash
   git clone https://github.com/WuChen33417/agent-mesh.git
   cd agent-mesh
   pnpm install && pnpm build
   ```
3. **生成连接配置**（将占位符替换为电脑 A 私信发来的 3 个值）：
   ```bash
   pnpm agent-mesh init --role peer --name mac-b \
     --hub-url ws://<樱花节点域名>:<远程端口>/ws \
     --room <ROOM_ID> \
     --secret <ROOM_SECRET>
   ```
4. **启动守护进程连入**（保持窗口别关）：
   ```bash
   pnpm agent-mesh start
   ```
   看到终端打印出 `Synced manifest from mac-a` 即表示已通过端到端加密成功连上。
5. **验证在线状态**（新开终端窗口）：
   ```bash
   cd agent-mesh
   pnpm agent-mesh status
   ```
6. **挂到本机主 Agent**（新开终端运行）：
   ```bash
   pnpm agent-mesh mcp-config
   ```
   按终端打印的本机绝对路径配置挂载到 Codex / Antigravity / DeepSeek Harness 即可。

> **安全说明**：通信全程走 `X25519 + AES-256-GCM` 端到端加密，樱花节点看不到任何提示词和代码。电脑 B 默认是 `ask` 权限：收到远程任务时屏幕会先弹出 macOS 系统确认框，点 **「允许执行」** 才会运行；如需限制目录，修改 `agent-mesh.local.yaml` 中的 `cwd` / `allowedPaths` 即可。默认配置了 `codex` / `antigravity` / `deepseek-harness`，按需删改未安装的 CLI。

---

### 三、单机绕樱花公网回环自测（电脑 B 暂不可用时联调）

如果只有电脑 A 可用，可在同一台黑苹果上再开一个测试节点 `mac-b-test` 并故意连向**樱花公网地址**（绕出公网再穿回自己），配合手机 4G/5G 打开 `/health`，3 分钟即可验完整条链路。

保持运行 `mac-a` 的终端和樱花 `frpc` 都开着，另开两个终端：

#### 终端 2：启动走樱花公网地址的模拟节点（`mac-b-test`）

```bash
cd agent-mesh
pnpm agent-mesh init --role peer --name mac-b-test \
  --hub-url ws://<樱花节点域名>:<远程端口>/ws \
  --room <ROOM_ID> \
  --secret <ROOM_SECRET> \
  --out /tmp/agent-mesh-peer-test.yaml

# 改一下模拟节点的本地控制端口，避免与 mac-a 的 18787 冲突
sed -i '' 's/port: 18787/port: 18788/' /tmp/agent-mesh-peer-test.yaml

# 启动模拟节点
pnpm agent-mesh start --config /tmp/agent-mesh-peer-test.yaml
```

> **验证点 1**：终端 1 和终端 2 都打印出 `Synced manifest from mac-b-test` / `mac-a`，即说明樱花公网穿透 + HMAC 鉴权 + E2EE 端到端加密全通。

#### 终端 3：发起真实任务联调

```bash
cd agent-mesh

# 1. 查看两边节点和 Agent 列表
pnpm agent-mesh status

# 2. 分别实测三大 Agent（按本机已安装的测即可）
# antigravity 默认 readonly，直接运行
pnpm agent-mesh dispatch --node mac-b-test --agent antigravity --prompt "用一句话回复：antigravity 联调成功"

# codex 与 deepseek-harness 在 peer 里默认 ask 模式，屏幕会弹 macOS 确认框，点「允许执行」
pnpm agent-mesh dispatch --node mac-b-test --agent codex --prompt "用一句话回复：codex 联调成功"
pnpm agent-mesh dispatch --node mac-b-test --agent deepseek-harness --prompt "用一句话回复：dsh 联调成功"

# 3. 测跨节点自动分工 + 结果汇总（自动拆给 mac-a 与 mac-b-test 并行执行）
pnpm agent-mesh dispatch --goal "总结当前目录 README.md 的核心作用，并给出 1 条改进建议"
```

#### 测完清理测试文件

在终端 2 按 `Ctrl+C` 停掉模拟节点，然后运行：

```bash
rm -f /tmp/agent-mesh-peer-test.yaml
```

> **排障提示**：
> - 若未出现 `Synced manifest`：检查樱花地址是否漏掉 `/ws` 或 `frpc` 是否正确映射了 `127.0.0.1:8787`。
> - 若连上了但某个 Agent（`codex` / `agy` / `dsh`）报错退出：通常是本地 CLI 命令名、登录态或版本参数差异，查看终端 3 返回的 `error` 字段即可定位。

---

### 四、iPhone 手机实时汇总与远程调度（PWA，无需额外开隧道）

电脑 A 现有的樱花 FRP **`8787` 隧道**直接自带手机端 Web 控制台（支持 Safari「添加到主屏幕」作为全屏 App 使用），无需装 App，也无需再多开端口。

1. **电脑 A（宿主机）拉取最新代码并开启手机控制台**：
   ```bash
   cd agent-mesh
   git pull origin main
   pnpm install && pnpm build
   # 已有旧配置时执行一次即可开启（新 init --role host 默认已开启）
   pnpm agent-mesh mobile-enable
   # 重启守护进程
   pnpm agent-mesh start
   ```
   > 也可随时运行 `pnpm agent-mesh mobile-url` 查看访问地址与 `Mobile Token`。
2. **iPhone 打开并固定到桌面**：
   - Safari 打开 `http://<电脑A的樱花节点域名>:<远程端口>/`
   - 输入终端打印的 **`Mobile Token`** 登录（独立的访问令牌，内置防爆破限流与 `HttpOnly` 会话 Cookie，与 `room.secret` 分离）
   - 点 Safari 底部 **「分享 → 添加到主屏幕」**
3. **手机端能力**：
   - **动态汇总**：实时（SSE 推送）查看 `mac-a` 与 `mac-b` 两台电脑上所有 Agent 的提示词、分工子任务、流式日志、回复正文、Diff 产物与冲突提示（双机活动经 `X25519 + AES-256-GCM` E2EE 自动同步）。
   - **发请求**：支持 **自动分工**、**点名呼叫**（指定 `mac-a`/`mac-b` 任意 Agent）、**双机自定义**（支持勾选依赖顺序），提交后立即切回汇总页实时看进度，也可一键取消或复制回复。
   - **电脑节点**：查看在线电脑与各 Agent 并发/权限，点「呼叫」一键直达。

更多细节见 [樱花 FRP 双黑苹果部署与三大 Agent 接入指南 (`docs/sakura-frp-setup.md`)](docs/sakura-frp-setup.md)。


## Monorepo 目录结构

```text
agent-mesh/
├── docs/
│   ├── architecture.md       # 完整实现方案与架构设计
│   ├── protocol.md           # 通信协议与 MCP 接口规范 v0.1
│   ├── roadmap.md            # 里程碑与任务拆解（M0–M4）
│   └── sakura-frp-setup.md   # 樱花 FRP + 双黑苹果 + 三大 Agent 实操指南
├── examples/
│   ├── host-mac-a.yaml       # 宿主机（内嵌 Hub + 樱花穿透）示例配置
│   └── peer-mac-b.yaml       # 朋友机（免装穿透直连）示例配置
└── packages/
    ├── protocol/             # Zod Schema v0.1 + HMAC 鉴权 + X25519/AES-256-GCM E2EE
    ├── relay/                # 零知识 WebSocket Hub（独立运行或内嵌于 Daemon A）
    ├── daemon/               # 守护进程、安全策略、三大 Agent 适配器、DAG 编排、Planner、Aggregator、IPC
    ├── mcp-server/           # 标准 MCP Server（stdio，暴露 6 个协作工具）
    └── cli/                  # agent-mesh 命令行工具（init/start/hub/status/dispatch/mcp-config）
```

## 文档导航

- [樱花 FRP 部署与接入指南 (`docs/sakura-frp-setup.md`)](docs/sakura-frp-setup.md)
- [完整实现方案与架构设计 (`docs/architecture.md`)](docs/architecture.md)
- [通信协议与 MCP 工具规范 v0.1 (`docs/protocol.md`)](docs/protocol.md)
- [阶段路线图与里程碑 (`docs/roadmap.md`)](docs/roadmap.md)

## 进展跟进

开发进展通过 GitHub [Milestones](https://github.com/WuChen33417/agent-mesh/milestones) 和 [Issues](https://github.com/WuChen33417/agent-mesh/issues) 跟进。
