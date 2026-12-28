#!/usr/bin/env node
import path from "node:path";
import { pathToFileURL } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { DaemonControlClient } from "./client.js";
import { createAgentMeshMcpServer } from "./server.js";

export * from "./client.js";
export * from "./server.js";

async function main(): Promise<void> {
  const controlUrl = process.env.AGENT_MESH_CONTROL_URL ?? "http://127.0.0.1:18787";
  const token = process.env.AGENT_MESH_CONTROL_TOKEN;
  const client = new DaemonControlClient({ baseUrl: controlUrl, token });
  const server = createAgentMeshMcpServer(client);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[agent-mesh-mcp] connected via stdio -> ${controlUrl}`);
}

// Only auto-run when executed as a standalone CLI binary
const isEntrypoint =
  process.argv[1] !== undefined &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isEntrypoint && !process.env.VITEST) {
  main().catch((err) => {
    console.error("[agent-mesh-mcp] fatal:", err);
    process.exit(1);
  });
}
