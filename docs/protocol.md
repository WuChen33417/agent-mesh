# AgentMesh 通信协议与 MCP 接口规范（v0.1）

本文档定义 AgentMesh 的控制面信封、端到端加密（E2EE）数据面载荷、节点能力清单（Capability Manifest）以及暴露给主 Agent 的 MCP 工具接口。所有结构在实现阶段均需通过 `packages/protocol` 中的 Zod Schema 做运行时严格校验。

---

## 1. 分层设计原则

- **控制面（Control Plane，中继可见）**：仅包含路由和心跳必需的元数据（消息类型、房间 ID、源/目标节点 ID、时间戳、签名/密文包裹），**严禁出现明文 Prompt、文件路径或代码输出**。
- **数据面（Data Plane，端到端加密）**：所有任务内容、审批详情、流式日志、结果摘要和 Diff 产物均经过 `X25519 + AES-256-GCM` 加密后放入 `ciphertext` 字段，中继无法读取。

---

## 2. 节点能力清单（Capability Manifest）

每个节点在注册或配置变更时，通过加密通道（或经校验的房间广播）向对端声明自己的可用 Agent 清单。

```ts
export type PermissionMode = "readonly" | "ask" | "auto";
export type AgentStatus = "idle" | "busy" | "offline" | "degraded";
export type AdapterType = "cli-subprocess" | "openai-http" | "shell-script";

export interface AgentCapability {
  id: string;                      // 节点内唯一 ID，如 "claude-reviewer"
  displayName?: string;
  adapter: AdapterType;
  tags: string[];                  // 如 ["coding", "review", "research", "local-llm"]
  permissionMode: PermissionMode;  // 本机强约束，调用方不可越权提升
  status: AgentStatus;
  maxConcurrency: number;
  activeTasks: number;
  timeoutSec: number;
  description?: string;            // 供主 Agent / Planner 分工参考
}

export interface CapabilityManifest {
  nodeId: string;
  displayName: string;
  platform: {
    os: "darwin" | "linux" | "win32";
    arch: "x64" | "arm64";
    isHackintosh?: boolean;
  };
  publicKey: string;               // Base64 编码的 X25519/Ed25519 公钥
  agents: AgentCapability[];
  updatedAt: string;               // ISO 8601
}
```

---

## 3. 控制面信封（Control Plane Envelopes）

客户端与 Relay Hub 之间通过 WebSocket 交换 JSON 文本帧，顶层统一携带 `version` 与 `type`。

```ts
export type ControlMessage =
  | NodeRegisterMessage
  | NodeHeartbeatMessage
  | NodeRosterMessage
  | EnvelopeForwardMessage
  | RelayErrorMessage;

export interface BaseControlMessage {
  version: "0.1";
  msgId: string;                   // UUIDv4
  timestamp: string;               // ISO 8601
}

// 节点上线注册
export interface NodeRegisterMessage extends BaseControlMessage {
  type: "node.register";
  roomId: string;
  nodeId: string;
  displayName: string;
  authProof: string;               // 基于 Room PSK + 设备签名生成的认证证明
  identityPubKey: string;          // Ed25519 公钥
  exchangePubKey: string;          // X25519 会话交换公钥
}

// 心跳保活（默认 25s 一次）
export interface NodeHeartbeatMessage extends BaseControlMessage {
  type: "node.heartbeat";
  roomId: string;
  nodeId: string;
  status: "online" | "draining";
}

// 中继推送房间内在线成员列表
export interface NodeRosterMessage extends BaseControlMessage {
  type: "node.roster";
  roomId: string;
  peers: Array<{
    nodeId: string;
    displayName: string;
    identityPubKey: string;
    exchangePubKey: string;
    online: boolean;
    lastSeenAt: string;
  }>;
}

// 端到端密文转发
export interface EnvelopeForwardMessage extends BaseControlMessage {
  type: "envelope.forward";
  roomId: string;
  fromNodeId: string;
  toNodeId: string;                // 目标节点 ID，或 "*" 表示房间内加密扇出
  nonce: string;                   // Base64，AES-256-GCM 12-byte nonce
  ciphertext: string;              // Base64，加密后的 DataMessage + AuthTag
  aad: string;                     // 绑定 roomId/from/to/msgId，防止篡改和重放
  signature: string;               // 发送方 Ed25519 签名
}

// 控制面错误
export interface RelayErrorMessage extends BaseControlMessage {
  type: "error";
  code:
    | "UNAUTHORIZED"
    | "ROOM_NOT_FOUND"
    | "PEER_OFFLINE"
    | "RATE_LIMITED"
    | "PAYLOAD_TOO_LARGE"
    | "INVALID_SCHEMA";
  message: string;
  refMsgId?: string;
}
```

---

## 4. 数据面载荷（Data Plane — E2EE 解密后）

```ts
export type DataMessage =
  | ManifestSyncMessage
  | TaskDispatchMessage
  | TaskAckMessage
  | TaskApprovalRequiredMessage
  | TaskApprovalDecisionMessage
  | TaskStreamMessage
  | TaskResultMessage
  | TaskCancelMessage;

export interface ManifestSyncMessage {
  type: "manifest.sync";
  manifest: CapabilityManifest;
}

// 派发任务
export interface TaskDispatchMessage {
  type: "task.dispatch";
  batchId?: string;                // 所属并行批次 ID
  taskId: string;
  targetAgentId: string;
  prompt: string;
  context?: {
    workspaceHint?: string;        // 仅作匹配提示，实际路径以接收端白名单为准
    files?: Array<{ path: string; content: string }>;
    dependsOn?: string[];
  };
  constraints: {
    requestedMode: PermissionMode; // 若高于接收端配置，会被拒绝或降级审批
    timeoutSec: number;
    maxOutputBytes?: number;
    expectDiff?: boolean;
  };
}

// 接收确认
export interface TaskAckMessage {
  type: "task.ack";
  taskId: string;
  accepted: boolean;
  state: "queued" | "awaiting_approval" | "running" | "rejected";
  reason?: string;
}

// 权限模式为 ask 时，通知发起方等待对端人工审批
export interface TaskApprovalRequiredMessage {
  type: "task.approval_required";
  taskId: string;
  approverNodeId: string;
  summary: string;
  expiresAt: string;
}

// 审批结果
export interface TaskApprovalDecisionMessage {
  type: "task.approval_decision";
  taskId: string;
  approved: boolean;
  decidedBy: string;
  note?: string;
}

// 流式进度输出
export interface TaskStreamMessage {
  type: "task.stream";
  taskId: string;
  seq: number;
  stream: "stdout" | "stderr" | "status";
  chunk: string;                   // 已脱敏片段
}

// 最终执行结果
export interface TaskResultMessage {
  type: "task.result";
  batchId?: string;
  taskId: string;
  status: "completed" | "failed" | "cancelled" | "timeout";
  exitCode?: number;
  summary: string;
  output: string;                  // 已脱敏完整输出（受 maxOutputBytes 约束）
  truncated?: boolean;
  artifacts?: Array<{
    kind: "diff" | "file" | "log";
    name: string;
    content: string;
  }>;
  error?: string;
  metrics: {
    startedAt: string;
    finishedAt: string;
    durationMs: number;
  };
}

// 取消任务
export interface TaskCancelMessage {
  type: "task.cancel";
  taskId: string;
  reason?: string;
}
```

> **开发阶段说明（M1 过渡期）**：M1 最小闭环允许显式设置 `security.e2ee: false` 使用明文调试帧验证链路连通性；自 M3 起默认强制开启 `e2ee: true`。

---

## 5. MCP 工具接口规范

`packages/mcp-server` 通过 stdio 向主 Agent 暴露以下 6 个工具：

| 工具名 | 用途 | 关键输入参数 | 主要返回内容 |
| --- | --- | --- | --- |
| `mesh_list_agents` | 查询当前在线的所有节点及其可用 Agent 能力清单 | `tag?`, `onlineOnly?` | `nodes[]` 与 `CapabilityManifest` 摘要 |
| `mesh_plan_and_dispatch` | **自动分工模式**：根据一句话目标和在线能力自动拆解 DAG 并执行汇总 | `goal`, `preferredNodes?`, `waitForResult?`, `timeoutSec?` | 分工计划 DAG + 结构化聚合结果 |
| `mesh_dispatch_batch` | **主 Agent 自主规划模式**：并行派发多个明确的子任务到本机和远端节点 | `tasks[]` (`nodeId`, `agentId`, `prompt`, `dependsOn?`), `aggregate?`, `timeoutSec?` | `batchId` + 聚合报告（含冲突检测与各节点结果） |
| `mesh_send_task` | 向单个指定节点的指定 Agent 发送单个任务 | `nodeId`, `agentId`, `prompt`, `timeoutSec?`, `waitForResult?` | `taskId` 及执行结果（或异步句柄） |
| `mesh_get_task_status` | 查询异步任务或批次的当前状态、审批状态与增量输出 | `taskId?`, `batchId?`, `includeLogs?` | 状态机信息、最新输出与部分汇总 |
| `mesh_cancel_task` | 取消正在等待审批、排队或运行中的远端/本机任务 | `taskId`, `reason?` | 取消确认结果 |

### Aggregator 统一返回结构（供主 Agent 消费）

```ts
export interface AggregatedBatchReport {
  batchId: string;
  status: "all_succeeded" | "partial_succeeded" | "failed";
  summary: string;                 // 面向主 Agent 的精炼总览
  results: Array<{
    taskId: string;
    nodeId: string;
    agentId: string;
    status: TaskResultMessage["status"];
    durationMs: number;
    summary: string;
    output: string;
    artifacts?: TaskResultMessage["artifacts"];
    error?: string;
  }>;
  conflicts: Array<{
    topic: string;
    involvedTaskIds: string[];
    description: string;
  }>;
  degradedNotes: string[];         // 离线/超时/拒批等降级说明
}
```
