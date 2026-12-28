import { execFile, spawn } from "node:child_process";
import type { PermissionMode, TaskArtifact } from "@agent-mesh/protocol";
import type { AgentConfig } from "../config.js";
import type { AdapterRunInput, AdapterRunResult, AgentAdapter } from "./types.js";

function buildInvocation(
  cfg: AgentConfig,
  prompt: string,
  effectiveMode: PermissionMode,
): { command: string; args: string[]; stdinPayload?: string } {
  const extraArgs = cfg.args ?? [];

  if (cfg.adapter === "codex") {
    const command = cfg.command || "codex";
    const sandboxMode = effectiveMode === "readonly" ? "read-only" : "workspace-write";
    const args = ["exec", "--sandbox", sandboxMode];
    if (cfg.model) {
      args.push("--model", cfg.model);
    }
    args.push(...extraArgs, "-");
    return { command, args, stdinPayload: prompt };
  }

  if (cfg.adapter === "antigravity") {
    const command = cfg.command || "agy";
    const agyMode = effectiveMode === "readonly" ? "default" : "auto";
    return {
      command,
      args: ["-p", prompt, "--mode", agyMode, ...extraArgs],
    };
  }

  if (cfg.adapter === "deepseek-harness") {
    const command = cfg.command || "dsh";
    return {
      command,
      args: ["--profile", "headless", ...extraArgs, prompt],
    };
  }

  // Generic cli-subprocess
  const command = cfg.command;
  if (!command) {
    throw new Error(`Agent "${cfg.id}" requires "command" for adapter "${cfg.adapter}"`);
  }
  const hasPlaceholder = extraArgs.some((a) => a.includes("{{prompt}}"));
  if (cfg.inputMode === "stdin" || !hasPlaceholder) {
    return { command, args: [...extraArgs], stdinPayload: prompt };
  }
  return {
    command,
    args: extraArgs.map((a) => a.replaceAll("{{prompt}}", prompt)),
  };
}

function captureGitDiff(cwd: string, maxBytes: number): Promise<TaskArtifact[]> {
  return new Promise((resolve) => {
    execFile("git", ["diff", "--stat"], { cwd, timeout: 10_000 }, (statErr, statOut) => {
      if (statErr || !statOut.trim()) {
        resolve([]);
        return;
      }
      execFile("git", ["diff"], { cwd, timeout: 10_000, maxBuffer: maxBytes }, (diffErr, diffOut) => {
        if (diffErr || !diffOut.trim()) {
          resolve([{ kind: "diff", name: "git-diff-stat", content: statOut.trim() }]);
          return;
        }
        resolve([
          { kind: "diff", name: "git-diff-stat", content: statOut.trim() },
          { kind: "diff", name: "git-diff.patch", content: diffOut.slice(0, maxBytes) },
        ]);
      });
    });
  });
}

export class CliSubprocessAdapter implements AgentAdapter {
  readonly id: string;
  private readonly cfg: AgentConfig;

  constructor(cfg: AgentConfig) {
    this.id = cfg.id;
    this.cfg = cfg;
  }

  async run(input: AdapterRunInput): Promise<AdapterRunResult> {
    const { command, args, stdinPayload } = buildInvocation(
      this.cfg,
      input.prompt,
      input.effectiveMode,
    );

    return new Promise<AdapterRunResult>((resolve) => {
      let stdoutBuf = Buffer.alloc(0);
      let stderrBuf = Buffer.alloc(0);
      let truncated = false;
      let settled = false;
      let timedOut = false;
      let cancelled = false;
      let killTimer: NodeJS.Timeout | null = null;

      const child = spawn(command, args, {
        cwd: input.cwd,
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
        env: process.env,
      });

      const terminateChild = () => {
        if (child.exitCode !== null || child.killed) return;
        try {
          child.kill("SIGTERM");
        } catch {
          return;
        }
        killTimer = setTimeout(() => {
          try {
            if (child.exitCode === null) child.kill("SIGKILL");
          } catch {
            // ignore
          }
        }, 3000);
        killTimer.unref();
      };

      const timeoutTimer = setTimeout(() => {
        timedOut = true;
        terminateChild();
      }, input.timeoutSec * 1000);
      timeoutTimer.unref();

      const onAbort = () => {
        cancelled = true;
        terminateChild();
      };
      if (input.signal.aborted) {
        onAbort();
      } else {
        input.signal.addEventListener("abort", onAbort, { once: true });
      }

      const appendChunk = (stream: "stdout" | "stderr", chunk: Buffer) => {
        const text = chunk.toString("utf8");
        input.onChunk(stream, text);
        const current = stream === "stdout" ? stdoutBuf : stderrBuf;
        const remaining = input.maxOutputBytes - current.length;
        if (remaining <= 0) {
          truncated = true;
          return;
        }
        const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
        if (chunk.length > remaining) truncated = true;
        if (stream === "stdout") {
          stdoutBuf = Buffer.concat([stdoutBuf, slice]);
        } else {
          stderrBuf = Buffer.concat([stderrBuf, slice]);
        }
      };

      child.stdout?.on("data", (chunk: Buffer) => appendChunk("stdout", chunk));
      child.stderr?.on("data", (chunk: Buffer) => appendChunk("stderr", chunk));

      const finish = async (exitCode: number | null, errMessage?: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutTimer);
        if (killTimer) clearTimeout(killTimer);
        input.signal.removeEventListener("abort", onAbort);

        const stdoutText = stdoutBuf.toString("utf8").trim();
        const stderrText = stderrBuf.toString("utf8").trim();
        const combined = stdoutText || stderrText;

        const artifacts = input.expectDiff
          ? await captureGitDiff(input.cwd, Math.min(input.maxOutputBytes, 65_536))
          : [];

        if (cancelled) {
          resolve({
            status: "cancelled",
            exitCode: exitCode ?? undefined,
            output: combined,
            truncated,
            artifacts: artifacts.length > 0 ? artifacts : undefined,
            error: "Task cancelled",
          });
          return;
        }
        if (timedOut) {
          resolve({
            status: "timeout",
            exitCode: exitCode ?? undefined,
            output: combined,
            truncated,
            artifacts: artifacts.length > 0 ? artifacts : undefined,
            error: `Task timed out after ${input.timeoutSec}s`,
          });
          return;
        }
        if (errMessage) {
          resolve({
            status: "failed",
            output: combined,
            truncated,
            error: errMessage,
          });
          return;
        }
        if (exitCode === 0) {
          resolve({
            status: "completed",
            exitCode: 0,
            output: combined,
            truncated,
            artifacts: artifacts.length > 0 ? artifacts : undefined,
          });
          return;
        }
        resolve({
          status: "failed",
          exitCode: exitCode ?? -1,
          output: combined,
          truncated,
          artifacts: artifacts.length > 0 ? artifacts : undefined,
          error: stderrText || `Process exited with code ${exitCode}`,
        });
      };

      child.once("error", (err) => {
        void finish(null, `Failed to spawn "${command}": ${err.message}`);
      });
      child.once("close", (code) => {
        void finish(code);
      });

      if (stdinPayload !== undefined && child.stdin) {
        child.stdin.write(stdinPayload);
      }
      child.stdin?.end();
    });
  }
}
