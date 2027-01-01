import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket, WebSocketServer } from "ws";
import {
  ControlMessageSchema,
  PROTOCOL_VERSION,
  generateChallenge,
  verifyAuthProof,
  type ControlMessage,
  type EnvelopeForwardMessage,
  type RelayErrorCode,
} from "@agent-mesh/protocol";

export interface MeshHubOptions {
  host?: string;
  port?: number;
  roomSecrets: Record<string, string>;
  heartbeatTimeoutMs?: number;
  authTimeoutMs?: number;
  maxPayloadBytes?: number;
  httpHandler?: (
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ) => boolean | Promise<boolean>;
  onForward?: (msg: EnvelopeForwardMessage, raw: string) => void;
  logger?: (level: "info" | "warn" | "error", msg: string) => void;
}

export interface MeshHubAddress {
  host: string;
  port: number;
  wsUrl: string;
}

interface PeerEntry {
  roomId: string;
  nodeId: string;
  displayName: string;
  exchangePubKey: string;
  socket: WebSocket;
  lastSeenAt: number;
}

export class MeshHub {
  private readonly host: string;
  private readonly requestedPort: number;
  private readonly roomSecrets: Map<string, string>;
  private readonly heartbeatTimeoutMs: number;
  private readonly authTimeoutMs: number;
  private readonly maxPayloadBytes: number;
  private readonly httpHandler?: (
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ) => boolean | Promise<boolean>;
  private readonly onForward?: (msg: EnvelopeForwardMessage, raw: string) => void;
  private readonly log: (level: "info" | "warn" | "error", msg: string) => void;

  private readonly rooms = new Map<string, Map<string, PeerEntry>>();
  private server: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private sweepTimer: NodeJS.Timeout | null = null;
  private startedAtMs = 0;

  constructor(options: MeshHubOptions) {
    this.host = options.host ?? "127.0.0.1";
    this.requestedPort = options.port ?? 8787;
    this.roomSecrets = new Map(Object.entries(options.roomSecrets));
    this.heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? 90_000;
    this.authTimeoutMs = options.authTimeoutMs ?? 10_000;
    this.maxPayloadBytes = options.maxPayloadBytes ?? 4 * 1024 * 1024;
    this.httpHandler = options.httpHandler;
    this.onForward = options.onForward;
    this.log = options.logger ?? (() => {});
  }

  async start(): Promise<MeshHubAddress> {
    if (this.server) {
      throw new Error("MeshHub is already running");
    }
    this.startedAtMs = Date.now();

    const server = http.createServer((req, res) => {
      if (req.method === "GET" && req.url === "/health") {
        let peerCount = 0;
        for (const room of this.rooms.values()) {
          peerCount += room.size;
        }
        const body = JSON.stringify({
          ok: true,
          rooms: this.rooms.size,
          peers: peerCount,
          uptimeSec: Math.floor((Date.now() - this.startedAtMs) / 1000),
        });
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(body);
        return;
      }

      if (this.httpHandler) {
        Promise.resolve(this.httpHandler(req, res))
          .then((handled) => {
            if (!handled && !res.headersSent && !res.writableEnded) {
              res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
              res.end("Not Found");
            }
          })
          .catch((err) => {
            this.log("error", `HTTP handler error: ${err instanceof Error ? err.message : String(err)}`);
            if (!res.headersSent && !res.writableEnded) {
              res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
              res.end(JSON.stringify({ error: "Internal Server Error" }));
            }
          });
        return;
      }

      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Not Found");
    });

    const wss = new WebSocketServer({
      server,
      path: "/ws",
      maxPayload: this.maxPayloadBytes,
    });

    wss.on("connection", (socket) => this.handleConnection(socket));

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(this.requestedPort, this.host, () => {
        server.removeListener("error", reject);
        resolve();
      });
    });

    this.server = server;
    this.wss = wss;

    const sweepIntervalMs = Math.max(1000, Math.min(15_000, Math.floor(this.heartbeatTimeoutMs / 2)));
    this.sweepTimer = setInterval(() => this.sweepStalePeers(), sweepIntervalMs);
    this.sweepTimer.unref();

    const addr = server.address() as AddressInfo;
    const hostForUrl = addr.address.includes(":") ? `[${addr.address}]` : addr.address;
    const wsUrl = `ws://${hostForUrl}:${addr.port}/ws`;
    this.log("info", `MeshHub listening on ${wsUrl} (rooms=${this.roomSecrets.size})`);
    return { host: addr.address, port: addr.port, wsUrl };
  }

  async stop(): Promise<void> {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }

    if (this.wss) {
      for (const client of this.wss.clients) {
        try {
          client.terminate();
        } catch {
          // ignore close errors during shutdown
        }
      }
      await new Promise<void>((resolve) => {
        this.wss!.close(() => resolve());
      });
      this.wss = null;
    }

    if (this.server) {
      await new Promise<void>((resolve) => {
        this.server!.close(() => resolve());
      });
      this.server = null;
    }
    this.rooms.clear();
  }

  private handleConnection(socket: WebSocket): void {
    const challenge = generateChallenge();
    let peer: PeerEntry | null = null;
    let authDone = false;

    const authTimer = setTimeout(() => {
      if (!authDone) {
        this.sendError(socket, "UNAUTHORIZED", "Authentication challenge timed out");
        socket.close(4001, "Unauthorized");
      }
    }, this.authTimeoutMs);
    authTimer.unref();

    this.sendControl(socket, {
      version: PROTOCOL_VERSION,
      msgId: randomUUID(),
      timestamp: new Date().toISOString(),
      type: "auth.challenge",
      challenge,
    });

    socket.on("message", (data, isBinary) => {
      if (isBinary) {
        this.sendError(socket, "INVALID_SCHEMA", "Binary frames are not supported");
        return;
      }
      const raw = data.toString("utf8");
      let parsed: ControlMessage;
      try {
        const json: unknown = JSON.parse(raw);
        parsed = ControlMessageSchema.parse(json);
      } catch {
        this.sendError(socket, "INVALID_SCHEMA", "Invalid control envelope");
        if (!authDone) {
          socket.close(4001, "Unauthorized");
        }
        return;
      }

      if (!authDone) {
        if (parsed.type !== "node.register") {
          this.sendError(socket, "UNAUTHORIZED", "First frame must be node.register", parsed.msgId);
          socket.close(4001, "Unauthorized");
          return;
        }
        const secret = this.roomSecrets.get(parsed.roomId);
        if (!secret) {
          this.sendError(socket, "ROOM_NOT_FOUND", `Unknown room: ${parsed.roomId}`, parsed.msgId);
          socket.close(4001, "Unauthorized");
          return;
        }
        const valid = verifyAuthProof(
          secret,
          parsed.roomId,
          parsed.nodeId,
          challenge,
          parsed.exchangePubKey,
          parsed.authProof,
        );
        if (!valid) {
          this.log("warn", `Rejected unauthorized registration for node=${parsed.nodeId} room=${parsed.roomId}`);
          this.sendError(socket, "UNAUTHORIZED", "Invalid room authentication proof", parsed.msgId);
          socket.close(4001, "Unauthorized");
          return;
        }

        authDone = true;
        clearTimeout(authTimer);

        const room = this.getOrCreateRoom(parsed.roomId);
        const existing = room.get(parsed.nodeId);
        if (existing && existing.socket !== socket) {
          try {
            existing.socket.close(4000, "Replaced by newer connection");
          } catch {
            // ignore
          }
        }

        peer = {
          roomId: parsed.roomId,
          nodeId: parsed.nodeId,
          displayName: parsed.displayName,
          exchangePubKey: parsed.exchangePubKey,
          socket,
          lastSeenAt: Date.now(),
        };
        room.set(parsed.nodeId, peer);

        this.sendControl(socket, {
          version: PROTOCOL_VERSION,
          msgId: randomUUID(),
          timestamp: new Date().toISOString(),
          type: "node.registered",
          roomId: parsed.roomId,
          nodeId: parsed.nodeId,
        });
        this.log("info", `Node connected: ${parsed.nodeId} (room=${parsed.roomId}, peers=${room.size})`);
        this.broadcastRoster(parsed.roomId);
        return;
      }

      if (!peer) return;
      peer.lastSeenAt = Date.now();

      if (parsed.type === "node.heartbeat") {
        if (parsed.roomId !== peer.roomId || parsed.nodeId !== peer.nodeId) {
          this.sendError(socket, "UNAUTHORIZED", "Heartbeat identity mismatch", parsed.msgId);
        }
        return;
      }

      if (parsed.type === "envelope.forward") {
        if (parsed.roomId !== peer.roomId || parsed.fromNodeId !== peer.nodeId) {
          this.sendError(socket, "UNAUTHORIZED", "Envelope identity spoofing blocked", parsed.msgId);
          return;
        }
        const room = this.rooms.get(peer.roomId);
        const target = room?.get(parsed.toNodeId);
        if (!target || target.socket.readyState !== WebSocket.OPEN) {
          this.sendError(socket, "PEER_OFFLINE", `Target node offline: ${parsed.toNodeId}`, parsed.msgId);
          return;
        }
        this.onForward?.(parsed, raw);
        target.socket.send(raw);
      }
    });

    socket.on("close", () => {
      clearTimeout(authTimer);
      if (!peer) return;
      const room = this.rooms.get(peer.roomId);
      if (!room) return;
      const current = room.get(peer.nodeId);
      if (current?.socket === socket) {
        room.delete(peer.nodeId);
        this.log("info", `Node disconnected: ${peer.nodeId} (room=${peer.roomId}, peers=${room.size})`);
        if (room.size === 0) {
          this.rooms.delete(peer.roomId);
        } else {
          this.broadcastRoster(peer.roomId);
        }
      }
    });

    socket.on("error", () => {
      // handled by close event
    });
  }

  private getOrCreateRoom(roomId: string): Map<string, PeerEntry> {
    let room = this.rooms.get(roomId);
    if (!room) {
      room = new Map<string, PeerEntry>();
      this.rooms.set(roomId, room);
    }
    return room;
  }

  private broadcastRoster(roomId: string): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    const peers = Array.from(room.values()).map((entry) => ({
      nodeId: entry.nodeId,
      displayName: entry.displayName,
      exchangePubKey: entry.exchangePubKey,
      online: entry.socket.readyState === WebSocket.OPEN,
      lastSeenAt: new Date(entry.lastSeenAt).toISOString(),
    }));
    const roster: ControlMessage = {
      version: PROTOCOL_VERSION,
      msgId: randomUUID(),
      timestamp: new Date().toISOString(),
      type: "node.roster",
      roomId,
      peers,
    };
    const serialized = JSON.stringify(roster);
    for (const entry of room.values()) {
      if (entry.socket.readyState === WebSocket.OPEN) {
        entry.socket.send(serialized);
      }
    }
  }

  private sweepStalePeers(): void {
    const now = Date.now();
    for (const [roomId, room] of this.rooms.entries()) {
      let changed = false;
      for (const [nodeId, entry] of room.entries()) {
        if (now - entry.lastSeenAt > this.heartbeatTimeoutMs) {
          this.log("warn", `Heartbeat timed out for node=${nodeId} room=${roomId}`);
          try {
            entry.socket.terminate();
          } catch {
            // ignore
          }
          room.delete(nodeId);
          changed = true;
        }
      }
      if (room.size === 0) {
        this.rooms.delete(roomId);
      } else if (changed) {
        this.broadcastRoster(roomId);
      }
    }
  }

  private sendControl(socket: WebSocket, msg: ControlMessage): void {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(msg));
    }
  }

  private sendError(
    socket: WebSocket,
    code: RelayErrorCode,
    message: string,
    refMsgId?: string,
  ): void {
    this.sendControl(socket, {
      version: PROTOCOL_VERSION,
      msgId: randomUUID(),
      timestamp: new Date().toISOString(),
      type: "error",
      code,
      message,
      ...(refMsgId ? { refMsgId } : {}),
    });
  }
}
