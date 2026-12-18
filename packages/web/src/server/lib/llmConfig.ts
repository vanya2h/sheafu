export const OPENCODE_ANTHROPIC_BASE_URL = "https://opencode.ai/inference/anthropic";

export type LlmTask =
  | "assessment"
  | "gaps"
  | "study-plan"
  | "study-part"
  | "task-solution"
  | "hands-on-feedback"
  | "write-up-feedback"
  | "curriculum-outline"
  | "curriculum-phase"
  | "curriculum-generate";

// opencode.ai Console catalog IDs.
// - Haiku tier: short, latency-sensitive calls (assessment questions, plans, short feedback).
// - Sonnet tier: long-form content generation (study material, solutions, curriculum JSON).
export const LLM_TASK_MODELS = {
  assessment: "claude-haiku-5-5",
  "study-plan": "claude-haiku-5-5",
  "hands-on-feedback": "claude-haiku-5-5",
  "write-up-feedback": "claude-haiku-5-5",
  gaps: "claude-sonnet-5-5",
  "study-part": "claude-sonnet-5-5",
  "task-solution": "claude-sonnet-5-5",
  "curriculum-outline": "claude-sonnet-5-5",
  "curriculum-phase": "claude-sonnet-5-5",
  "curriculum-generate": "claude-sonnet-5-5",
} as const satisfies Record<LlmTask, string>;

export function resolveLlmModel(task: LlmTask): string {
  return LLM_TASK_MODELS[task];
}

export type LlmCredentials = {
  apiKey: string;
  /** Undefined means the SDK default endpoint (https://api.anthropic.com). */
  baseURL?: string;
};

// Migration safety: prefer the opencode.ai inference endpoint when
// OPENCODE_API_KEY is configured; fall back to direct Anthropic API behavior
// when only the legacy ANTHROPIC_API_KEY is set, so existing deploys keep
// working. Returns null when no key is configured at all.
export function resolveLlmCredentials(): LlmCredentials | null {
  const opencodeKey = process.env.OPENCODE_API_KEY;
  if (opencodeKey) {
    const baseURL = process.env.OPENCODE_BASE_URL?.trim() || OPENCODE_ANTHROPIC_BASE_URL;
    return { apiKey: opencodeKey, baseURL };
  }

  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  if (anthropicKey) return { apiKey: anthropicKey };

  return null;
}
