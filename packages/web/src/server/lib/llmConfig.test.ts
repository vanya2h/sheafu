import { afterEach, describe, expect, it } from "vitest";
import type { LlmTask } from "./llmConfig";
import {
  LLM_TASK_MODELS,
  LLM_TASK_THINKING,
  OPENCODE_ANTHROPIC_BASE_URL,
  resolveLlmCredentials,
  resolveLlmModel,
  resolveLlmThinking,
} from "./llmConfig";

const HAIKU_TASKS: LlmTask[] = ["assessment", "study-plan", "hands-on-feedback", "write-up-feedback"];

const SONNET_TASKS: LlmTask[] = [
  "gaps",
  "study-part",
  "task-solution",
  "curriculum-outline",
  "curriculum-phase",
  "curriculum-generate",
];

describe("LLM_TASK_MODELS", () => {
  it("covers every LlmTask exactly once", () => {
    const allTasks: LlmTask[] = [...HAIKU_TASKS, ...SONNET_TASKS];
    expect(Object.keys(LLM_TASK_MODELS).sort()).toEqual([...allTasks].sort());
  });

  it("maps latency-sensitive short tasks to the Haiku tier", () => {
    for (const task of HAIKU_TASKS) {
      expect(resolveLlmModel(task)).toBe("claude-haiku-5-5");
    }
  });

  it("maps long-form generation tasks to the Sonnet tier", () => {
    for (const task of SONNET_TASKS) {
      expect(resolveLlmModel(task)).toBe("claude-sonnet-5-5");
    }
  });
});

describe("LLM_TASK_THINKING", () => {
  it("covers every LlmTask exactly once", () => {
    const allTasks: LlmTask[] = [...HAIKU_TASKS, ...SONNET_TASKS];
    expect(Object.keys(LLM_TASK_THINKING).sort()).toEqual([...allTasks].sort());
  });

  it("disables thinking for small-budget Haiku-tier tasks so output tokens reach text", () => {
    for (const task of HAIKU_TASKS) {
      expect(resolveLlmThinking(task)).toEqual({ type: "disabled" });
    }
  });

  it("leaves thinking at the provider default for long-form Sonnet-tier tasks", () => {
    for (const task of SONNET_TASKS) {
      expect(resolveLlmThinking(task)).toBeUndefined();
    }
  });
});

describe("resolveLlmCredentials", () => {
  const original = { ...process.env };

  afterEach(() => {
    process.env = { ...original };
  });

  it("uses the opencode endpoint when OPENCODE_API_KEY is set", () => {
    process.env.OPENCODE_API_KEY = "oc-test";
    process.env.ANTHROPIC_API_KEY = "sk-ant-test";
    expect(resolveLlmCredentials()).toEqual({ apiKey: "oc-test", baseURL: OPENCODE_ANTHROPIC_BASE_URL });
  });

  it("falls back to direct Anthropic behavior when only ANTHROPIC_API_KEY is set", () => {
    delete process.env.OPENCODE_API_KEY;
    process.env.ANTHROPIC_API_KEY = "sk-ant-test";
    const credentials = resolveLlmCredentials();
    expect(credentials).toEqual({ apiKey: "sk-ant-test" });
    expect(credentials?.baseURL).toBeUndefined();
  });

  it("returns null when no key is configured", () => {
    delete process.env.OPENCODE_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    expect(resolveLlmCredentials()).toBeNull();
  });
});
