import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { generateRoomSecret } from "@agent-mesh/protocol";
import { MeshDaemon, type ActivitySnapshot, type DaemonConfig } from "../index.js";

const MOCK_WORKER_SCRIPT = `
let data = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => (data += c));
process.stdin.on("end", () => {
  process.stdout.write("[" + (process.env.MOCK_NODE || "node") + "] reply: " + data.trim().replace(/\\n+/g, " | "));
});
`;

async function waitFor<T>(fn: () => Promise<T | null | undefined>, timeoutMs = 8000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error("Timed out waiting for condition");
}

describe("@agent-mesh/daemon iPhone mobile console & cross-node activity sync", () => {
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

  it("enforces auth, syncs Mac B activity via E2EE, streams SSE with single-use tickets, and dispatches async requests from iPhone", async () => {
    const dirA = makeTempDir("mesh-mob-a-");
    const dirB = makeTempDir("mesh-mob-b-");
    const roomSecret = generateRoomSecret();
    const mobileToken = "mobile-secret-token-xyz123";
    const roomId = "mobile-room-e2e";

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
      room: { id: roomId, secret: roomSecret },
      control: { host: "127.0.0.1", port: 0 },
      mobile: { enabled: true, token: mobileToken },
      security: {
        e2ee: true,
        defaultPermissionMode: "readonly",
        redactSecrets: true,
        maxOutputBytes: 65536,
        approvalTimeoutSec: 30,
      },
      agents: [
        {
          id: "codex-a",
          adapter: "cli-subprocess",
          command: process.execPath,
          args: ["-e", MOCK_WORKER_SCRIPT],
          inputMode: "stdin",
          cwd: dirA,
          allowedPaths: [dirA],
          tags: ["coding", "review"],
          permissionMode: "readonly",
          maxConcurrency: 2,
          timeoutSec: 30,
        },
      ],
    };

    const daemonA = new MeshDaemon({ config: configA });
    daemons.push(daemonA);
    const infoA = await daemonA.start();
    const mobileBase = infoA.hubUrl.replace(/^ws:/, "http:").replace(/\/ws$/, "");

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
      room: { id: roomId, secret: roomSecret },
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
          id: "dsh-b",
          adapter: "cli-subprocess",
          command: process.execPath,
          args: ["-e", MOCK_WORKER_SCRIPT],
          inputMode: "stdin",
          cwd: dirB,
          allowedPaths: [dirB],
          tags: ["analysis", "review"],
          permissionMode: "readonly",
          maxConcurrency: 2,
          timeoutSec: 30,
        },
      ],
    };

    const daemonB = new MeshDaemon({ config: configB });
    daemons.push(daemonB);
    await daemonB.start();

    await daemonA.waitForPeerManifest("mac-b");
    await daemonB.waitForPeerManifest("mac-a");

    // 1. Public shell returns HTML without leaking node names or secrets
    const indexRes = await fetch(`${mobileBase}/`);
    expect(indexRes.status).toBe(200);
    const html = await indexRes.text();
    expect(html).toContain("apple-mobile-web-app-capable");
    expect(html).not.toContain(roomSecret);
    expect(html).not.toContain(mobileToken);
    expect(html).not.toContain("Friend Mac B");

    const unauthActivity = await fetch(`${mobileBase}/api/mobile/activity`);
    expect(unauthActivity.status).toBe(401);

    // 2. Wrong token login returns 401; valid token returns HttpOnly cookie + sessionToken
    const badLogin = await fetch(`${mobileBase}/api/mobile/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: "wrong-token-attempt" }),
    });
    expect(badLogin.status).toBe(401);

    const okLogin = await fetch(`${mobileBase}/api/mobile/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: mobileToken }),
    });
    expect(okLogin.status).toBe(200);
    const setCookie = okLogin.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("am_session=");
    const { sessionToken } = (await okLogin.json()) as { sessionToken: string };
    expect(sessionToken.length).toBeGreaterThan(20);
    const authHeaders = {
      authorization: `Bearer ${sessionToken}`,
      "content-type": "application/json",
    };

    // 3. Cross-node E2EE activity sync: Mac B executes a local task and a dual-node plan
    const macBLocal = await daemonB.sendTask({
      nodeId: "mac-b",
      agentId: "dsh-b",
      prompt: "MAC_B_LOCAL_TASK_SYNC_CHECK",
    });
    expect(macBLocal.status).toBe("completed");

    const macBPlan = await daemonB.planAndDispatch("MAC_B_BATCH_SYNC_GOAL");
    expect(macBPlan.report.status).toBe("all_succeeded");

    const syncedData = await waitFor<{ activity: ActivitySnapshot }>(async () => {
      const r = await fetch(`${mobileBase}/api/mobile/activity`, { headers: authHeaders });
      if (!r.ok) return null;
      const json = (await r.json()) as { activity: ActivitySnapshot };
      const hasLocal = json.activity.standaloneTasks.some((t) =>
        t.prompt.includes("MAC_B_LOCAL_TASK_SYNC_CHECK"),
      );
      const hasBatch = json.activity.batches.some(
        (b) => b.goal === "MAC_B_BATCH_SYNC_GOAL" && b.status === "all_succeeded",
      );
      return hasLocal && hasBatch ? json : null;
    });
    expect(syncedData.activity.standaloneTasks.length).toBeGreaterThanOrEqual(1);
    expect(syncedData.activity.batches.length).toBeGreaterThanOrEqual(1);

    // 4. Single-use SSE ticket & live event stream + async iPhone plan dispatch
    const ticketRes = await fetch(`${mobileBase}/api/mobile/sse-ticket`, {
      method: "POST",
      headers: authHeaders,
    });
    expect(ticketRes.status).toBe(200);
    const { ticket } = (await ticketRes.json()) as { ticket: string };

    const sseAbort = new AbortController();
    const sseRes = await fetch(`${mobileBase}/api/mobile/events?ticket=${encodeURIComponent(ticket)}`, {
      signal: sseAbort.signal,
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");

    // Reusing the same ticket must be rejected (401)
    const replayRes = await fetch(`${mobileBase}/api/mobile/events?ticket=${encodeURIComponent(ticket)}`);
    expect(replayRes.status).toBe(401);

    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = "";
    const collectUntilBatchCompleted = async (targetBatchId: string) => {
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline) {
        const { done, value } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
        const blocks = sseBuffer.split("\n\n");
        sseBuffer = blocks.pop() ?? "";
        for (const block of blocks) {
          if (!block.startsWith("event: activity")) continue;
          const dataLine = block.split("\n").find((l) => l.startsWith("data:"));
          if (!dataLine) continue;
          try {
            const payload = JSON.parse(dataLine.slice(5).trim()) as {
              event?: { batchId?: string; kind?: string };
            };
            if (payload.event?.batchId === targetBatchId && payload.event?.kind === "batch.completed") {
              return true;
            }
          } catch {
            // ignore incomplete frame
          }
        }
      }
      return false;
    };

    try {
      const planRes = await fetch(`${mobileBase}/api/mobile/dispatch/plan`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ goal: "iPhone remote dual-node check", async: true }),
      });
      expect(planRes.status).toBe(202);
      const { batchId } = (await planRes.json()) as { accepted: boolean; batchId: string };
      expect(await collectUntilBatchCompleted(batchId)).toBe(true);

      // Verify both mac-a and mac-b results recorded under initiator "iphone"
      const afterPlan = await (
        await fetch(`${mobileBase}/api/mobile/activity`, { headers: authHeaders })
      ).json() as { activity: ActivitySnapshot };
      const iphoneBatch = afterPlan.activity.batches.find((b) => b.batchId === batchId);
      expect(iphoneBatch?.initiator).toBe("iphone");
      expect(iphoneBatch?.status).toBe("all_succeeded");
      expect(iphoneBatch?.tasks.map((t) => t.nodeId).sort()).toEqual(["mac-a", "mac-b"]);
    } finally {
      sseAbort.abort();
      await reader.cancel().catch(() => {});
    }

    // 5. Direct single task from iPhone targeting Mac B
    const singleRes = await fetch(`${mobileBase}/api/mobile/dispatch/task`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        nodeId: "mac-b",
        agentId: "dsh-b",
        prompt: "IPHONE_DIRECT_TO_MAC_B",
        async: true,
      }),
    });
    expect(singleRes.status).toBe(202);
    const { taskId } = (await singleRes.json()) as { taskId: string };

    const completedTask = await waitFor(async () => {
      const json = (await (
        await fetch(`${mobileBase}/api/mobile/activity`, { headers: authHeaders })
      ).json()) as { activity: ActivitySnapshot };
      const found = json.activity.standaloneTasks.find(
        (t) => t.taskId === taskId && t.state === "completed",
      );
      return found ?? null;
    });
    expect(completedTask.initiator).toBe("iphone");
    expect(completedTask.nodeId).toBe("mac-b");
    expect(completedTask.result?.output).toContain("IPHONE_DIRECT_TO_MAC_B");
  });

  it("rate-limits repeated failed mobile logins with 429", async () => {
    const dirA = makeTempDir("mesh-rl-");
    const daemonA = new MeshDaemon({
      config: {
        node: { id: "mac-rl", displayName: "RL Host", isHackintosh: true },
        hub: {
          enabled: true,
          listenHost: "127.0.0.1",
          listenPort: 0,
          url: "ws://127.0.0.1:0/ws",
          fallbackUrls: [],
          heartbeatIntervalSec: 15,
        },
        room: { id: "rl-room", secret: generateRoomSecret() },
        control: { host: "127.0.0.1", port: 0 },
        mobile: { enabled: true, token: "correct-super-token-123" },
        security: {
          e2ee: true,
          defaultPermissionMode: "readonly",
          redactSecrets: true,
          maxOutputBytes: 65536,
          approvalTimeoutSec: 30,
        },
        agents: [
          {
            id: "a1",
            adapter: "cli-subprocess",
            command: process.execPath,
            args: ["-e", MOCK_WORKER_SCRIPT],
            inputMode: "stdin",
            cwd: dirA,
            allowedPaths: [dirA],
            tags: [],
            permissionMode: "readonly",
            maxConcurrency: 1,
            timeoutSec: 10,
          },
        ],
      },
    });
    daemons.push(daemonA);
    const infoA = await daemonA.start();
    const base = infoA.hubUrl.replace(/^ws:/, "http:").replace(/\/ws$/, "");

    for (let i = 0; i < 10; i++) {
      const r = await fetch(`${base}/api/mobile/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: "nope" }),
      });
      expect(r.status).toBe(401);
    }
    const blocked = await fetch(`${base}/api/mobile/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: "correct-super-token-123" }),
    });
    expect(blocked.status).toBe(429);
  });
});
