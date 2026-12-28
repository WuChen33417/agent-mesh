# AgentMesh 阶段路线图（Roadmap）

项目采用渐进式交付策略，确保每个阶段都能在两台无公网 IP 的黑苹果（`x86_64` / 1401 N 卡适配）上真实跑通。进度同步追踪于 GitHub [Milestones](https://github.com/WuChen33417/agent-mesh/milestones) 与 [Issues](https://github.com/WuChen33417/agent-mesh/issues)。

## 总览表

| 阶段 | 目标定位 | 核心交付物 | 状态 |
| --- | --- | --- | --- |
| **M0** | 方案设计与仓库初始化 | 完整架构方案、樱花 FRP 指南、协议 v0.1、GitHub 仓库与跟踪 Issue | ✅ 已完成（PR #1） |
| **M1** | MVP 穿透闭环（含内嵌 Hub） | Monorepo 脚手架、`MeshHub`（适配樱花 FRP 单端穿透）、`MeshDaemon`、Codex/Antigravity/DSH 原生适配器、CLI | 🚧 实现中（PR #2） |
| **M2** | MCP 原生协作与自动分工 | MCP Server（6 个工具）、DAG 波次调度、Planner、Aggregator（冲突检测）、`openai-http` 适配器 | 🚧 实现中（PR #2） |
| **M3** | 安全加固与本机防护 | HMAC 挑战鉴权、`X25519+AES-256-GCM` E2EE、路径白名单、macOS `osascript` HITL 审批、密钥脱敏（已提前纳入 PR #2 核心基线；后续补充长期 `Ed25519` 设备钉扎与 `pair` 命令） | 🚧 核心已就绪（PR #2） |
| **M4** | 协作体验与长期运行 | 本地 Web 看板、`launchd` 守护进程、EasyTier P2P 一键切换、Patch/Diff 同步与 DSH Cordis 原生插件 | ⏳ 规划中 |

---

## M0：方案设计与仓库初始化

- [x] 分析无公网 IP（CGNAT/对称 NAT）与双黑苹果（`x86_64` / 1401 N 卡适配）硬约束
- [x] 选定「樱花 FRP 单端内嵌 Hub（传输无关，兼容 EasyTier P2P / IPv6）」与三大 Agent 双向适配方案
- [x] 编写 `README.md`、`docs/architecture.md`、`docs/protocol.md`、`docs/roadmap.md`、`docs/sakura-frp-setup.md`
- [x] 初始化 GitHub 仓库 `WuChen33417/agent-mesh` 与 Antigravity Project 关联
- [x] 创建 M1–M4 Milestones 与跟踪 Issues

---

## M1：MVP Hub & CLI Runner（适配樱花 FRP）

- [x] 初始化 pnpm Monorepo 与 `packages/protocol` Zod Schema v0.1
- [x] 实现 `packages/relay` `MeshHub`（支持独立运行或内嵌于电脑 A，配合樱花 FRP TCP 隧道）
- [x] 实现 `packages/daemon` 守护进程（出站 WS、`fallbackUrls` 主备切换、心跳保活、指数退避重连、能力上报）
- [x] 实现 `codex`（`codex exec`）、`antigravity`（`agy -p`）、`deepseek-harness`（`dsh --profile headless`）及通用 `cli-subprocess` 适配器
- [x] 实现 `packages/cli` 命令（`init`、`start`、`hub`、`status`、`dispatch`、`mcp-config`）

---

## M2：MCP Server & Auto Orchestrator

- [x] 实现 `packages/mcp-server`（暴露 `mesh_list_agents`、`mesh_plan_and_dispatch`、`mesh_dispatch_batch`、`mesh_send_task`、`mesh_get_task_status`、`mesh_cancel_task`）
- [x] 实现 DAG `dependsOn` 波次并行调度器与上游结果上下文注入
- [x] 实现自动 Planner（支持 LLM 规划 API + 零 Key 双机确定性分工）
- [x] 实现 Aggregator（结构化汇报、超时/失败降级、Diff 文件冲突检测）
- [x] 实现 `openai-http` 适配器（支持 Ollama / LM Studio / 兼容 API）

---

## M3：E2EE & Security Policy

- [x] 实现 `HMAC-SHA256` 挑战-应答房间鉴权与 `fromNodeId` 防伪造校验
- [x] 实现默认开启的 `X25519 + HKDF-SHA256 + AES-256-GCM` 端到端加密（防免费隧道窥探）
- [x] 实现 `allowedPaths` 路径白名单（`realpathSync` 防穿越与软链逃逸）
- [x] 实现 `readonly / ask / auto` 分级权限与 macOS `osascript` 原生弹窗审批
- [x] 实现常见 API Key / Token / PEM 私钥输出正则脱敏
- [ ] 后续增强：长期 `Ed25519` 设备指纹钉扎（TOFU）与一次性配对码 `pair create / join`

---

## M4：Dashboard & macOS Ops

- [ ] 实现 `apps/dashboard` 本地 Web 协作看板（在线节点、任务 DAG、实时日志流、审批队列）
- [ ] 提供黑苹果/macOS `launchd` LaunchAgent 安装脚本与睡眠唤醒恢复支持
- [ ] 补充 EasyTier P2P（`easytier-macos-x86_64`）/ IPv6 直连切换模板与示例
- [ ] 探索 DeepSeek Harness 原生 Cordis 插件集成
