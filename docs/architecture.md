# AgentMesh 实现方案与架构设计

> 版本：v0.1（设计稿）  
> 目标场景：两位开发者各自在家（无公网 IP / 家宽 NAT），均使用黑苹果（macOS x86_64），需要将两台电脑上的多种异构 Agent 联网协同，实现自动分工执行与结果汇总回传主 Agent。

---

## 1. 背景与硬约束分析

这套工具面对的不是标准云端服务器集群，而是两台真实的个人主力黑苹果电脑，因此设计必须首先满足以下硬约束：

1. **无公网 IP / 家宽 CGNAT / 对称型 NAT**：
   - 两端均无法配置路由器端口映射（Port Forwarding）或直接暴露入站 HTTP/WebSocket 端口。
   - 家庭宽带普遍存在 CGNAT 与对称型 NAT（Symmetric NAT），纯 UDP P2P 打洞成功率低且在跨运营商场景下容易断连。
2. **黑苹果（macOS x86_64，含 Intel / AMD 平台）兼容性限制**：
   - AMD 平台黑苹果不支持 Apple Hypervisor / `Virtualization.framework`，因此**架构严禁强依赖 Docker Desktop、OrbStack 或任何本地虚拟机**。
   - 部分黑苹果为了驱动或调试会关闭 SIP 或使用自定义 AMFI 配置，App Store 版 VPN 客户端依赖的 `NetworkExtension`（系统网络扩展）容易出现签名失效、弹窗异常或启动失败，因此**网络穿透不应强依赖系统级 VPN 扩展**。
   - 运行时应尽量采用原生、轻量、易通过 Homebrew 安装的方案（Node.js / TypeScript），避免复杂的 CGO 交叉编译或内核级驱动依赖。
3. **异构 Agent 并存**：
   - 两台电脑上各自安装的 Agent 工具栈可能不同，例如 Claude Code、Codex CLI、Gemini CLI、Cursor、Antigravity、OpenCode、Aider、本地 Ollama / LM Studio 或自定义脚本。
   - 需要一套统一的适配器接口，屏蔽命令行参数、标准输出流、HTTP API 与工作目录的差异。
4. **个人主力机安全边界**：
   - 跨电脑远程执行 Agent 涉及执行终端命令、读取甚至修改本地文件，必须在协议和本地配置层面内置端到端加密、最小权限原则与人工审批机制，绝不能把对方节点变成“裸奔的远程 Shell”。

---

## 2. 网络穿透方案对比与双通道设计

| 方案 | 穿透原理 | 对称 NAT / CGNAT 成功率 | 黑苹果友好度 | 额外成本 / 依赖 | 适用定位 |
| --- | --- | --- | --- | --- | --- |
| **A. 出站 WSS 443 零知识中继（推荐 MVP）** | 两端 Daemon 主动向公网 443 发起出站 HTTPS/WebSocket 长连接，由中继按房间与节点 ID 转发密文 | **100%** | **极佳**（纯应用层长连接，零系统扩展、零 Docker） | Cloudflare Workers + Durable Objects 免费额度，或任意低配轻量云自托管 Node Relay | **默认主通道**，开箱即用、稳定可控 |
| **B. Tailscale / ZeroTier Mesh VPN** | 基于 WireGuard/VL1 组虚拟局域网，优先 UDP 直连，失败回退 DERP/Moon 中继 | 高（失败时自动走 DERP） | **良好**（**黑苹果建议优先使用 Homebrew CLI / daemon 模式**，避开 App Store `NetworkExtension` 签名坑） | 需双方注册登录同一 Tailnet / Network | **可选直连通道**，适合大文件同步或高隐私内网直连 |
| **C. FRP / Cloudflare Tunnel** | 内网穿透将单机服务暴露为公网端点 | 高 | 一般（仍需在每台机器维护隧道进程与入站鉴权配置） | 需额外公网服务器或域名绑定 | 不推荐作为双端对等协作首选 |

### 设计结论：Transport 抽象 + 双通道支持

将底层网络连接抽象为统一的 `Transport` 接口：

- **默认模式（WSS E2EE Relay）**：两台黑苹果的 Node Daemon 启动后主动出站连接 `wss://your-relay.example/ws`，完全不依赖路由器设置或系统网络扩展；即使网络切换或休眠唤醒，也可通过心跳与指数退避自动重连。
- **直连模式（Tailscale / ZeroTier 可选）**：如果后续双方已经通过 Homebrew 装好了 `tailscale`（`tailscaled` CLI 模式）或 `zerotier-one`，只需将配置中的 `HUB_URL` 改为其中一台电脑的虚拟内网 IP（例如 `ws://100.x.y.z:8787/ws`），即可在本地直连运行中继，无需公网中转。

---

## 3. 五层系统架构

为了保持结构清晰、易于分阶段落地，系统划分为五层：

1. **接入层（Access Layer）**：
   - **MCP Server（stdio）**：标准 MCP 协议服务端，挂载到任意支持 MCP 的主 Agent（Claude Code、Cursor、Antigravity、Codex、Gemini CLI 等）。
   - **CLI 工具**：负责房间初始化、配对码生成、节点启动、在线状态查看、快速测试派发。
   - **本地 Web Dashboard（M4）**：可视化查看在线节点、任务 DAG、实时日志流、结果汇总与待审批请求。
2. **编排与聚合层（Orchestration & Aggregation Layer）**：
   - **Capability Registry（能力注册表）**：维护双方在线节点与每个 Agent 的标签（如 `coding`、`review`、`research`、`local-llm`）、权限模式、当前并发与健康状态。
   - **Task Orchestrator（双模式分工引擎）**：支持主 Agent 直接拆任务派发，也支持内置 Planner 根据用户目标与能力表自动生成 DAG 任务图。
   - **Lifecycle Manager**：管理任务状态机（`pending -> queued -> awaiting_approval -> running -> completed | failed | cancelled | timeout`）、超时熔断、取消传播与有界重试。
   - **Result Aggregator（结果聚合器）**：等待并行子任务完成（或达到截止时间触发降级汇总），统一合并输出、提取关键发现、附带 Git Diff/补丁摘要，并标注节点间的结论冲突或缺失。
3. **安全与加密层（Security & Crypto Layer）**：
   - **身份认证与房间配对**：通过一次性配对码交换公钥指纹，使用 Room PSK + `Ed25519` 设备密钥对完成握手验证。
   - **端到端加密（E2EE）**：任务指令、流式日志、代码片段与返回结果全部在发送端通过 `X25519` 密钥协商 + `AES-256-GCM` 加密，**Relay Hub 仅能看到路由元数据（房间哈希、源/目标节点 ID、消息长度）**。
   - **本机执行策略与 HITL 审批**：工作目录白名单、Agent 白名单、三级权限（`readonly` / `ask` / `auto`）与敏感凭据正则脱敏。
4. **传输层（Transport Layer）**：
   - **Outbound WSS Client**：支持 Ping/Pong 心跳保活、黑苹果合盖/睡眠唤醒检测、断线重连（Jitter + Exponential Backoff）、离线状态同步与断线重放保护。
   - **Zero-Knowledge Relay Hub**：无状态/轻量房间态转发服务，同时提供 **Node.js 自托管实现**与 **Cloudflare Workers + Durable Objects 实现**。
5. **Agent 适配层（Agent Adapter Layer）**：
   - 统一抽象 `AgentAdapter` 接口：`healthCheck()`、`run(task, ctx)`、`cancel(taskId)`。
   - **`cli-subprocess` 适配器**：以安全参数数组（禁 shell 字符串拼接）启动 `claude`、`codex`、`gemini`、`opencode`、`aider` 等 CLI 工具，按行捕获 `stdout`/`stderr` 流并支持进程组优雅终止。
   - **`openai-http` 适配器**：对接 Ollama、LM Studio 或兼容 OpenAI Chat Completions 接口的本地/云端模型。
   - **`shell-script` 自定义适配器**：允许双方将自己的自动化脚本注册为一个能力节点，通过 stdin/stdout JSON 接入协作网络。

---

## 4. 核心协作闭环

### 4.1 端到端交互时序

```mermaid
sequenceDiagram
    actor User as 你 (主机 A)
    participant Lead as 主 Agent
    participant MCP as MCP Server (A)
    participant Orch as Daemon A (编排/聚合)
    participant Relay as WSS Relay Hub
    participant NodeB as Daemon B (朋友机)
    participant AgentA as 本机 Agent A
    participant AgentB as 朋友机 Agent B

    User->>Lead: 发送复杂任务提示词
    Lead->>MCP: mesh_list_agents()
    MCP->>Orch: 查询在线节点与能力表
    Orch-->>Lead: 返回双方可用 Agent 列表与权限

    alt 模式 A：主 Agent 自主规划
        Lead->>MCP: mesh_dispatch_batch(subtasks[])
    else 模式 B：自动 Planner 分工
        Lead->>MCP: mesh_plan_and_dispatch(goal)
        Orch->>Orch: Planner 结合能力表生成任务 DAG
    end

    par 并行派发与执行
        Orch->>AgentA: 执行本机子任务 (E2EE 内部直通)
        AgentA-->>Orch: 流式日志 + 结果/Diff
    and
        Orch->>Relay: envelope.forward (E2EE 密文)
        Relay->>NodeB: 转发密文
        NodeB->>NodeB: 解密 + 校验策略/目录白名单
        opt permissionMode = ask
            NodeB->>NodeB: 弹出 macOS 审批通知并等待确认
        end
        NodeB->>AgentB: 执行远端子任务
        AgentB-->>NodeB: 流式日志 + 结果/Diff
        NodeB->>Relay: task.stream / task.result (密文)
        Relay->>Orch: 转发密文
    end

    Orch->>Orch: Aggregator 汇总结果、检测冲突、脱敏处理
    Orch-->>MCP: 返回结构化汇总报告
    MCP-->>Lead: 注入 Tool Result
    Lead-->>User: 综合两边结论给出最终答复/执行下一步
```

### 4.2 双模式分工策略

- **模式 A（主 Agent 自主规划 — MCP 原生最自然）**：
  - 你的主 Agent（如 Claude Code 或 Antigravity）本身推理能力强且掌握当前完整上下文。
  - 它先调用 `mesh_list_agents` 获取双方在线节点的能力清单（标签、擅长领域、只读/可写权限），然后自己拆分最合理的子任务，通过 `mesh_dispatch_batch` 一次性并行派发到你的副 Agent 和朋友的 Agent。
- **模式 B（自动 Planner 分工 — 适合一句话触发）**：
  - 当你只给了一句高层提示词，或者通过 CLI 直接发起任务时，调用 `mesh_plan_and_dispatch(goal)`。
  - 内置轻量 Planner 读取实时 `CapabilityManifest`、当前空闲并发和任务约束，调用可配置的规划模型（如轻量 API 或本地 Ollama）产出 JSON 格式的任务 DAG（含依赖边、目标节点、目标 Agent、验收标准），由 Orchestrator 自动调度并在前置依赖完成后触发后续步骤。

### 4.3 结果聚合器（Aggregator）输出规范

Aggregator 不做简单的字符串拼接，而是向主 Agent 返回结构化 Markdown + JSON 双视图报告：

- **总体状态**：`all_succeeded` / `partial_succeeded` / `failed`（单侧离线或超时自动降级，不拖死整批任务）。
- **任务明细表**：每个子任务的 `taskId`、所属节点、执行 Agent、耗时、退出状态。
- **分节点摘要与全文引用**：保留各节点核心结论，避免上下文爆炸；必要时附带完整输出或裁剪阈值。
- **变更产物（Artifacts）**：如果执行的是代码任务，自动收集 `git diff --stat` 或统一 patch 摘要（仅在白名单仓库且脱敏后回传）。
- **冲突与分歧标注**：当两个 Agent 对同一问题给出互斥建议、不同根因或修改同一文件时，明确标记 `conflicts[]`，交由主 Agent 做最终裁决与合并。

---

## 5. 安全与防误操作设计

把两台个人黑苹果连在一起执行 Agent，安全边界必须在第一天就设计到位：

1. **房间配对与端到端加密（E2EE）**：
   - 使用高熵 Room ID + 配对码（首次配对生成），每个节点独立生成长期 `Ed25519` 签名私钥与每次会话协商 `X25519` 密钥。
   - 载荷使用 `AES-256-GCM` 加密，附带随机 nonce 与关联数据（AAD 绑定 `roomId`、`fromNodeId`、`toNodeId`、`msgId`），防止重放和篡改。
2. **本机配置拥有绝对控制权**：
   - 对方只能看到你在 `agent-mesh.config.yaml` 中显式导出的 Agent，不能任意调用本机未注册命令。
   - 每个 Agent 可独立配置允许访问的工作目录白名单（`allowedPaths`），执行器在启动前校验路径解析结果，拒绝 `../` 越界与软链逃逸。
3. **三级权限与人工审批（HITL）**：
   - `readonly`：仅允许只读分析、审查、调研或带只读 flag 的 Agent 调用（默认推荐）。
   - `ask`：每次收到远端任务时，在朋友的黑苹果上弹出 macOS 原生通知或终端/Web 确认提示，展示发送方、目标目录与提示词摘要，批准后才开始执行。
   - `auto`：仅在双方高度信任且已限定沙箱目录（例如专用协作仓库副本）时开启。
4. **敏感信息自动脱敏与超时熔断**：
   - 回传结果和日志前通过正则规则扫描常见密钥特征（API Key、Token、PEM 私钥、`.env` 值），自动替换为 `[REDACTED]`。
   - 每个任务强制带 `timeoutSec` 与最大输出字节上限（如 128KB 摘要 + 本地完整日志路径），防止失控子进程占满内存或阻塞主 Agent。

---

## 6. 技术栈选型与目录结构

### 技术栈：TypeScript 全栈 Monorepo（Node.js 22+ / pnpm）

选择纯 TypeScript / Node.js 的理由：

- **MCP 生态一等公民**：直接复用官方 `@modelcontextprotocol/sdk`，协议演进同步最快。
- **黑苹果零门槛**：只需 `brew install node pnpm` 即可在 Intel / AMD 黑苹果上原生运行，无 Docker、无虚拟机、无 CGO 交叉编译问题。
- **前后端与中继共享 Schema**：`packages/protocol` 中的 Zod Schema 与 TS 类型可同时被 Relay（Cloudflare Workers / Node）、Daemon、MCP Server、CLI 和后续 Dashboard 复用，避免双语言协议漂移。
- **部署弹性高**：同一套中继路由代码既能跑在 Cloudflare Workers Durable Objects 上零运维托管，也能打包为极简 Node 进程部署在任意低配服务器上。

### 目录结构规划

```text
agent-mesh/
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── docs/
│   ├── architecture.md
│   ├── protocol.md
│   └── roadmap.md
├── packages/
│   ├── protocol/          # 消息信封、E2EE 载荷、CapabilityManifest、Zod 校验
│   ├── relay/             # 零知识 WSS 中继（Node 入口 + CF Workers DO 入口）
│   ├── daemon/            # Node Daemon：WSS 客户端、Crypto、Policy/HITL、Adapter、Planner、Aggregator
│   ├── mcp-server/        # MCP stdio Server，连接本机 Daemon 并向主 Agent 暴露工具
│   └── cli/               # agent-mesh 命令行工具
└── apps/
    └── dashboard/         # 本地 Web UI（M4）
```

---

## 7. 端到端 MVP 落地示例

### 7.1 本机配置文件示例（`agent-mesh.config.yaml`）

```yaml
node:
  id: "mac-a"
  displayName: "My Hackintosh"

relay:
  url: "wss://agent-mesh-relay.example.workers.dev/ws"
  # 若使用 Tailscale 直连，改为：ws://100.x.y.z:8787/ws
  roomId: "demo-room-001"
  heartbeatIntervalSec: 25

security:
  e2ee: true
  defaultPermissionMode: "ask" # readonly | ask | auto
  redactSecrets: true
  maxOutputBytes: 131072

agents:
  - id: "claude-reviewer"
    adapter: "cli-subprocess"
    command: "claude"
    args: ["-p", "{{prompt}}"]
    cwd: "~/Projects/shared-repo"
    allowedPaths: ["~/Projects/shared-repo"]
    tags: ["coding", "review", "architecture"]
    permissionMode: "readonly"
    maxConcurrency: 1
    timeoutSec: 300

  - id: "local-qwen"
    adapter: "openai-http"
    baseUrl: "http://127.0.0.1:11434/v1"
    model: "qwen2.5-coder:14b"
    tags: ["fast", "summary", "local-llm"]
    permissionMode: "readonly"
    maxConcurrency: 2
    timeoutSec: 120
```

### 7.2 两台黑苹果极简启动与配对流程（目标 UX）

```bash
# 1. 两边安装并初始化（零 Docker）
brew install node pnpm
pnpm install && pnpm build
pnpm agent-mesh init

# 2. 你生成房间配对码（仅本地显示，通过微信/私信发给朋友）
pnpm agent-mesh pair create

# 3. 朋友输入配对码加入并交换公钥指纹
pnpm agent-mesh pair join <PAIRING_CODE>

# 4. 两边分别启动本机守护进程（出站 WSS 连接中继）
pnpm agent-mesh start

# 5. 在你的主 Agent 中挂载 MCP Server（例：Claude Code / Cursor / Antigravity）
# command: node, args: ["/path/to/agent-mesh/packages/mcp-server/dist/index.js"]
```

配置完成后，你在主 Agent 中直接提问：

> “让我的 `claude-reviewer` 审查后端 API 边界条件，让朋友的 `codex-tester` 补充单测方案，汇总两边的结论并检查有没有冲突。”

主 Agent 即会自动调用 MCP 工具发现节点、并行派发、等待双方执行并拿到结构化汇总。
