import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const isRealProfile = process.env.SMOKE_PROFILE === "real";
const appPort = process.env.SMOKE_APP_PORT ?? "3210";
const stubPort = process.env.SMOKE_STUB_PORT ?? "3211";
const appUrl = process.env.SMOKE_BASE_URL ?? `http://127.0.0.1:${appPort}`;
const stubUrl = process.env.SMOKE_STUB_URL ?? `http://127.0.0.1:${stubPort}`;
const llmBaseUrl =
  process.env.SMOKE_OPENCODE_BASE_URL ?? (isRealProfile ? "https://opencode.ai/inference/anthropic" : stubUrl);
const llmApiKey =
  process.env.SMOKE_OPENCODE_API_KEY ?? (isRealProfile ? (process.env.OPENCODE_API_KEY ?? "") : "smoke-test-key");
const authFile = path.resolve(import.meta.dirname, ".smoke/auth/user.json");

function serverEnv(overrides: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  return { ...env, ...overrides };
}

export default defineConfig({
  testDir: "./smoke/tests",
  outputDir: "./test-results",
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: appUrl,
    locale: "en-US",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "setup",
      testMatch: /auth\.setup\.ts/,
    },
    {
      name: "chromium",
      dependencies: ["setup"],
      use: {
        ...devices["Desktop Chrome"],
        storageState: authFile,
      },
      ...(isRealProfile
        ? { testMatch: /real-llm\.spec\.ts/ }
        : { testIgnore: [/auth\.setup\.ts/, /real-llm\.spec\.ts/] }),
    },
  ],
  webServer: [
    ...(isRealProfile
      ? []
      : [
          {
            command: "node smoke/stub-gateway.mjs",
            url: `${stubUrl}/__health`,
            cwd: import.meta.dirname,
            reuseExistingServer: false,
            timeout: 30_000,
            env: serverEnv({
              SMOKE_STUB_PORT: stubPort,
            }),
          },
        ]),
    {
      command: "pnpm exec react-router-serve ./build/server/index.js",
      url: `${appUrl}/healthz`,
      cwd: import.meta.dirname,
      reuseExistingServer: false,
      timeout: 120_000,
      env: serverEnv({
        NODE_ENV: "production",
        PORT: appPort,
        HOST: "127.0.0.1",
        DATABASE_URL: process.env.DATABASE_URL ?? "",
        BETTER_AUTH_URL: appUrl,
        BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET ?? "smoke-test-secret-0123456789abcdef",
        OPENCODE_API_KEY: llmApiKey,
        OPENCODE_BASE_URL: llmBaseUrl,
        ANTHROPIC_API_KEY: "",
        SMOKE_STUB_URL: stubUrl,
      }),
    },
  ],
});
