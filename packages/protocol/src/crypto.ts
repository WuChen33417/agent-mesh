import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { DataMessageSchema, type DataMessage } from "./schemas.js";

const E2EE_INFO = Buffer.from("agent-mesh-v0.1-e2ee", "utf8");
const GCM_NONCE_BYTES = 12;
const GCM_TAG_BYTES = 16;

export interface X25519KeyPair {
  publicKey: string;
  privateKey: string;
}

export function generateRoomSecret(): string {
  return randomBytes(32).toString("base64url");
}

export function generateChallenge(): string {
  return randomBytes(32).toString("hex");
}

export function generateX25519KeyPair(): X25519KeyPair {
  const { publicKey, privateKey } = generateKeyPairSync("x25519", {
    publicKeyEncoding: { type: "spki", format: "der" },
    privateKeyEncoding: { type: "pkcs8", format: "der" },
  });
  return {
    publicKey: publicKey.toString("base64"),
    privateKey: privateKey.toString("base64"),
  };
}

export function computeAuthProof(
  roomSecret: string,
  roomId: string,
  nodeId: string,
  challenge: string,
  exchangePubKey: string,
): string {
  const payload = `${roomId}|${nodeId}|${challenge}|${exchangePubKey}`;
  return createHmac("sha256", roomSecret).update(payload, "utf8").digest("hex");
}

export function verifyAuthProof(
  roomSecret: string,
  roomId: string,
  nodeId: string,
  challenge: string,
  exchangePubKey: string,
  providedProof: string,
): boolean {
  const expectedHex = computeAuthProof(
    roomSecret,
    roomId,
    nodeId,
    challenge,
    exchangePubKey,
  );
  if (!/^[0-9a-f]+$/i.test(providedProof)) {
    return false;
  }
  const expected = Buffer.from(expectedHex, "hex");
  const provided = Buffer.from(providedProof, "hex");
  if (expected.length !== provided.length) {
    return false;
  }
  return timingSafeEqual(expected, provided);
}

export function deriveSharedKey(
  myPrivateKeyB64: string,
  peerPublicKeyB64: string,
  roomId: string,
): Buffer {
  const privateKey = createPrivateKey({
    key: Buffer.from(myPrivateKeyB64, "base64"),
    format: "der",
    type: "pkcs8",
  });
  const publicKey = createPublicKey({
    key: Buffer.from(peerPublicKeyB64, "base64"),
    format: "der",
    type: "spki",
  });
  const rawSecret = diffieHellman({ privateKey, publicKey });
  const derived = hkdfSync(
    "sha256",
    rawSecret,
    Buffer.from(roomId, "utf8"),
    E2EE_INFO,
    32,
  );
  return Buffer.from(derived);
}

export function buildEnvelopeAad(
  roomId: string,
  fromNodeId: string,
  toNodeId: string,
  msgId: string,
): string {
  return `${roomId}|${fromNodeId}|${toNodeId}|${msgId}`;
}

export interface EncryptedPayload {
  nonce: string;
  ciphertext: string;
}

export function encryptDataMessage(
  sharedKey: Buffer,
  aad: string,
  message: DataMessage,
): EncryptedPayload {
  const validated = DataMessageSchema.parse(message);
  const nonce = randomBytes(GCM_NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", sharedKey, nonce);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const plaintext = Buffer.from(JSON.stringify(validated), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    nonce: nonce.toString("base64"),
    ciphertext: Buffer.concat([encrypted, authTag]).toString("base64"),
  };
}

export function decryptDataMessage(
  sharedKey: Buffer,
  aad: string,
  nonceB64: string,
  ciphertextB64: string,
): DataMessage {
  const nonce = Buffer.from(nonceB64, "base64");
  if (nonce.length !== GCM_NONCE_BYTES) {
    throw new Error(`Invalid GCM nonce length: ${nonce.length}`);
  }
  const combined = Buffer.from(ciphertextB64, "base64");
  if (combined.length < GCM_TAG_BYTES) {
    throw new Error("Ciphertext too short to contain GCM authentication tag");
  }
  const encrypted = combined.subarray(0, combined.length - GCM_TAG_BYTES);
  const authTag = combined.subarray(combined.length - GCM_TAG_BYTES);

  const decipher = createDecipheriv("aes-256-gcm", sharedKey, nonce);
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  const parsed: unknown = JSON.parse(decrypted.toString("utf8"));
  return DataMessageSchema.parse(parsed);
}
