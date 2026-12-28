import type { AgentConfig } from "../config.js";
import { CliSubprocessAdapter } from "./cli.js";
import { OpenAiHttpAdapter } from "./openai-http.js";
import type { AgentAdapter } from "./types.js";

export * from "./types.js";
export * from "./cli.js";
export * from "./openai-http.js";

export function createAdapter(cfg: AgentConfig): AgentAdapter {
  if (cfg.adapter === "openai-http") {
    return new OpenAiHttpAdapter(cfg);
  }
  return new CliSubprocessAdapter(cfg);
}
