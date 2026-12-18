import { expect, test } from "@playwright/test";
import { makeTextPdf } from "../support";

test("CV upload extracts a profile and unlocks the dashboard", async ({ page, request }) => {
  await request.delete("/api/profile");

  await page.goto("/");
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByText(/Hello, Smoke Test User/)).toBeVisible();

  const cv = makeTextPdf([
    "Smoke Test User",
    "Senior fullstack engineer with eight years of experience building web applications.",
    "Strongest in TypeScript, React, Node.js, PostgreSQL, and browser testing.",
    "Recent role: Senior Engineer at Smoke Labs, building internet products and test tooling.",
    "Skills: TypeScript, React, Node.js, SQL, API design, automated testing, technical writing.",
  ]);

  await page.locator('input[type="file"][accept="application/pdf"]').first().setInputFiles({
    name: "cv.pdf",
    mimeType: "application/pdf",
    buffer: cv,
  });

  await expect(page.getByRole("heading", { name: "Your Profile" })).toBeVisible();
  await expect(page.getByText(/Senior fullstack engineer with ~8 years/)).toBeVisible();

  const profileResponse = await request.get("/api/profile");
  expect(profileResponse.status()).toBe(200);
  const profileData = (await profileResponse.json()) as { profile?: { markdown?: string } };
  expect(profileData.profile?.markdown).toContain("Senior fullstack engineer with ~8 years");

  await page.getByRole("button", { name: /Continue with this profile/ }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText("Upload your CV for a tailored experience.")).toHaveCount(0);
});
