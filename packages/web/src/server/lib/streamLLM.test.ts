import { beforeEach, describe, expect, it, vi } from "vitest";
import { streamLLM } from "./streamLLM";

const { streamMock } = vi.hoisted(() => ({
  streamMock: vi.fn(),
}));

vi.mock("@anthropic-ai/sdk", () => {
  class Anthropic {
    messages = { stream: streamMock };
    constructor(_options: unknown) {}
  }
  return { default: Anthropic };
});

vi.mock("../db", () => ({
  db: { user: { findUnique: vi.fn(async () => null) } },
}));

vi.mock("./llmRateLimit", () => ({
  getLlmUsageStatus: vi.fn(async () => ({
    used: 0,
    limit: 100_000,
    remaining: 100_000,
    resetAt: new Date(Date.now() + 3_600_000),
  })),
  recordLlmUsage: vi.fn(async () => {}),
}));

vi.mock("../../lib/i18n", () => ({
  localizeSystem: (system: string) => system,
}));

function fakeStream() {
  return {
    async *[Symbol.asyncIterator]() {
      yield { type: "content_block_delta", delta: { type: "text_delta", text: "ok" } };
    },
    finalMessage: async () => ({ usage: { input_tokens: 5, output_tokens: 2 } }),
    abort: vi.fn(),
  };
}

async function drain(response: Response): Promise<string> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let out = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    out += decoder.decode(value, { stream: true });
  }
  return out;
}

describe("streamLLM", () => {
  beforeEach(() => {
    process.env.OPENCODE_API_KEY = "oc-test-key";
    streamMock.mockReset();
    streamMock.mockReturnValue(fakeStream());
  });

  it("disables thinking for small-budget Haiku-tier tasks", async () => {
    const response = await streamLLM({
      userId: "user-1",
      task: "study-plan",
      system: "Plan a session.",
      userMessage: "Plan a study session.",
      maxTokens: 600,
    });
    const body = await drain(response);

    expect(body).toContain('data: "ok"');
    expect(streamMock).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "claude-haiku-5-5",
        max_tokens: 600,
        thinking: { type: "disabled" },
      }),
    );
  });

  it("does not override thinking for Sonnet-tier tasks", async () => {
    const response = await streamLLM({
      userId: "user-1",
      task: "study-part",
      system: "Teach a part.",
      userMessage: "Teach a study part.",
      maxTokens: 3000,
    });
    await drain(response);

    expect(streamMock).toHaveBeenCalledTimes(1);
    const request = streamMock.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(request.model).toBe("claude-sonnet-5-5");
    expect(request).not.toHaveProperty("thinking");
  });
});
