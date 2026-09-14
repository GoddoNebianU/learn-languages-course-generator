# course-generator — 课程生成 CLI

Scope: 本仓库全部(`src/`、`contracts/`、`bin/`)。独立于 lernu.cc monorepo;产出的课程包 zip 与 vendored 契约是两仓唯一耦合点。

## 硬约束

- **两仓零代码耦合**:禁止 import lernu.cc 的任何模块,禁止硬编码 lernu.cc 路径。数据交换只经课程包 zip + 契约(`contracts/course-package.schema.json`,与 lernu.cc `apps/learn-languages/contracts/` 字节一致;改契约必须双仓同步 + 升 schemaVersion)。(⚠ 未强制:pack 时的 Ajv 校验覆盖产物侧)
- **依赖方向单向向内**:`cli → services → (core, graph, packaging, infra)`。core 零 IO/零 env;LLM/生图一律经 `LlmPort`/`ImagePort` 注入,adapter 只在 `src/context.ts` 组装;禁止在 core/graph 出现 `process.env` 或直接 fetch。(⚠ 未强制:typecheck + review 盯守)
- **prompt 字节稳定性是承重逻辑**:system/user 拆分与边界记忆化服务于 DeepSeek 前缀缓存,`core/prompts/lesson-prompt.test.ts` 锁定该契约——改动 prompt 构建器必须保持测试绿。
- **课时/名册按原始字节搬运**:import/pack 只校验不重序列化(与消费端仓库零 diff);仅新生成内容用自己的序列化。workspace 不存 manifest(pack 期派生)。
- **产出是入库资产**:zip 会被直接提交进 lernu.cc,pack 前生成内容须人工 review;重新生成会覆盖手工修订。

## 维护

| 你改了                        | 必须同步                                                        |
| ----------------------------- | --------------------------------------------------------------- |
| 契约 schema                   | 双仓副本字节一致 + schemaVersion 递增 + 双仓门禁全过            |
| 命令面(新增/改名)             | `src/cli/commands.ts` 注册 + README 命令表 + main.ts 帮助文案   |
| lesson/syllabus 结构          | `core/content-schema.ts`(zod)与 JSON 契约双侧同步              |
| 语言档案                      | `core/profile/{lang}.json` + lernu.cc docs/course-design 研究文档 |
| LLM 供应商/模型               | `infra/`(adapter),core/services 不感知                        |

## 运行时

`DEEPSEEK_API_KEY`(生成类必需)、`OPENROUTER_API_KEY`(illustrations)、`COURSEGEN_WORKSPACE`(默认 ./data)。详见 `README.md`。
