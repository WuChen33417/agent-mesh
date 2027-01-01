import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type http from "node:http";
import { z } from "zod";
import {
  BatchSubtaskInputSchema,
  PermissionModeSchema,
  type ActivityEvent,
} from "@agent-mesh/protocol";
import type { MeshDaemon } from "./daemon.js";
import { renderManifestJson, renderMobileHtml, renderTouchIconSvg } from "./mobile-ui.js";

const LoginBodySchema = z.object({
  token: z.string().min(1),
});

const SendTaskBodySchema = z.object({
  nodeId: z.string().min(1),
  agentId: z.string().min(1),
  prompt: z.string().min(1),
  requestedMode: PermissionModeSchema.optional(),
  timeoutSec: z.number().int().positive().optional(),
  expectDiff: z.boolean().optional(),
  workspaceHint: z.string().optional(),
  async: z.boolean().optional(),
});

const DispatchBatchBodySchema = z.object({
  goal: z.string().optional(),
  tasks: z.array(BatchSubtaskInputSchema).min(1),
  async: z.boolean().optional(),
});

const PlanBodySchema = z.object({
  goal: z.string().min(1),
  preferredNodes: z.array(z.string()).optional(),
  async: z.boolean().optional(),
});

const CancelBodySchema = z.object({
  reason: z.string().optional(),
});

const SESSION_COOKIE_NAME = "am_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SSE_TICKET_TTL_MS = 30_000;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_FAILS = 10;

function sha256Digest(input: string): Buffer {
  return createHash("sha256").update(input, "utf8").digest();
}

function safeTokenEquals(a: string, b: string): boolean {
  return timingSafeEqual(sha256Digest(a), sha256Digest(b));
}

function parseCookies(header: string | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!header) return map;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) map.set(key, decodeURIComponent(val));
  }
  return map;
}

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

function applySecurityHeaders(res: http.ServerResponse, isApi: boolean): void {
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("x-frame-options", "DENY");
  res.setHeader("referrer-policy", "no-referrer");
  if (isApi) {
    res.setHeader("cache-control", "no-store");
  }
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  applySecurityHeaders(res, true);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

export interface MobileWebHandlerOptions {
  daemon: MeshDaemon;
  requireAuth: boolean;
  token?: string;
}

export class MobileWebHandler {
  private readonly daemon: MeshDaemon;
  private readonly requireAuth: boolean;
  private readonly token?: string;

  private readonly sessions = new Map<string, number>();
  private readonly sseTickets = new Map<string, number>();
  private readonly failedLogins = new Map<string, { count: number; resetAt: number }>();
  private readonly sseClients = new Set<http.ServerResponse>();

  private readonly unsubscribeActivity: () => void;
  private readonly unsubscribeRoster: () => void;
  private readonly keepaliveTimer: NodeJS.Timeout;

  constructor(options: MobileWebHandlerOptions) {
    this.daemon = options.daemon;
    this.requireAuth = options.requireAuth;
    this.token = options.token;

    this.unsubscribeActivity = this.daemon.subscribeActivity((event: ActivityEvent) => {
      this.broadcastSse("activity", {
        event,
        activity: this.daemon.getActivitySnapshot(),
      });
    });

    this.unsubscribeRoster = this.daemon.subscribeRoster(() => {
      this.broadcastSse("roster", {
        health: this.daemon.getHealth(),
        nodes: this.daemon.listOnlineAgents({ onlineOnly: true }),
      });
    });

    this.keepaliveTimer = setInterval(() => {
      this.pruneExpired();
      for (const res of this.sseClients) {
        if (!res.writableEnded) {
          res.write(": ping\n\n");
        }
      }
    }, 20_000);
    this.keepaliveTimer.unref();
  }

  close(): void {
    clearInterval(this.keepaliveTimer);
    this.unsubscribeActivity();
    this.unsubscribeRoster();
    for (const res of this.sseClients) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
    this.sseClients.clear();
  }

  async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<boolean> {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = reqUrl.pathname;
    const method = req.method ?? "GET";

    // Static public PWA assets (zero private data)
    if (method === "GET" && (pathname === "/" || pathname === "/app")) {
      applySecurityHeaders(res, false);
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(renderMobileHtml());
      return true;
    }

    if (method === "GET" && pathname === "/manifest.webmanifest") {
      applySecurityHeaders(res, false);
      res.writeHead(200, { "content-type": "application/manifest+json; charset=utf-8" });
      res.end(renderManifestJson());
      return true;
    }

    if (method === "GET" && pathname === "/apple-touch-icon.svg") {
      applySecurityHeaders(res, false);
      res.writeHead(200, { "content-type": "image/svg+xml; charset=utf-8" });
      res.end(renderTouchIconSvg());
      return true;
    }

    if (!pathname.startsWith("/api/mobile/")) {
      return false;
    }

    try {
      if (method === "GET" && pathname === "/api/mobile/auth-status") {
        sendJson(res, 200, {
          requireAuth: this.requireAuth,
          authenticated: this.isAuthenticated(req),
        });
        return true;
      }

      if (method === "POST" && pathname === "/api/mobile/login") {
        if (!this.requireAuth || !this.token) {
          sendJson(res, 200, { ok: true, sessionToken: "" });
          return true;
        }
        const ip = req.socket.remoteAddress ?? "unknown";
        if (this.isRateLimited(ip)) {
          sendJson(res, 429, { error: "登录尝试过于频繁，请 5 分钟后再试" });
          return true;
        }
        const body = LoginBodySchema.parse(await readJsonBody(req));
        if (!safeTokenEquals(body.token, this.token)) {
          this.recordFailedLogin(ip);
          sendJson(res, 401, { error: "访问令牌不正确" });
          return true;
        }
        this.failedLogins.delete(ip);
        const sessionToken = randomBytes(32).toString("base64url");
        this.sessions.set(sessionToken, Date.now() + SESSION_TTL_MS);
        res.setHeader(
          "set-cookie",
          `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionToken)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
        );
        sendJson(res, 200, { ok: true, sessionToken });
        return true;
      }

      if (method === "POST" && pathname === "/api/mobile/logout") {
        const cookieToken = parseCookies(req.headers.cookie).get(SESSION_COOKIE_NAME);
        if (cookieToken) this.sessions.delete(cookieToken);
        const bearer = this.extractBearer(req);
        if (bearer) this.sessions.delete(bearer);
        res.setHeader(
          "set-cookie",
          `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`,
        );
        sendJson(res, 200, { ok: true });
        return true;
      }

      // SSE stream accepts either normal session auth OR single-use ticket
      if (method === "GET" && pathname === "/api/mobile/events") {
        const ticket = reqUrl.searchParams.get("ticket");
        const ticketOk = ticket ? this.consumeSseTicket(ticket) : false;
        if (this.requireAuth && !ticketOk && !this.isAuthenticated(req)) {
          sendJson(res, 401, { error: "Unauthorized" });
          return true;
        }
        this.openSseStream(req, res);
        return true;
      }

      // All remaining /api/mobile/* routes require authentication when enabled
      if (this.requireAuth && !this.isAuthenticated(req)) {
        sendJson(res, 401, { error: "Unauthorized" });
        return true;
      }

      if (method === "POST" && pathname === "/api/mobile/sse-ticket") {
        const ticket = randomBytes(24).toString("base64url");
        this.sseTickets.set(ticket, Date.now() + SSE_TICKET_TTL_MS);
        sendJson(res, 200, { ticket });
        return true;
      }

      if (method === "GET" && pathname === "/api/mobile/activity") {
        sendJson(res, 200, {
          health: this.daemon.getHealth(),
          nodes: this.daemon.listOnlineAgents({ onlineOnly: true }),
          activity: this.daemon.getActivitySnapshot(),
        });
        return true;
      }

      if (method === "POST" && pathname === "/api/mobile/dispatch/task") {
        const body = SendTaskBodySchema.parse(await readJsonBody(req));
        const isAsync = body.async !== false;
        const taskId = `task-${randomUUID().slice(0, 8)}`;
        const promise = this.daemon.sendTask({
          taskId,
          nodeId: body.nodeId,
          agentId: body.agentId,
          prompt: body.prompt,
          requestedMode: body.requestedMode,
          timeoutSec: body.timeoutSec,
          expectDiff: body.expectDiff,
          workspaceHint: body.workspaceHint,
          initiator: "iphone",
        });
        if (isAsync) {
          void promise.catch(() => {});
          sendJson(res, 202, { accepted: true, taskId });
        } else {
          const result = await promise;
          sendJson(res, 200, result);
        }
        return true;
      }

      if (method === "POST" && pathname === "/api/mobile/dispatch/batch") {
        const body = DispatchBatchBodySchema.parse(await readJsonBody(req));
        const isAsync = body.async !== false;
        const batchId = `batch-${randomUUID().slice(0, 8)}`;
        const promise = this.daemon.dispatchBatch(body.tasks, {
          goal: body.goal,
          batchId,
          initiator: "iphone",
          planMode: "lead",
        });
        if (isAsync) {
          void promise.catch(() => {});
          sendJson(res, 202, { accepted: true, batchId });
        } else {
          const report = await promise;
          sendJson(res, 200, report);
        }
        return true;
      }

      if (method === "POST" && pathname === "/api/mobile/dispatch/plan") {
        const body = PlanBodySchema.parse(await readJsonBody(req));
        const isAsync = body.async !== false;
        const batchId = `batch-${randomUUID().slice(0, 8)}`;
        const promise = this.daemon.planAndDispatch(body.goal, {
          preferredNodes: body.preferredNodes,
          batchId,
          initiator: "iphone",
        });
        if (isAsync) {
          void promise.catch(() => {});
          sendJson(res, 202, { accepted: true, batchId });
        } else {
          const result = await promise;
          sendJson(res, 200, result);
        }
        return true;
      }

      const cancelMatch = /^\/api\/mobile\/tasks\/([^/]+)\/cancel$/.exec(pathname);
      if (method === "POST" && cancelMatch) {
        const id = decodeURIComponent(cancelMatch[1]!);
        const body = CancelBodySchema.parse(await readJsonBody(req));
        const outcome = await this.daemon.cancelTask(id, body.reason);
        sendJson(res, 200, outcome);
        return true;
      }

      sendJson(res, 404, { error: `Route not found: ${method} ${pathname}` });
      return true;
    } catch (err) {
      if (err instanceof z.ZodError) {
        sendJson(res, 400, { error: "Validation failed", details: err.issues });
        return true;
      }
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
      return true;
    }
  }

  private openSseStream(req: http.IncomingMessage, res: http.ServerResponse): void {
    applySecurityHeaders(res, true);
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    res.flushHeaders?.();

    this.sseClients.add(res);
    req.once("close", () => {
      this.sseClients.delete(res);
    });

    const snapshot = {
      health: this.daemon.getHealth(),
      nodes: this.daemon.listOnlineAgents({ onlineOnly: true }),
      activity: this.daemon.getActivitySnapshot(),
    };
    res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
  }

  private broadcastSse(eventName: string, payload: unknown): void {
    if (this.sseClients.size === 0) return;
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of this.sseClients) {
      if (!res.writableEnded) {
        res.write(frame);
      }
    }
  }

  private extractBearer(req: http.IncomingMessage): string | undefined {
    const auth = req.headers.authorization;
    if (!auth || !auth.startsWith("Bearer ")) return undefined;
    return auth.slice(7).trim() || undefined;
  }

  private isAuthenticated(req: http.IncomingMessage): boolean {
    if (!this.requireAuth) return true;
    const now = Date.now();

    const cookieToken = parseCookies(req.headers.cookie).get(SESSION_COOKIE_NAME);
    if (cookieToken) {
      const exp = this.sessions.get(cookieToken);
      if (exp && exp > now) return true;
      if (exp) this.sessions.delete(cookieToken);
    }

    const bearer = this.extractBearer(req);
    if (bearer) {
      const exp = this.sessions.get(bearer);
      if (exp && exp > now) return true;
      if (exp) this.sessions.delete(bearer);
      if (this.token && safeTokenEquals(bearer, this.token)) return true;
    }
    return false;
  }

  private consumeSseTicket(ticket: string): boolean {
    const exp = this.sseTickets.get(ticket);
    if (!exp) return false;
    this.sseTickets.delete(ticket);
    return exp > Date.now();
  }

  private isRateLimited(ip: string): boolean {
    const entry = this.failedLogins.get(ip);
    if (!entry) return false;
    if (entry.resetAt <= Date.now()) {
      this.failedLogins.delete(ip);
      return false;
    }
    return entry.count >= RATE_LIMIT_MAX_FAILS;
  }

  private recordFailedLogin(ip: string): void {
    const now = Date.now();
    const entry = this.failedLogins.get(ip);
    if (!entry || entry.resetAt <= now) {
      this.failedLogins.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
      return;
    }
    entry.count += 1;
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [k, exp] of this.sessions.entries()) {
      if (exp <= now) this.sessions.delete(k);
    }
    for (const [k, exp] of this.sseTickets.entries()) {
      if (exp <= now) this.sseTickets.delete(k);
    }
    for (const [ip, entry] of this.failedLogins.entries()) {
      if (entry.resetAt <= now) this.failedLogins.delete(ip);
    }
  }
}
