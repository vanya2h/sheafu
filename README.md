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

End-to-end smoke tests cover health/auth protection, sign-up and sign-in, CV upload → profile extraction, the full study-session flow (assessment → gaps → study plan/part → hands-on → write-up feedback), curriculum outline/phase generation, and the LLM SSE error/retry path.

```bash
pnpm --filter web exec playwright install chromium   # once per machine
pnpm --filter web run smoke                          # one command: scratch DB + stub gateway + app + suite
```

The runner starts an ephemeral scratch Postgres database (via Docker, falling back to local Postgres binaries; or set `SMOKE_DATABASE_URL` to use your own scratch database), applies migrations, starts the app and a local Anthropic-compatible stub gateway, runs the Playwright suite, and cleans up. LLM calls never hit the real opencode.ai gateway or spend credits.

- By default the app is pointed at the stub gateway via `OPENCODE_BASE_URL`. To point the suite at the real gateway later, change the single LLM base URL env line (e.g. `SMOKE_OPENCODE_BASE_URL=https://opencode.ai/inference/anthropic` with `SMOKE_OPENCODE_API_KEY=...`).
- Extra Playwright arguments are forwarded: `pnpm --filter web run smoke -- --grep "study"` or `--headed`.
- Smoke tests are not wired into CI yet.

## Curriculums

Learning content is defined statically in `packages/web/src/data/curriculums/`. Each curriculum is a `CurriculumDef` with topics and tasks; task IDs are referenced by the `TaskCompletion` and `DailyActivity` Prisma models. Use the `/generate-curriculum` Claude Code skill to scaffold a new curriculum from a job-posting URL.

## Tooling

- Runtime: Node.js, pnpm workspaces
- Build orchestration: Turborepo
- Auth: Better Auth (email/password)
- Database: Postgres via Prisma v7 + `PrismaPg` adapter
