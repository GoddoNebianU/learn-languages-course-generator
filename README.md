# learn-languages-course-generator

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-22-5FA04E?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![pnpm](https://img.shields.io/badge/pnpm-11-F69220?logo=pnpm&logoColor=white)](https://pnpm.io/)

一个独立的 CLI，用于生成由 `learn-languages` 应用消费的**课程包**（带版本号的 `.zip` 归档）。两个仓库之间不共享代码：唯一的耦合点是随仓库内置的 JSON Schema 契约以及课程包 zip 格式。

```
learn-languages（消费方）                        learn-languages-course-generator（生产方）
  course-packages/{slug}@{ver}.zip  ◀────────  pack --out <dir> 生成 zip
  contracts/course-package.schema.json ◀─────▶  contracts/course-package.schema.json
  （构建时校验并解包）                           （生成 → 校验 → 打包；工作区仅保存可再生成的状态）
```

## 环境要求

- Node.js >= 22
- pnpm（通过 `corepack enable` 启用）

## 命令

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

通过 `pnpm coursegen -- <command>` 或 `./bin/coursegen <command>` 运行 CLI。

每个命令都接受全局参数 `--workspace <dir>`（默认值：`$COURSEGEN_WORKSPACE` 或 `./data`）。

**在已有课程上迭代：** `import --from <learn-languages>/course-packages/{slug}@{ver}.zip` → 增量运行各生成命令 → `pack --out <learn-languages>/course-packages/`（替换旧包并提升版本号）→ 消费方会在下次安装/构建时采用新包。

## 环境变量

- `DEEPSEEK_API_KEY` — 生成类命令必需（缺少密钥时会给出可操作的错误提示）。
- `OPENROUTER_API_KEY` — 仅 `illustrations` 命令需要（FLUX 图像生成）。
- `COURSEGEN_WORKSPACE` — 可选，默认工作区根目录（否则为 `./data`）。
- `LERNU_LANGUAGES_DIR` — 可选，配套 `learn-languages` 检出的路径，用于便捷定位其 `course-packages/` 目录。默认值：`../learn-languages`（本仓库的同级目录）。
- `import` 与 `pack` 是完全本地的命令，不需要任何 API 密钥。

将 `.env.example` 复制为 `.env` 并填入所需的密钥。`.env` 已被 gitignore 忽略。

## 架构

依赖严格向内指向：`cli → services → (core, graph, packaging, infra)`。

```
contracts/                     共享契约（JSON Schema 2020-12，两个仓库各内置一份）
src/
├── main.ts / cli/             CLI 入口 + 命令注册表（保持轻薄：解析参数 → 调用 service → 打印结果）
├── services/                  用例编排（每个命令一个 service；依赖通过注入提供）
├── core/                      纯领域逻辑，零 IO / 零环境变量：prompts / schemas / vocabulary /
│                              roster / gender / critique / profile（语言教学档案）
├── graph/                     LangGraph 工作流（课时：生成→评审；课程：扇出）
├── packaging/                 契约加载（Ajv）/ manifest + sha256 / zip（fflate）
└── infra/                     端口与适配器：LlmPort→DeepSeek、ImagePort→FLUX、
                               CourseWorkspace（工作区 IO 的唯一入口）、RunLogger
```

- **面向接口：** 大模型与图像生成分别通过 `LlmPort` / `ImagePort` 注入。适配器仅在构造时读取环境变量，因此 `import` 与 `pack` 从不接触 API 密钥。更换服务商只需改动 `infra/`。
- **字节稳定的提示词：** system/user 消息拆分加上边界记忆化，服务于 DeepSeek 的前缀缓存。测试锁定了这一契约。
- **幂等且可续跑：** 已生成的课时与插图会被跳过；`vocabulary` 支持 `--start` 从指定课时开始重新生成。
- **质量门：** `pnpm typecheck` 与 `pnpm test`（词汇纯函数 + 提示词缓存稳定性契约）。

## 契约（唯一的耦合点）

`contracts/course-package.schema.json` 定义了课程包的 manifest、syllabus、lesson 与 roster。两个仓库各自保留一份**字节完全一致**的副本。修改契约的流程：提升 `schemaVersion` → 同步两个仓库中的副本 → 在两个仓库都通过全部质量门。生产方使用 Ajv 校验并写出 sha256 manifest；消费方在解包时校验版本与校验和，不匹配则构建失败。

课程包 zip 结构（`{slug}@{version}.zip`）：

```
course.json                    manifest（schemaVersion/packageVersion/chapters/资源清单/校验和）
syllabus.json                  syllabus（拆分后的章节文件会在打包时永久合并）
lessons/{lessonId}.json        课时内容（解包时由消费方展平）
roster.json                    角色名册（可选）
illustrations/{file}.png       插图
```

注意：**`import` 与 `pack` 会逐字节搬运课时与名册文件**（仅校验，绝不重新序列化），因此 zip 与消费方仓库中已提交的内容完全一致、零差异。只有新生成的内容才使用本 CLI 的序列化器。

## 工作区

`data/courses/{slug}/`（已被 gitignore）镜像了 zip 的负载结构：`syllabus.json` + `lessons/` + `roster.json` + `illustrations/`。manifest 是打包时的产物，不会被持久化。配套 `learn-languages` 仓库中的语言教学研究文档是权威的内容参考；其结构化提炼存放在 `src/core/profile/{lang}.json`。

## 许可证

MIT — 见 [LICENSE](LICENSE)。
