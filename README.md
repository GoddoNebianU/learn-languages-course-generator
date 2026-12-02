# learn-languages-course-generator

A standalone CLI that generates **course packages** (versioned `.zip` archives) consumed by the `learn-languages` app. The two repositories share no code: the only coupling point is the vendored JSON Schema contract and the course-package zip format.

```
learn-languages (consumer)                     learn-languages-course-generator (producer)
  course-packages/{slug}@{ver}.zip  ◀────────  pack --out <dir> produces the zip
  contracts/course-package.schema.json ◀─────▶  contracts/course-package.schema.json
  (validate + unpack at build time)             (generate → validate → pack; workspace holds regenerable state)
```

## Requirements

- Node.js >= 22
- pnpm (via `corepack enable`)

## Commands

```bash
corepack enable && pnpm install

coursegen syllabus      --lang "Uyghur" [--learner Chinese] [--chapters 12] [--no-profile]
coursegen lessons       --course uyghur2 [--concurrency 50] [--max-attempts 3] [--no-fewshot]
coursegen vocabulary    --course uyghur2 [--start l10] [--dry-run]
coursegen genders       [--course uyghur2]
coursegen illustrations --course uyghur2 [--chapters N] [--concurrency 3] [--force] [--regen-roster]
coursegen pipeline      --course uyghur2 [--lang "Kazakh"]        # syllabus? → lessons → vocabulary → genders
coursegen import        --from <course-package.zip | legacy course directory> [--course slug] [--illustrations-dir <dir>]
coursegen pack          --course uyghur2 [--out <dir>] [--version 1.0.0]
```

Run the CLI with `pnpm coursegen -- <command>` or `./bin/coursegen <command>`.

Every command accepts the global `--workspace <dir>` flag (default: `$COURSEGEN_WORKSPACE` or `./data`).

**Iterating on an existing course:** `import --from <learn-languages>/course-packages/{slug}@{ver}.zip` → run the generation commands incrementally → `pack --out <learn-languages>/course-packages/` (replace the old package, bump the version) → the consumer picks it up on its next install/build.

## Environment variables

- `DEEPSEEK_API_KEY` — required for generation commands (missing key produces an actionable error).
- `OPENROUTER_API_KEY` — required only for `illustrations` (FLUX image generation).
- `COURSEGEN_WORKSPACE` — optional default workspace root (otherwise `./data`).
- `LERNU_LANGUAGES_DIR` — optional path to the companion `learn-languages` checkout, used as a convenience when locating its `course-packages/` directory. Default: `../learn-languages` (a sibling of this repository).
- `import` and `pack` are fully local commands and do not require any API key.

Copy `.env.example` to `.env` and fill in the keys you need. `.env` is gitignored.

## Architecture

Dependencies point strictly inward: `cli → services → (core, graph, packaging, infra)`.

```
contracts/                     shared contract (JSON Schema 2020-12, vendored in both repos)
src/
├── main.ts / cli/             CLI entry point + command registry (thin: parse flags → call service → print)
├── services/                  use-case orchestration (one service per command; dependencies injected)
├── core/                      pure domain, zero IO / zero env: prompts / schemas / vocabulary /
│                              roster / gender / critique / profile (language-teaching profiles)
├── graph/                     LangGraph workflows (lesson: generate→critique; course: fan-out)
├── packaging/                 contract loading (Ajv) / manifest + sha256 / zip (fflate)
└── infra/                     ports + adapters: LlmPort→DeepSeek, ImagePort→FLUX,
                               CourseWorkspace (single source of workspace IO), RunLogger
```

- **Interface-oriented:** LLM and image generation are injected through `LlmPort` / `ImagePort`. Adapters read env only when constructed, so `import` and `pack` never touch API keys. Swapping providers only touches `infra/`.
- **Byte-stable prompts:** system/user message splitting plus boundary memoization serve DeepSeek prefix caching. Tests lock this contract.
- **Idempotent and resumable:** already-generated lessons and illustrations are skipped; `vocabulary` supports `--start` to regenerate from a given lesson.
- **Quality gates:** `pnpm typecheck` and `pnpm test` (vocabulary pure functions + prompt cache-stability contract).

## Contract (the only coupling point)

`contracts/course-package.schema.json` defines the course-package manifest, syllabus, lesson, and roster. Both repositories keep a **byte-identical** copy. To change the contract: bump `schemaVersion` → sync the copy in both repositories → pass all quality gates in both. The producer validates with Ajv and writes a sha256 manifest; the consumer validates the version and checksums when unpacking and fails the build on mismatch.

Course-package zip layout (`{slug}@{version}.zip`):

```
course.json                    manifest (schemaVersion/packageVersion/chapters/asset list/checksums)
syllabus.json                  syllabus (split chapter files are merged permanently at pack time)
lessons/{lessonId}.json        lesson content (flattened by the consumer when unpacking)
roster.json                    character roster (optional)
illustrations/{file}.png       illustrations
```

Note: **`import` and `pack` move lessons and roster files byte-for-byte** (validate only, never re-serialize), so the zip matches content already committed in the consumer repository with zero diff. Only newly generated content uses this CLI's serializer.

## Workspace

`data/courses/{slug}/` (gitignored) mirrors the zip payload layout: `syllabus.json` + `lessons/` + `roster.json` + `illustrations/`. The manifest is a pack-time product and is not persisted. Language-teaching research documents from the companion `learn-languages` repository are the authoritative content reference; their structured distillation lives in `src/core/profile/{lang}.json`.

## License

MIT — see [LICENSE](LICENSE).
