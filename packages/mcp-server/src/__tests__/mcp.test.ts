import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { generateRoomSecret } from "@agent-mesh/protocol";
import { MeshDaemon } from "@agent-mesh/daemon";
import { DaemonControlClient, createAgentMeshMcpServer } from "../index.js";

describe("@agent-mesh/mcp-server", () => {
  let daemon: MeshDaemon | null = null;
  let tempDir: string | null = null;

  afterEach(async () => {
    if (daemon) {
      await daemon.stop();
      daemon = null;
    }
    if (tempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  it("exposes all 6 collaboration tools and runs list/batch through MeshDaemon IPC", async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "mesh-mcp-"));
    daemon = new MeshDaemon({
      config: {
        node: { id: "mac-a", displayName: "Host Mac A", isHackintosh: true },
        hub: {
          enabled: true,
          listenHost: "127.0.0.1",
          listenPort: 0,
          url: "ws://127.0.0.1:0/ws",
          fallbackUrls: [],
          heartbeatIntervalSec: 15,
        },
        room: { id: "mcp-room", secret: generateRoomSecret() },
        control: { host: "127.0.0.1", port: 0 },
        security: {
          e2ee: true,
          defaultPermissionMode: "readonly",
          redactSecrets: true,
          maxOutputBytes: 65536,
          approvalTimeoutSec: 30,
        },
        agents: [
          {
            id: "mock-codex",
            adapter: "cli-subprocess",
            command: process.execPath,
            args: ["-e", 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>console.log("ok:"+d.trim()))'],
            inputMode: "stdin",
            cwd: tempDir,
            allowedPaths: [tempDir],
            tags: ["coding"],
            permissionMode: "readonly",
            maxConcurrency: 1,
            timeoutSec: 30,
          },
        ],
      },
    });
    const info = await daemon.start();

    const controlClient = new DaemonControlClient({ baseUrl: info.controlUrl });
    const mcpServer = createAgentMeshMcpServer(controlClient);
    const mcpClient = new Client({ name: "test-lead", version: "0.1.0" });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await mcpServer.connect(serverTransport);
    await mcpClient.connect(clientTransport);

    try {
      const tools = await mcpClient.listTools();
      const names = tools.tools.map((t) => t.name).sort();
      expect(names).toEqual([
        "mesh_cancel_task",
        "mesh_dispatch_batch",
        "mesh_get_task_status",
        "mesh_list_agents",
        "mesh_plan_and_dispatch",
        "mesh_send_task",
      ]);

      const agentsRes = await mcpClient.callTool({ name: "mesh_list_agents", arguments: {} });
      const agentsText = (agentsRes.content as Array<{ type: string; text: string }>)[0]?.text ?? "";
      expect(agentsText).toContain("mac-a");
      expect(agentsText).toContain("mock-codex");

      const batchRes = await mcpClient.callTool({
        name: "mesh_dispatch_batch",
        arguments: {
          goal: "Verify MCP batch tool",
          tasks: [
            {
              id: "t1",
              nodeId: "mac-a",
              agentId: "mock-codex",
              prompt: "hello-mcp",
            },
          ],
        },
      });
      const batchText = (batchRes.content as Array<{ type: string; text: string }>)[0]?.text ?? "";
      expect(batchText).toContain("all_succeeded");
      expect(batchText).toContain("ok:hello-mcp");
    } finally {
      await mcpClient.close();
      await mcpServer.close();
    }
  });
});
