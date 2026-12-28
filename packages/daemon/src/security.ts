import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { PermissionMode } from "@agent-mesh/protocol";
import { expandHome } from "./config.js";

export type EffectivePermission = "allow" | "ask" | "deny";

export function canExecutePermission(
  localMode: PermissionMode,
  requestedMode: PermissionMode,
): EffectivePermission {
  if (localMode === "readonly") {
    if (requestedMode === "auto") {
      return "deny";
    }
    return "allow";
  }
  if (localMode === "ask") {
    return "ask";
  }
  return "allow";
}

export function assertPathAllowed(targetPath: string, allowedPaths: string[]): string {
  const expandedTarget = path.resolve(expandHome(targetPath));
  const resolvedTarget = fs.realpathSync(expandedTarget);

  for (const rawAllowed of allowedPaths) {
    const expandedAllowed = path.resolve(expandHome(rawAllowed));
    if (!fs.existsSync(expandedAllowed)) continue;
    const resolvedAllowed = fs.realpathSync(expandedAllowed);
    if (
      resolvedTarget === resolvedAllowed ||
      resolvedTarget.startsWith(resolvedAllowed + path.sep)
    ) {
      return resolvedTarget;
    }
  }
  throw new Error(`Path denied by allowedPaths policy: ${resolvedTarget}`);
}

const SECRET_PATTERNS: Array<{ regex: RegExp; replacement: string }> = [
  {
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: "[REDACTED_PRIVATE_KEY]",
  },
  { regex: /\bsk-ant-[A-Za-z0-9_-]{12,}\b/g, replacement: "[REDACTED]" },
  { regex: /\bsk-[A-Za-z0-9_-]{16,}\b/g, replacement: "[REDACTED]" },
  { regex: /\bgh[pousr]_[A-Za-z0-9]{16,}\b/g, replacement: "[REDACTED]" },
  { regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, replacement: "[REDACTED]" },
  { regex: /\bAIza[0-9A-Za-z_-]{20,}\b/g, replacement: "[REDACTED]" },
  { regex: /\bBearer\s+[A-Za-z0-9._-]{20,}\b/gi, replacement: "Bearer [REDACTED]" },
  {
    regex: /((?:API_KEY|ACCESS_TOKEN|AUTH_TOKEN|SECRET|PASSWORD)\s*[:=]\s*["']?)[^\s"']{6,}/gi,
    replacement: "$1[REDACTED]",
  },
];

export function redactSecrets(input: string): string {
  let out = input;
  for (const { regex, replacement } of SECRET_PATTERNS) {
    out = out.replace(regex, replacement);
  }
  return out;
}

export interface ApprovalRequest {
  taskId: string;
  fromNodeId: string;
  agentId: string;
  cwd: string;
  promptPreview: string;
  timeoutSec: number;
}

export interface ApprovalDecision {
  approved: boolean;
  decidedBy: string;
  note?: string;
}

export type ApprovalHandler = (req: ApprovalRequest) => Promise<ApprovalDecision>;

function escapeAppleScriptString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, " ");
}

export async function requestMacOsApproval(req: ApprovalRequest): Promise<ApprovalDecision> {
  if (process.platform !== "darwin") {
    return {
      approved: false,
      decidedBy: "policy",
      note: "Interactive HITL dialog is only available on macOS (darwin)",
    };
  }
  const preview = req.promptPreview.slice(0, 220);
  const message = escapeAppleScriptString(
    `来自节点: ${req.fromNodeId} | Agent: ${req.agentId} | 目录: ${req.cwd} | 任务摘要: ${preview}`,
  );
  const timeoutSec = Math.max(10, Math.min(600, req.timeoutSec));
  const script = `display dialog "${message}" with title "AgentMesh 远程执行审批" buttons {"拒绝", "允许执行"} default button "拒绝" giving up after ${timeoutSec}`;

  return new Promise<ApprovalDecision>((resolve) => {
    execFile("osascript", ["-e", script], { timeout: (timeoutSec + 5) * 1000 }, (err, stdout) => {
      if (err) {
        resolve({ approved: false, decidedBy: "user", note: "Rejected or dialog cancelled" });
        return;
      }
      const text = stdout.trim();
      if (text.includes("gave up:true")) {
        resolve({ approved: false, decidedBy: "timeout", note: "Approval dialog timed out" });
        return;
      }
      const approved = text.includes("button returned:允许执行");
      resolve({
        approved,
        decidedBy: "macos-dialog",
        note: approved ? "Approved by local user" : "Rejected by local user",
      });
    });
  });
}
