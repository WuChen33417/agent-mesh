import { z } from "zod";
import type {
  AgentCapability,
  BatchSubtaskInput,
  CapabilityManifest,
} from "@agent-mesh/protocol";
import type { PlannerConfig } from "./config.js";

const LlmPlanSchema = z.object({
  tasks: z
    .array(
      z.object({
        id: z.string().min(1),
        nodeId: z.string().min(1),
        agentId: z.string().min(1),
        prompt: z.string().min(1),
        dependsOn: z.array(z.string()).optional(),
      }),
    )
    .min(1),
});

interface CandidateAgent {
  nodeId: string;
  displayName: string;
  agent: AgentCapability;
  score: number;
}

function scoreAgentForGoal(goal: string, agent: AgentCapability): number {
  const lower = goal.toLowerCase();
  let score = agent.status === "idle" ? 2 : 0;
  for (const tag of agent.tags) {
    if (lower.includes(tag.toLowerCase())) score += 3;
  }
  if (/代码|实现|重构|bug|fix|code|test|单测|refactor/i.test(goal) && agent.adapter === "codex") {
    score += 4;
  }
  if (/架构|方案|设计|审查|review|research|调研/i.test(goal) && agent.adapter === "antigravity") {
    score += 4;
  }
  if (/文档|分析|总结|测试|审查|doc|analysis|summary/i.test(goal) && agent.adapter === "deepseek-harness") {
    score += 4;
  }
  return score;
}

function pickBestPerNode(
  goal: string,
  manifests: CapabilityManifest[],
  preferredNodes?: string[],
): CandidateAgent[] {
  const allowedSet =
    preferredNodes && preferredNodes.length > 0 ? new Set(preferredNodes) : null;

  const picked: CandidateAgent[] = [];
  for (const manifest of manifests) {
    if (allowedSet && !allowedSet.has(manifest.nodeId)) continue;
    const usable = manifest.agents.filter((a) => a.status !== "offline");
    if (usable.length === 0) continue;

    const scored = usable
      .map((agent) => ({
        nodeId: manifest.nodeId,
        displayName: manifest.displayName,
        agent,
        score: scoreAgentForGoal(goal, agent),
      }))
      .sort((a, b) => b.score - a.score);

    picked.push(scored[0]!);
  }
  return picked;
}

export async function planCollaborativeGoal(
  goal: string,
  manifests: CapabilityManifest[],
  localNodeId: string,
  plannerCfg?: PlannerConfig,
  preferredNodes?: string[],
): Promise<{ mode: "llm" | "deterministic"; tasks: BatchSubtaskInput[] }> {
  if (manifests.length === 0) {
    throw new Error("No online nodes available for planning");
  }

  // Optional LLM planner when configured with API URL + key
  if (plannerCfg?.apiUrl) {
    const apiKey = plannerCfg.apiKeyEnv ? process.env[plannerCfg.apiKeyEnv] : undefined;
    if (!plannerCfg.apiKeyEnv || apiKey) {
      try {
        const headers: Record<string, string> = { "content-type": "application/json" };
        if (apiKey) headers.authorization = `Bearer ${apiKey}`;

        const endpoint = `${plannerCfg.apiUrl.replace(/\/+$/, "")}/chat/completions`;
        const rosterSummary = manifests.map((m) => ({
          nodeId: m.nodeId,
          agents: m.agents.map((a) => ({
            id: a.id,
            adapter: a.adapter,
            tags: a.tags,
            permissionMode: a.permissionMode,
            description: a.description,
          })),
        }));

        const res = await fetch(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: plannerCfg.model ?? "gpt-4o-mini",
            messages: [
              {
                role: "system",
                content:
                  'You are a multi-node task planner. Return ONLY valid JSON matching {"tasks":[{"id":"t1","nodeId":"...","agentId":"...","prompt":"...","dependsOn":[]}]} distributing complementary work across available nodes.',
              },
              {
                role: "user",
                content: `Goal: ${goal}\nAvailable nodes and agents:\n${JSON.stringify(rosterSummary)}`,
              },
            ],
            stream: false,
          }),
          signal: AbortSignal.timeout(20_000),
        });

        if (res.ok) {
          const data = (await res.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const rawContent = data.choices?.[0]?.message?.content ?? "";
          const jsonMatch = rawContent.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            const parsed = LlmPlanSchema.parse(JSON.parse(jsonMatch[0]));
            const validPairs = new Set<string>();
            for (const m of manifests) {
              for (const a of m.agents) {
                validPairs.add(`${m.nodeId}:${a.id}`);
              }
            }
            const allValid = parsed.tasks.every((t) => validPairs.has(`${t.nodeId}:${t.agentId}`));
            if (allValid) {
              return { mode: "llm", tasks: parsed.tasks };
            }
          }
        }
      } catch {
        // Fall through cleanly to deterministic planner
      }
    }
  }

  // Deterministic cross-node splitter (zero API key required)
  const candidates = pickBestPerNode(goal, manifests, preferredNodes);
  if (candidates.length === 0) {
    throw new Error("No eligible online agents match the planning constraints");
  }

  candidates.sort((a, b) => {
    if (a.nodeId === localNodeId && b.nodeId !== localNodeId) return -1;
    if (b.nodeId === localNodeId && a.nodeId !== localNodeId) return 1;
    return b.score - a.score;
  });

  if (candidates.length === 1) {
    const only = candidates[0]!;
    return {
      mode: "deterministic",
      tasks: [
        {
          id: "primary",
          nodeId: only.nodeId,
          agentId: only.agent.id,
          prompt: `请完成以下目标并输出结构化结论：\n${goal}`,
        },
      ],
    };
  }

  const tasks: BatchSubtaskInput[] = candidates.map((cand, index) => {
    if (index === 0) {
      return {
        id: `plan-${cand.nodeId}`,
        nodeId: cand.nodeId,
        agentId: cand.agent.id,
        prompt: [
          `[协作分工：主方案执行 — 节点 ${cand.nodeId}]`,
          `总体目标：${goal}`,
          "请你负责核心分析与主实现/解答方案，给出清晰步骤、关键代码或结论，以及仍待确认的风险点。",
        ].join("\n"),
      };
    }
    return {
      id: `review-${cand.nodeId}`,
      nodeId: cand.nodeId,
      agentId: cand.agent.id,
      prompt: [
        `[协作分工：独立核查与补充 — 节点 ${cand.nodeId}]`,
        `总体目标：${goal}`,
        "请你从另一视角独立检查边界条件、遗漏风险、替代方案与测试验证点，输出精炼且可执行的补充建议。",
      ].join("\n"),
    };
  });

  return { mode: "deterministic", tasks };
}
