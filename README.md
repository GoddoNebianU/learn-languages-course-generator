# course-generator

lernu.cc learn-languages 的**课程生成 CLI**——独立仓库,与 lernu.cc 零代码耦合。产出**课程包 zip**(契约化、带校验和),由 learn-languages 在编译期从其 `course-packages/` 目录自动解包消费。

```
lernu.cc(消费端)                          course-generator(本仓库,生产端)
  course-packages/{slug}@{ver}.zip  ◀────  pack --out <dir> 产 zip
  contracts/course-package.schema.json ◀▶  contracts/course-package.schema.json
  (编译期校验+解包,gitignore 派生数据)      (生成→校验→打包,workspace 为再生成状态)
```

## 命令

```bash
corepack enable && pnpm install

coursegen syllabus      --lang "Uyghur" [--learner Chinese] [--chapters 12] [--no-profile]
coursegen lessons       --course uyghur2 [--concurrency 50] [--max-attempts 3] [--no-fewshot]
coursegen vocabulary    --course uyghur2 [--start l10] [--dry-run]
coursegen genders       [--course uyghur2]
coursegen illustrations --course uyghur2 [--chapters N] [--concurrency 3] [--force] [--regen-roster]
coursegen pipeline      --course uyghur2 [--lang "Kazakh"]        # syllabus?→lessons→vocabulary→genders
coursegen import        --from <课程包.zip | legacy课程目录> [--course slug] [--illustrations-dir <dir>]
coursegen pack          --course uyghur2 [--out <dir>] [--version 1.0.0]
```

`pnpm coursegen -- <command>` 或 `./bin/coursegen <command>`。全局 `--workspace <dir>`(默认 `$COURSEGEN_WORKSPACE` 或 `./data`)。

**交付闭环**(改动已有课程):`import --from <lernu>/apps/learn-languages/course-packages/{slug}@{ver}.zip` → 生成命令增量跑 → `pack --out <lernu>/apps/learn-languages/course-packages/`(替换旧包,版本号 +1)→ 消费端 `pnpm install`/`build` 自动生效。

## 环境变量

- `DEEPSEEK_API_KEY` — 生成类命令必需(缺失时报错明确)
- `OPENROUTER_API_KEY` — 仅 illustrations 需要
- import/pack 为纯本地命令,不需要任何 API key

## 架构

依赖方向严格单向向内:`cli → services → (core, graph, packaging, infra)`。

```
contracts/                     双仓共享契约(JSON Schema 2020-12,vendored)
src/
├── main.ts / cli/             CLI 入口 + 命令注册(thin:解析 flags → 调服务 → 打印)
├── services/                  用例编排(每个命令一个服务,依赖经参数注入)
├── core/                      纯领域,零 IO/零 env:prompts / schemas / vocabulary /
│                              roster / gender / critique / profile(语言教学档案)
├── graph/                     LangGraph 工作流(lesson: generate→critique;course: 扇出)
├── packaging/                 契约装载(Ajv) / manifest+sha256 / zip(fflate)
└── infra/                     ports + adapters:LlmPort→DeepSeek、ImagePort→FLUX、
                               CourseWorkspace(工作区唯一存取)、RunLogger
```

- **面向接口**:LLM 与生图经 `LlmPort` / `ImagePort` 注入,adapter 构造时才读 env(import/pack 完全不碰 API key),替换供应商只动 infra。
- **字节稳定 prompt**:system/user 拆分 + 边界记忆化(DeepSeek 前缀缓存承重逻辑,见 core/prompts 注释),相关测试锁定该契约。
- **幂等可续跑**:已生成的课时/插图自动跳过;vocabulary 支持 `--start` 从指定课时重生成。
- 测试:`pnpm test`(vocabulary 纯函数 + prompt cache-stability 契约),`pnpm typecheck`。

## 契约(与 lernu.cc 的唯一耦合点)

`contracts/course-package.schema.json` 定义课程包 manifest / syllabus / lesson / roster。双仓各持**字节一致**的副本;修改契约的流程:升 `schemaVersion` → 双仓同步副本 → 双仓各自过全部门禁。pack 侧 Ajv 校验 + sha256 清单;消费端 unpack 校验版本与校验和,不匹配即编译期失败。

课程包 zip 布局(`{slug}@{version}.zip`):

```
course.json                    manifest(schemaVersion/packageVersion/chapters/资产清单/checksums)
syllabus.json                  教学大纲(拆分模式在打包时永久合并)
lessons/{lessonId}.json        课时内容(消费端解包时拍平)
roster.json                    角色名册(可选)
illustrations/{file}.png       插图
```

注意:**import/pack 对课时与名册按原始字节搬运**(仅校验不重序列化),保证 zip 产物与消费端仓库已提交内容零 diff;只有本 CLI 新生成的内容才使用自己的序列化。

## 工作区

`data/courses/{slug}/`(gitignored)= zip 载荷布局(syllabus + lessons/ + roster + illustrations),manifest 是 pack 期产物不落盘。语言教学研究文档(lernu.cc `apps/learn-languages/docs/course-design/{lang}/`)是内容的权威参考,其结构化提炼为 `src/core/profile/{lang}.json`;新增语言的完整流程见该目录 AGENTS.md。
