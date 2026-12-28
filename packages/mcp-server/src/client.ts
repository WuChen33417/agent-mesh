import type {
  AggregatedBatchReport,
  BatchSubtaskInput,
  CapabilityManifest,
  PermissionMode,
  TaskResultMessage,
} from "@agent-mesh/protocol";

export interface DaemonControlClientOptions {
  baseUrl: string;
  token?: string;
}

export class DaemonControlClient {
  private readonly baseUrl: string;
  private readonly token?: string;

  constructor(options: DaemonControlClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.token = options.token;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { "content-type": "application/json" };
    if (this.token) h.authorization = `Bearer ${this.token}`;
    return h;
  }

  private async request<T>(method: string, pathname: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.baseUrl}${pathname}`, {
      method,
      headers: this.headers(),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Daemon IPC ${method} ${pathname} failed (HTTP ${res.status}): ${text}`);
    }
    return JSON.parse(text) as T;
  }

  async listAgents(params?: { tag?: string; onlineOnly?: boolean }): Promise<{ nodes: CapabilityManifest[] }> {
    const qs = new URLSearchParams();
    if (params?.tag) qs.set("tag", params.tag);
    if (params?.onlineOnly !== undefined) qs.set("onlineOnly", String(params.onlineOnly));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return this.request("GET", `/api/agents${suffix}`);
  }

  async sendTask(input: {
    nodeId: string;
    agentId: string;
    prompt: string;
    requestedMode?: PermissionMode;
    timeoutSec?: number;
    expectDiff?: boolean;
    workspaceHint?: string;
  }): Promise<TaskResultMessage> {
    return this.request("POST", "/api/dispatch/task", input);
  }

  async dispatchBatch(input: {
    goal?: string;
    tasks: BatchSubtaskInput[];
  }): Promise<AggregatedBatchReport> {
    return this.request("POST", "/api/dispatch/batch", input);
  }

  async planAndDispatch(input: {
    goal: string;
    preferredNodes?: string[];
  }): Promise<{
    mode: "llm" | "deterministic";
    tasks: BatchSubtaskInput[];
    report: AggregatedBatchReport;
  }> {
    return this.request("POST", "/api/dispatch/plan", input);
  }

  async getTaskStatus(id: string): Promise<unknown> {
    return this.request("GET", `/api/tasks/${encodeURIComponent(id)}`);
  }

  async cancelTask(taskId: string, reason?: string): Promise<{ cancelled: boolean; detail: string }> {
    return this.request("POST", `/api/tasks/${encodeURIComponent(taskId)}/cancel`, { reason });
  }
}
