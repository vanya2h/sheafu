# web

## 0.2.0

### Minor Changes

- d8fe87b: Migrate LLM calls to opencode.ai inference with a per-task two-tier Claude model map

  Every LLM call now goes through the opencode.ai Console instead of the hardcoded Anthropic client. `streamLLM()` takes a required task parameter and resolves the model from a new `LLM_TASK_MODELS` map in `packages/web/src/server/lib/llmConfig.ts`: Haiku tier for `assessment`, `study-plan`, and feedback tasks; Sonnet tier for `gaps`, `study-part`, `task-solution`, and curriculum generation.

- 52946d8: Migrate state management to rxfy; add activeSessions and published curricula endpoints

### Patch Changes

- d8fe87b: Gate pull requests on lint, typecheck and tests

  CI now runs the full quality gate on every PR instead of build+lint only, matching the repo's definition of done.

- d8fe87b: Apply database migrations on deploy and encode the Railway production config as code

  Every deploy now runs `prisma migrate deploy` before the server boots via the new `start:deploy` script, wired up in `railway.json` (RAILPACK builder, explicit `prisma generate` in the build command, `/healthz` healthcheck path with a 300s timeout). Adds a lightweight `/healthz` route for the deploy healthcheck.
