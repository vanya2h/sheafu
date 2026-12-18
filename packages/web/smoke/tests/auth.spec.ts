import { expect, test } from "@playwright/test";
import { TEST_USER } from "../support";

test.use({ storageState: { cookies: [], origins: [] } });

test("healthz returns ok", async ({ request }) => {
  const response = await request.get("/healthz");
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
});

test("unauthenticated /profile redirects to sign-in", async ({ page }) => {
  await page.goto("/profile");
  await expect(page).toHaveURL(/\/sign-in\?redirect=/);
  expect(new URL(page.url()).searchParams.get("redirect")).toBe("/profile");
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
});

test("unauthenticated API endpoints return 401", async ({ request }) => {
  const llmEndpoints = [
    "/api/llm/assessment",
    "/api/llm/gaps",
    "/api/llm/study-plan",
    "/api/llm/study-part",
    "/api/llm/task-solution",
    "/api/llm/hands-on-feedback",
    "/api/llm/write-up-feedback",
  ];
  for (const endpoint of llmEndpoints) {
    const response = await request.post(endpoint, { data: {} });
    expect(response.status(), endpoint).toBe(401);
    expect(await response.json(), endpoint).toEqual({ error: "Unauthorized" });
  }

  const profile = await request.get("/api/profile");
  expect(profile.status()).toBe(401);
  expect(await profile.json()).toEqual({ error: "Unauthorized" });
});

test("sign up creates a Better Auth account and opens onboarding", async ({ page }) => {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await page.goto("/sign-up");
  await page.getByLabel("Name").fill("Smoke Signup");
  await page.getByLabel("Email").fill(`smoke-signup-${suffix}@sheafu.test`);
  await page.getByLabel("Password").fill("SmokeTestPassword123!");
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByText(/Hello, Smoke Signup/)).toBeVisible();
});

test("sign in works for the seeded test user", async ({ page }) => {
  await page.goto("/sign-in?redirect=%2Fprofile");
  await page.getByLabel("Email").fill(TEST_USER.email);
  await page.getByLabel("Password").fill(TEST_USER.password);
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByText(/Hello,|Your Profile/).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "New program" })).toBeVisible();
});
