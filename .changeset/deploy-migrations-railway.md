---
"web": patch
---

Apply database migrations on deploy and encode the Railway production config as code

Every deploy now runs `prisma migrate deploy` before the server boots via the new `start:deploy` script, wired up in `railway.json` (RAILPACK builder, explicit `prisma generate` in the build command, `/healthz` healthcheck path with a 300s timeout). Adds a lightweight `/healthz` route for the deploy healthcheck.
