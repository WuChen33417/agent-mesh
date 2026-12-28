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

## 5 分钟快速上手

```bash
# 1. 两台黑苹果均需安装 Node.js 22+ 与 pnpm，克隆并构建
git clone https://github.com/WuChen33417/agent-mesh.git
cd agent-mesh
pnpm install && pnpm build

# 2. 电脑 A（运行樱花 FRP 映射 127.0.0.1:8787）生成宿主机配置并启动
pnpm agent-mesh init --role host --name mac-a
pnpm agent-mesh start

# 3. 电脑 B（免装穿透）使用电脑 A 生成的 roomId / secret 和樱花公网地址初始化并启动
pnpm agent-mesh init --role peer --name mac-b \
  --hub-url ws://<樱花节点域名>:<远程端口>/ws \
  --room <ROOM_ID> --secret <ROOM_SECRET>
pnpm agent-mesh start

# 4. 一键打印 Codex / Antigravity / DeepSeek Harness 的 MCP 接入配置
pnpm agent-mesh mcp-config
```

详细步骤见 [樱花 FRP 双黑苹果部署与三大 Agent 接入指南 (`docs/sakura-frp-setup.md`)](docs/sakura-frp-setup.md)。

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
