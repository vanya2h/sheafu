# Sheafu.com

Open-source curriculum and study tracker. Defines learning paths, walks through topics step-by-step (assess → study → hands-on → write-up → feedback), and tracks daily progress as an activity heatmap.

Hosted at [learn.vanya2h.me](https://learn.vanya2h.me) — or self-host your own instance.

## Structure

```
dashboard/
├── packages/
│   └── web/                          # Full-stack app
│       ├── app/routes/               # React Router v7 page routes
│       ├── src/data/curriculums/     # Curriculum definitions (interview-prep, ml, ux-design, ...)
│       ├── src/server/               # Hono API, Better Auth, Prisma client
│       └── prisma/schema.prisma      # Postgres schema
└── .claude/skills/                   # Claude Code skills
```

## Self-hosting

Requirements: Node.js, pnpm, Postgres.

```bash
pnpm install
cp .env.example .env                  # fill in DATABASE_URL, BETTER_AUTH_*, OPENCODE_API_KEY (or legacy ANTHROPIC_API_KEY)
pnpm --filter web run db:migrate      # apply schema
pnpm --filter web run dev             # dev server with SSR
```

A `Dockerfile` is included for container deploys.

## Web package

React Router v7 (SSR) + Hono API + Prisma v7 + Better Auth.

```bash
pnpm --filter web run dev         # dev server with SSR
pnpm --filter web run typecheck   # react-router typegen + tsc --noEmit
pnpm --filter web run db:migrate  # prisma migrate dev
pnpm --filter web run db:studio   # Prisma Studio
```

See [CLAUDE.md](CLAUDE.md) for architecture details (routing layers, auth, Prisma setup, UI conventions).

## Smoke tests (Playwright)

Two profiles share one Playwright suite:

| Command | Gateway | Scope | Cost / speed |
| --- | --- | --- | --- |
| `pnpm --filter web run smoke` | Local Anthropic-compatible stub | Full suite: health/auth protection, sign-up/sign-in, CV upload → profile extraction, full study session (assessment → gaps → study plan/part → hands-on → write-up feedback), curriculum outline/phase generation, LLM SSE error/retry | Free, deterministic, ~25 s |
| `pnpm --filter web run smoke:real` | Real `https://opencode.ai/inference/anthropic` gateway | LLM-dependent flows only: CV upload → profile extraction, one study session (assessment, gaps, study part, one feedback), one curriculum outline | Costs real credits, requires a non-empty `OPENCODE_API_KEY` balance, slower (up to 120 s per LLM step) |

```bash
pnpm --filter web exec playwright install chromium   # once per machine
pnpm --filter web run smoke                          # default stub profile (one command)
pnpm --filter web run smoke:real                     # real-LLM profile (uses OPENCODE_API_KEY from root .env/env)
```

The runner starts an ephemeral scratch Postgres database (via Docker, falling back to local Postgres binaries; or set `SMOKE_DATABASE_URL` to use your own scratch database), applies Prisma migrations, builds the app, runs the Playwright subset for the selected profile, and cleans up. By default the app is pointed at the local stub gateway via `OPENCODE_BASE_URL` and never spends credits; `smoke:real` passes through the real `OPENCODE_API_KEY` plus `https://opencode.ai/inference/anthropic` (overridable via `SMOKE_OPENCODE_API_KEY` / `SMOKE_OPENCODE_BASE_URL`). The real profile preflights the gateway and fails fast with a clear billing (HTTP 402), rate-limit (HTTP 429), or auth message instead of a timeout, and its assertions check structure/non-empty streamed content rather than exact strings.

- Extra Playwright arguments are forwarded: `pnpm --filter web run smoke -- --grep "study"` or `--headed`.
- Smoke tests are not wired into CI yet.

## Curriculums

Learning content is defined statically in `packages/web/src/data/curriculums/`. Each curriculum is a `CurriculumDef` with topics and tasks; task IDs are referenced by the `TaskCompletion` and `DailyActivity` Prisma models. Use the `/generate-curriculum` Claude Code skill to scaffold a new curriculum from a job-posting URL.

## Tooling

- Runtime: Node.js, pnpm workspaces
- Build orchestration: Turborepo
- Auth: Better Auth (email/password)
- Database: Postgres via Prisma v7 + `PrismaPg` adapter
