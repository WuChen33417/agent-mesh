import http from "node:http";
import type { AddressInfo } from "node:net";
import { z } from "zod";
import { BatchSubtaskInputSchema, PermissionModeSchema } from "@agent-mesh/protocol";
import type { MeshDaemon } from "./daemon.js";
import type { MobileWebHandler } from "./mobile-handler.js";

const SendTaskBodySchema = z.object({
  nodeId: z.string().min(1),
  agentId: z.string().min(1),
  prompt: z.string().min(1),
  requestedMode: PermissionModeSchema.optional(),
  timeoutSec: z.number().int().positive().optional(),
  expectDiff: z.boolean().optional(),
  workspaceHint: z.string().optional(),
});

const DispatchBatchBodySchema = z.object({
  goal: z.string().optional(),
  tasks: z.array(BatchSubtaskInputSchema).min(1),
});

const PlanBodySchema = z.object({
  goal: z.string().min(1),
  preferredNodes: z.array(z.string()).optional(),
});

const CancelBodySchema = z.object({
  reason: z.string().optional(),
});

function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > 2 * 1024 * 1024) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      if (!text.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

export interface ControlServerOptions {
  host: string;
  port: number;
  token?: string;
  daemon: MeshDaemon;
  mobileHandler?: MobileWebHandler;
}

export class ControlServer {
  private readonly host: string;
  private readonly requestedPort: number;
  private readonly token?: string;
  private readonly daemon: MeshDaemon;
  private readonly mobileHandler?: MobileWebHandler;
  private server: http.Server | null = null;

  constructor(options: ControlServerOptions) {
    this.host = options.host;
    this.requestedPort = options.port;
    this.token = options.token;
    this.daemon = options.daemon;
    this.mobileHandler = options.mobileHandler;
  }

  async start(): Promise<{ host: string; port: number; url: string }> {
    const server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(this.requestedPort, this.host, () => {
        server.removeListener("error", reject);
        resolve();
      });
    });

    this.server = server;
    const addr = server.address() as AddressInfo;
    const url = `http://${addr.address}:${addr.port}`;
    return { host: addr.address, port: addr.port, url };
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve) => {
      this.server!.close(() => resolve());
    });
    this.server = null;
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    try {
      const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
      const pathname = reqUrl.pathname;

      if (this.mobileHandler && (!pathname.startsWith("/api/") || pathname.startsWith("/api/mobile/"))) {
        const handled = await this.mobileHandler.handle(req, res);
        if (handled) return;
      }

      if (req.method === "GET" && pathname === "/api/health") {
        sendJson(res, 200, this.daemon.getHealth());
        return;
      }

      if (this.token) {
        const auth = req.headers.authorization;
        if (auth !== `Bearer ${this.token}`) {
          sendJson(res, 401, { error: "Unauthorized" });
          return;
        }
      }

      if (req.method === "GET" && pathname === "/api/activity") {
        sendJson(res, 200, {
          health: this.daemon.getHealth(),
          nodes: this.daemon.listOnlineAgents({ onlineOnly: true }),
          activity: this.daemon.getActivitySnapshot(),
        });
        return;
      }

      if (req.method === "GET" && pathname === "/api/agents") {
        const tag = reqUrl.searchParams.get("tag") ?? undefined;
        const onlineOnly = reqUrl.searchParams.get("onlineOnly") !== "false";
        sendJson(res, 200, {
          nodes: this.daemon.listOnlineAgents({ tag, onlineOnly }),
        });
        return;
      }

      if (req.method === "POST" && pathname === "/api/dispatch/task") {
        const body = SendTaskBodySchema.parse(await readJsonBody(req));
        const result = await this.daemon.sendTask(body);
        sendJson(res, 200, result);
        return;
      }

      if (req.method === "POST" && pathname === "/api/dispatch/batch") {
        const body = DispatchBatchBodySchema.parse(await readJsonBody(req));
        const report = await this.daemon.dispatchBatch(body.tasks, { goal: body.goal });
        sendJson(res, 200, report);
        return;
      }

      if (req.method === "POST" && pathname === "/api/dispatch/plan") {
        const body = PlanBodySchema.parse(await readJsonBody(req));
        const result = await this.daemon.planAndDispatch(body.goal, {
          preferredNodes: body.preferredNodes,
        });
        sendJson(res, 200, result);
        return;
      }

      const taskMatch = /^\/api\/tasks\/([^/]+)$/.exec(pathname);
      if (req.method === "GET" && taskMatch) {
        const id = decodeURIComponent(taskMatch[1]!);
        const status = this.daemon.getTaskStatus(id);
        if (!status) {
          sendJson(res, 404, { error: `Task or batch not found: ${id}` });
          return;
        }
        sendJson(res, 200, status);
        return;
      }

      const cancelMatch = /^\/api\/tasks\/([^/]+)\/cancel$/.exec(pathname);
      if (req.method === "POST" && cancelMatch) {
        const id = decodeURIComponent(cancelMatch[1]!);
        const body = CancelBodySchema.parse(await readJsonBody(req));
        const outcome = await this.daemon.cancelTask(id, body.reason);
        sendJson(res, 200, outcome);
        return;
      }

      sendJson(res, 404, { error: `Route not found: ${req.method} ${pathname}` });
    } catch (err) {
      if (err instanceof z.ZodError) {
        sendJson(res, 400, { error: "Validation failed", details: err.issues });
        return;
      }
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
