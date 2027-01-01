import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { z } from "zod";
import {
  AdapterTypeSchema,
  PermissionModeSchema,
  generateRoomSecret,
} from "@agent-mesh/protocol";

export const AgentConfigSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().optional(),
  adapter: AdapterTypeSchema,
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  inputMode: z.enum(["arg", "stdin"]).optional(),
  cwd: z.string().optional(),
  allowedPaths: z.array(z.string()).optional(),
  model: z.string().optional(),
  baseUrl: z.string().optional(),
  apiKeyEnv: z.string().optional(),
  systemPrompt: z.string().optional(),
  tags: z.array(z.string()).default([]),
  permissionMode: PermissionModeSchema.default("readonly"),
  maxConcurrency: z.number().int().positive().default(1),
  timeoutSec: z.number().int().positive().default(300),
  description: z.string().optional(),
});
export type AgentConfig = z.infer<typeof AgentConfigSchema>;

export const PlannerConfigSchema = z
  .object({
    apiUrl: z.string().url().optional(),
    apiKeyEnv: z.string().optional(),
    model: z.string().optional(),
  })
  .optional();
export type PlannerConfig = z.infer<typeof PlannerConfigSchema>;

export const MobileConfigSchema = z
  .object({
    enabled: z.boolean().default(false),
    token: z.string().min(12).optional(),
    publicUrl: z.string().optional(),
  })
  .refine((m) => !m.enabled || (typeof m.token === "string" && m.token.length >= 12), {
    message: "mobile.token (min 12 chars) is required when mobile.enabled is true",
  });
export type MobileConfig = z.infer<typeof MobileConfigSchema>;

export const DaemonConfigSchema = z.object({
  node: z.object({
    id: z.string().min(1),
    displayName: z.string().min(1),
    isHackintosh: z.boolean().optional(),
  }),
  hub: z.object({
    enabled: z.boolean().default(false),
    listenHost: z.string().default("127.0.0.1"),
    listenPort: z.number().int().min(0).max(65535).default(8787),
    url: z.string().min(1),
    fallbackUrls: z.array(z.string()).default([]),
    heartbeatIntervalSec: z.number().positive().default(20),
  }),
  room: z.object({
    id: z.string().min(1),
    secret: z.string().min(8),
  }),
  control: z
    .object({
      host: z.string().default("127.0.0.1"),
      port: z.number().int().min(0).max(65535).default(18787),
      token: z.string().optional(),
    })
    .default({ host: "127.0.0.1", port: 18787 }),
  mobile: MobileConfigSchema.optional(),
  security: z
    .object({
      e2ee: z.boolean().default(true),
      defaultPermissionMode: PermissionModeSchema.default("readonly"),
      redactSecrets: z.boolean().default(true),
      maxOutputBytes: z.number().int().positive().default(131072),
      approvalTimeoutSec: z.number().int().positive().default(120),
    })
    .default({
      e2ee: true,
      defaultPermissionMode: "readonly",
      redactSecrets: true,
      maxOutputBytes: 131072,
      approvalTimeoutSec: 120,
    }),
  planner: PlannerConfigSchema,
  agents: z.array(AgentConfigSchema).min(1),
});
export type DaemonConfig = z.infer<typeof DaemonConfigSchema>;

export function expandHome(inputPath: string): string {
  if (inputPath === "~") return os.homedir();
  if (inputPath.startsWith("~/")) {
    return path.join(os.homedir(), inputPath.slice(2));
  }
  return inputPath;
}

export function loadDaemonConfig(configPath: string): DaemonConfig {
  const resolved = path.resolve(expandHome(configPath));
  const raw = fs.readFileSync(resolved, "utf8");
  const parsed: unknown = YAML.parse(raw);
  return DaemonConfigSchema.parse(parsed);
}

export interface CreateDefaultConfigOptions {
  role: "host" | "peer";
  nodeId: string;
  displayName?: string;
  hubUrl?: string;
  roomId?: string;
  roomSecret?: string;
  mobileToken?: string;
  workspaceRoot?: string;
}

export function createDefaultConfig(opts: CreateDefaultConfigOptions): DaemonConfig {
  const workspace = opts.workspaceRoot ?? process.cwd();
  const roomId = opts.roomId ?? `room-${Math.random().toString(36).slice(2, 10)}`;
  const secret = opts.roomSecret ?? generateRoomSecret();
  const isHost = opts.role === "host";
  const hubUrl = isHost
    ? (opts.hubUrl ?? "ws://127.0.0.1:8787/ws")
    : (opts.hubUrl ?? "ws://cn-example.natfrp.cloud:12345/ws");
  const defaultMode = isHost ? "readonly" : "ask";

  return {
    node: {
      id: opts.nodeId,
      displayName: opts.displayName ?? opts.nodeId,
      isHackintosh: true,
    },
    hub: {
      enabled: isHost,
      listenHost: "127.0.0.1",
      listenPort: 8787,
      url: hubUrl,
      fallbackUrls: [],
      heartbeatIntervalSec: 20,
    },
    room: {
      id: roomId,
      secret,
    },
    control: {
      host: "127.0.0.1",
      port: 18787,
    },
    ...(isHost
      ? {
          mobile: {
            enabled: true,
            token: opts.mobileToken ?? generateRoomSecret(),
          },
        }
      : {
          mobile: {
            enabled: false,
          },
        }),
    security: {
      e2ee: true,
      defaultPermissionMode: defaultMode,
      redactSecrets: true,
      maxOutputBytes: 131072,
      approvalTimeoutSec: 120,
    },
    agents: [
      {
        id: "codex",
        displayName: `Codex CLI (${opts.nodeId})`,
        adapter: "codex",
        command: "codex",
        cwd: workspace,
        allowedPaths: [workspace],
        tags: ["coding", "refactor", "test", "review"],
        permissionMode: defaultMode,
        maxConcurrency: 1,
        timeoutSec: 300,
        description: "OpenAI Codex headless worker (codex exec)",
      },
      {
        id: "antigravity",
        displayName: `Antigravity CLI (${opts.nodeId})`,
        adapter: "antigravity",
        command: "agy",
        cwd: workspace,
        allowedPaths: [workspace],
        tags: ["architecture", "review", "research", "coding"],
        permissionMode: "readonly",
        maxConcurrency: 1,
        timeoutSec: 300,
        description: "Google Antigravity headless worker (agy -p)",
      },
      {
        id: "deepseek-harness",
        displayName: `DeepSeek Harness (${opts.nodeId})`,
        adapter: "deepseek-harness",
        command: "dsh",
        cwd: workspace,
        allowedPaths: [workspace],
        tags: ["analysis", "review", "docs", "automation"],
        permissionMode: defaultMode,
        maxConcurrency: 1,
        timeoutSec: 300,
        description: "DeepSeek Harness headless worker (dsh --profile headless)",
      },
    ],
  };
}
