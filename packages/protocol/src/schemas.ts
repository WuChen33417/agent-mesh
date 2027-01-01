import { z } from "zod";

export const PROTOCOL_VERSION = "0.1" as const;

export const PermissionModeSchema = z.enum(["readonly", "ask", "auto"]);
export type PermissionMode = z.infer<typeof PermissionModeSchema>;

export const AgentStatusSchema = z.enum(["idle", "busy", "offline", "degraded"]);
export type AgentStatus = z.infer<typeof AgentStatusSchema>;

export const AdapterTypeSchema = z.enum([
  "codex",
  "antigravity",
  "deepseek-harness",
  "cli-subprocess",
  "openai-http",
]);
export type AdapterType = z.infer<typeof AdapterTypeSchema>;

export const AgentCapabilitySchema = z.object({
  id: z.string().min(1),
  displayName: z.string().optional(),
  adapter: AdapterTypeSchema,
  tags: z.array(z.string()).default([]),
  permissionMode: PermissionModeSchema,
  status: AgentStatusSchema,
  maxConcurrency: z.number().int().positive(),
  activeTasks: z.number().int().nonnegative(),
  timeoutSec: z.number().int().positive(),
  description: z.string().optional(),
});
export type AgentCapability = z.infer<typeof AgentCapabilitySchema>;

export const CapabilityManifestSchema = z.object({
  nodeId: z.string().min(1),
  displayName: z.string().min(1),
  platform: z.object({
    os: z.enum(["darwin", "linux", "win32"]),
    arch: z.enum(["x64", "arm64"]),
    isHackintosh: z.boolean().optional(),
  }),
  exchangePubKey: z.string().min(1),
  agents: z.array(AgentCapabilitySchema),
  updatedAt: z.string().min(1),
});
export type CapabilityManifest = z.infer<typeof CapabilityManifestSchema>;

// ===== Control Plane Envelopes =====

const BaseControlSchema = z.object({
  version: z.literal(PROTOCOL_VERSION),
  msgId: z.string().min(1),
  timestamp: z.string().min(1),
});

export const AuthChallengeMessageSchema = BaseControlSchema.extend({
  type: z.literal("auth.challenge"),
  challenge: z.string().min(1),
});
export type AuthChallengeMessage = z.infer<typeof AuthChallengeMessageSchema>;

export const NodeRegisterMessageSchema = BaseControlSchema.extend({
  type: z.literal("node.register"),
  roomId: z.string().min(1),
  nodeId: z.string().min(1),
  displayName: z.string().min(1),
  authProof: z.string().min(1),
  exchangePubKey: z.string().min(1),
});
export type NodeRegisterMessage = z.infer<typeof NodeRegisterMessageSchema>;

export const NodeRegisteredMessageSchema = BaseControlSchema.extend({
  type: z.literal("node.registered"),
  roomId: z.string().min(1),
  nodeId: z.string().min(1),
});
export type NodeRegisteredMessage = z.infer<typeof NodeRegisteredMessageSchema>;

export const NodeHeartbeatMessageSchema = BaseControlSchema.extend({
  type: z.literal("node.heartbeat"),
  roomId: z.string().min(1),
  nodeId: z.string().min(1),
  status: z.enum(["online", "draining"]),
});
export type NodeHeartbeatMessage = z.infer<typeof NodeHeartbeatMessageSchema>;

export const RosterPeerSchema = z.object({
  nodeId: z.string().min(1),
  displayName: z.string().min(1),
  exchangePubKey: z.string().min(1),
  online: z.boolean(),
  lastSeenAt: z.string().min(1),
});
export type RosterPeer = z.infer<typeof RosterPeerSchema>;

export const NodeRosterMessageSchema = BaseControlSchema.extend({
  type: z.literal("node.roster"),
  roomId: z.string().min(1),
  peers: z.array(RosterPeerSchema),
});
export type NodeRosterMessage = z.infer<typeof NodeRosterMessageSchema>;

export const EnvelopeForwardMessageSchema = BaseControlSchema.extend({
  type: z.literal("envelope.forward"),
  roomId: z.string().min(1),
  fromNodeId: z.string().min(1),
  toNodeId: z.string().min(1),
  nonce: z.string().min(1),
  ciphertext: z.string().min(1),
  aad: z.string().min(1),
});
export type EnvelopeForwardMessage = z.infer<typeof EnvelopeForwardMessageSchema>;

export const RelayErrorCodeSchema = z.enum([
  "UNAUTHORIZED",
  "ROOM_NOT_FOUND",
  "PEER_OFFLINE",
  "RATE_LIMITED",
  "PAYLOAD_TOO_LARGE",
  "INVALID_SCHEMA",
]);
export type RelayErrorCode = z.infer<typeof RelayErrorCodeSchema>;

export const RelayErrorMessageSchema = BaseControlSchema.extend({
  type: z.literal("error"),
  code: RelayErrorCodeSchema,
  message: z.string(),
  refMsgId: z.string().optional(),
});
export type RelayErrorMessage = z.infer<typeof RelayErrorMessageSchema>;

export const ControlMessageSchema = z.discriminatedUnion("type", [
  AuthChallengeMessageSchema,
  NodeRegisterMessageSchema,
  NodeRegisteredMessageSchema,
  NodeHeartbeatMessageSchema,
  NodeRosterMessageSchema,
  EnvelopeForwardMessageSchema,
  RelayErrorMessageSchema,
]);
export type ControlMessage = z.infer<typeof ControlMessageSchema>;

// ===== Data Plane Messages (Inside E2EE Ciphertext) =====

export const ArtifactSchema = z.object({
  kind: z.enum(["diff", "file", "log"]),
  name: z.string().min(1),
  content: z.string(),
});
export type TaskArtifact = z.infer<typeof ArtifactSchema>;

export const ManifestSyncMessageSchema = z.object({
  type: z.literal("manifest.sync"),
  manifest: CapabilityManifestSchema,
});
export type ManifestSyncMessage = z.infer<typeof ManifestSyncMessageSchema>;

export const TaskDispatchMessageSchema = z.object({
  type: z.literal("task.dispatch"),
  batchId: z.string().optional(),
  taskId: z.string().min(1),
  targetAgentId: z.string().min(1),
  prompt: z.string().min(1),
  context: z
    .object({
      workspaceHint: z.string().optional(),
      files: z
        .array(z.object({ path: z.string().min(1), content: z.string() }))
        .optional(),
      dependsOn: z.array(z.string()).optional(),
    })
    .optional(),
  constraints: z.object({
    requestedMode: PermissionModeSchema,
    timeoutSec: z.number().int().positive(),
    maxOutputBytes: z.number().int().positive().optional(),
    expectDiff: z.boolean().optional(),
  }),
});
export type TaskDispatchMessage = z.infer<typeof TaskDispatchMessageSchema>;

export const TaskAckMessageSchema = z.object({
  type: z.literal("task.ack"),
  taskId: z.string().min(1),
  accepted: z.boolean(),
  state: z.enum(["queued", "awaiting_approval", "running", "rejected"]),
  reason: z.string().optional(),
});
export type TaskAckMessage = z.infer<typeof TaskAckMessageSchema>;

export const TaskApprovalRequiredMessageSchema = z.object({
  type: z.literal("task.approval_required"),
  taskId: z.string().min(1),
  approverNodeId: z.string().min(1),
  summary: z.string(),
  expiresAt: z.string(),
});
export type TaskApprovalRequiredMessage = z.infer<typeof TaskApprovalRequiredMessageSchema>;

export const TaskApprovalDecisionMessageSchema = z.object({
  type: z.literal("task.approval_decision"),
  taskId: z.string().min(1),
  approved: z.boolean(),
  decidedBy: z.string(),
  note: z.string().optional(),
});
export type TaskApprovalDecisionMessage = z.infer<typeof TaskApprovalDecisionMessageSchema>;

export const TaskStreamMessageSchema = z.object({
  type: z.literal("task.stream"),
  taskId: z.string().min(1),
  seq: z.number().int().nonnegative(),
  stream: z.enum(["stdout", "stderr", "status"]),
  chunk: z.string(),
});
export type TaskStreamMessage = z.infer<typeof TaskStreamMessageSchema>;

export const TaskResultStatusSchema = z.enum([
  "completed",
  "failed",
  "cancelled",
  "timeout",
  "rejected",
]);
export type TaskResultStatus = z.infer<typeof TaskResultStatusSchema>;

export const TaskResultMessageSchema = z.object({
  type: z.literal("task.result"),
  batchId: z.string().optional(),
  taskId: z.string().min(1),
  status: TaskResultStatusSchema,
  exitCode: z.number().int().optional(),
  summary: z.string(),
  output: z.string(),
  truncated: z.boolean().optional(),
  artifacts: z.array(ArtifactSchema).optional(),
  error: z.string().optional(),
  metrics: z.object({
    startedAt: z.string(),
    finishedAt: z.string(),
    durationMs: z.number().nonnegative(),
  }),
});
export type TaskResultMessage = z.infer<typeof TaskResultMessageSchema>;

export const TaskCancelMessageSchema = z.object({
  type: z.literal("task.cancel"),
  taskId: z.string().min(1),
  reason: z.string().optional(),
});
export type TaskCancelMessage = z.infer<typeof TaskCancelMessageSchema>;

export const ActivityTaskStateSchema = z.enum([
  "queued",
  "awaiting_approval",
  "running",
  "completed",
  "failed",
  "cancelled",
  "timeout",
  "rejected",
]);
export type ActivityTaskState = z.infer<typeof ActivityTaskStateSchema>;

export const ActivityEventKindSchema = z.enum([
  "batch.started",
  "batch.completed",
  "task.created",
  "task.state",
  "task.log",
  "task.completed",
]);
export type ActivityEventKind = z.infer<typeof ActivityEventKindSchema>;

export const ActivityPlannedTaskSchema = z.object({
  taskId: z.string(),
  nodeId: z.string(),
  agentId: z.string(),
  prompt: z.string(),
  dependsOn: z.array(z.string()).optional(),
});
export type ActivityPlannedTask = z.infer<typeof ActivityPlannedTaskSchema>;

export const ActivityEventSchema = z.object({
  eventId: z.string().min(1),
  timestamp: z.string().min(1),
  originNodeId: z.string().min(1),
  initiator: z.string().min(1),
  kind: ActivityEventKindSchema,
  batchId: z.string().optional(),
  taskId: z.string().optional(),
  targetNodeId: z.string().optional(),
  targetAgentId: z.string().optional(),
  goal: z.string().optional(),
  planMode: z.enum(["lead", "llm", "deterministic", "single"]).optional(),
  prompt: z.string().optional(),
  dependsOn: z.array(z.string()).optional(),
  state: ActivityTaskStateSchema.optional(),
  logLine: z.string().optional(),
  result: TaskResultMessageSchema.optional(),
  report: z.lazy(() => AggregatedBatchReportSchema).optional(),
  plannedTasks: z.array(ActivityPlannedTaskSchema).optional(),
});
export type ActivityEvent = z.infer<typeof ActivityEventSchema>;

export const ActivityEventMessageSchema = z.object({
  type: z.literal("activity.event"),
  event: ActivityEventSchema,
});
export type ActivityEventMessage = z.infer<typeof ActivityEventMessageSchema>;

export const DataMessageSchema = z.discriminatedUnion("type", [
  ManifestSyncMessageSchema,
  TaskDispatchMessageSchema,
  TaskAckMessageSchema,
  TaskApprovalRequiredMessageSchema,
  TaskApprovalDecisionMessageSchema,
  TaskStreamMessageSchema,
  TaskResultMessageSchema,
  TaskCancelMessageSchema,
  ActivityEventMessageSchema,
]);
export type DataMessage = z.infer<typeof DataMessageSchema>;

// ===== Orchestration & Aggregation =====

export const BatchSubtaskInputSchema = z.object({
  id: z.string().min(1).optional(),
  nodeId: z.string().min(1),
  agentId: z.string().min(1),
  prompt: z.string().min(1),
  dependsOn: z.array(z.string().min(1)).optional(),
  requestedMode: PermissionModeSchema.optional(),
  timeoutSec: z.number().int().positive().optional(),
  expectDiff: z.boolean().optional(),
  workspaceHint: z.string().optional(),
});
export type BatchSubtaskInput = z.infer<typeof BatchSubtaskInputSchema>;

export const AggregatedTaskResultSchema = z.object({
  taskId: z.string(),
  nodeId: z.string(),
  agentId: z.string(),
  status: TaskResultStatusSchema,
  durationMs: z.number().nonnegative(),
  summary: z.string(),
  output: z.string(),
  truncated: z.boolean().optional(),
  artifacts: z.array(ArtifactSchema).optional(),
  error: z.string().optional(),
});
export type AggregatedTaskResult = z.infer<typeof AggregatedTaskResultSchema>;

export const ConflictItemSchema = z.object({
  topic: z.string(),
  involvedTaskIds: z.array(z.string()),
  description: z.string(),
});
export type ConflictItem = z.infer<typeof ConflictItemSchema>;

export const AggregatedBatchReportSchema = z.object({
  batchId: z.string(),
  goal: z.string().optional(),
  status: z.enum(["all_succeeded", "partial_succeeded", "failed"]),
  summary: z.string(),
  results: z.array(AggregatedTaskResultSchema),
  conflicts: z.array(ConflictItemSchema),
  degradedNotes: z.array(z.string()),
});
export type AggregatedBatchReport = z.infer<typeof AggregatedBatchReportSchema>;
