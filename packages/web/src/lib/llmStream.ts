import type { ClientResponse } from "hono/client";
import { DetailedError, parseResponse } from "hono/client";
import { BehaviorSubject, Observable, shareReplay, switchMap } from "rxjs";
import { rateLimitBus } from "./rateLimitBus";

export type LlmStreamState =
  | { status: "streaming"; text: string }
  | { status: "complete"; text: string }
  | { status: "error"; error: unknown };

export type LlmStream = {
  state$: Observable<LlmStreamState>;
  retry: () => void;
};

export type LlmFetcher = (signal: AbortSignal) => Promise<ClientResponse<unknown>>;

// In-band error frame sent by streaming LLM endpoints when the upstream
// provider call fails after the 200 response was already committed.
export type SseErrorFrame = { error: string; code: number | null };

export class LlmStreamError extends Error {
  readonly code: number | null;

  constructor(message: string, code: number | null) {
    super(message);
    this.name = "LlmStreamError";
    this.code = code;
  }
}

export async function* readSSEStream(body: ReadableStream<Uint8Array>): AsyncGenerator<string | SseErrorFrame> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (line.startsWith("data: ")) {
          const parsed: unknown = JSON.parse(line.slice(6));
          if (typeof parsed === "string") {
            yield parsed;
            continue;
          }
          if (
            typeof parsed === "object" &&
            parsed !== null &&
            typeof (parsed as { error?: unknown }).error === "string"
          ) {
            const { error, code } = parsed as { error: string; code?: unknown };
            yield { error, code: typeof code === "number" ? code : null };
          }
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

const cache = new Map<string, LlmStream>();

export function getLlmStream(key: string, fetcher: LlmFetcher): LlmStream {
  const cached = cache.get(key);
  if (cached) return cached;

  const stream = createLlmStream(fetcher);
  cache.set(key, stream);
  return stream;
}

export function createLlmStream(fetcher: LlmFetcher): LlmStream {
  const nonce$ = new BehaviorSubject(0);
  const state$ = nonce$.pipe(
    switchMap(() => createStream(fetcher)),
    shareReplay({ bufferSize: 1, refCount: false }),
  );
  return {
    state$,
    retry: () => nonce$.next(nonce$.value + 1),
  };
}

function createStream(fetcher: LlmFetcher): Observable<LlmStreamState> {
  return new Observable<LlmStreamState>((subscriber) => {
    const controller = new AbortController();

    void (async () => {
      subscriber.next({ status: "streaming", text: "" });
      try {
        const res = await fetcher(controller.signal);
        if (!res.ok) await parseResponse(res);
        if (!res.body) throw new Error("No response body");

        let acc = "";
        for await (const delta of readSSEStream(res.body)) {
          if (controller.signal.aborted) return;
          if (typeof delta !== "string") {
            subscriber.next({ status: "error", error: new LlmStreamError(delta.error, delta.code) });
            subscriber.complete();
            return;
          }
          acc += delta;
          subscriber.next({ status: "streaming", text: acc });
        }
        if (controller.signal.aborted) return;
        subscriber.next({ status: "complete", text: acc });
        subscriber.complete();
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof DetailedError && (err as { statusCode?: unknown }).statusCode === 429) {
          const data = err.detail.data;
          rateLimitBus.emit("rateLimit", {
            resetAt: typeof data?.resetAt === "string" ? new Date(data.resetAt) : new Date(Date.now() + 3_600_000),
            used: typeof data?.used === "number" ? data.used : 0,
            limit: typeof data?.limit === "number" ? data.limit : 10_000,
          });
        }
        subscriber.next({ status: "error", error: err });
        subscriber.complete();
      }
    })();

    return () => controller.abort();
  });
}
