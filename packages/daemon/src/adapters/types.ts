import type { PermissionMode, TaskArtifact } from "@agent-mesh/protocol";

export interface AdapterChunkCallback {
  (stream: "stdout" | "stderr" | "status", chunk: string): void;
}

export interface AdapterRunInput {
  taskId: string;
  prompt: string;
  cwd: string;
  effectiveMode: PermissionMode;
  timeoutSec: number;
  maxOutputBytes: number;
  expectDiff?: boolean;
  signal: AbortSignal;
  onChunk: AdapterChunkCallback;
}

export interface AdapterRunResult {
  status: "completed" | "failed" | "cancelled" | "timeout";
  exitCode?: number;
  output: string;
  truncated?: boolean;
  artifacts?: TaskArtifact[];
  error?: string;
}

export interface AgentAdapter {
  readonly id: string;
  run(input: AdapterRunInput): Promise<AdapterRunResult>;
}
