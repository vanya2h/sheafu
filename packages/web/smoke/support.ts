import type { APIRequestContext, Page } from "@playwright/test";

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
): Promise<void> {
  await page.waitForFunction(
    async ({ taskId, phaseName, present }) => {
      const response = await fetch(`/api/topic-sessions/${taskId}`);
      if (!response.ok) return false;
      const data = (await response.json()) as {
        state?: { phases?: Record<string, unknown> };
      };
      const hasPhase = Boolean(data.state?.phases?.[phaseName]);
      return hasPhase === present;
    },
    { taskId, phaseName, present },
  );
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
