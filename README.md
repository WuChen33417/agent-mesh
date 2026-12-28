# AgentMesh

面向**无公网 IP / 家庭宽带（CGNAT）**与**双黑苹果（macOS x86_64）**环境的跨主机多 Agent 远程协作工具。

让你和朋友各自的电脑在无需公网 IP、无需端口映射、无需 Docker 的前提下，将两台机器上安装的异构 Agent（如 Claude Code、Codex CLI、Gemini CLI、Cursor、Antigravity、Ollama 等）组成一个协作网络：**任意主 Agent 发起提示词 -> 自动拆分分工并并行派发 -> 双方本机 Agent 独立执行 -> 结构化汇总回传给主 Agent 继续决策**。

## 核心特性

- **无公网 IP 稳定穿透**：默认采用**全出站 WSS（443 端口）零知识中继**，100% 穿透家庭宽带 CGNAT 与对称型 NAT；同时预留 Transport 抽象，可一键切换至 Tailscale / ZeroTier 直连。
- **黑苹果原生零依赖运行**：基于纯 Node.js 22+ / TypeScript 开发，**零 Docker、零虚拟化、零内核/系统网络扩展依赖**，Intel 与 AMD 黑苹果均可直接通过 Homebrew 原生运行。
- **MCP 原生接入主 Agent**：以标准 MCP Server 形式挂载到 Claude Code、Cursor、Antigravity、Codex、Gemini CLI 等任意主 Agent 中，无缝融入现有工作流。
- **双模式自动分工与汇总**：既支持主 Agent 自主读取能力清单并拆解任务（`mesh_dispatch_batch`），也支持内置轻量 Planner 一句话自动拆解为 DAG 并执行汇总（`mesh_plan_and_dispatch`）。
- **端到端加密与本机安全主权**：房间配对码 + `X25519 + AES-256-GCM` 端到端加密，中继节点不可见任何明文 Prompt 或代码；每台机器通过本地 `agent-mesh.config.yaml` 完全控制可用 Agent、目录白名单、`readonly / ask / auto` 分级审批与密钥脱敏。

## 总体架构

```mermaid
flowchart TB
    subgraph MachineA["你的黑苹果 (家宽 NAT/CGNAT)"]
        Lead["主 Agent (Claude Code / Cursor / Antigravity)"]
        MCP["MCP Server (stdio)"]
        DaemonA["Node Daemon A (编排器 + 聚合器 + E2EE)"]
        AgentsA["本机 Agents (Claude / Gemini / Codex / Ollama)"]
        Lead <-->|"MCP 工具调用"| MCP
        MCP <--> DaemonA
        DaemonA <--> AgentsA
    end

    subgraph Cloud["零知识中继 (无状态 / 不见明文)"]
        Relay["WSS Relay Hub (443 端口)\nCloudflare Workers DO 或轻量云 Node"]
    end

    subgraph MachineB["朋友的黑苹果 (家宽 NAT/CGNAT)"]
        DaemonB["Node Daemon B (策略沙箱 + E2EE + HITL 审批)"]
        AgentsB["本机 Agents (Codex / OpenCode / Ollama / 脚本)"]
        DaemonB <--> AgentsB
    end

    DaemonA -->|"出站 WSS (密文)"| Relay
    DaemonB -->|"出站 WSS (密文)"| Relay
    Relay <-->|"密文路由转发"| DaemonA
    Relay <-->|"密文路由转发"| DaemonB
```

## 规划中的 Monorepo 结构

```text
agent-mesh/
├── docs/
│   ├── architecture.md   # 完整实现方案与架构设计
│   ├── protocol.md       # 通信协议与 MCP 接口规范 v0.1
│   └── roadmap.md        # 里程碑与任务拆解（M0–M4）
├── packages/
│   ├── protocol/         # Zod Schema 与前后端/中继共享类型定义
│   ├── relay/            # 出站 WSS 零知识中继（Node 自托管 & Cloudflare Workers DO）
│   ├── daemon/           # 本机守护进程（网络客户端、E2EE、安全策略、Agent 适配器、聚合器）
│   ├── mcp-server/       # 标准 MCP Server，供主 Agent 调用协作能力
│   └── cli/              # 命令行工具（init / pair / start / status / dispatch）
└── apps/
    └── dashboard/        # 可选本地 Web 协作看板（实时任务 DAG、日志流与审批队列）
```

## 文档导航

- [完整实现方案与架构设计 (`docs/architecture.md`)](docs/architecture.md)
- [通信协议与 MCP 工具规范 v0.1 (`docs/protocol.md`)](docs/protocol.md)
- [阶段路线图与里程碑 (`docs/roadmap.md`)](docs/roadmap.md)

## 进展跟进

项目开发进展通过 GitHub [Milestones](https://github.com/WuChen33417/agent-mesh/milestones) 和 [Issues](https://github.com/WuChen33417/agent-mesh/issues) 跟进，当前处于 **M0（方案设计与仓库初始化）** 阶段，完成后将进入 **M1（MVP Relay 与 CLI Runner 最小闭环）**。
