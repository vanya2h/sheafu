/* global process */
// Runs the Playwright smoke suite against an ephemeral Postgres database,
// a local app server, and a local Anthropic-compatible stub gateway.
// Usage:
//   pnpm --filter web run smoke                 # stub gateway, free/deterministic
//   pnpm --filter web run smoke:real            # real opencode.ai gateway, costs credits
// Extra Playwright args can be appended after `--`.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(scriptDir, "..");
const OPENCODE_PRODUCTION_BASE_URL = "https://opencode.ai/inference/anthropic";

function parseCliArgs(argv) {
  const args = argv.filter((arg) => arg !== "--");
  const realIdx = args.indexOf("--real");
  if (realIdx !== -1) args.splice(realIdx, 1);
  return { real: realIdx !== -1, forwardedArgs: args };
}

function parseErrorDetail(bodyText) {
  try {
    const parsed = JSON.parse(bodyText);
    const error = parsed?.error;
    if (error && typeof error.message === "string") {
      return `${typeof error.type === "string" ? `${error.type}: ` : ""}${error.message}`;
    }
  } catch {
    // Fall through to raw body snippet.
  }
  return bodyText.trim().slice(0, 200);
}

async function preflightRealGateway(apiKey, baseUrl) {
  const endpoint = `${baseUrl.replace(/\/+$/, "")}/v1/messages`;
  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-haiku-5-5",
        max_tokens: 1,
        messages: [{ role: "user", content: "Reply with ok." }],
      }),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `[smoke:real] Could not reach the real gateway at ${endpoint}: ${message}. Check SMOKE_OPENCODE_BASE_URL/network, or use the free stub suite: pnpm --filter web run smoke.`,
    );
  }

  const bodyText = await response.text().catch(() => "");
  if (response.ok) return;

  const detail = parseErrorDetail(bodyText);
  const detailSuffix = detail ? ` (${detail})` : "";
  if (response.status === 402) {
    throw new Error(
      `[smoke:real] Billing failure (HTTP 402 Payment Required)${detailSuffix}: the opencode.ai account is out of credits. Top up the balance and rerun, or use the free stub suite: pnpm --filter web run smoke.`,
    );
  }
  if (response.status === 429) {
    throw new Error(
      `[smoke:real] Rate limited (HTTP 429 Too Many Requests)${detailSuffix}: the gateway is throttling requests. Wait for the limit to reset and retry, or use the free stub suite: pnpm --filter web run smoke.`,
    );
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error(
      `[smoke:real] Authentication failed (HTTP ${response.status})${detailSuffix}: check OPENCODE_API_KEY.`,
    );
  }
  throw new Error(
    `[smoke:real] Provider preflight failed (HTTP ${response.status})${detailSuffix}: retry later or use the free stub suite: pnpm --filter web run smoke.`,
  );
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function runQuiet(command, args, options = {}) {
  return spawnSync(command, args, { cwd: webDir, encoding: "utf8", ...options });
}

function canRun(command, args = ["--version"]) {
  const result = runQuiet(command, args);
  return !result.error && result.status === 0;
}

function runOrThrow(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: webDir, stdio: "inherit", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} exited with status ${result.status}`);
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function buildEnv(overrides) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  return { ...env, ...overrides };
}

async function startDockerPostgres() {
  if (!canRun("docker", ["info"])) return null;

  const container = `sheafu-smoke-pg-${process.pid}`;
  const dbPort = await getFreePort();
  const image = process.env.SMOKE_POSTGRES_IMAGE ?? "postgres:16-alpine";
  const started = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "-d",
      "--name",
      container,
      "-e",
      "POSTGRES_USER=postgres",
      "-e",
      "POSTGRES_PASSWORD=postgres",
      "-e",
      "POSTGRES_DB=sheafu_smoke",
      "-p",
      `127.0.0.1:${dbPort}:5432`,
      image,
    ],
    { encoding: "utf8" },
  );
  if (started.error || started.status !== 0) {
    if (started.stderr) console.error(started.stderr.trim());
    return null;
  }

  const stop = async () => {
    spawnSync("docker", ["rm", "-f", container], { stdio: "ignore" });
  };

  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const ready = spawnSync("docker", ["exec", container, "pg_isready", "-U", "postgres", "-d", "sheafu_smoke"], {
      stdio: "ignore",
    });
    if (!ready.error && ready.status === 0) {
      return {
        url: `postgresql://postgres:postgres@127.0.0.1:${dbPort}/sheafu_smoke`,
        description: `Docker container ${container} (${image})`,
        stop,
      };
    }
    await sleep(200);
  }

  await stop();
  throw new Error("Scratch Postgres container did not become ready within 60s");
}

function findPostgresBinary(name) {
  const fromPath = runQuiet("which", [name]);
  if (!fromPath.error && fromPath.status === 0) {
    const resolved = fromPath.stdout.trim();
    if (resolved) return resolved;
  }
  for (const root of ["/opt/homebrew/opt", "/usr/local/opt"]) {
    for (const version of ["18", "17", "16", "15", "14"]) {
      const candidate = path.join(root, `postgresql@${version}`, "bin", name);
      if (existsSync(candidate)) return candidate;
    }
  }
  const postgresApp = `/Applications/Postgres.app/Contents/Versions/latest/bin/${name}`;
  return existsSync(postgresApp) ? postgresApp : null;
}

async function startLocalPostgres() {
  const initdb = findPostgresBinary("initdb");
  const pgCtl = findPostgresBinary("pg_ctl");
  if (!initdb || !pgCtl) return null;

  const root = mkdtempSync(path.join(tmpdir(), "sheafu-smoke-pg-"));
  const dataDir = path.join(root, "data");
  const socketDir = path.join(root, "sock");
  mkdirSync(socketDir);
  const dbPort = await getFreePort();

  const cleanupDir = () => rmSync(root, { recursive: true, force: true });

  const init = spawnSync(initdb, ["-D", dataDir, "-U", "postgres", "--auth=trust", "--no-locale", "-E", "UTF8"], {
    encoding: "utf8",
  });
  if (init.error || init.status !== 0) {
    cleanupDir();
    return null;
  }

  const started = spawnSync(
    pgCtl,
    [
      "-D",
      dataDir,
      "-l",
      path.join(root, "postgres.log"),
      "-o",
      `-p ${dbPort} -k ${socketDir} -h 127.0.0.1`,
      "-w",
      "-t",
      "30",
      "start",
    ],
    { encoding: "utf8" },
  );
  if (started.error || started.status !== 0) {
    if (started.stderr) console.error(started.stderr.trim());
    cleanupDir();
    return null;
  }

  return {
    url: `postgresql://postgres@127.0.0.1:${dbPort}/postgres`,
    description: `local Postgres cluster at ${root}`,
    stop: async () => {
      spawnSync(pgCtl, ["-D", dataDir, "-m", "immediate", "stop"], { stdio: "ignore" });
      cleanupDir();
    },
  };
}

async function main() {
  const { real, forwardedArgs } = parseCliArgs(process.argv.slice(2));
  const realApiKey = (process.env.SMOKE_OPENCODE_API_KEY ?? process.env.OPENCODE_API_KEY ?? "").trim();
  const realBaseUrl = (process.env.SMOKE_OPENCODE_BASE_URL ?? OPENCODE_PRODUCTION_BASE_URL).trim().replace(/\/+$/, "");

  if (real) {
    if (!realApiKey) {
      throw new Error(
        "[smoke:real] OPENCODE_API_KEY is not set. Add it to the root .env or export it, then rerun `pnpm --filter web run smoke:real` (or use the free stub suite: `pnpm --filter web run smoke`).",
      );
    }
    console.log(`[smoke:real] preflighting real LLM gateway at ${realBaseUrl}`);
    await preflightRealGateway(realApiKey, realBaseUrl);
  }

  let database;
  if (process.env.SMOKE_DATABASE_URL) {
    database = {
      url: process.env.SMOKE_DATABASE_URL,
      description: "SMOKE_DATABASE_URL",
      stop: async () => {},
    };
  } else {
    database = await startDockerPostgres();
    if (!database) database = await startLocalPostgres();
    if (!database) {
      throw new Error(
        "Could not start a scratch Postgres database. Install Docker or Postgres, or set SMOKE_DATABASE_URL to a scratch database.",
      );
    }
  }

  let stopped = false;
  const stopDatabase = async () => {
    if (stopped) return;
    stopped = true;
    await database.stop();
  };

  const onSignal = (signal) => {
    void stopDatabase().finally(() => process.exit(signal === "SIGINT" ? 130 : 143));
  };
  process.on("SIGINT", () => onSignal("SIGINT"));
  process.on("SIGTERM", () => onSignal("SIGTERM"));

  try {
    const appPort = process.env.SMOKE_APP_PORT ?? String(await getFreePort());
    const stubPort = process.env.SMOKE_STUB_PORT ?? String(await getFreePort());
    const appUrl = process.env.SMOKE_BASE_URL ?? `http://127.0.0.1:${appPort}`;
    const stubUrl = process.env.SMOKE_STUB_URL ?? `http://127.0.0.1:${stubPort}`;
    const llmApiKey = real ? realApiKey : "smoke-test-key";
    const llmBaseUrl = real ? realBaseUrl : stubUrl;
    const tag = real ? "[smoke:real]" : "[smoke]";

    const env = buildEnv({
      DATABASE_URL: database.url,
      BETTER_AUTH_URL: appUrl,
      BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET ?? "smoke-test-secret-0123456789abcdef",
      OPENCODE_API_KEY: llmApiKey,
      OPENCODE_BASE_URL: llmBaseUrl,
      SMOKE_PROFILE: real ? "real" : "stub",
      SMOKE_OPENCODE_API_KEY: llmApiKey,
      SMOKE_OPENCODE_BASE_URL: llmBaseUrl,
      SMOKE_BASE_URL: appUrl,
      SMOKE_STUB_URL: stubUrl,
      SMOKE_APP_PORT: appPort,
      SMOKE_STUB_PORT: stubPort,
    });

    console.log(`${tag} database: ${database.description}`);
    console.log(`${tag} app: ${appUrl}`);
    console.log(
      `${tag} LLM gateway: ${real ? `${realBaseUrl} (real credits will be used)` : `local stub at ${stubUrl}`}`,
    );

    if (!existsSync(path.join(webDir, "node_modules/@prisma/client-generated"))) {
      console.log("[smoke] generating Prisma client");
      runOrThrow("pnpm", ["exec", "prisma", "generate"], { env });
    }

    console.log("[smoke] applying migrations");
    runOrThrow("pnpm", ["exec", "prisma", "migrate", "deploy"], { env });

    console.log("[smoke] building app");
    runOrThrow("pnpm", ["exec", "react-router", "build"], { env: { ...env, NODE_ENV: "production" } });

    const playwright = spawn("pnpm", ["exec", "playwright", "test", ...forwardedArgs], {
      cwd: webDir,
      env,
      stdio: "inherit",
    });
    const exitCode = await new Promise((resolve, reject) => {
      playwright.on("error", reject);
      playwright.on("close", (code) => resolve(code ?? 1));
    });

    await stopDatabase();
    process.exit(exitCode);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    await stopDatabase();
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
