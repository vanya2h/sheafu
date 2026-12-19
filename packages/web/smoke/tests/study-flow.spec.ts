import { expect, test } from "@playwright/test";
import { resetTopicSession, STUDY_TASK, waitForSessionPhase } from "../support";

const topicBase = `/topic/${STUDY_TASK.curriculumId}/${STUDY_TASK.taskId}`;

test.beforeEach(async ({ request }) => {
  await resetTopicSession(request, STUDY_TASK.taskId);
});

test.afterEach(async ({ request }) => {
  await resetTopicSession(request, STUDY_TASK.taskId);
});

test("runs assessment, gaps, study, hands-on and write-up feedback end to end", async ({ page, request }) => {
  await page.goto(`${topicBase}/choice`);
  await expect(page.getByText("How do you want to start?")).toBeVisible();

  await page.getByRole("link", { name: /Quick assessment first/ }).click();
  await expect(page).toHaveURL(/\/assess$/);

  await expect(page.getByText(/How does React reconciliation work\?/)).toBeVisible();
  const answerBoxes = page.locator("textarea");
  await expect(answerBoxes).toHaveCount(3);
  await answerBoxes.nth(0).fill("React compares element trees and applies minimal DOM updates.");
  await answerBoxes.nth(1).fill("Render creates elements; fiber schedules work; commit applies side effects.");
  await answerBoxes.nth(2).fill("For non-urgent updates that can be interrupted.");

  await page.getByRole("button", { name: "Submit answers" }).click();
  await expect(page).toHaveURL(/\/gaps$/);
  await expect(page.getByText("Here's what your assessment showed")).toBeVisible();
  await expect(page.getByText("Solid React fundamentals with gaps in advanced rendering.")).toBeVisible();
  await expect(page.getByText("Fiber scheduling details")).toBeVisible();
  await expect(page.getByText("Server components boundary")).toBeVisible();

  await waitForSessionPhase(page, STUDY_TASK.taskId, "gaps-review");
  await page.getByRole("button", { name: "Start studying" }).click();
  await expect(page).toHaveURL(/\/study$/);

  await expect(page.getByText("Reconciliation Deep Dive").first()).toBeVisible();
  await expect(page.getByText(/Reconciliation marker/)).toBeVisible();
  await waitForSessionPhase(page, STUDY_TASK.taskId, "study");

  await page.getByRole("button", { name: "Practice", exact: true }).click();
  await expect(page).toHaveURL(/\/hands-on$/);
  await expect(page.getByText("Task 1", { exact: true })).toBeVisible();
  await expect(page.getByText(/Hands-on task marker/)).toBeVisible();

  await page.getByRole("button", { name: "See solution", exact: true }).click();
  await expect(page.getByText(/Solution marker/)).toBeVisible();

  await page.getByLabel("Text input").fill("React schedules transitions with lower priority lanes.");
  await page.getByRole("button", { name: "Submit for feedback", exact: true }).click();
  await expect(page).toHaveURL(/\/feedback$/);
  await expect(page.getByText(/Hands-on feedback marker/)).toBeVisible();

  const reflectionButton = page.getByRole("button", { name: "Reflection", exact: true });
  await expect(reflectionButton).toBeEnabled();
  await reflectionButton.click();
  await expect(page).toHaveURL(/\/write-up$/);
  await expect(page.getByText("What surprised you about fiber scheduling?")).toBeVisible();

  await page.getByLabel("Text input").fill("Fiber makes rendering interruptible by splitting work into units.");
  await page.getByRole("button", { name: "Submit reflection", exact: true }).click();
  await expect(page.getByText(/Write-up feedback marker/)).toBeVisible();

  await page.getByRole("button", { name: "Complete", exact: true }).click();
  await expect(page).toHaveURL(/\/complete$/);
  await expect(page.getByText("Topic Complete!")).toBeVisible();

  const progressResponse = await request.get("/api/progress");
  expect(progressResponse.status()).toBe(200);
  const progress = (await progressResponse.json()) as { completedTaskIds?: Record<string, string> };
  expect(progress.completedTaskIds?.[STUDY_TASK.taskId]).toBeTruthy();
});
