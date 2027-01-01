import { describe, expect, it } from "vitest";
import {
  PROTOCOL_VERSION,
  ControlMessageSchema,
  buildEnvelopeAad,
  computeAuthProof,
  decryptDataMessage,
  deriveSharedKey,
  encryptDataMessage,
  generateChallenge,
  generateRoomSecret,
  generateX25519KeyPair,
  verifyAuthProof,
} from "../index.js";

describe("@agent-mesh/protocol", () => {
  it("verifies valid HMAC auth proof and rejects wrong secret or tampered inputs", () => {
    const secret = generateRoomSecret();
    const challenge = generateChallenge();
    const keys = generateX25519KeyPair();

    const proof = computeAuthProof(secret, "room-1", "mac-a", challenge, keys.publicKey);
    expect(verifyAuthProof(secret, "room-1", "mac-a", challenge, keys.publicKey, proof)).toBe(true);
    expect(verifyAuthProof("wrong-secret", "room-1", "mac-a", challenge, keys.publicKey, proof)).toBe(false);
    expect(verifyAuthProof(secret, "room-1", "mac-b", challenge, keys.publicKey, proof)).toBe(false);
    expect(verifyAuthProof(secret, "room-1", "mac-a", challenge, keys.publicKey, "not-hex")).toBe(false);
  });

  it("encrypts and decrypts DataMessage with X25519 + HKDF + AES-256-GCM", () => {
    const alice = generateX25519KeyPair();
    const bob = generateX25519KeyPair();

    const aliceShared = deriveSharedKey(alice.privateKey, bob.publicKey, "room-x");
    const bobShared = deriveSharedKey(bob.privateKey, alice.publicKey, "room-x");
    expect(aliceShared.equals(bobShared)).toBe(true);

    const aad = buildEnvelopeAad("room-x", "mac-a", "mac-b", "msg-1");
    const secretPrompt = "TOP_SECRET_PROMPT_MARKER_9876";
    const encrypted = encryptDataMessage(aliceShared, aad, {
      type: "task.dispatch",
      taskId: "t-1",
      targetAgentId: "codex",
      prompt: secretPrompt,
      constraints: {
        requestedMode: "readonly",
        timeoutSec: 60,
      },
    });

    expect(encrypted.ciphertext).not.toContain(secretPrompt);

    const decrypted = decryptDataMessage(bobShared, aad, encrypted.nonce, encrypted.ciphertext);
    expect(decrypted.type).toBe("task.dispatch");
    if (decrypted.type === "task.dispatch") {
      expect(decrypted.prompt).toBe(secretPrompt);
    }

    // Tampered AAD must fail GCM verification
    expect(() =>
      decryptDataMessage(bobShared, `${aad}-tampered`, encrypted.nonce, encrypted.ciphertext),
    ).toThrow();

    // Tampered ciphertext byte must fail GCM verification
    const raw = Buffer.from(encrypted.ciphertext, "base64");
    raw[0] = raw[0]! ^ 0xff;
    expect(() =>
      decryptDataMessage(bobShared, aad, encrypted.nonce, raw.toString("base64")),
    ).toThrow();
  });

  it("validates control plane envelopes strictly", () => {
    const parsed = ControlMessageSchema.parse({
      version: PROTOCOL_VERSION,
      msgId: "m-1",
      timestamp: new Date().toISOString(),
      type: "node.heartbeat",
      roomId: "room-1",
      nodeId: "mac-a",
      status: "online",
    });
    expect(parsed.type).toBe("node.heartbeat");
  });

  it("encrypts and decrypts activity.event DataMessage with report", () => {
    const alice = generateX25519KeyPair();
    const bob = generateX25519KeyPair();
    const aliceShared = deriveSharedKey(alice.privateKey, bob.publicKey, "room-act");
    const bobShared = deriveSharedKey(bob.privateKey, alice.publicKey, "room-act");
    const aad = buildEnvelopeAad("room-act", "mac-b", "mac-a", "msg-act-1");

    const enc = encryptDataMessage(aliceShared, aad, {
      type: "activity.event",
      event: {
        eventId: "evt-1",
        timestamp: new Date().toISOString(),
        originNodeId: "mac-b",
        initiator: "mac-b",
        kind: "batch.completed",
        batchId: "batch-1",
        goal: "Sync mobile feed",
        planMode: "deterministic",
        report: {
          batchId: "batch-1",
          goal: "Sync mobile feed",
          status: "all_succeeded",
          summary: "ok",
          results: [],
          conflicts: [],
          degradedNotes: [],
        },
      },
    });

    const dec = decryptDataMessage(bobShared, aad, enc.nonce, enc.ciphertext);
    expect(dec.type).toBe("activity.event");
    if (dec.type === "activity.event") {
      expect(dec.event.eventId).toBe("evt-1");
      expect(dec.event.report?.status).toBe("all_succeeded");
    }
  });
});
