# learn-languages-course-generator — course-generation CLI

Scope: this entire repository (`src/`, `contracts/`, `bin/`). It is independent of the consumer `learn-languages` repository; the produced course-package zips and the vendored contract are the only coupling points between the two repos.

## Hard constraints

- **Zero code coupling between the two repos**: never import modules from the consumer repository, and never hardcode paths into it. Data is exchanged only through course-package zips and the contract (`contracts/course-package.schema.json`, byte-identical to the consumer's `contracts/` copy; contract changes must be synced to both repos and bump `schemaVersion`).
- **Dependencies point strictly inward**: `cli → services → (core, graph, packaging, infra)`. `core` has zero IO and zero env; LLMs and image generation are always injected via `LlmPort` / `ImagePort`, and adapters are assembled only in `src/context.ts`. Do not introduce `process.env` or direct `fetch` calls in `core`/`graph`.
- **Prompt byte stability is load-bearing**: the system/user split and boundary memoization serve DeepSeek prefix caching, and `core/prompts/lesson-prompt.test.ts` locks this contract. Prompt-builder changes must keep the test green.
- **Lessons and roster move byte-for-byte**: `import`/`pack` validate but do not re-serialize (zero diff with the consumer repository); only newly generated content uses our serializer. The workspace does not store a manifest (it is derived at pack time).
- **Generated output is committed material**: zips are committed directly into the consumer repository, so review generated content before packing; regeneration overwrites manual edits.

## Maintenance

| What you change               | What must stay in sync                                             |
| ----------------------------- | ------------------------------------------------------------------ |
| Contract schema               | Byte-identical copies in both repos + `schemaVersion` bump + all gates pass |
| Command surface (add/rename)  | `src/cli/commands.ts` registration + README command table + `main.ts` help text |
| Lesson/syllabus structure     | `core/content-schema.ts` (zod) and the JSON contract side           |
| Language profiles             | `core/profile/{lang}.json` + research docs in the consumer repo     |
| LLM provider/model            | `infra/` (adapter); `core`/`services` stay unaware                  |

## Runtime

`DEEPSEEK_API_KEY` (required for generation), `OPENROUTER_API_KEY` (illustrations), `COURSEGEN_WORKSPACE` (default `./data`), and `LERNU_LANGUAGES_DIR` (optional companion checkout path, default `../learn-languages`). See `README.md`.
