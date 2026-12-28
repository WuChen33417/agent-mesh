import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { generateRoomSecret } from "@agent-mesh/protocol";
import { MeshDaemon, type DaemonConfig } from "../index.js";

const MOCK_WORKER_SCRIPT = `
let data = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => (data += chunk));
process.stdin.on("end", () => {
  const tag = process.env.MOCK_TAG || "worker";
  if (data.includes("LEAK_SECRET")) {
    process.stdout.write("token=sk-testsecret1234567890abcdef\\n");
    return;
  }
  process.stdout.write("[" + tag + "] handled: " + data.trim().replace(/\\n+/g, " | "));
});
`;

describe("@agent-mesh/daemon dual-node E2E", () => {
  const daemons: MeshDaemon[] = [];
  const tempDirs: string[] = [];

  function makeTempDir(prefix: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    for (const d of daemons.splice(0).reverse()) {
      await d.stop();
    }
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("collaborates end-to-end with E2EE, DAG waves, auto planner, secret redaction, HITL rejection, and path policy", async () => {
    const dirA = makeTempDir("mesh-a-");
    const dirB = makeTempDir("mesh-b-");
    const outsideDir = makeTempDir("mesh-outside-");
    const secret = generateRoomSecret();
    const roomId = "test-room-e2e";

    const forwardedFrames: string[] = [];

    const configA: DaemonConfig = {
      node: { id: "mac-a", displayName: "Host Mac A", isHackintosh: true },
      hub: {
        enabled: true,
        listenHost: "127.0.0.1",
        listenPort: 0,
        url: "ws://127.0.0.1:0/ws",
        fallbackUrls: [],
        heartbeatIntervalSec: 15,
      },
      room: { id: roomId, secret },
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
          id: "mock-codex-a",
          adapter: "cli-subprocess",
          command: process.execPath,
          args: ["-e", MOCK_WORKER_SCRIPT],
          inputMode: "stdin",
          cwd: dirA,
          allowedPaths: [dirA],
          tags: ["coding", "synth"],
          permissionMode: "readonly",
          maxConcurrency: 2,
          timeoutSec: 30,
        },
      ],
    };

    const daemonA = new MeshDaemon({
      config: configA,
      onHubForward: (_msg, raw) => forwardedFrames.push(raw),
    });
    daemons.push(daemonA);
    const infoA = await daemonA.start();

    const configB: DaemonConfig = {
      node: { id: "mac-b", displayName: "Friend Mac B", isHackintosh: true },
      hub: {
        enabled: false,
        listenHost: "127.0.0.1",
        listenPort: 8787,
        url: infoA.hubUrl,
        fallbackUrls: [],
        heartbeatIntervalSec: 15,
      },
      room: { id: roomId, secret },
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
          id: "mock-dsh-b",
          adapter: "cli-subprocess",
          command: process.execPath,
          args: ["-e", MOCK_WORKER_SCRIPT],
          inputMode: "stdin",
          cwd: dirB,
          allowedPaths: [dirB],
          tags: ["review", "analysis"],
          permissionMode: "readonly",
          maxConcurrency: 2,
          timeoutSec: 30,
        },
        {
          id: "guarded-agent-b",
          adapter: "cli-subprocess",
          command: process.execPath,
          args: ["-e", MOCK_WORKER_SCRIPT],
          inputMode: "stdin",
          cwd: dirB,
          allowedPaths: [dirB],
          tags: ["guarded"],
          permissionMode: "ask",
          maxConcurrency: 1,
          timeoutSec: 30,
        },
      ],
    };

    const daemonB = new MeshDaemon({
      config: configB,
      approvalHandler: async () => ({
        approved: false,
        decidedBy: "test-user",
        note: "Denied by user in HITL test",
      }),
    });
    daemons.push(daemonB);
    await daemonB.start();

    // 1. Both nodes discover each other's capabilities
    const manifestB = await daemonA.waitForPeerManifest("mac-b");
    expect(manifestB.agents.map((a) => a.id)).toContain("mock-dsh-b");
    const manifestA = await daemonB.waitForPeerManifest("mac-a");
    expect(manifestA.agents.map((a) => a.id)).toContain("mock-codex-a");

    // 2. DAG batch: Wave 1 runs parallel on mac-a and mac-b, Wave 2 depends on both
    const secretMarker = "SENSITIVE_PROMPT_SHOULD_BE_ENCRYPTED_777";
    const batch = await daemonA.dispatchBatch(
      [
        { id: "local-a", nodeId: "mac-a", agentId: "mock-codex-a", prompt: "part A work" },
        { id: "remote-b", nodeId: "mac-b", agentId: "mock-dsh-b", prompt: secretMarker },
        {
          id: "synth-a",
          nodeId: "mac-a",
          agentId: "mock-codex-a",
          prompt: "synthesize both results",
          dependsOn: ["local-a", "remote-b"],
        },
      ],
      { goal: "Dual-node DAG test" },
    );

    expect(batch.status).toBe("all_succeeded");
    expect(batch.results).toHaveLength(3);
    const synthResult = batch.results.find((r) => r.taskId.endsWith(":synth-a"));
    expect(synthResult?.output).toContain("part A work");
    expect(synthResult?.output).toContain(secretMarker);

    // Confirm raw wire frames forwarded by Hub NEVER contain plaintext prompt
    expect(forwardedFrames.length).toBeGreaterThan(0);
    for (const raw of forwardedFrames) {
      expect(raw).not.toContain(secretMarker);
    }

    // 3. Auto planner splits across BOTH nodes
    const planned = await daemonA.planAndDispatch("review architecture and coding tasks");
    expect(planned.mode).toBe("deterministic");
    expect(planned.report.status).toBe("all_succeeded");
    const nodeIdsUsed = new Set(planned.report.results.map((r) => r.nodeId));
    expect(nodeIdsUsed.has("mac-a")).toBe(true);
    expect(nodeIdsUsed.has("mac-b")).toBe(true);

    // 4. Secret redaction in worker output
    const leakRes = await daemonA.sendTask({
      nodeId: "mac-b",
      agentId: "mock-dsh-b",
      prompt: "LEAK_SECRET",
    });
    expect(leakRes.status).toBe("completed");
    expect(leakRes.output).toContain("[REDACTED]");
    expect(leakRes.output).not.toContain("sk-testsecret1234567890abcdef");

    // 5. HITL ask rejection
    const rejectedRes = await daemonA.sendTask({
      nodeId: "mac-b",
      agentId: "guarded-agent-b",
      prompt: "run sensitive action",
    });
    expect(rejectedRes.status).toBe("rejected");
    expect(rejectedRes.error).toContain("Denied by user");

    // 6. Path traversal / outside allowlist denied
    const deniedPathRes = await daemonA.sendTask({
      nodeId: "mac-b",
      agentId: "mock-dsh-b",
      prompt: "read outside",
      workspaceHint: outsideDir,
    });
    expect(deniedPathRes.status).toBe("rejected");
    expect(deniedPathRes.error).toContain("allowedPaths");

    // 7. Control IPC HTTP API works end-to-end
    const agentsHttp = await fetch(`${infoA.controlUrl}/api/agents`);
    expect(agentsHttp.status).toBe(200);
    const agentsJson = (await agentsHttp.json()) as { nodes: Array<{ nodeId: string }> };
    expect(agentsJson.nodes.map((n) => n.nodeId).sort()).toEqual(["mac-a", "mac-b"]);
  });
});
