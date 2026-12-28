import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";
import { afterEach, describe, expect, it } from "vitest";
import {
  ControlMessageSchema,
  PROTOCOL_VERSION,
  buildEnvelopeAad,
  computeAuthProof,
  generateRoomSecret,
  generateX25519KeyPair,
  type ControlMessage,
} from "@agent-mesh/protocol";
import { MeshHub } from "../index.js";

class WsMessageQueue {
  private readonly queue: ControlMessage[] = [];
  private readonly waiters: Array<{
    resolve: (msg: ControlMessage) => void;
    reject: (err: Error) => void;
  }> = [];

  constructor(ws: WebSocket) {
    ws.on("message", (data) => {
      try {
        const msg = ControlMessageSchema.parse(JSON.parse(data.toString("utf8")));
        const waiter = this.waiters.shift();
        if (waiter) {
          waiter.resolve(msg);
        } else {
          this.queue.push(msg);
        }
      } catch (err) {
        const waiter = this.waiters.shift();
        waiter?.reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
    ws.on("error", (err) => {
      const waiter = this.waiters.shift();
      waiter?.reject(err);
    });
  }

  next(): Promise<ControlMessage> {
    const queued = this.queue.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject });
    });
  }
}

async function connectAndAuth(
  wsUrl: string,
  roomId: string,
  nodeId: string,
  secret: string,
): Promise<{ ws: WebSocket; q: WsMessageQueue; pubKey: string; firstRoster: ControlMessage }> {
  const keys = generateX25519KeyPair();
  const ws = new WebSocket(wsUrl);
  const q = new WsMessageQueue(ws);

  const challengeMsg = await q.next();
  expect(challengeMsg.type).toBe("auth.challenge");
  if (challengeMsg.type !== "auth.challenge") {
    throw new Error("Expected auth.challenge");
  }

  const proof = computeAuthProof(secret, roomId, nodeId, challengeMsg.challenge, keys.publicKey);
  ws.send(
    JSON.stringify({
      version: PROTOCOL_VERSION,
      msgId: randomUUID(),
      timestamp: new Date().toISOString(),
      type: "node.register",
      roomId,
      nodeId,
      displayName: nodeId,
      authProof: proof,
      exchangePubKey: keys.publicKey,
    }),
  );

  const registered = await q.next();
  expect(registered.type).toBe("node.registered");
  const firstRoster = await q.next();
  expect(firstRoster.type).toBe("node.roster");
  return { ws, q, pubKey: keys.publicKey, firstRoster };
}

describe("@agent-mesh/relay MeshHub", () => {
  const hubs: MeshHub[] = [];
  const sockets: WebSocket[] = [];

  afterEach(async () => {
    for (const s of sockets.splice(0)) {
      if (s.readyState === WebSocket.OPEN || s.readyState === WebSocket.CONNECTING) {
        s.terminate();
      }
    }
    for (const h of hubs.splice(0)) {
      await h.stop();
    }
  });

  it("serves /health, rejects bad room secret with 4001, forwards envelopes, and reports PEER_OFFLINE", async () => {
    const secret = generateRoomSecret();
    const hub = new MeshHub({
      host: "127.0.0.1",
      port: 0,
      roomSecrets: { "room-a": secret },
    });
    hubs.push(hub);
    const addr = await hub.start();

    const healthRes = await fetch(`http://127.0.0.1:${addr.port}/health`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; rooms: number; peers: number };
    expect(health.ok).toBe(true);

    // Invalid secret must be closed with 4001
    const badWs = new WebSocket(addr.wsUrl);
    sockets.push(badWs);
    const badQ = new WsMessageQueue(badWs);
    const badChallenge = await badQ.next();
    if (badChallenge.type !== "auth.challenge") throw new Error("Expected challenge");
    const badClose = new Promise<number>((resolve) => badWs.once("close", (code) => resolve(code)));
    const badKeys = generateX25519KeyPair();
    badWs.send(
      JSON.stringify({
        version: PROTOCOL_VERSION,
        msgId: randomUUID(),
        timestamp: new Date().toISOString(),
        type: "node.register",
        roomId: "room-a",
        nodeId: "intruder",
        displayName: "Intruder",
        authProof: computeAuthProof("wrong", "room-a", "intruder", badChallenge.challenge, badKeys.publicKey),
        exchangePubKey: badKeys.publicKey,
      }),
    );
    expect(await badClose).toBe(4001);

    // Authenticate node A and node B
    const a = await connectAndAuth(addr.wsUrl, "room-a", "mac-a", secret);
    sockets.push(a.ws);
    const b = await connectAndAuth(addr.wsUrl, "room-a", "mac-b", secret);
    sockets.push(b.ws);
    const aUpdatedRoster = await a.q.next();
    expect(aUpdatedRoster.type).toBe("node.roster");
    if (aUpdatedRoster.type === "node.roster") {
      expect(aUpdatedRoster.peers.map((p) => p.nodeId).sort()).toEqual(["mac-a", "mac-b"]);
    }

    // Blind forward opaque ciphertext A -> B
    const msgId = randomUUID();
    a.ws.send(
      JSON.stringify({
        version: PROTOCOL_VERSION,
        msgId,
        timestamp: new Date().toISOString(),
        type: "envelope.forward",
        roomId: "room-a",
        fromNodeId: "mac-a",
        toNodeId: "mac-b",
        nonce: "nonce-b64",
        ciphertext: "opaque-ciphertext-b64",
        aad: buildEnvelopeAad("room-a", "mac-a", "mac-b", msgId),
      }),
    );
    const bRecv = await b.q.next();
    expect(bRecv.type).toBe("envelope.forward");
    if (bRecv.type === "envelope.forward") {
      expect(bRecv.ciphertext).toBe("opaque-ciphertext-b64");
    }

    // Send to offline node -> PEER_OFFLINE error
    const errMsgId = randomUUID();
    a.ws.send(
      JSON.stringify({
        version: PROTOCOL_VERSION,
        msgId: errMsgId,
        timestamp: new Date().toISOString(),
        type: "envelope.forward",
        roomId: "room-a",
        fromNodeId: "mac-a",
        toNodeId: "ghost",
        nonce: "n",
        ciphertext: "c",
        aad: buildEnvelopeAad("room-a", "mac-a", "ghost", errMsgId),
      }),
    );
    const errMsg = await a.q.next();
    expect(errMsg.type).toBe("error");
    if (errMsg.type === "error") {
      expect(errMsg.code).toBe("PEER_OFFLINE");
    }
  });
});
