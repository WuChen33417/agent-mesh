#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { generateRoomSecret } from "@agent-mesh/protocol";
import { MeshHub } from "@agent-mesh/relay";
import { MeshDaemon, createDefaultConfig, loadDaemonConfig } from "@agent-mesh/daemon";

function parseFlags(argv: string[]): { positional: string[]; flags: Map<string, string | boolean> } {
  const positional: string[] = [];
  const flags = new Map<string, string | boolean>();
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]!;
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags.set(key, next);
        i += 1;
      } else {
        flags.set(key, true);
      }
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

function strFlag(flags: Map<string, string | boolean>, key: string): string | undefined {
  const val = flags.get(key);
  return typeof val === "string" ? val : undefined;
}

function deriveHttpUrlFromWs(wsUrl: string): string {
  try {
    const u = new URL(wsUrl);
    u.protocol = u.protocol === "wss:" ? "https:" : "http:";
    u.pathname = "/";
    u.search = "";
    u.hash = "";
    return u.toString();
  } catch {
    return "http://<樱花节点域名>:<远程端口>/";
  }
}

function printHelp(): void {
  console.log(`AgentMesh CLI (v0.1.0)
Remote multi-agent collaboration for x86_64 Hackintosh (SakuraFrp / P2P / E2EE / iPhone PWA)

Usage:
  agent-mesh init [--role host|peer] [--name <nodeId>] [--hub-url <ws://...>] [--room <roomId>] [--secret <secret>] [--out <file>]
  agent-mesh start [--config <file>]
  agent-mesh hub [--host 127.0.0.1] [--port 8787] [--room <roomId>] [--secret <secret>]
  agent-mesh status [--control-url <http://127.0.0.1:18787>] [--token <token>]
  agent-mesh dispatch (--goal "<text>" | --node <id> --agent <id> --prompt "<text>") [--control-url <url>] [--token <token>]
  agent-mesh mobile-enable [--config <file>] [--public-url <http://host:port>] [--rotate]
  agent-mesh mobile-url [--config <file>] [--public-url <http://host:port>]
  agent-mesh mcp-config [--control-url <http://127.0.0.1:18787>]
`);
}

async function cmdInit(flags: Map<string, string | boolean>): Promise<void> {
  const roleRaw = strFlag(flags, "role") ?? "host";
  if (roleRaw !== "host" && roleRaw !== "peer") {
    throw new Error(`Invalid --role "${roleRaw}". Use "host" or "peer".`);
  }
  const nodeId = strFlag(flags, "name") ?? (roleRaw === "host" ? "mac-a" : "mac-b");
  const outPath = path.resolve(strFlag(flags, "out") ?? "agent-mesh.local.yaml");
  const hubUrl = strFlag(flags, "hub-url");
  const roomId = strFlag(flags, "room");
  const roomSecret = strFlag(flags, "secret");

  if (roleRaw === "peer" && (!hubUrl || !roomId || !roomSecret)) {
    console.warn(
      "Note: peer mode works best with --hub-url ws://<host>:<port>/ws --room <roomId> --secret <roomSecret>",
    );
  }

  const cfg = createDefaultConfig({
    role: roleRaw,
    nodeId,
    hubUrl,
    roomId,
    roomSecret,
  });

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, YAML.stringify(cfg), "utf8");

  console.log(`Config written to: ${outPath}`);
  console.log(`Role: ${roleRaw} | Node ID: ${cfg.node.id}`);
  console.log(`Room ID: ${cfg.room.id}`);
  console.log(`Room Secret: ${cfg.room.secret}`);
  if (cfg.mobile?.enabled && cfg.mobile.token) {
    console.log(`Mobile Token: ${cfg.mobile.token}`);
  }
  if (roleRaw === "host") {
    console.log("\n下一步（电脑 A 宿主机）：");
    console.log("1. 在樱花 FRP 创建 TCP 隧道，本地指向 127.0.0.1:8787 并启动 frpc。");
    console.log(`2. 运行: pnpm agent-mesh start --config "${outPath}"`);
    console.log("3. 把下面命令私信发给朋友（电脑 B 免装穿透）：");
    console.log(
      `   pnpm agent-mesh init --role peer --name mac-b --hub-url ws://<樱花节点域名>:<远程端口>/ws --room ${cfg.room.id} --secret ${cfg.room.secret}`,
    );
    if (cfg.mobile?.token) {
      console.log("4. iPhone 手机端实时控制台（复用同一条 8787 隧道，无需额外开端口）：");
      console.log("   Safari 打开 http://<樱花节点域名>:<远程端口>/");
      console.log(`   输入 Mobile Token: ${cfg.mobile.token}`);
      console.log("   然后点 Safari 底部「分享 → 添加到主屏幕」");
    }
  } else {
    console.log("\n下一步（电脑 B 朋友机）：");
    console.log(`1. 按需修改 ${outPath} 中的 cwd / allowedPaths / permissionMode。`);
    console.log(`2. 运行: pnpm agent-mesh start --config "${outPath}"`);
  }
}

async function cmdStart(flags: Map<string, string | boolean>): Promise<void> {
  const configPath = strFlag(flags, "config") ?? "agent-mesh.local.yaml";
  const config = loadDaemonConfig(configPath);
  const daemon = new MeshDaemon({
    config,
    logger: (level, msg) => {
      console.log(`[${new Date().toISOString()}] [${level}] ${msg}`);
    },
  });

  const info = await daemon.start();
  console.log(`AgentMesh node "${info.nodeId}" running`);
  console.log(`  Hub URL:     ${info.hubUrl}${config.hub.enabled ? " (embedded)" : ""}`);
  console.log(`  Control IPC: ${info.controlUrl}`);
  console.log(`  Room ID:     ${config.room.id}`);
  console.log("  E2EE:        X25519 + HKDF-SHA256 + AES-256-GCM (enabled)");
  if (config.hub.enabled && config.mobile?.enabled && config.mobile.token) {
    console.log(
      `  Mobile UI:   http://${config.hub.listenHost}:${config.hub.listenPort}/ (via SakuraFrp tunnel, token required)`,
    );
  }

  const shutdown = async () => {
    console.log("\nShutting down AgentMesh daemon...");
    await daemon.stop();
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}

async function cmdHub(flags: Map<string, string | boolean>): Promise<void> {
  const host = strFlag(flags, "host") ?? "127.0.0.1";
  const port = Number(strFlag(flags, "port") ?? "8787");
  const roomId = strFlag(flags, "room") ?? "default-room";
  const secret = strFlag(flags, "secret") ?? generateRoomSecret();

  const hub = new MeshHub({
    host,
    port,
    roomSecrets: { [roomId]: secret },
    logger: (level, msg) => {
      console.log(`[${new Date().toISOString()}] [${level}] ${msg}`);
    },
  });
  const addr = await hub.start();
  console.log(`Standalone MeshHub listening on ${addr.wsUrl}`);
  console.log(`Room ID: ${roomId}`);
  console.log(`Room Secret: ${secret}`);

  const shutdown = async () => {
    await hub.stop();
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}

function cmdMobileEnable(flags: Map<string, string | boolean>): void {
  const configPath = path.resolve(strFlag(flags, "config") ?? "agent-mesh.local.yaml");
  const publicUrl = strFlag(flags, "public-url");
  const rotate = flags.get("rotate") === true;

  if (!fs.existsSync(configPath)) {
    throw new Error(`Config file not found: ${configPath}`);
  }
  const raw = fs.readFileSync(configPath, "utf8");
  const parsed = (YAML.parse(raw) ?? {}) as Record<string, unknown>;
  const prevMobile = (parsed.mobile ?? {}) as { enabled?: boolean; token?: string; publicUrl?: string };
  const token = rotate || !prevMobile.token || prevMobile.token.length < 12
    ? generateRoomSecret()
    : prevMobile.token;

  parsed.mobile = {
    enabled: true,
    token,
    ...(publicUrl ? { publicUrl } : prevMobile.publicUrl ? { publicUrl: prevMobile.publicUrl } : {}),
  };

  fs.writeFileSync(configPath, YAML.stringify(parsed), "utf8");
  const displayUrl = publicUrl ?? prevMobile.publicUrl ?? "http://<樱花节点域名>:<远程端口>/";
  console.log(`Mobile console enabled in: ${configPath}`);
  console.log(`Mobile URL:   ${displayUrl}`);
  console.log(`Mobile Token: ${token}`);
  console.log("\n重启生效：");
  console.log(`  pnpm agent-mesh start --config "${configPath}"`);
  console.log("\niPhone Safari 打开上述网址，输入 Mobile Token 登录，点「分享 → 添加到主屏幕」即可。");
}

function cmdMobileUrl(flags: Map<string, string | boolean>): void {
  const configPath = path.resolve(strFlag(flags, "config") ?? "agent-mesh.local.yaml");
  const config = loadDaemonConfig(configPath);
  const publicUrl =
    strFlag(flags, "public-url") ??
    config.mobile?.publicUrl ??
    (config.hub.enabled
      ? "http://<樱花节点域名>:<远程端口>/"
      : deriveHttpUrlFromWs(config.hub.url));

  console.log(`Config:       ${configPath}`);
  console.log(`Enabled:      ${config.mobile?.enabled ? "yes" : "no"}`);
  console.log(`Mobile URL:   ${publicUrl}`);
  if (config.mobile?.token) {
    console.log(`Mobile Token: ${config.mobile.token}`);
  } else {
    console.log("Mobile Token: (not configured — run `pnpm agent-mesh mobile-enable`)");
  }
  console.log(`Local URL:    http://${config.control.host}:${config.control.port}/`);
  console.log("\niPhone 使用方法：Safari 打开 Mobile URL -> 输入 Mobile Token -> 点「分享 → 添加到主屏幕」。");
}

async function fetchControl(
  controlUrl: string,
  token: string | undefined,
  method: string,
  pathname: string,
  body?: unknown,
): Promise<unknown> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${controlUrl.replace(/\/+$/, "")}${pathname}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${text}`);
  }
  return JSON.parse(text);
}

async function cmdStatus(flags: Map<string, string | boolean>): Promise<void> {
  const controlUrl = strFlag(flags, "control-url") ?? "http://127.0.0.1:18787";
  const token = strFlag(flags, "token") ?? process.env.AGENT_MESH_CONTROL_TOKEN;
  const health = await fetchControl(controlUrl, token, "GET", "/api/health");
  const agents = await fetchControl(controlUrl, token, "GET", "/api/agents");
  console.log(JSON.stringify({ health, agents }, null, 2));
}

async function cmdDispatch(flags: Map<string, string | boolean>): Promise<void> {
  const controlUrl = strFlag(flags, "control-url") ?? "http://127.0.0.1:18787";
  const token = strFlag(flags, "token") ?? process.env.AGENT_MESH_CONTROL_TOKEN;
  const goal = strFlag(flags, "goal");
  const nodeId = strFlag(flags, "node");
  const agentId = strFlag(flags, "agent");
  const prompt = strFlag(flags, "prompt");

  if (goal) {
    const result = await fetchControl(controlUrl, token, "POST", "/api/dispatch/plan", { goal });
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (nodeId && agentId && prompt) {
    const result = await fetchControl(controlUrl, token, "POST", "/api/dispatch/task", {
      nodeId,
      agentId,
      prompt,
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  throw new Error('Provide either --goal "<text>" OR (--node <id> --agent <id> --prompt "<text>").');
}

function cmdMcpConfig(flags: Map<string, string | boolean>): void {
  const controlUrl = strFlag(flags, "control-url") ?? "http://127.0.0.1:18787";
  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  const mcpBin = path.resolve(thisDir, "../../mcp-server/dist/index.js");

  console.log("=== 1. Codex CLI ===");
  console.log(
    `codex mcp add agent-mesh --env AGENT_MESH_CONTROL_URL=${controlUrl} -- node "${mcpBin}"`,
  );

  console.log("\n=== 2. Antigravity (mcpServers JSON) ===");
  console.log(
    JSON.stringify(
      {
        mcpServers: {
          "agent-mesh": {
            command: "node",
            args: [mcpBin],
            env: {
              AGENT_MESH_CONTROL_URL: controlUrl,
            },
          },
        },
      },
      null,
      2,
    ),
  );

  console.log("\n=== 3. DeepSeek Harness (@deepseek-ai/dsh-mcp-client) ===");
  console.log(
    YAML.stringify({
      plugins: {
        "@deepseek-ai/dsh-mcp-client": {
          servers: {
            "agent-mesh": {
              transport: "stdio",
              command: "node",
              args: [mcpBin],
              env: {
                AGENT_MESH_CONTROL_URL: controlUrl,
              },
            },
          },
        },
      },
    }),
  );
}

async function main(): Promise<void> {
  const { positional, flags } = parseFlags(process.argv.slice(2));
  const cmd = positional[0];

  if (!cmd || flags.get("help") === true || cmd === "help" || cmd === "--help" || cmd === "-h") {
    printHelp();
    return;
  }

  switch (cmd) {
    case "init":
      await cmdInit(flags);
      break;
    case "start":
      await cmdStart(flags);
      break;
    case "hub":
      await cmdHub(flags);
      break;
    case "status":
      await cmdStatus(flags);
      break;
    case "dispatch":
      await cmdDispatch(flags);
      break;
    case "mobile-enable":
      cmdMobileEnable(flags);
      break;
    case "mobile-url":
      cmdMobileUrl(flags);
      break;
    case "mcp-config":
      cmdMcpConfig(flags);
      break;
    default:
      throw new Error(`Unknown command: ${cmd}. Run with --help for usage.`);
  }
}

main().catch((err) => {
  console.error(`[agent-mesh] error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
