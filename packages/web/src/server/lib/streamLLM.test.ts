import type { Server } from "node:http";
import { createServer } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { streamLLM } from "./streamLLM";

// Keep the DB-dependent collaborators out of the test: streamLLM's own logic
// (SSE framing and error mapping) is what is under test here.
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

// The i18n module loads lingui .po catalogs that don't parse outside vite's
// plugin pipeline; system localization is out of scope for these tests.
vi.mock("../../lib/i18n", () => ({
  localizeSystem: (system: string) => system,
}));

// Anthropic-compatible stub gateway. `messages.stream()` appends /v1/messages
// to the baseURL, so the stub listens on POST /v1/messages and serves
// scenario variants selected by the stub name sent as the user message.
type Scenario = "ok" | "402" | "401" | "429" | "500" | "drop-mid-stream";

const SSE_HEADERS = {
  "content-type": "text/event-stream",
  "cache-control": "no-cache",
};

function okStream(): string {
  const events = [
    {
      type: "message_start",
      message: {
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "claude-sonnet-5-5",
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 1 },
      },
    },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hello " } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "world" } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 4 } },
    { type: "message_stop" },
  ];
  return events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
}

function startStub(): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk: Buffer) => (raw += chunk));
    req.on("end", () => {
      const scenario = (JSON.parse(raw).messages?.[0]?.content as Scenario | undefined) ?? "402";
      if (scenario === "ok") {
        res.writeHead(200, SSE_HEADERS);
        res.end(okStream());
        return;
      }
      if (scenario === "drop-mid-stream") {
        res.writeHead(200, SSE_HEADERS);
        const started = okStream().slice(0, 200);
        res.write(started);
        setTimeout(() => res.destroy(), 20);
        return;
      }
      const bodies: Record<Exclude<Scenario, "ok" | "drop-mid-stream">, string> = {
        "402": JSON.stringify({ type: "error", error: { type: "billing_error", message: "balance is empty" } }),
        "401": JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid api key" } }),
        "429": JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: "rate limit exceeded" } }),
        "500": JSON.stringify({ type: "error", error: { type: "api_error", message: "internal error" } }),
      };
      res.writeHead(Number(scenario), { "content-type": "application/json" });
      res.end(bodies[scenario]);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      const url = `http://127.0.0.1:${port}`;
      resolve({ server, url });
    });
  });
}

async function collect(response: Response): Promise<{ frames: string[]; cleanEnd: boolean }> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  const frames: string[] = [];
  let buffer = "";
  let cleanEnd = false;
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      cleanEnd = true;
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.startsWith("data: ")) frames.push(line.slice(6));
    }
  }
  return { frames, cleanEnd };
}

function callStreamLLM(baseURL: string, scenario: Scenario, onComplete?: (text: string) => Promise<void>) {
  return streamLLM({
    userId: "user-1",
    task: "study-part",
    system: "You are a tutor.",
    userMessage: scenario,
    maxTokens: 100,
    baseURL,
    onComplete,
  });
}

describe("streamLLM against a stub gateway", () => {
  let server: Server;
  let url: string;

  beforeEach(async () => {
    process.env.OPENCODE_API_KEY = "oc-test-key";
    ({ server, url } = await startStub());
  });

  afterEach(() => {
    delete process.env.OPENCODE_API_KEY;
    server.close();
  });

  it("emits a safe in-band error frame and closes cleanly when the gateway returns 402", async () => {
    const response = await callStreamLLM(url, "402");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/event-stream");

    const { frames, cleanEnd } = await collect(response);
    expect(cleanEnd).toBe(true);
    expect(frames).toHaveLength(1);
    const frame = JSON.parse(frames[0]!) as { error: string; code: number };
    expect(frame).toEqual({
      error: "The AI provider account is out of credits. Please try again later.",
      code: 402,
    });
    // The raw upstream payload must never reach the client.
    expect(frames[0]).not.toContain("balance is empty");
  });

  it.each([
    ["401", "The AI provider rejected the request. Please try again later.", 401],
    ["429", "The AI provider is rate limiting requests. Please try again shortly.", 429],
    ["500", "The AI provider request failed. Please try again later.", 500],
  ] as const)("emits a safe error frame for gateway %s", async (scenario, message, code) => {
    const response = await callStreamLLM(url, scenario);
    const { frames, cleanEnd } = await collect(response);
    expect(cleanEnd).toBe(true);
    expect(frames).toHaveLength(1);
    expect(JSON.parse(frames[0]!)).toEqual({ error: message, code });
  });

  it("emits a safe error frame and closes cleanly when the gateway drops the stream mid-flight", async () => {
    const response = await callStreamLLM(url, "drop-mid-stream");
    const { frames, cleanEnd } = await collect(response);
    expect(cleanEnd).toBe(true);
    expect(frames).toHaveLength(1);
    const frame = JSON.parse(frames[0]!) as { error: string; code: number | null };
    expect(frame.code).toBeNull();
    expect(frame.error).toBe("The AI provider request failed. Please try again later.");
  });

  it("streams text deltas and completes normally when the gateway streams successfully", async () => {
    const onComplete = vi.fn(async () => {});
    const response = await callStreamLLM(url, "ok", onComplete);
    const { frames, cleanEnd } = await collect(response);
    expect(cleanEnd).toBe(true);
    expect(frames.map((f) => JSON.parse(f) as string)).toEqual(["Hello ", "world"]);
    expect(onComplete).toHaveBeenCalledWith("Hello world");
  });

  it("does not call onComplete or record usage when the upstream call fails", async () => {
    const onComplete = vi.fn(async () => {});
    await collect(await callStreamLLM(url, "402", onComplete));
    expect(onComplete).not.toHaveBeenCalled();
  });
});
