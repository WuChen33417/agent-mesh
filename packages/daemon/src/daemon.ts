import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";
import {
  ControlMessageSchema,
  PROTOCOL_VERSION,
  buildEnvelopeAad,
  computeAuthProof,
  decryptDataMessage,
  deriveSharedKey,
  encryptDataMessage,
  generateX25519KeyPair,
  type ActivityEvent,
  type AggregatedBatchReport,
  type AgentCapability,
  type BatchSubtaskInput,
  type CapabilityManifest,
  type ControlMessage,
  type DataMessage,
  type EnvelopeForwardMessage,
  type PermissionMode,
  type RosterPeer,
  type TaskDispatchMessage,
  type TaskResultMessage,
  type X25519KeyPair,
} from "@agent-mesh/protocol";
import { MeshHub } from "@agent-mesh/relay";
import { ActivityStore, type ActivitySnapshot } from "./activity-store.js";
import { createAdapter, type AgentAdapter } from "./adapters/index.js";
import { aggregateBatchResults, summarizeOutput, type PlannedTaskMeta } from "./aggregator.js";
import type { AgentConfig, DaemonConfig } from "./config.js";
import { ControlServer } from "./control-server.js";
import { MobileWebHandler } from "./mobile-handler.js";
import { planCollaborativeGoal } from "./planner.js";
import {
  assertPathAllowed,
  canExecutePermission,
  redactSecrets,
  requestMacOsApproval,
  type ApprovalHandler,
} from "./security.js";

export interface MeshDaemonOptions {
  config: DaemonConfig;
  approvalHandler?: ApprovalHandler;
  onHubForward?: (msg: EnvelopeForwardMessage, raw: string) => void;
  logger?: (level: "info" | "warn" | "error", msg: string) => void;
}

export interface RunningTaskInfo {
  taskId: string;
  batchId?: string;
  nodeId: string;
  agentId: string;
  state: "queued" | "awaiting_approval" | "running" | "completed" | "failed" | "cancelled" | "timeout" | "rejected";
  logs: string[];
  result?: TaskResultMessage;
}

interface PendingRemoteTask {
  taskId: string;
  targetNodeId: string;
  resolve: (result: TaskResultMessage) => void;
  timer: NodeJS.Timeout;
}

function getPlatformMeta(isHackintosh?: boolean): CapabilityManifest["platform"] {
  const os =
    process.platform === "darwin" || process.platform === "linux" || process.platform === "win32"
      ? process.platform
      : "linux";
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  return { os, arch, ...(isHackintosh !== undefined ? { isHackintosh } : {}) };
}

export class MeshDaemon {
  private readonly config: DaemonConfig;
  private readonly approvalHandler: ApprovalHandler;
  private readonly onHubForward?: (msg: EnvelopeForwardMessage, raw: string) => void;
  private readonly log: (level: "info" | "warn" | "error", msg: string) => void;

  private readonly keyPair: X25519KeyPair = generateX25519KeyPair();
  private readonly agentConfigs = new Map<string, AgentConfig>();
  private readonly adapters = new Map<string, AgentAdapter>();
  private readonly activeCounts = new Map<string, number>();

  private readonly roster = new Map<string, RosterPeer>();
  private readonly peerKeys = new Map<string, Buffer>();
  private readonly peerManifests = new Map<string, CapabilityManifest>();

  private readonly pendingRemote = new Map<string, PendingRemoteTask>();
  private readonly localAbortControllers = new Map<string, AbortController>();
  private readonly taskRecords = new Map<string, RunningTaskInfo>();
  private readonly batchReports = new Map<string, AggregatedBatchReport>();

  private readonly activityStore = new ActivityStore();
  private readonly rosterListeners = new Set<() => void>();

  private embeddedHub: MeshHub | null = null;
  private hubMobileHandler: MobileWebHandler | null = null;
  private localMobileHandler: MobileWebHandler | null = null;
  private controlServer: ControlServer | null = null;
  private controlUrl = "";
  private hubUrl = "";

  private ws: WebSocket | null = null;
  private wsConnected = false;
  private stopping = false;
  private reconnectAttempt = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private hubUrlIndex = 0;
  private connectWaiters: Array<{ resolve: () => void; reject: (err: Error) => void }> = [];

  constructor(options: MeshDaemonOptions) {
    this.config = options.config;
    this.approvalHandler = options.approvalHandler ?? requestMacOsApproval;
    this.onHubForward = options.onHubForward;
    this.log = options.logger ?? (() => {});

    for (const agentCfg of this.config.agents) {
      this.agentConfigs.set(agentCfg.id, agentCfg);
      this.adapters.set(agentCfg.id, createAdapter(agentCfg));
      this.activeCounts.set(agentCfg.id, 0);
    }
  }

  async start(): Promise<{ controlUrl: string; hubUrl: string; nodeId: string }> {
    this.stopping = false;
    this.hubUrl = this.config.hub.url;

    if (this.config.hub.enabled) {
      if (this.config.mobile?.enabled && this.config.mobile.token) {
        this.hubMobileHandler = new MobileWebHandler({
          daemon: this,
          requireAuth: true,
          token: this.config.mobile.token,
        });
      }
      this.embeddedHub = new MeshHub({
        host: this.config.hub.listenHost,
        port: this.config.hub.listenPort,
        roomSecrets: { [this.config.room.id]: this.config.room.secret },
        httpHandler: this.hubMobileHandler
          ? (req, res) => this.hubMobileHandler!.handle(req, res)
          : undefined,
        onForward: this.onHubForward,
        logger: this.log,
      });
      const hubAddr = await this.embeddedHub.start();
      if (this.config.hub.listenPort === 0) {
        this.hubUrl = hubAddr.wsUrl;
      } else {
        this.hubUrl = this.config.hub.url || hubAddr.wsUrl;
      }
    }

    this.localMobileHandler = new MobileWebHandler({
      daemon: this,
      requireAuth: Boolean(this.config.control.token),
      token: this.config.control.token,
    });

    this.controlServer = new ControlServer({
      host: this.config.control.host,
      port: this.config.control.port,
      token: this.config.control.token,
      daemon: this,
      mobileHandler: this.localMobileHandler,
    });
    const ctrlAddr = await this.controlServer.start();
    this.controlUrl = ctrlAddr.url;
    this.log("info", `Control IPC listening on ${this.controlUrl}`);

    await this.connectToHub();

    return {
      controlUrl: this.controlUrl,
      hubUrl: this.hubUrl,
      nodeId: this.config.node.id,
    };
  }

  async stop(): Promise<void> {
    this.stopping = true;

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    for (const waiter of this.connectWaiters.splice(0)) {
      waiter.reject(new Error("Daemon stopping"));
    }

    for (const controller of this.localAbortControllers.values()) {
      controller.abort();
    }
    this.localAbortControllers.clear();

    for (const pending of this.pendingRemote.values()) {
      clearTimeout(pending.timer);
      pending.resolve(
        this.makeResult(pending.taskId, undefined, "cancelled", "", Date.now(), "Daemon stopped"),
      );
    }
    this.pendingRemote.clear();

    if (this.ws) {
      try {
        this.ws.close(1000, "Daemon stopping");
        this.ws.terminate();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.wsConnected = false;

    if (this.localMobileHandler) {
      this.localMobileHandler.close();
      this.localMobileHandler = null;
    }

    if (this.hubMobileHandler) {
      this.hubMobileHandler.close();
      this.hubMobileHandler = null;
    }

    if (this.controlServer) {
      await this.controlServer.stop();
      this.controlServer = null;
    }

    if (this.embeddedHub) {
      await this.embeddedHub.stop();
      this.embeddedHub = null;
    }
  }

  getHealth() {
    return {
      ok: true,
      nodeId: this.config.node.id,
      displayName: this.config.node.displayName,
      roomId: this.config.room.id,
      connectedToHub: this.wsConnected,
      hubUrl: this.hubUrl,
      embeddedHub: Boolean(this.embeddedHub),
      onlinePeers: Array.from(this.roster.values())
        .filter((p) => p.online && p.nodeId !== this.config.node.id)
        .map((p) => ({
          nodeId: p.nodeId,
          displayName: p.displayName,
          manifestReady: this.peerManifests.has(p.nodeId),
        })),
      localAgents: this.config.agents.map((a) => a.id),
    };
  }

  getLocalManifest(): CapabilityManifest {
    const agents: AgentCapability[] = this.config.agents.map((cfg) => {
      const active = this.activeCounts.get(cfg.id) ?? 0;
      return {
        id: cfg.id,
        displayName: cfg.displayName,
        adapter: cfg.adapter,
        tags: cfg.tags,
        permissionMode: cfg.permissionMode,
        status: active >= cfg.maxConcurrency ? "busy" : "idle",
        maxConcurrency: cfg.maxConcurrency,
        activeTasks: active,
        timeoutSec: cfg.timeoutSec,
        description: cfg.description,
      };
    });

    return {
      nodeId: this.config.node.id,
      displayName: this.config.node.displayName,
      platform: getPlatformMeta(this.config.node.isHackintosh),
      exchangePubKey: this.keyPair.publicKey,
      agents,
      updatedAt: new Date().toISOString(),
    };
  }

  listOnlineAgents(filter?: { tag?: string; onlineOnly?: boolean }): CapabilityManifest[] {
    const manifests: CapabilityManifest[] = [this.getLocalManifest()];
    for (const [peerId, manifest] of this.peerManifests.entries()) {
      const peer = this.roster.get(peerId);
      if (filter?.onlineOnly !== false && !peer?.online) continue;
      manifests.push(manifest);
    }

    if (!filter?.tag) return manifests;
    const tagLower = filter.tag.toLowerCase();
    return manifests
      .map((m) => ({
        ...m,
        agents: m.agents.filter((a) => a.tags.some((t) => t.toLowerCase() === tagLower)),
      }))
      .filter((m) => m.agents.length > 0);
  }

  async waitForPeerManifest(peerNodeId: string, timeoutMs = 10_000): Promise<CapabilityManifest> {
    const existing = this.peerManifests.get(peerNodeId);
    if (existing) return existing;

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
      const found = this.peerManifests.get(peerNodeId);
      if (found) return found;
    }
    throw new Error(`Timed out waiting for manifest from peer "${peerNodeId}"`);
  }

  getActivitySnapshot(): ActivitySnapshot {
    return this.activityStore.getSnapshot();
  }

  subscribeActivity(listener: (event: ActivityEvent) => void): () => void {
    return this.activityStore.subscribe(listener);
  }

  subscribeRoster(listener: () => void): () => void {
    this.rosterListeners.add(listener);
    return () => {
      this.rosterListeners.delete(listener);
    };
  }

  private notifyRosterListeners(): void {
    for (const listener of this.rosterListeners) {
      try {
        listener();
      } catch {
        // isolate subscriber errors
      }
    }
  }

  private emitActivity(
    partial: Omit<ActivityEvent, "eventId" | "timestamp" | "originNodeId">,
  ): void {
    const safeRedact = (val: string | undefined) =>
      val !== undefined && this.config.security.redactSecrets ? redactSecrets(val) : val;

    const event: ActivityEvent = {
      ...partial,
      eventId: randomUUID(),
      timestamp: new Date().toISOString(),
      originNodeId: this.config.node.id,
      ...(partial.prompt !== undefined ? { prompt: safeRedact(partial.prompt) } : {}),
      ...(partial.logLine !== undefined ? { logLine: safeRedact(partial.logLine) } : {}),
    };

    this.activityStore.ingest(event);
    for (const [peerId, peer] of this.roster.entries()) {
      if (peerId === this.config.node.id || !peer.online || !this.peerKeys.has(peerId)) continue;
      this.sendEncryptedToPeer(peerId, { type: "activity.event", event });
    }
  }

  async sendTask(input: {
    batchId?: string;
    taskId?: string;
    initiator?: string;
    nodeId: string;
    agentId: string;
    prompt: string;
    requestedMode?: PermissionMode;
    timeoutSec?: number;
    expectDiff?: boolean;
    workspaceHint?: string;
    dependsOn?: string[];
  }): Promise<TaskResultMessage> {
    const taskId = input.taskId ?? `task-${randomUUID().slice(0, 8)}`;
    const initiator = input.initiator ?? this.config.node.id;
    const dispatch: TaskDispatchMessage = {
      type: "task.dispatch",
      ...(input.batchId ? { batchId: input.batchId } : {}),
      taskId,
      targetAgentId: input.agentId,
      prompt: input.prompt,
      context: {
        ...(input.workspaceHint ? { workspaceHint: input.workspaceHint } : {}),
        ...(input.dependsOn ? { dependsOn: input.dependsOn } : {}),
      },
      constraints: {
        requestedMode: input.requestedMode ?? "readonly",
        timeoutSec: input.timeoutSec ?? 180,
        maxOutputBytes: this.config.security.maxOutputBytes,
        expectDiff: input.expectDiff,
      },
    };

    const record: RunningTaskInfo = {
      taskId,
      batchId: input.batchId,
      nodeId: input.nodeId,
      agentId: input.agentId,
      state: "queued",
      logs: [],
    };
    this.taskRecords.set(taskId, record);
    this.emitActivity({
      initiator,
      kind: "task.created",
      batchId: input.batchId,
      taskId,
      targetNodeId: input.nodeId,
      targetAgentId: input.agentId,
      prompt: input.prompt,
      dependsOn: input.dependsOn,
      state: "queued",
    });

    if (input.nodeId === this.config.node.id) {
      this.emitActivity({
        initiator,
        kind: "task.state",
        batchId: input.batchId,
        taskId,
        targetNodeId: input.nodeId,
        targetAgentId: input.agentId,
        state: "running",
      });
      const result = await this.executeLocalTask(dispatch, this.config.node.id, (stream, chunk) => {
        const line = `[${stream}] ${chunk}`;
        record.logs.push(line);
        this.emitActivity({
          initiator,
          kind: "task.log",
          batchId: input.batchId,
          taskId,
          targetNodeId: input.nodeId,
          targetAgentId: input.agentId,
          logLine: line.slice(0, 1000),
        });
      });
      record.state = result.status;
      record.result = result;
      this.emitActivity({
        initiator,
        kind: "task.completed",
        batchId: input.batchId,
        taskId,
        targetNodeId: input.nodeId,
        targetAgentId: input.agentId,
        state: result.status,
        result,
      });
      return result;
    }

    const peerKey = this.peerKeys.get(input.nodeId);
    const peer = this.roster.get(input.nodeId);
    if (!peer || !peer.online || !peerKey) {
      const offlineRes = this.makeResult(
        taskId,
        input.batchId,
        "failed",
        "",
        Date.now(),
        `Peer node offline or E2EE key unavailable: ${input.nodeId}`,
      );
      record.state = "failed";
      record.result = offlineRes;
      this.emitActivity({
        initiator,
        kind: "task.completed",
        batchId: input.batchId,
        taskId,
        targetNodeId: input.nodeId,
        targetAgentId: input.agentId,
        state: "failed",
        result: offlineRes,
      });
      return offlineRes;
    }

    const timeoutMs = (dispatch.constraints.timeoutSec + 15) * 1000;
    const resultPromise = new Promise<TaskResultMessage>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingRemote.delete(taskId);
        const timeoutRes = this.makeResult(
          taskId,
          input.batchId,
          "timeout",
          "",
          Date.now(),
          `Remote task timed out waiting for peer "${input.nodeId}"`,
        );
        resolve(timeoutRes);
      }, timeoutMs);
      timer.unref();
      this.pendingRemote.set(taskId, {
        taskId,
        targetNodeId: input.nodeId,
        resolve,
        timer,
      });
    });

    this.sendEncryptedToPeer(input.nodeId, dispatch);
    const result = await resultPromise;
    record.state = result.status;
    record.result = result;
    this.emitActivity({
      initiator,
      kind: "task.completed",
      batchId: input.batchId,
      taskId,
      targetNodeId: input.nodeId,
      targetAgentId: input.agentId,
      state: result.status,
      result,
    });
    return result;
  }

  async dispatchBatch(
    subtasks: BatchSubtaskInput[],
    options?: {
      goal?: string;
      batchId?: string;
      initiator?: string;
      planMode?: "lead" | "llm" | "deterministic";
    },
  ): Promise<AggregatedBatchReport> {
    const batchId = options?.batchId ?? `batch-${randomUUID().slice(0, 8)}`;
    const initiator = options?.initiator ?? this.config.node.id;
    const planMode = options?.planMode ?? "lead";

    // Normalize IDs and build dependency graph
    const normalized = subtasks.map((sub, idx) => {
      const localAlias = sub.id ?? `s${idx + 1}`;
      return {
        alias: localAlias,
        taskId: `${batchId}:${localAlias}`,
        sub,
      };
    });

    const aliasToTask = new Map<string, (typeof normalized)[number]>();
    for (const item of normalized) {
      if (aliasToTask.has(item.alias)) {
        throw new Error(`Duplicate subtask id in batch: ${item.alias}`);
      }
      aliasToTask.set(item.alias, item);
    }

    for (const item of normalized) {
      for (const dep of item.sub.dependsOn ?? []) {
        if (!aliasToTask.has(dep)) {
          throw new Error(`Subtask "${item.alias}" depends on unknown subtask "${dep}"`);
        }
      }
    }

    this.emitActivity({
      initiator,
      kind: "batch.started",
      batchId,
      goal: options?.goal,
      planMode,
      plannedTasks: normalized.map((n) => ({
        taskId: n.taskId,
        nodeId: n.sub.nodeId,
        agentId: n.sub.agentId,
        prompt: n.sub.prompt,
        dependsOn: n.sub.dependsOn,
      })),
    });

    const completedAliases = new Set<string>();
    const remaining = new Set(normalized.map((n) => n.alias));
    const resultMap = new Map<string, TaskResultMessage>();

    while (remaining.size > 0) {
      const wave = Array.from(remaining)
        .map((alias) => aliasToTask.get(alias)!)
        .filter((item) => (item.sub.dependsOn ?? []).every((dep) => completedAliases.has(dep)));

      if (wave.length === 0) {
        throw new Error("Cyclic dependency detected in batch subtasks");
      }

      await Promise.all(
        wave.map(async (item) => {
          let enrichedPrompt = item.sub.prompt;
          if (item.sub.dependsOn && item.sub.dependsOn.length > 0) {
            const upstreamBlocks = item.sub.dependsOn.map((depAlias) => {
              const depItem = aliasToTask.get(depAlias)!;
              const depRes = resultMap.get(depItem.taskId);
              return [
                `### 上游任务 ${depAlias} (${depItem.sub.nodeId}/${depItem.sub.agentId}) — ${depRes?.status ?? "missing"}`,
                depRes?.output || depRes?.error || "(无输出)",
              ].join("\n");
            });
            enrichedPrompt = `${item.sub.prompt}\n\n---\n以下为上游依赖任务的输出，请综合处理：\n\n${upstreamBlocks.join("\n\n")}`;
          }

          const res = await this.sendTask({
            batchId,
            taskId: item.taskId,
            initiator,
            nodeId: item.sub.nodeId,
            agentId: item.sub.agentId,
            prompt: enrichedPrompt,
            requestedMode: item.sub.requestedMode,
            timeoutSec: item.sub.timeoutSec,
            expectDiff: item.sub.expectDiff,
            workspaceHint: item.sub.workspaceHint,
            dependsOn: item.sub.dependsOn,
          });
          resultMap.set(item.taskId, res);
          remaining.delete(item.alias);
          completedAliases.add(item.alias);
        }),
      );
    }

    const plannedMeta: PlannedTaskMeta[] = normalized.map((n) => ({
      taskId: n.taskId,
      nodeId: n.sub.nodeId,
      agentId: n.sub.agentId,
    }));

    const report = aggregateBatchResults(batchId, options?.goal, plannedMeta, resultMap);
    this.batchReports.set(batchId, report);
    this.emitActivity({
      initiator,
      kind: "batch.completed",
      batchId,
      goal: options?.goal,
      planMode,
      report,
    });
    return report;
  }

  async planAndDispatch(
    goal: string,
    options?: { preferredNodes?: string[]; batchId?: string; initiator?: string },
  ): Promise<{ mode: "llm" | "deterministic"; tasks: BatchSubtaskInput[]; report: AggregatedBatchReport }> {
    const batchId = options?.batchId ?? `batch-${randomUUID().slice(0, 8)}`;
    const initiator = options?.initiator ?? this.config.node.id;
    const manifests = this.listOnlineAgents({ onlineOnly: true });
    let plan: { mode: "llm" | "deterministic"; tasks: BatchSubtaskInput[] };
    try {
      plan = await planCollaborativeGoal(
        goal,
        manifests,
        this.config.node.id,
        this.config.planner,
        options?.preferredNodes,
      );
    } catch (err) {
      this.emitActivity({
        initiator,
        kind: "batch.completed",
        batchId,
        goal,
        planMode: "deterministic",
        report: {
          batchId,
          goal,
          status: "failed",
          summary: err instanceof Error ? err.message : String(err),
          results: [],
          conflicts: [],
          degradedNotes: [err instanceof Error ? err.message : String(err)],
        },
      });
      throw err;
    }
    const report = await this.dispatchBatch(plan.tasks, {
      goal,
      batchId,
      initiator,
      planMode: plan.mode,
    });
    return {
      mode: plan.mode,
      tasks: plan.tasks,
      report,
    };
  }

  getTaskStatus(id: string): RunningTaskInfo | AggregatedBatchReport | null {
    return this.batchReports.get(id) ?? this.taskRecords.get(id) ?? null;
  }

  async cancelTask(taskId: string, reason?: string): Promise<{ cancelled: boolean; detail: string }> {
    const controller = this.localAbortControllers.get(taskId);
    if (controller) {
      controller.abort();
      return { cancelled: true, detail: "Local task aborted" };
    }
    const pending = this.pendingRemote.get(taskId);
    if (pending) {
      this.sendEncryptedToPeer(pending.targetNodeId, {
        type: "task.cancel",
        taskId,
        reason,
      });
      return { cancelled: true, detail: `Cancel signal sent to ${pending.targetNodeId}` };
    }
    return { cancelled: false, detail: `Task not active: ${taskId}` };
  }

  private getCandidateHubUrls(): string[] {
    const urls = [this.hubUrl, ...this.config.hub.fallbackUrls].filter(Boolean);
    return Array.from(new Set(urls));
  }

  private connectToHub(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.connectWaiters.push({ resolve, reject });
      this.openWebSocket();
    });
  }

  private openWebSocket(): void {
    if (this.stopping) return;
    const candidates = this.getCandidateHubUrls();
    const url = candidates[this.hubUrlIndex % candidates.length]!;
    this.hubUrlIndex += 1;

    const ws = new WebSocket(url);
    this.ws = ws;
    let settled = false;

    ws.on("message", (data, isBinary) => {
      if (isBinary) return;
      let parsed: ControlMessage;
      try {
        parsed = ControlMessageSchema.parse(JSON.parse(data.toString("utf8")));
      } catch (err) {
        this.log("warn", `Ignoring invalid control message: ${String(err)}`);
        return;
      }

      if (parsed.type === "auth.challenge") {
        const authProof = computeAuthProof(
          this.config.room.secret,
          this.config.room.id,
          this.config.node.id,
          parsed.challenge,
          this.keyPair.publicKey,
        );
        this.sendControl(ws, {
          version: PROTOCOL_VERSION,
          msgId: randomUUID(),
          timestamp: new Date().toISOString(),
          type: "node.register",
          roomId: this.config.room.id,
          nodeId: this.config.node.id,
          displayName: this.config.node.displayName,
          authProof,
          exchangePubKey: this.keyPair.publicKey,
        });
        return;
      }

      if (parsed.type === "node.registered") {
        settled = true;
        this.wsConnected = true;
        this.reconnectAttempt = 0;
        this.startHeartbeat();
        this.log("info", `Connected to Hub ${url} as ${this.config.node.id}`);
        for (const waiter of this.connectWaiters.splice(0)) {
          waiter.resolve();
        }
        return;
      }

      if (parsed.type === "node.roster") {
        this.handleRosterUpdate(parsed.peers);
        return;
      }

      if (parsed.type === "envelope.forward") {
        this.handleIncomingEnvelope(parsed);
        return;
      }

      if (parsed.type === "error") {
        this.log("warn", `Relay error [${parsed.code}]: ${parsed.message}`);
        if (!settled && parsed.code === "UNAUTHORIZED") {
          for (const waiter of this.connectWaiters.splice(0)) {
            waiter.reject(new Error(`Hub rejected auth: ${parsed.message}`));
          }
        }
      }
    });

    ws.on("close", (code, reason) => {
      this.wsConnected = false;
      this.stopHeartbeat();
      if (this.stopping) return;

      this.log("warn", `Hub connection closed (${code} ${reason.toString()}). Scheduling reconnect...`);
      if (!settled && code === 4001) {
        for (const waiter of this.connectWaiters.splice(0)) {
          waiter.reject(new Error(`Hub authentication failed (4001): ${reason.toString()}`));
        }
        return;
      }
      this.scheduleReconnect();
    });

    ws.on("error", (err) => {
      this.log("warn", `WebSocket error on ${url}: ${err.message}`);
    });
  }

  private scheduleReconnect(): void {
    if (this.stopping || this.reconnectTimer) return;
    const delayMs = Math.min(30_000, 500 * 2 ** this.reconnectAttempt);
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openWebSocket();
    }, delayMs);
    this.reconnectTimer.unref();
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    const intervalMs = Math.max(2000, this.config.hub.heartbeatIntervalSec * 1000);
    this.heartbeatTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.sendControl(this.ws, {
          version: PROTOCOL_VERSION,
          msgId: randomUUID(),
          timestamp: new Date().toISOString(),
          type: "node.heartbeat",
          roomId: this.config.room.id,
          nodeId: this.config.node.id,
          status: "online",
        });
      }
    }, intervalMs);
    this.heartbeatTimer.unref();
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private handleRosterUpdate(peers: RosterPeer[]): void {
    const nextOnline = new Set<string>();
    for (const peer of peers) {
      const prev = this.roster.get(peer.nodeId);
      this.roster.set(peer.nodeId, peer);
      if (peer.online) nextOnline.add(peer.nodeId);

      if (peer.nodeId === this.config.node.id || !peer.online) continue;

      if (!prev || prev.exchangePubKey !== peer.exchangePubKey || !this.peerKeys.has(peer.nodeId)) {
        const sharedKey = deriveSharedKey(
          this.keyPair.privateKey,
          peer.exchangePubKey,
          this.config.room.id,
        );
        this.peerKeys.set(peer.nodeId, sharedKey);
        this.peerManifests.delete(peer.nodeId);
        this.sendEncryptedToPeer(peer.nodeId, {
          type: "manifest.sync",
          manifest: this.getLocalManifest(),
        });
      }
    }

    for (const peerId of Array.from(this.roster.keys())) {
      if (peerId !== this.config.node.id && !nextOnline.has(peerId)) {
        const stale = this.roster.get(peerId);
        if (stale) stale.online = false;
        this.peerManifests.delete(peerId);
        this.peerKeys.delete(peerId);
      }
    }
    this.notifyRosterListeners();
  }

  private broadcastManifest(): void {
    const manifest = this.getLocalManifest();
    for (const [peerId, peer] of this.roster.entries()) {
      if (peerId === this.config.node.id || !peer.online || !this.peerKeys.has(peerId)) continue;
      this.sendEncryptedToPeer(peerId, { type: "manifest.sync", manifest });
    }
    this.notifyRosterListeners();
  }

  private sendEncryptedToPeer(toNodeId: string, payload: DataMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.log("warn", `Cannot send to ${toNodeId}: WebSocket not open`);
      return;
    }
    const sharedKey = this.peerKeys.get(toNodeId);
    if (!sharedKey) {
      this.log("warn", `Cannot send to ${toNodeId}: missing E2EE shared key`);
      return;
    }
    const msgId = randomUUID();
    const aad = buildEnvelopeAad(this.config.room.id, this.config.node.id, toNodeId, msgId);
    const { nonce, ciphertext } = encryptDataMessage(sharedKey, aad, payload);
    this.sendControl(this.ws, {
      version: PROTOCOL_VERSION,
      msgId,
      timestamp: new Date().toISOString(),
      type: "envelope.forward",
      roomId: this.config.room.id,
      fromNodeId: this.config.node.id,
      toNodeId,
      nonce,
      ciphertext,
      aad,
    });
  }

  private handleIncomingEnvelope(env: EnvelopeForwardMessage): void {
    if (env.toNodeId !== this.config.node.id) return;
    const sharedKey = this.peerKeys.get(env.fromNodeId);
    if (!sharedKey) {
      this.log("warn", `Dropping envelope from unknown peer ${env.fromNodeId}`);
      return;
    }
    const expectedAad = buildEnvelopeAad(
      this.config.room.id,
      env.fromNodeId,
      env.toNodeId,
      env.msgId,
    );
    if (env.aad !== expectedAad) {
      this.log("warn", `Dropping envelope with mismatched AAD from ${env.fromNodeId}`);
      return;
    }

    let msg: DataMessage;
    try {
      msg = decryptDataMessage(sharedKey, env.aad, env.nonce, env.ciphertext);
    } catch (err) {
      this.log("warn", `Failed to decrypt envelope from ${env.fromNodeId}: ${String(err)}`);
      return;
    }

    if (msg.type === "manifest.sync") {
      this.peerManifests.set(env.fromNodeId, msg.manifest);
      this.log(
        "info",
        `Synced manifest from ${env.fromNodeId}: agents=[${msg.manifest.agents.map((a) => a.id).join(", ")}]`,
      );
      this.notifyRosterListeners();
      return;
    }

    // NEVER re-broadcast incoming activity events to prevent infinite forwarding loops
    if (msg.type === "activity.event") {
      this.activityStore.ingest(msg.event);
      return;
    }

    if (msg.type === "task.dispatch") {
      void this.handleRemoteTaskDispatch(env.fromNodeId, msg);
      return;
    }

    if (msg.type === "task.stream") {
      const rec = this.taskRecords.get(msg.taskId);
      const line = `[${msg.stream}] ${msg.chunk}`;
      rec?.logs.push(line);
      this.activityStore.ingest({
        eventId: randomUUID(),
        timestamp: new Date().toISOString(),
        originNodeId: env.fromNodeId,
        initiator: rec?.nodeId ? this.config.node.id : env.fromNodeId,
        kind: "task.log",
        batchId: rec?.batchId,
        taskId: msg.taskId,
        targetNodeId: env.fromNodeId,
        targetAgentId: rec?.agentId,
        logLine: line.slice(0, 1000),
      });
      return;
    }

    if (msg.type === "task.ack") {
      const rec = this.taskRecords.get(msg.taskId);
      if (rec) rec.state = msg.state;
      this.activityStore.ingest({
        eventId: randomUUID(),
        timestamp: new Date().toISOString(),
        originNodeId: env.fromNodeId,
        initiator: this.config.node.id,
        kind: "task.state",
        batchId: rec?.batchId,
        taskId: msg.taskId,
        targetNodeId: env.fromNodeId,
        targetAgentId: rec?.agentId,
        state: msg.state,
      });
      return;
    }

    if (msg.type === "task.approval_required") {
      const rec = this.taskRecords.get(msg.taskId);
      const line = `[status] Waiting approval on ${msg.approverNodeId}: ${msg.summary}`;
      if (rec) {
        rec.state = "awaiting_approval";
        rec.logs.push(line);
      }
      this.activityStore.ingest({
        eventId: randomUUID(),
        timestamp: new Date().toISOString(),
        originNodeId: env.fromNodeId,
        initiator: this.config.node.id,
        kind: "task.state",
        batchId: rec?.batchId,
        taskId: msg.taskId,
        targetNodeId: msg.approverNodeId,
        targetAgentId: rec?.agentId,
        state: "awaiting_approval",
        logLine: line,
      });
      return;
    }

    if (msg.type === "task.result") {
      const pending = this.pendingRemote.get(msg.taskId);
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingRemote.delete(msg.taskId);
        pending.resolve(msg);
      }
      return;
    }

    if (msg.type === "task.cancel") {
      const controller = this.localAbortControllers.get(msg.taskId);
      if (controller) {
        controller.abort();
      }
    }
  }

  private async handleRemoteTaskDispatch(
    fromNodeId: string,
    dispatch: TaskDispatchMessage,
  ): Promise<void> {
    this.sendEncryptedToPeer(fromNodeId, {
      type: "task.ack",
      taskId: dispatch.taskId,
      accepted: true,
      state: "queued",
    });

    let seq = 0;
    const result = await this.executeLocalTask(
      dispatch,
      fromNodeId,
      (stream, chunk) => {
        const safeChunk = this.config.security.redactSecrets ? redactSecrets(chunk) : chunk;
        this.sendEncryptedToPeer(fromNodeId, {
          type: "task.stream",
          taskId: dispatch.taskId,
          seq: seq++,
          stream,
          chunk: safeChunk.slice(0, 8192),
        });
      },
      (approvalSummary, expiresAt) => {
        this.sendEncryptedToPeer(fromNodeId, {
          type: "task.approval_required",
          taskId: dispatch.taskId,
          approverNodeId: this.config.node.id,
          summary: approvalSummary,
          expiresAt,
        });
      },
    );

    this.sendEncryptedToPeer(fromNodeId, result);
  }

  private async executeLocalTask(
    dispatch: TaskDispatchMessage,
    fromNodeId: string,
    onChunk: (stream: "stdout" | "stderr" | "status", chunk: string) => void,
    onApprovalRequired?: (summary: string, expiresAt: string) => void,
  ): Promise<TaskResultMessage> {
    const startedMs = Date.now();
    const agentCfg = this.agentConfigs.get(dispatch.targetAgentId);
    const adapter = this.adapters.get(dispatch.targetAgentId);
    if (!agentCfg || !adapter) {
      return this.makeResult(
        dispatch.taskId,
        dispatch.batchId,
        "failed",
        "",
        startedMs,
        `Agent not found on ${this.config.node.id}: ${dispatch.targetAgentId}`,
      );
    }

    const active = this.activeCounts.get(agentCfg.id) ?? 0;
    if (active >= agentCfg.maxConcurrency) {
      return this.makeResult(
        dispatch.taskId,
        dispatch.batchId,
        "rejected",
        "",
        startedMs,
        `Agent "${agentCfg.id}" is busy (${active}/${agentCfg.maxConcurrency})`,
      );
    }

    const effectivePerm = canExecutePermission(
      agentCfg.permissionMode,
      dispatch.constraints.requestedMode,
    );
    if (effectivePerm === "deny") {
      return this.makeResult(
        dispatch.taskId,
        dispatch.batchId,
        "rejected",
        "",
        startedMs,
        `Permission denied: local mode "${agentCfg.permissionMode}" rejects requested "${dispatch.constraints.requestedMode}"`,
      );
    }

    // Resolve and check working directory allowlist for local CLI agents
    let cwd = process.cwd();
    if (agentCfg.adapter !== "openai-http") {
      const requestedDir = dispatch.context?.workspaceHint || agentCfg.cwd || process.cwd();
      const allowedList =
        agentCfg.allowedPaths && agentCfg.allowedPaths.length > 0
          ? agentCfg.allowedPaths
          : [agentCfg.cwd || process.cwd()];
      try {
        cwd = assertPathAllowed(requestedDir, allowedList);
      } catch (err) {
        return this.makeResult(
          dispatch.taskId,
          dispatch.batchId,
          "rejected",
          "",
          startedMs,
          err instanceof Error ? err.message : String(err),
        );
      }
    }

    // Human-in-the-loop approval for remote tasks when local permissionMode is "ask"
    if (effectivePerm === "ask" && fromNodeId !== this.config.node.id) {
      const approvalTimeout = this.config.security.approvalTimeoutSec;
      const expiresAt = new Date(Date.now() + approvalTimeout * 1000).toISOString();
      const summary = `${fromNodeId} -> ${agentCfg.id} (${cwd}): ${dispatch.prompt.slice(0, 120)}`;
      onApprovalRequired?.(summary, expiresAt);

      const decision = await this.approvalHandler({
        taskId: dispatch.taskId,
        fromNodeId,
        agentId: agentCfg.id,
        cwd,
        promptPreview: dispatch.prompt,
        timeoutSec: approvalTimeout,
      });
      if (!decision.approved) {
        return this.makeResult(
          dispatch.taskId,
          dispatch.batchId,
          "rejected",
          "",
          startedMs,
          decision.note ?? "Rejected by local approval policy",
        );
      }
    }

    this.activeCounts.set(agentCfg.id, active + 1);
    this.broadcastManifest();
    const controller = new AbortController();
    this.localAbortControllers.set(dispatch.taskId, controller);

    try {
      const timeoutSec = Math.min(dispatch.constraints.timeoutSec, agentCfg.timeoutSec);
      const maxOutputBytes = Math.min(
        dispatch.constraints.maxOutputBytes ?? this.config.security.maxOutputBytes,
        this.config.security.maxOutputBytes,
      );
      const runMode: PermissionMode =
        agentCfg.permissionMode === "readonly" ? "readonly" : dispatch.constraints.requestedMode;

      const runRes = await adapter.run({
        taskId: dispatch.taskId,
        prompt: dispatch.prompt,
        cwd,
        effectiveMode: runMode,
        timeoutSec,
        maxOutputBytes,
        expectDiff: dispatch.constraints.expectDiff,
        signal: controller.signal,
        onChunk,
      });

      const safeOutput = this.config.security.redactSecrets
        ? redactSecrets(runRes.output)
        : runRes.output;
      const safeError = runRes.error
        ? this.config.security.redactSecrets
          ? redactSecrets(runRes.error)
          : runRes.error
        : undefined;
      const safeArtifacts = runRes.artifacts?.map((a) => ({
        ...a,
        content: this.config.security.redactSecrets ? redactSecrets(a.content) : a.content,
      }));

      return {
        type: "task.result",
        ...(dispatch.batchId ? { batchId: dispatch.batchId } : {}),
        taskId: dispatch.taskId,
        status: runRes.status,
        exitCode: runRes.exitCode,
        summary: summarizeOutput(safeOutput, safeError ?? runRes.status),
        output: safeOutput,
        truncated: runRes.truncated,
        artifacts: safeArtifacts,
        error: safeError,
        metrics: {
          startedAt: new Date(startedMs).toISOString(),
          finishedAt: new Date().toISOString(),
          durationMs: Date.now() - startedMs,
        },
      };
    } finally {
      this.localAbortControllers.delete(dispatch.taskId);
      const curr = this.activeCounts.get(agentCfg.id) ?? 1;
      this.activeCounts.set(agentCfg.id, Math.max(0, curr - 1));
      this.broadcastManifest();
    }
  }

  private makeResult(
    taskId: string,
    batchId: string | undefined,
    status: TaskResultMessage["status"],
    output: string,
    startedMs: number,
    error?: string,
  ): TaskResultMessage {
    const safeError =
      error && this.config.security.redactSecrets ? redactSecrets(error) : error;
    return {
      type: "task.result",
      ...(batchId ? { batchId } : {}),
      taskId,
      status,
      summary: summarizeOutput(output, safeError ?? status),
      output,
      ...(safeError ? { error: safeError } : {}),
      metrics: {
        startedAt: new Date(startedMs).toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - startedMs,
      },
    };
  }

  private sendControl(ws: WebSocket, msg: ControlMessage): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }
}
