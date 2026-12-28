import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { BatchSubtaskInputSchema, PermissionModeSchema } from "@agent-mesh/protocol";
import type { DaemonControlClient } from "./client.js";

function asJsonText(summary: string, payload: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: `${summary}\n\n\`\`\`json\n${JSON.stringify(payload, null, 2)}\n\`\`\``,
      },
    ],
  };
}

export function createAgentMeshMcpServer(client: DaemonControlClient): McpServer {
  const server = new McpServer({
    name: "agent-mesh",
    version: "0.1.0",
  });

  server.tool(
    "mesh_list_agents",
    "List all online AgentMesh nodes (local and remote friend machines) and their available agents (codex, antigravity, deepseek-harness, etc.).",
    {
      tag: z.string().optional().describe("Filter agents by capability tag"),
      onlineOnly: z.boolean().optional().describe("Only include currently online nodes (default true)"),
    },
    async ({ tag, onlineOnly }) => {
      const data = await client.listAgents({ tag, onlineOnly });
      const lines = data.nodes.map(
        (n) =>
          `- ${n.nodeId} (${n.displayName}): ${n.agents
            .map((a) => `${a.id}[${a.adapter},${a.permissionMode},${a.status}]`)
            .join(", ")}`,
      );
      return asJsonText(
        `Online nodes (${data.nodes.length}):\n${lines.join("\n") || "(none)"}`,
        data,
      );
    },
  );

  server.tool(
    "mesh_plan_and_dispatch",
    "Automatically split a high-level goal across available local and remote agents, execute them over E2EE, and return an aggregated report.",
    {
      goal: z.string().min(1).describe("High-level goal to split across participating machines"),
      preferredNodes: z.array(z.string()).optional().describe("Optional allowlist of node IDs to involve"),
    },
    async ({ goal, preferredNodes }) => {
      const result = await client.planAndDispatch({ goal, preferredNodes });
      return asJsonText(result.report.summary, result);
    },
  );

  server.tool(
    "mesh_dispatch_batch",
    "Dispatch multiple explicit subtasks across local and remote nodes with optional dependsOn DAG ordering, returning an aggregated report with conflict detection.",
    {
      goal: z.string().optional().describe("Optional overall goal description for summary context"),
      tasks: z.array(BatchSubtaskInputSchema).min(1).describe("List of subtasks targeting nodeId/agentId"),
    },
    async ({ goal, tasks }) => {
      const report = await client.dispatchBatch({ goal, tasks });
      return asJsonText(report.summary, report);
    },
  );

  server.tool(
    "mesh_send_task",
    "Send a single task prompt to a specific nodeId and agentId and wait for the redacted result.",
    {
      nodeId: z.string().min(1).describe("Target node ID (e.g. mac-a or mac-b)"),
      agentId: z.string().min(1).describe("Target agent ID (e.g. codex, antigravity, deepseek-harness)"),
      prompt: z.string().min(1).describe("Prompt to execute"),
      requestedMode: PermissionModeSchema.optional().describe("Requested permission mode (readonly/ask/auto)"),
      timeoutSec: z.number().int().positive().optional().describe("Timeout in seconds"),
      expectDiff: z.boolean().optional().describe("Collect git diff artifacts if present"),
      workspaceHint: z.string().optional().describe("Optional workspace path hint (validated against peer allowlist)"),
    },
    async (args) => {
      const res = await client.sendTask(args);
      return asJsonText(
        `Task ${res.taskId} [${res.status}] (${res.metrics.durationMs}ms): ${res.summary}`,
        res,
      );
    },
  );

  server.tool(
    "mesh_get_task_status",
    "Query status, logs, or final report for a taskId or batchId.",
    {
      id: z.string().min(1).describe("taskId or batchId"),
    },
    async ({ id }) => {
      const status = await client.getTaskStatus(id);
      return asJsonText(`Status for ${id}`, status);
    },
  );

  server.tool(
    "mesh_cancel_task",
    "Cancel a running local or remote task by taskId.",
    {
      taskId: z.string().min(1).describe("Task ID to cancel"),
      reason: z.string().optional().describe("Optional cancellation reason"),
    },
    async ({ taskId, reason }) => {
      const outcome = await client.cancelTask(taskId, reason);
      return asJsonText(`Cancel ${taskId}: ${outcome.cancelled ? "sent" : "not active"} — ${outcome.detail}`, outcome);
    },
  );

  return server;
}
