import { type APIRequestContext, expect, type Locator, type Page } from "@playwright/test";

export const TEST_USER = {
  name: "Smoke Test User",
  email: "smoke@sheafu.test",
  password: "SmokeTestPassword123!",
} as const;

export const STUB_URL = process.env.SMOKE_STUB_URL ?? "http://127.0.0.1:3211";

export const STUDY_TASK = {
  curriculumId: "interview-prep",
  taskId: "fe-react-internals",
} as const;

export const LLM_OUT_OF_CREDITS_MESSAGE = "The AI provider account is out of credits. Please try again later.";

export const REAL_LLM_TIMEOUT = 120_000;

type ProviderFailureKind = "billing" | "rate-limit" | "auth" | "provider" | "profile-extraction";

const PROVIDER_FAILURE_MESSAGES = {
  billing: "Provider billing failure (402): the opencode.ai account is out of credits.",
  "rate-limit": "Provider rate limit (429): opencode.ai is rate limiting requests.",
  auth: "Provider authentication failure (401/403): check OPENCODE_API_KEY.",
  provider: "Provider request failed (upstream 5xx/network or malformed response).",
  "profile-extraction": "CV profile extraction failed (provider may be out of credits, rate limiting, or unreadable).",
} as const satisfies Record<ProviderFailureKind, string>;

export async function detectProviderFailure(page: Page): Promise<ProviderFailureKind | null> {
  const text = await page
    .locator("body")
    .innerText()
    .catch(() => "");
  if (text.includes("The AI provider account is out of credits")) return "billing";
  if (text.includes("The AI provider is rate limiting requests") || text.includes("hourly LLM usage limit")) {
    return "rate-limit";
  }
  if (text.includes("The AI provider rejected the request")) return "auth";
  if (text.includes("The AI provider request failed")) return "provider";
  if (text.includes("parse a profile from this CV")) return "profile-extraction";
  if (
    text.includes("Failed to generate questions") ||
    text.includes("Failed to evaluate answers") ||
    text.includes("Failed to generate feedback") ||
    text.includes("Couldn't prepare your study material")
  ) {
    return "provider";
  }
  return null;
}

export async function withLlmFailureCheck<T>(page: Page, step: string, action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    const failure = await detectProviderFailure(page);
    if (failure) {
      throw new Error(
        `[smoke:real] LLM failure during ${step}: ${PROVIDER_FAILURE_MESSAGES[failure]} Run the free stub suite with \`pnpm --filter web run smoke\` for offline coverage.`,
      );
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `[smoke:real] LLM step failed during ${step}: ${message}. The provider may have returned an error, empty/unparseable content, or exceeded the per-step timeout; check the gateway balance/rate limit or rerun. Use \`pnpm --filter web run smoke\` for offline coverage.`,
    );
  }
}

export async function expectLlmVisible(
  page: Page,
  locator: Locator,
  step: string,
  timeout = REAL_LLM_TIMEOUT,
): Promise<void> {
  await withLlmFailureCheck(page, step, () => expect(locator).toBeVisible({ timeout }));
}

export async function setStubScenario(request: APIRequestContext, scenario: { status: number | null }) {
  const response = await request.post(`${STUB_URL}/__scenario`, { data: scenario });
  if (!response.ok()) {
    throw new Error(`Failed to set stub scenario: ${response.status()} ${await response.text()}`);
  }
}

async function getProgress(request: APIRequestContext): Promise<{ completedTaskIds?: Record<string, string> }> {
  const response = await request.get("/api/progress");
  if (!response.ok()) return {};
  return (await response.json()) as { completedTaskIds?: Record<string, string> };
}

export async function resetTopicSession(request: APIRequestContext, taskId: string) {
  const progress = await getProgress(request);
  if (progress.completedTaskIds?.[taskId]) {
    await request.post(`/api/progress/tasks/${taskId}/toggle`);
  }
  await request.delete(`/api/topic-sessions/${taskId}`);
}

export async function resetTestUserState(request: APIRequestContext) {
  await request.delete("/api/profile");
  await resetTopicSession(request, STUDY_TASK.taskId);

  const draftsResponse = await request.get("/api/curriculums/drafts");
  if (draftsResponse.ok()) {
    const data = (await draftsResponse.json()) as { drafts?: Array<{ id: string }> };
    for (const draft of data.drafts ?? []) {
      await request.delete(`/api/curriculums/drafts/${draft.id}`);
    }
  }
}

export async function waitForSessionPhase(
  page: Page,
  taskId: string,
  phaseName: string,
  present = true,
  timeout = 30_000,
): Promise<void> {
  await expect
    .poll(
      async () =>
        page.evaluate(
          async ({ taskId, phaseName, present }) => {
            try {
              const response = await fetch(`/api/topic-sessions/${taskId}`);
              if (!response.ok) return false;
              const data = (await response.json()) as {
                state?: { phases?: Record<string, unknown> };
              };
              return Boolean(data.state?.phases?.[phaseName]) === present;
            } catch {
              return false;
            }
          },
          { taskId, phaseName, present },
        ),
      { timeout },
    )
    .toBe(true);
}

export async function getSessionPhase(request: APIRequestContext, taskId: string, phaseName: string): Promise<unknown> {
  const response = await request.get(`/api/topic-sessions/${taskId}`);
  expect(response.status(), `GET /api/topic-sessions/${taskId}`).toBe(200);
  const data = (await response.json()) as { state?: { phases?: Record<string, unknown> } };
  const phase = data.state?.phases?.[phaseName];
  expect(phase, `expected persisted ${phaseName} phase for ${taskId}`).toBeTruthy();
  return phase;
}

function escapePdfText(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

export function makeTextPdf(lines: string[]): Buffer {
  const content = [
    "BT",
    "/F1 12 Tf",
    "72 720 Td",
    ...lines.map((line, index) => `${index === 0 ? "" : "0 -18 Td\n"}(${escapePdfText(line)}) Tj`),
    "ET",
  ].join("\n");

  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
  ];

  const parts: string[] = ["%PDF-1.4\n"];
  let offset = parts[0]!.length;
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(offset);
    const chunk = `${index + 1} 0 obj\n${object}\nendobj\n`;
    parts.push(chunk);
    offset += chunk.length;
  });

  const xrefOffset = offset;
  const xref = [
    "xref",
    `0 ${objects.length + 1}`,
    "0000000000 65535 f ",
    ...offsets.map((objectOffset) => `${String(objectOffset).padStart(10, "0")} 00000 n `),
  ].join("\n");
  parts.push(`${xref}\ntrailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  return Buffer.from(parts.join(""), "binary");
}
