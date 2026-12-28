# AgentMesh 阶段路线图（Roadmap）

项目采用渐进式交付策略，确保每个阶段都能在两台无公网 IP 的黑苹果上真实跑通并产生价值。进度同步追踪于 GitHub [Milestones](https://github.com/WuChen33417/agent-mesh/milestones) 与 [Issues](https://github.com/WuChen33417/agent-mesh/issues)。

## 总览表

| 阶段 | 目标定位 | 核心交付物 | 状态 |
| --- | --- | --- | --- |
| **M0** | 方案设计与仓库初始化 | 完整架构方案、协议 v0.1、路线图、GitHub 仓库与跟踪 Issue | ✅ 已完成（待合并 PR #1） |
| **M1** | MVP 最小闭环 | Monorepo 脚手架、出站 WSS Relay、Node Daemon、CLI Agent 适配器 | ⏳ 规划中 |
| **M2** | MCP 原生协作与自动分工 | MCP Server、双模式 Planner、Aggregator 汇总与冲突提示、HTTP/Ollama 适配器 | ⏳ 规划中 |
| **M3** | 安全加固与黑苹果本机防护 | X25519+AES-256-GCM E2EE、房间配对、路径白名单、`ask` HITL 通知审批、密钥脱敏 | ⏳ 规划中 |
| **M4** | 协作体验与长期运行 | 本地 Web 看板、`launchd` 守护进程、Tailscale CLI 直连模式、Patch/Diff 同步 | ⏳ 规划中 |

---

## M0：方案设计与仓库初始化（已完成）

- [x] 分析无公网 IP（CGNAT/对称 NAT）与双黑苹果（macOS x86_64）硬约束
- [x] 确定「出站 WSS E2EE 中继 + 可选 Tailscale CLI 直连」双通道设计
- [x] 编写 `README.md`、`docs/architecture.md`、`docs/protocol.md`、`docs/roadmap.md`
- [x] 初始化 GitHub 仓库 `WuChen33417/agent-mesh` 与 Antigravity Project 关联
- [x] 创建 M1–M4 Milestones 与初始跟踪 Issues

---

## M1：MVP Relay & CLI Runner

**验收标准**：两台无公网 IP 的黑苹果通过公网 WSS Relay 互见在线状态，可通过 CLI 派发提示词给对端本机 CLI Agent（如 `claude`、`gemini` 或 `codex`）并收到流式输出和最终结果。

- [ ] 初始化 pnpm Monorepo 与 `packages/protocol` Zod Schema
- [ ] 实现 `packages/relay` 出站 WSS 中继（同时支持本地 Node 自托管与 Cloudflare Workers Durable Objects 部署）
- [ ] 实现 `packages/daemon` 守护进程：出站 WSS 客户端、心跳保活、指数退避重连、能力上报
- [ ] 实现 `cli-subprocess` 适配器与 `packages/cli` 最小命令（`start`、`status`、`dispatch`）

---

## M2：MCP Server & Auto Orchestrator

**验收标准**：任意支持 MCP 的主 Agent 发起一条提示词后，能自动发现双方 Agent、并行分工执行本机与远端任务，并拿到结构化汇总结果继续回复用户。

- [ ] 实现 `packages/mcp-server`（暴露 `mesh_list_agents`、`mesh_dispatch_batch`、`mesh_plan_and_dispatch`、`mesh_send_task`、`mesh_get_task_status`、`mesh_cancel_task`）
- [ ] 实现内置轻量 Planner（根据 `CapabilityManifest` 生成任务 DAG）
- [ ] 实现 Aggregator（并行聚合、超时降级、Diff 摘要提取、分歧/冲突标注）
- [ ] 实现 `openai-http` 适配器（支持 Ollama / LM Studio / OpenAI 兼容接口）与 `shell-script` 适配器

---

## M3：E2EE & Security Policy

**验收标准**：默认全链路端到端加密（中继节点不可见明文），远端请求在未授权目录或 `ask` 模式下无法绕过本机确认。

- [ ] 实现一次性配对码（`pair create` / `pair join`）与 `Ed25519` 设备签名校验
- [ ] 实现 `X25519 + AES-256-GCM` 数据面端到端加密与 AAD 防重放验证
- [ ] 实现 `agent-mesh.config.yaml` 路径白名单校验（防路径穿越/软链逃逸）
- [ ] 实现 `readonly / ask / auto` 权限分级与 macOS 原生通知审批（HITL）
- [ ] 实现输出/Diff 敏感凭据正则脱敏器与任务熔断限流

---

## M4：Dashboard & macOS Ops

**验收标准**：无需手动开终端即可长期后台稳定运行，并能直观查看实时协作状态。

- [ ] 实现 `apps/dashboard` 本地 Web 协作看板（实时在线节点、任务 DAG、流式日志、审批弹窗）
- [ ] 提供黑苹果/macOS `launchd` LaunchAgent 安装脚本与开机自启/睡眠唤醒恢复支持
- [ ] 提供 Tailscale / ZeroTier（Homebrew CLI 模式）一键切换文档与示例配置
- [ ] 支持 Git Patch / 工作区变更安全同步与一键回放预览
