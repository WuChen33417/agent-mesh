# AgentMesh 实现方案与架构设计

> 版本：v0.2（樱花 FRP + 双黑苹果定稿版）  
> 目标场景：两位开发者各自在家（无公网 IP / 家宽 NAT），均使用 `x86_64` 平台并基于 NullMoth **1401 工具适配 N 卡的黑苹果（macOS x86_64）**，主力使用 **Codex**、**Antigravity** 与 **DeepSeek Harness (`dsh`)**，需要将两台机器上的异构 Agent 联网协同，实现自动分工执行与结果汇总回传主 Agent。

---

## 1. 背景与硬约束分析

这套工具面对的是两台真实的个人主力黑苹果电脑，设计必须严格满足以下硬约束：

1. **无公网 IP / 家宽 CGNAT / 对称型 NAT**：
   - 两端均无法直接配置路由器端口映射暴露公网 IP。
   - 双对称型 NAT 下纯 UDP 打洞成功率低；采用**樱花 FRP 单端 TCP 穿透**可立即可用，同时在架构上保留 `Transport` 解耦，允许日后平滑切换到 EasyTier P2P 或公网 IPv6 直连。
2. **黑苹果（`x86_64` + 1401 N 卡适配）兼容性限制**：
   - 所有运行时与依赖必须原生兼容 `macOS x86_64`（纯 Node.js 22+ / TypeScript），不依赖 Apple Silicon 专属组件。
   - 严禁强依赖 Docker Desktop、OrbStack 或任何本地虚拟机（AMD/x86 平台虚拟化支持受限）。
   - 1401 引导 N 卡驱动通常会调整 SIP / AMFI 与 kext 环境，**严禁强依赖 App Store 版 `NetworkExtension`（系统级 VPN 扩展）**，避免签名冲突或驱动升级后断网。
3. **三大主力 Agent 双向对等（Codex / Antigravity / DeepSeek Harness）**：
   - 三个工具均同时支持 **MCP Client**（作为主 Agent 发起协作）和 **Headless CLI**（作为执行 Worker 接收分工任务）。
   - 必须提供原生参数构造器（禁用 `shell: true` 字符串拼接），并严格映射只读/自动权限。
4. **免费 TCP 隧道下的安全底线**：
   - 樱花 FRP 等免费穿透隧道通常转发**明文 TCP**，且分配的公网端口可能被互联网扫描器探测。
   - 因此 **HMAC-SHA256 挑战-应答房间鉴权 + X25519/HKDF-SHA256/AES-256-GCM 端到端加密（E2EE）** 必须在首版（M1+M2 MVP）就默认开启，绝不裸奔。

---

## 2. 网络穿透方案对比与传输无关设计

| 方案 | 穿透原理 | 国内家宽体验 | 黑苹果 (`x86_64`/1401) 兼容 | 定位 |
| --- | --- | --- | --- | --- |
| **A. 樱花 FRP 单端穿透（当前默认）** | 电脑 A 内嵌 `MeshHub` 监听 `127.0.0.1:8787`，仅电脑 A 开一条樱花 TCP 隧道；电脑 B 免装穿透直连公网隧道地址 | **快且零代码运维**（国内节点） | **极佳**（原生 `darwin-amd64` 二进制，零系统扩展） | **当前首选用法**（配合内置 HMAC + E2EE） |
| **B. EasyTier P2P（可选切换）** | IPv6 优先 + UDP/TCP/KCP 打洞，失败自动走国内共享/自建加密中继 | **最好**（直连低延迟） | **极佳**（`easytier-macos-x86_64` 单文件，支持 `--no-tun`） | 后续不想走穿透流量时一键切换 |
| **C. 公网 IPv6 / Tailscale / CF Tunnel** | IPv6 直连，或 Tailscale Homebrew `tailscaled` / `cloudflared` | 视网络而定 | 良好（避开 App Store VPN 扩展） | 通过 `hub.url` 与 `hub.fallbackUrls` 即可接入 |

### 传输无关设计结论

`MeshDaemon` 支持两种运行角色：
- **`host` 模式（电脑 A）**：`hub.enabled: true`，自动在 `127.0.0.1:8787` 启动内嵌 `MeshHub`（供樱花 FRP `frpc` 映射），同时自身也作为普通节点连入 `ws://127.0.0.1:8787/ws`。
- **`peer` 模式（电脑 B）**：`hub.enabled: false`，只需填 `hub.url: "ws://<樱花节点>:<端口>/ws"`（以及可选的 `fallbackUrls` 主备切换地址，例如 P2P/IPv6 地址优先、穿透地址兜底），免装任何穿透客户端。

---

## 3. 五层系统架构

1. **接入层（Access Layer）**：
   - **MCP Server（stdio）**：基于 `@modelcontextprotocol/sdk`，暴露 6 个工具挂载至 Codex、Antigravity 与 DeepSeek Harness。
   - **CLI 工具（`agent-mesh`）**：支持 `init` / `start` / `hub` / `status` / `dispatch` / `mcp-config`。
   - **本地 Web Dashboard（M4 规划）**：实时查看节点拓扑、DAG 任务进度与审批队列。
2. **编排与聚合层（Orchestration & Aggregation Layer）**：
   - **Capability Registry**：维护在线节点及各个 Agent 的能力标签、权限模式与并发状态。
   - **DAG 波次调度器（`dispatchBatch`）**：支持 `dependsOn` 依赖图，同波次跨机并行执行，下游波次自动注入上游任务摘要与输出。
   - **自动 Planner（`planAndDispatch`）**：支持可选 LLM 规划与零 API Key 确定性跨节点分工（当双机同时在线时，自动将主执行与独立核查/补充拆到两台机器上）。
   - **Result Aggregator**：汇总输出 `AggregatedBatchReport`（`all_succeeded | partial_succeeded | failed`），自动检测跨任务文件 Diff 冲突与降级原因。
3. **安全与加密层（Security & Crypto Layer）**：
   - **房间认证**：连接建立时由 Hub 下发 32-byte 随机 `challenge`，节点返回 `HMAC-SHA256(roomSecret, roomId|nodeId|challenge|exchangePubKey)`，使用 `timingSafeEqual` 常量时间校验。
   - **端到端加密（E2EE）**：节点每次启动生成临时 `X25519` 密钥对，按对端公钥做 `DH + HKDF-SHA256` 派生会话密钥，数据面载荷全部用 `AES-256-GCM`（12-byte IV + AAD 绑定路由头）加密。**Hub / 樱花 FRP 仅见路由元数据与密文**。
   - **本机执行策略与 HITL 审批**：`allowedPaths`（`realpathSync` 防穿越与软链逃逸）、`readonly / ask / auto` 分级权限（请求方不可越权提升）、macOS `osascript` 原生弹窗审批、输出与 Diff 敏感凭据正则脱敏。
4. **传输层（Transport Layer）**：
   - **MeshHub（`@agent-mesh/relay`）**：同时提供 `GET /health` 与 `WS /ws`，负责挑战鉴权、防伪造 `fromNodeId` 校验、房间成员表 `node.roster` 广播与密文盲转发。
   - **Outbound WS Client**：支持 `url` + `fallbackUrls` 轮换、心跳保活、指数退避自动重连。
5. **Agent 适配层（Agent Adapter Layer）**：
   - **`codex` 原生适配器**：调用 `codex exec --sandbox <read-only|workspace-write> -`，经 `stdin` 安全传入 prompt。
   - **`antigravity` 原生适配器**：调用 `agy -p <prompt> --mode <default|auto>`（无头模式未授权操作自动 soft-deny）。
   - **`deepseek-harness` 原生适配器**：调用 `dsh --profile headless <prompt>`（不弹浏览器、不占端口、默认只读沙箱）。
   - **`cli-subprocess` 通用适配器**：支持任意本地 CLI 工具（如 `claude`、`gemini`、`opencode`、`aider`），参数数组安全替换 `{{prompt}}` 或走 `stdin`。
   - **`openai-http` 适配器**：对接 Ollama / LM Studio / 任意 OpenAI 兼容接口（充分利用 1401 适配后的 N 卡本地推理）。

---

## 4. 核心协作闭环（双端时序）

```mermaid
sequenceDiagram
    actor User as 你 (mac-a)
    participant Lead as 主 Agent (Codex/Antigravity/DSH)
    participant MCP as MCP Server (A)
    participant DaemonA as Daemon A (含内嵌 Hub)
    participant Sakura as 樱花 FRP TCP 隧道
    participant DaemonB as Daemon B (朋友机)
    participant WorkerA as 本机 Worker A
    participant WorkerB as 朋友机 Worker B

    User->>Lead: 发送协作提示词
    Lead->>MCP: mesh_list_agents()
    MCP->>DaemonA: GET /api/agents
    DaemonA-->>MCP: 返回双端 CapabilityManifest
    MCP-->>Lead: 展示两边可用的 codex / agy / dsh

    alt 模式 A：主 Agent 自主分工
        Lead->>MCP: mesh_dispatch_batch(tasks[])
    else 模式 B：自动 Planner 分工
        Lead->>MCP: mesh_plan_and_dispatch(goal)
    end

    par 并行派发波次 (Wave 1)
        DaemonA->>WorkerA: 本机执行子任务
        WorkerA-->>DaemonA: stdout/stderr + diff (脱敏)
    and
        DaemonA->>Sakura: envelope.forward (AES-256-GCM 密文)
        Sakura->>DaemonB: 透传密文
        DaemonB->>DaemonB: 解密 + 策略/目录校验 (+可选 osascript 审批)
        DaemonB->>WorkerB: 执行远端子任务
        WorkerB-->>DaemonB: stdout/stderr + diff (脱敏)
        DaemonB->>Sakura: task.stream / task.result (密文)
        Sakura->>DaemonA: 透传密文
    end

    opt 存在 dependsOn 下游波次 (Wave 2)
        DaemonA->>WorkerA: 注入 Wave 1 双方输出后汇总执行
    end

    DaemonA->>DaemonA: Aggregator 生成结构化报告与冲突检测
    DaemonA-->>MCP: 返回 AggregatedBatchReport
    MCP-->>Lead: 注入 Tool Result
    Lead-->>User: 综合两边结论给出最终答复
```

---

## 5. 三大 Agent 双向接入一览

| Agent | 作为主 Agent（发起协作） | 作为执行 Worker（接收分工） | 安全默认 |
| --- | --- | --- | --- |
| **Codex** | `codex mcp add agent-mesh -- node <mcp-path>` | `codex exec --sandbox read-only -`（prompt 走 stdin） | `readonly` |
| **Antigravity** | 在 MCP 配置中添加 `agent-mesh` stdio server | `agy -p <prompt> --mode default` | `readonly`（`default` soft-deny） |
| **DeepSeek Harness (`dsh`)** | 通过 `@deepseek-ai/dsh-mcp-client` 挂载 stdio server | `dsh --profile headless <prompt>` | `readonly`（默认只读沙箱） |

运行 `pnpm agent-mesh mcp-config` 可直接输出针对当前仓库路径的三端复制即用配置。

---

## 6. 安全与防误操作设计

- **防公网扫端口**：任何未通过 `auth.challenge` HMAC-SHA256 校验的 TCP/WS 连接将在超时或首帧校验失败时以 `4001` 断开。
- **防隧道窥探与防篡改**：`X25519` 临时协商 + `HKDF-SHA256` 派生密钥 + `AES-256-GCM`，AAD 绑定 `roomId|fromNodeId|toNodeId|msgId`；Hub 还会强制校验 `msg.fromNodeId === socket.nodeId` 防止身份伪造。
- **本地绝对控制权**：`agent-mesh.config.yaml` 控制暴露的 Agent、白名单目录（`allowedPaths`）及权限等级（`readonly` / `ask` / `auto`）。远端任务无法把接收端 `readonly` 提权为 `auto`。
- **回传脱敏与熔断**：自动掩码常见 API Key、Token、PEM 私钥与环境变量密钥；强制 `timeoutSec` 与 `maxOutputBytes`。
- **本地 IPC 隔离**：MCP Server 通过仅监听 `127.0.0.1` 的 Control HTTP API 访问 Daemon，可选配 `control.token` Bearer 鉴权。

---

## 7. 技术栈与目录结构

全栈采用 **TypeScript + Node.js 22+ / pnpm Monorepo**（`zod`、`ws`、`yaml`、`@modelcontextprotocol/sdk`、`vitest`）：

- `packages/protocol`：协议 v0.1 Zod Schema、HMAC-SHA256 鉴权、X25519 + AES-256-GCM 加解密。
- `packages/relay`：零知识 `MeshHub`（独立或内嵌启动）。
- `packages/daemon`：配置加载、安全沙箱/脱敏/HITL、五大适配器、Planner、Aggregator、Control IPC Server 与 `MeshDaemon`。
- `packages/mcp-server`：stdio MCP Server（暴露全部 6 个工具）。
- `packages/cli`：`agent-mesh` CLI 入口。
- `examples/`：`host-mac-a.yaml`（宿主机樱花穿透）与 `peer-mac-b.yaml`（朋友机直连）。
