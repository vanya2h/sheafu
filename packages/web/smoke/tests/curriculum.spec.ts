import { expect, test } from "@playwright/test";
import { STUB_URL } from "../support";

test("generates a curriculum outline and phase, then publishes it", async ({ page, request }) => {
  await page.goto("/curriculum/new");
  await expect(page.getByText("Paste a job posting URL")).toBeVisible();

  await page.getByPlaceholder("Paste job URL here..").fill(`${STUB_URL}/job-posting`);
  const generateButton = page.getByRole("button", { name: /Generate program/ });
  await expect(generateButton).toBeEnabled();
  await generateButton.click();

  await expect(page).toHaveURL(/\/curriculum\/draft\/[^/]+\/outline$/);
  const draftId = page.url().match(/\/curriculum\/draft\/([^/]+)\/outline$/)?.[1];
  expect(draftId, `unexpected draft URL: ${page.url()}`).toBeTruthy();

  try {
    await expect(page.getByRole("heading", { name: "Smoke Test Program", level: 2 })).toBeVisible();
    await expect(page.getByText("Smoke Phase Title")).toBeVisible();

    const startGenerating = page.getByRole("button", { name: /Start generating/ });
    await expect(startGenerating).toBeEnabled();
    await startGenerating.click();
    await expect(page).toHaveURL(new RegExp(`/curriculum/draft/${draftId}/phases/smoke-phase$`));

    await expect(page.getByText("Smoke Task Title")).toBeVisible();
    const finishButton = page.getByRole("button", { name: /Finish/ });
    await expect(finishButton).toBeEnabled();
    await finishButton.click();

    await expect(page).toHaveURL(new RegExp(`/curriculum/draft/${draftId}/finish$`));
    await expect(page.getByRole("heading", { name: "Program Ready!" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Smoke Test Program", level: 1 })).toBeVisible();

    await page.getByRole("button", { name: "Open Program" }).click();
    await expect(page).toHaveURL(new RegExp(`/curriculum/${draftId}$`));
    await expect(page.getByRole("heading", { name: "Smoke Task Title" })).toBeVisible();
  } finally {
    if (draftId) await request.delete(`/api/curriculums/${draftId}`);
  }
});
