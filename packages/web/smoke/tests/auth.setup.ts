import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test as setup } from "@playwright/test";
import { resetTestUserState, TEST_USER } from "../support";

const authFile = path.resolve(import.meta.dirname, "../../.smoke/auth/user.json");

setup("create and authenticate the dedicated smoke test user", async ({ request }) => {
  const credentials = { email: TEST_USER.email, password: TEST_USER.password };

  let response = await request.post("/api/auth/sign-in/email", { data: credentials });
  if (!response.ok()) {
    response = await request.post("/api/auth/sign-up/email", {
      data: { name: TEST_USER.name, ...credentials },
    });
  }
  if (!response.ok()) {
    // The account may already exist if a previous run was interrupted between
    // sign-up and sign-in; try signing in once more before failing.
    response = await request.post("/api/auth/sign-in/email", { data: credentials });
  }

  expect(response.ok(), `auth request failed: ${response.status()} ${await response.text()}`).toBeTruthy();

  await resetTestUserState(request);

  await mkdir(path.dirname(authFile), { recursive: true });
  await request.storageState({ path: authFile });
});
