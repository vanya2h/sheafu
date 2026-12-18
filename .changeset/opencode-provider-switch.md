---
"web": minor
---

Migrate LLM calls to opencode.ai inference with a per-task two-tier Claude model map

Every LLM call now goes through the opencode.ai Console instead of the hardcoded Anthropic client. `streamLLM()` takes a required task parameter and resolves the model from a new `LLM_TASK_MODELS` map in `packages/web/src/server/lib/llmConfig.ts`: Haiku tier for `assessment`, `study-plan`, and feedback tasks; Sonnet tier for `gaps`, `study-part`, `task-solution`, and curriculum generation.
