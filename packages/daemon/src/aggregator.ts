import type {
  AggregatedBatchReport,
  AggregatedTaskResult,
  ConflictItem,
  TaskArtifact,
  TaskResultMessage,
} from "@agent-mesh/protocol";

export interface PlannedTaskMeta {
  taskId: string;
  nodeId: string;
  agentId: string;
}

function extractTouchedFiles(artifacts?: TaskArtifact[]): string[] {
  if (!artifacts) return [];
  const files = new Set<string>();
  for (const art of artifacts) {
    if (art.kind !== "diff") continue;
    const regex = /^diff --git a\/(\S+) b\/(\S+)/gm;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(art.content)) !== null) {
      files.add(match[2]!);
    }
    const statRegex = /^\s*([^|\s]+)\s+\|\s+\d+/gm;
    while ((match = statRegex.exec(art.content)) !== null) {
      if (match[1] && !match[1].startsWith("---")) {
        files.add(match[1]);
      }
    }
  }
  return Array.from(files);
}

export function summarizeOutput(text: string, fallback = "No output"): string {
  const trimmed = text.trim();
  if (!trimmed) return fallback;
  const firstLines = trimmed.split(/\r?\n/).slice(0, 3).join(" ").trim();
  return firstLines.length > 240 ? `${firstLines.slice(0, 237)}...` : firstLines;
}

export function aggregateBatchResults(
  batchId: string,
  goal: string | undefined,
  planned: PlannedTaskMeta[],
  resultMap: Map<string, TaskResultMessage>,
): AggregatedBatchReport {
  const results: AggregatedTaskResult[] = [];
  const degradedNotes: string[] = [];
  const fileOwners = new Map<string, string[]>();

  let succeeded = 0;
  for (const meta of planned) {
    const res = resultMap.get(meta.taskId);
    if (!res) {
      degradedNotes.push(`Task ${meta.taskId} (${meta.nodeId}/${meta.agentId}) produced no result`);
      results.push({
        taskId: meta.taskId,
        nodeId: meta.nodeId,
        agentId: meta.agentId,
        status: "failed",
        durationMs: 0,
        summary: "No result received",
        output: "",
        error: "Missing task result",
      });
      continue;
    }

    if (res.status === "completed") {
      succeeded += 1;
    } else {
      degradedNotes.push(
        `Task ${meta.taskId} (${meta.nodeId}/${meta.agentId}) ended with ${res.status}${res.error ? `: ${res.error}` : ""}`,
      );
    }

    for (const file of extractTouchedFiles(res.artifacts)) {
      const list = fileOwners.get(file) ?? [];
      list.push(meta.taskId);
      fileOwners.set(file, list);
    }

    results.push({
      taskId: meta.taskId,
      nodeId: meta.nodeId,
      agentId: meta.agentId,
      status: res.status,
      durationMs: res.metrics.durationMs,
      summary: res.summary,
      output: res.output,
      truncated: res.truncated,
      artifacts: res.artifacts,
      error: res.error,
    });
  }

  const conflicts: ConflictItem[] = [];
  for (const [file, owners] of fileOwners.entries()) {
    const uniqueOwners = Array.from(new Set(owners));
    if (uniqueOwners.length > 1) {
      conflicts.push({
        topic: `file:${file}`,
        involvedTaskIds: uniqueOwners,
        description: `Multiple tasks modified the same file (${file}); lead agent should review and reconcile diffs.`,
      });
    }
  }

  const status =
    succeeded === planned.length
      ? "all_succeeded"
      : succeeded > 0
        ? "partial_succeeded"
        : "failed";

  const lines: string[] = [
    `Batch ${batchId}: ${status} (${succeeded}/${planned.length} succeeded)`,
  ];
  if (goal) {
    lines.push(`Goal: ${goal}`);
  }
  for (const r of results) {
    lines.push(`- [${r.status}] ${r.nodeId}/${r.agentId} (${r.taskId}, ${r.durationMs}ms): ${r.summary}`);
  }
  if (conflicts.length > 0) {
    lines.push(`Conflicts detected: ${conflicts.map((c) => c.topic).join(", ")}`);
  }
  if (degradedNotes.length > 0) {
    lines.push(`Degraded notes: ${degradedNotes.join("; ")}`);
  }

  return {
    batchId,
    ...(goal ? { goal } : {}),
    status,
    summary: lines.join("\n"),
    results,
    conflicts,
    degradedNotes,
  };
}
