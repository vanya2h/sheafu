import { describe, expect, it } from "vitest";
import { mapLlmStreamError } from "./llmStreamError";

describe("mapLlmStreamError", () => {
  it("maps gateway 402 to the out-of-credits message", () => {
    const err = Object.assign(new Error("balance is empty"), { status: 402 });
    expect(mapLlmStreamError(err)).toEqual({
      code: 402,
      message: "The AI provider account is out of credits. Please try again later.",
    });
  });

  it("maps gateway 429 to the rate-limit message", () => {
    const err = Object.assign(new Error("rate limit exceeded"), { status: 429 });
    expect(mapLlmStreamError(err)).toEqual({
      code: 429,
      message: "The AI provider is rate limiting requests. Please try again shortly.",
    });
  });

  it.each([401, 403])("maps upstream auth failure %i to the auth message", (status) => {
    const err = Object.assign(new Error("invalid api key"), { status });
    const mapped = mapLlmStreamError(err);
    expect(mapped.code).toBe(status);
    expect(mapped.message).toBe("The AI provider rejected the request. Please try again later.");
  });

  it("maps other upstream statuses to the temporary-failure message", () => {
    const err = Object.assign(new Error("internal error"), { status: 500 });
    expect(mapLlmStreamError(err)).toEqual({
      code: 500,
      message: "The AI provider request failed. Please try again later.",
    });
  });

  it("maps connection errors without a status to a null-code temporary failure", () => {
    expect(mapLlmStreamError(new Error("Connection error."))).toEqual({
      code: null,
      message: "The AI provider request failed. Please try again later.",
    });
    expect(mapLlmStreamError(undefined)).toEqual({
      code: null,
      message: "The AI provider request failed. Please try again later.",
    });
  });

  it("never leaks the raw upstream message, payload, or keys", () => {
    const raw = '{"type":"error","error":{"type":"billing_error","message":"balance is empty"}}';
    const err = Object.assign(new Error("balance is empty: " + raw), { status: 402 });
    const mapped = mapLlmStreamError(err);
    expect(mapped.message).not.toContain("balance");
    expect(mapped.message).not.toContain("oc_");
    expect(mapped.message).not.toContain("sk-");
    expect(mapped.message).not.toContain(raw);
  });
});
