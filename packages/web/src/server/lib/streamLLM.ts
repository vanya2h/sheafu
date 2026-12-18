import Anthropic from "@anthropic-ai/sdk";
import type { Locale } from "../../lib/i18n";
import { localizeSystem } from "../../lib/i18n";
import { db } from "../db";
import type { LlmTask } from "./llmConfig";
import { resolveLlmCredentials, resolveLlmModel } from "./llmConfig";
import { getLlmUsageStatus, recordLlmUsage } from "./llmRateLimit";
import type { LlmStreamErrorFrame } from "./llmStreamError";
import { mapLlmStreamError } from "./llmStreamError";
import type { ProfileContext } from "./profileContext";
import { appendProfileToSystem } from "./profileContext";

type StreamLLMOptions = {
  userId: string;
  task: LlmTask;
  system: string;
  userMessage: string;
  locale?: Locale;
  maxTokens: number;
  profile?: ProfileContext | null;
  onComplete?: (fullText: string) => Promise<void> | void;
  /** Overrides the resolved gateway baseURL. Used by tests to point at a stub. */
  baseURL?: string;
};

// The 200 SSE response is already committed by the time the SDK request fails,
// so failures must be reported as an in-band SSE error frame and the stream
// closed cleanly. Erroring the body instead truncates the chunked response,
// which the browser surfaces as ERR_HTTP2_PROTOCOL_ERROR behind the proxy.
function errorFrame({ code, message }: LlmStreamErrorFrame): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify({ error: message, code })}\n\n`);
}

export async function streamLLM(opts: StreamLLMOptions): Promise<Response> {
  const credentials = resolveLlmCredentials();
  if (!credentials) throw new Error("OPENCODE_API_KEY (or ANTHROPIC_API_KEY) is not set");

  const [status, userRecord] = await Promise.all([
    getLlmUsageStatus(opts.userId),
    db.user.findUnique({ where: { id: opts.userId }, select: { role: true } }),
  ]);
  if (userRecord?.role !== "admin" && status.remaining <= 0) {
    const minutes = Math.max(1, Math.ceil((status.resetAt.getTime() - Date.now()) / 60_000));
    return new Response(
      JSON.stringify({
        error: `Rate limit exceeded. You've used ${status.used} of ${status.limit} tokens this hour. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
        resetAt: status.resetAt.toISOString(),
        used: status.used,
        limit: status.limit,
      }),
      {
        status: 429,
        headers: { "Content-Type": "application/json" },
      },
    );
  }

  const anthropic = new Anthropic({ apiKey: credentials.apiKey, baseURL: opts.baseURL ?? credentials.baseURL });
  const localized = opts.locale ? localizeSystem(opts.locale, opts.system) : opts.system;
  const finalSystem = appendProfileToSystem(localized, opts.profile ?? null);
  const stream = anthropic.messages.stream({
    model: resolveLlmModel(opts.task),
    max_tokens: opts.maxTokens,
    system: finalSystem,
    messages: [{ role: "user", content: opts.userMessage }],
  });

  let accumulated = "";

  const body = new ReadableStream({
    async start(controller) {
      try {
        for await (const event of stream) {
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            accumulated += event.delta.text;
            controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event.delta.text)}\n\n`));
          }
        }
        try {
          const final = await stream.finalMessage();
          const total = (final.usage.input_tokens ?? 0) + (final.usage.output_tokens ?? 0);
          await recordLlmUsage(opts.userId, total);
        } catch (err) {
          console.error("[llm] failed to record usage:", err);
        }
        try {
          if (opts.onComplete) await opts.onComplete(accumulated);
        } catch (err) {
          console.error("[llm] onComplete failed:", err);
        }
        controller.close();
      } catch (err) {
        console.error("[llm] stream error:", err);
        controller.enqueue(errorFrame(mapLlmStreamError(err)));
        controller.close();
      }
    },
    cancel() {
      stream.abort();
    },
  });

  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
