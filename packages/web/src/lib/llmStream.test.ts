import type { ClientResponse } from "hono/client";
import { describe, expect, it } from "vitest";
import type { SseErrorFrame } from "./llmStream";
import { createLlmStream, LlmStreamError, readSSEStream } from "./llmStream";

function sseBody(...frames: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const frame of frames) controller.enqueue(encoder.encode(`data: ${frame}\n\n`));
      controller.close();
    },
  });
}

async function iterate(gen: AsyncGenerator<string | SseErrorFrame>): Promise<(string | SseErrorFrame)[]> {
  const out: (string | SseErrorFrame)[] = [];
  for await (const delta of gen) out.push(delta);
  return out;
}

describe("readSSEStream", () => {
  it("yields plain string deltas", async () => {
    const body = sseBody('"a"', '"b"');
    expect(await iterate(readSSEStream(body))).toEqual(["a", "b"]);
  });

  it("yields in-band error frames as objects", async () => {
    const body = sseBody('"a"', JSON.stringify({ error: "out of credits", code: 402 }));
    expect(await iterate(readSSEStream(body))).toEqual(["a", { error: "out of credits", code: 402 }]);
  });

  it("yields error frames without a code as code null", async () => {
    const body = sseBody(JSON.stringify({ error: "failed" }));
    expect(await iterate(readSSEStream(body))).toEqual([{ error: "failed", code: null }]);
  });

  it("ignores data frames that are neither strings nor error objects", async () => {
    const body = sseBody("42", "null");
    expect(await iterate(readSSEStream(body))).toEqual([]);
  });
});

describe("createLlmStream", () => {
  it("emits an error state with the server-provided message when an in-band error frame arrives", async () => {
    const body = new Response(
      sseBody('"partial "', JSON.stringify({ error: "The AI provider account is out of credits.", code: 402 }), ""),
    ) as unknown as ClientResponse<unknown>;
    const fetcher = () => Promise.resolve(body);
    const states: unknown[] = [];
    const stream = createLlmStream(fetcher);
    await new Promise<void>((resolve) => {
      stream.state$.subscribe({
        next: (state) => {
          states.push(state);
          if (state.status === "error") resolve();
        },
        error: () => resolve(),
        complete: () => resolve(),
      });
    });
    expect(states[states.length - 1]).toMatchObject({
      status: "error",
      error: new LlmStreamError("The AI provider account is out of credits.", 402),
    });
  });

  it("accumulates string deltas into the streaming state and completes", async () => {
    const body = new Response(sseBody('"Hello "', '"world"')) as unknown as ClientResponse<unknown>;
    const fetcher = () => Promise.resolve(body);
    const states: unknown[] = [];
    const stream = createLlmStream(fetcher);
    await new Promise<void>((resolve) => {
      stream.state$.subscribe({
        next: (state) => {
          states.push(state);
          if (state.status === "complete") resolve();
        },
        error: () => resolve(),
        complete: () => resolve(),
      });
    });
    expect(states).toEqual([
      { status: "streaming", text: "" },
      { status: "streaming", text: "Hello " },
      { status: "streaming", text: "Hello world" },
      { status: "complete", text: "Hello world" },
    ]);
  });
});
