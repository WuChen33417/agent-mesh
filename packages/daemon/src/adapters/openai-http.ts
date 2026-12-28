import type { AgentConfig } from "../config.js";
import type { AdapterRunInput, AdapterRunResult, AgentAdapter } from "./types.js";

interface ChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
}

export class OpenAiHttpAdapter implements AgentAdapter {
  readonly id: string;
  private readonly cfg: AgentConfig;

  constructor(cfg: AgentConfig) {
    this.id = cfg.id;
    this.cfg = cfg;
  }

  async run(input: AdapterRunInput): Promise<AdapterRunResult> {
    if (!this.cfg.baseUrl || !this.cfg.model) {
      return {
        status: "failed",
        output: "",
        error: `Agent "${this.cfg.id}" requires baseUrl and model for openai-http adapter`,
      };
    }

    const endpoint = `${this.cfg.baseUrl.replace(/\/+$/, "")}/chat/completions`;
    const headers: Record<string, string> = {
      "content-type": "application/json",
    };
    if (this.cfg.apiKeyEnv) {
      const apiKey = process.env[this.cfg.apiKeyEnv];
      if (apiKey) {
        headers.authorization = `Bearer ${apiKey}`;
      }
    }

    const messages: Array<{ role: string; content: string }> = [];
    if (this.cfg.systemPrompt) {
      messages.push({ role: "system", content: this.cfg.systemPrompt });
    }
    messages.push({ role: "user", content: input.prompt });

    const timeoutController = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      timeoutController.abort();
    }, input.timeoutSec * 1000);
    timer.unref();

    const onParentAbort = () => timeoutController.abort();
    input.signal.addEventListener("abort", onParentAbort, { once: true });

    try {
      input.onChunk("status", `Calling ${this.cfg.model} at ${endpoint}`);
      const res = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: this.cfg.model,
          messages,
          stream: false,
        }),
        signal: timeoutController.signal,
      });

      if (!res.ok) {
        const errBody = await res.text();
        return {
          status: "failed",
          output: errBody.slice(0, input.maxOutputBytes),
          error: `HTTP ${res.status}: ${errBody.slice(0, 300)}`,
        };
      }

      const data = (await res.json()) as ChatCompletionResponse;
      const content = data.choices?.[0]?.message?.content ?? "";
      const truncated = Buffer.byteLength(content, "utf8") > input.maxOutputBytes;
      const output = truncated
        ? Buffer.from(content, "utf8").subarray(0, input.maxOutputBytes).toString("utf8")
        : content;
      input.onChunk("stdout", output);
      return {
        status: "completed",
        exitCode: 0,
        output,
        truncated,
      };
    } catch (err) {
      if (input.signal.aborted) {
        return { status: "cancelled", output: "", error: "Task cancelled" };
      }
      if (timedOut) {
        return { status: "timeout", output: "", error: `Timed out after ${input.timeoutSec}s` };
      }
      return {
        status: "failed",
        output: "",
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      clearTimeout(timer);
      input.signal.removeEventListener("abort", onParentAbort);
    }
  }
}
