// Maps Anthropic SDK errors from the LLM gateway to user-safe SSE error frames.
// Messages are static strings on purpose: raw upstream payloads may contain
// provider internals and must never reach the client.
export type LlmStreamErrorFrame = {
  /** Upstream HTTP status, or null when the failure had no status (network drop, abort, unknown). */
  code: number | null;
  message: string;
};

const MESSAGES = {
  outOfCredits: "The AI provider account is out of credits. Please try again later.",
  rateLimited: "The AI provider is rate limiting requests. Please try again shortly.",
  authFailed: "The AI provider rejected the request. Please try again later.",
  temporaryFailure: "The AI provider request failed. Please try again later.",
} as const satisfies Record<string, string>;

function upstreamStatus(err: unknown): number | null {
  if (typeof err !== "object" || err === null) return null;
  const status = (err as { status?: unknown }).status;
  return typeof status === "number" && Number.isInteger(status) ? status : null;
}

export function mapLlmStreamError(err: unknown): LlmStreamErrorFrame {
  const status = upstreamStatus(err);
  if (status === 402) return { code: status, message: MESSAGES.outOfCredits };
  if (status === 429) return { code: status, message: MESSAGES.rateLimited };
  if (status === 401 || status === 403) return { code: status, message: MESSAGES.authFailed };
  return { code: status, message: MESSAGES.temporaryFailure };
}
