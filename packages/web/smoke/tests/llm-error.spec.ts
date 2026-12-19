import { expect, test } from "@playwright/test";
import { LLM_OUT_OF_CREDITS_MESSAGE, resetTopicSession, setStubScenario, STUDY_TASK } from "../support";

test.beforeEach(async ({ request }) => {
  await setStubScenario(request, { status: null });
  await resetTopicSession(request, STUDY_TASK.taskId);
});

test.afterEach(async ({ request }) => {
  await setStubScenario(request, { status: null });
  await resetTopicSession(request, STUDY_TASK.taskId);
});

test("streaming endpoint emits a safe SSE error frame when the provider fails", async ({ request }) => {
  await setStubScenario(request, { status: 402 });

  const response = await request.post("/api/llm/study-plan", {
    data: { topic: "React reconciliation", curriculum: "Interview Prep", complexity: "medium", locale: "en" },
  });
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("text/event-stream");

  const body = await response.text();
  expect(body).toContain(JSON.stringify({ error: LLM_OUT_OF_CREDITS_MESSAGE, code: 402 }));
  expect(body).not.toContain("balance is empty");
});

test("study UI shows the SSE error message and retry recovers", async ({ page, request }) => {
  await setStubScenario(request, { status: 402 });

  await page.goto(`/topic/${STUDY_TASK.curriculumId}/${STUDY_TASK.taskId}/study`);
  await expect(page.getByText(/Couldn.t prepare your study material\./)).toBeVisible();
  await expect(page.getByText(LLM_OUT_OF_CREDITS_MESSAGE)).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();

  await setStubScenario(request, { status: null });
  await page.getByRole("button", { name: "Try again" }).click();

  await expect(page.getByText("Reconciliation Deep Dive").first()).toBeVisible();
  await expect(page.getByText(/Reconciliation marker/)).toBeVisible();
});
