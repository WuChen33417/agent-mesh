import type {
  ActivityEvent,
  ActivityTaskState,
  AggregatedBatchReport,
  TaskResultMessage,
} from "@agent-mesh/protocol";

export interface TaskSnapshot {
  taskId: string;
  batchId?: string;
  originNodeId: string;
  initiator: string;
  nodeId: string;
  agentId: string;
  prompt: string;
  dependsOn: string[];
  state: ActivityTaskState;
  createdAt: string;
  updatedAt: string;
  logs: string[];
  result?: TaskResultMessage;
}

export interface BatchSnapshot {
  batchId: string;
  originNodeId: string;
  initiator: string;
  goal?: string;
  planMode?: "lead" | "llm" | "deterministic" | "single";
  status: "running" | "all_succeeded" | "partial_succeeded" | "failed";
  createdAt: string;
  updatedAt: string;
  taskIds: string[];
  tasks: TaskSnapshot[];
  report?: AggregatedBatchReport;
}

export interface ActivitySnapshot {
  batches: BatchSnapshot[];
  standaloneTasks: TaskSnapshot[];
  recentEvents: ActivityEvent[];
}

const MAX_BATCHES = 100;
const MAX_TASKS = 300;
const MAX_EVENTS = 400;
const MAX_LOGS_PER_TASK = 80;

export class ActivityStore {
  private readonly batches = new Map<string, Omit<BatchSnapshot, "tasks">>();
  private readonly tasks = new Map<string, TaskSnapshot>();
  private readonly events: ActivityEvent[] = [];
  private readonly seenEventIds = new Set<string>();
  private readonly seenQueue: string[] = [];
  private readonly listeners = new Set<(event: ActivityEvent) => void>();

  ingest(event: ActivityEvent): boolean {
    if (this.seenEventIds.has(event.eventId)) {
      return false;
    }
    this.seenEventIds.add(event.eventId);
    this.seenQueue.push(event.eventId);
    if (this.seenQueue.length > 2000) {
      const oldest = this.seenQueue.shift();
      if (oldest) this.seenEventIds.delete(oldest);
    }

    this.applyEvent(event);

    this.events.push(event);
    if (this.events.length > MAX_EVENTS) {
      this.events.splice(0, this.events.length - MAX_EVENTS);
    }

    this.pruneMaps();

    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Isolate subscriber errors
      }
    }
    return true;
  }

  subscribe(listener: (event: ActivityEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): ActivitySnapshot {
    const batches: BatchSnapshot[] = [];
    const batchTaskIds = new Set<string>();

    for (const batch of this.batches.values()) {
      const batchTasks: TaskSnapshot[] = [];
      for (const tid of batch.taskIds) {
        batchTaskIds.add(tid);
        const task = this.tasks.get(tid);
        if (task) batchTasks.push(task);
      }
      // Also attach any task whose batchId matches even if task.created arrived before batch.started
      for (const task of this.tasks.values()) {
        if (task.batchId === batch.batchId && !batch.taskIds.includes(task.taskId)) {
          batchTaskIds.add(task.taskId);
          batchTasks.push(task);
        }
      }
      batches.push({ ...batch, tasks: batchTasks });
    }

    batches.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const standaloneTasks = Array.from(this.tasks.values())
      .filter((t) => !t.batchId && !batchTaskIds.has(t.taskId))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const recentEvents = this.events.slice(-120).reverse();

    return { batches, standaloneTasks, recentEvents };
  }

  private getOrCreateTask(event: ActivityEvent, taskId: string): TaskSnapshot {
    let task = this.tasks.get(taskId);
    if (!task) {
      task = {
        taskId,
        batchId: event.batchId,
        originNodeId: event.originNodeId,
        initiator: event.initiator,
        nodeId: event.targetNodeId ?? event.originNodeId,
        agentId: event.targetAgentId ?? "unknown",
        prompt: event.prompt ?? "",
        dependsOn: event.dependsOn ?? [],
        state: event.state ?? "queued",
        createdAt: event.timestamp,
        updatedAt: event.timestamp,
        logs: [],
      };
      this.tasks.set(taskId, task);
    }
    return task;
  }

  private getOrCreateBatch(event: ActivityEvent, batchId: string): Omit<BatchSnapshot, "tasks"> {
    let batch = this.batches.get(batchId);
    if (!batch) {
      batch = {
        batchId,
        originNodeId: event.originNodeId,
        initiator: event.initiator,
        goal: event.goal,
        planMode: event.planMode,
        status: "running",
        createdAt: event.timestamp,
        updatedAt: event.timestamp,
        taskIds: [],
      };
      this.batches.set(batchId, batch);
    }
    return batch;
  }

  private applyEvent(event: ActivityEvent): void {
    if (event.kind === "batch.started" && event.batchId) {
      const batch = this.getOrCreateBatch(event, event.batchId);
      if (event.goal) batch.goal = event.goal;
      if (event.planMode) batch.planMode = event.planMode;
      batch.updatedAt = event.timestamp;
      if (event.plannedTasks) {
        for (const planned of event.plannedTasks) {
          if (!batch.taskIds.includes(planned.taskId)) {
            batch.taskIds.push(planned.taskId);
          }
          const task = this.getOrCreateTask(event, planned.taskId);
          task.batchId = event.batchId;
          task.nodeId = planned.nodeId;
          task.agentId = planned.agentId;
          if (!task.prompt) task.prompt = planned.prompt;
          if (planned.dependsOn) task.dependsOn = planned.dependsOn;
          task.updatedAt = event.timestamp;
        }
      }
      return;
    }

    if (event.kind === "batch.completed" && event.batchId) {
      const batch = this.getOrCreateBatch(event, event.batchId);
      if (event.goal) batch.goal = event.goal;
      if (event.planMode) batch.planMode = event.planMode;
      batch.updatedAt = event.timestamp;
      if (event.report) {
        batch.report = event.report;
        batch.status = event.report.status;
        for (const r of event.report.results) {
          if (!batch.taskIds.includes(r.taskId)) {
            batch.taskIds.push(r.taskId);
          }
          const task = this.getOrCreateTask(event, r.taskId);
          task.batchId = event.batchId;
          task.nodeId = r.nodeId;
          task.agentId = r.agentId;
          task.state = r.status;
          task.updatedAt = event.timestamp;
          if (!task.result) {
            task.result = {
              type: "task.result",
              batchId: event.batchId,
              taskId: r.taskId,
              status: r.status,
              summary: r.summary,
              output: r.output,
              truncated: r.truncated,
              artifacts: r.artifacts,
              error: r.error,
              metrics: {
                startedAt: task.createdAt,
                finishedAt: event.timestamp,
                durationMs: r.durationMs,
              },
            };
          }
        }
      } else {
        batch.status = "failed";
      }
      return;
    }

    if (!event.taskId) return;
    const task = this.getOrCreateTask(event, event.taskId);
    task.updatedAt = event.timestamp;
    if (event.batchId) {
      task.batchId = event.batchId;
      const batch = this.getOrCreateBatch(event, event.batchId);
      if (!batch.taskIds.includes(event.taskId)) {
        batch.taskIds.push(event.taskId);
      }
      batch.updatedAt = event.timestamp;
    }

    if (event.kind === "task.created") {
      task.originNodeId = event.originNodeId;
      task.initiator = event.initiator;
      if (event.targetNodeId) task.nodeId = event.targetNodeId;
      if (event.targetAgentId) task.agentId = event.targetAgentId;
      if (event.prompt) task.prompt = event.prompt;
      if (event.dependsOn) task.dependsOn = event.dependsOn;
      if (event.state) task.state = event.state;
      return;
    }

    if (event.kind === "task.state") {
      if (event.state) task.state = event.state;
      if (event.logLine) {
        this.pushLog(task, event.logLine);
      }
      return;
    }

    if (event.kind === "task.log") {
      if (event.logLine) {
        this.pushLog(task, event.logLine);
      }
      return;
    }

    if (event.kind === "task.completed") {
      if (event.result) {
        task.result = event.result;
        task.state = event.result.status;
      } else if (event.state) {
        task.state = event.state;
      }
    }
  }

  private pushLog(task: TaskSnapshot, line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    task.logs.push(trimmed.slice(0, 1000));
    if (task.logs.length > MAX_LOGS_PER_TASK) {
      task.logs.splice(0, task.logs.length - MAX_LOGS_PER_TASK);
    }
  }

  private pruneMaps(): void {
    if (this.batches.size > MAX_BATCHES) {
      const sorted = Array.from(this.batches.values()).sort((a, b) =>
        a.updatedAt.localeCompare(b.updatedAt),
      );
      while (this.batches.size > MAX_BATCHES && sorted.length > 0) {
        const drop = sorted.shift()!;
        this.batches.delete(drop.batchId);
      }
    }
    if (this.tasks.size > MAX_TASKS) {
      const sorted = Array.from(this.tasks.values()).sort((a, b) =>
        a.updatedAt.localeCompare(b.updatedAt),
      );
      while (this.tasks.size > MAX_TASKS && sorted.length > 0) {
        const drop = sorted.shift()!;
        this.tasks.delete(drop.taskId);
      }
    }
  }
}
