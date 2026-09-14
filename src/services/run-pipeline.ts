/**
 * 用例:默认课程生成管线(原 generate-all,改为进程内编排)。
 *
 * 链式执行步骤 2→3→4(新课程为 1→2→3→4),防止只跑了课时生成就发布
 * 没有词汇或性别推断的课程:
 *   1. syllabus   — 一次性,需人工审阅(--lang 触发)
 *   2. lessons    — 课时 JSON
 *   3. vocabulary — 词汇提取
 *   4. genders    — 性别推断(全局)
 * 步骤 2-4 机械且幂等,总是可以安全重跑。
 */
import { generateSyllabus } from "./generate-syllabus";
import { generateLessons } from "./generate-lessons";
import { regenerateVocabulary } from "./regenerate-vocabulary";
import { inferGenders } from "./infer-genders";
import type { LlmPort, RunLogger } from "../infra/ports";
import type { CourseWorkspace } from "../infra/workspace";

export interface PipelineOptions {
  course: string;
  /** 提供时触发步骤 1(新课程)。 */
  lang?: string;
  learner: string;
  chapters: number;
  level: string;
  noProfile: boolean;
  maxAttempts: number;
  concurrency: number;
}

export interface PipelineDeps {
  llm: LlmPort;
  workspace: CourseWorkspace;
  logger?: RunLogger;
}

export async function runPipeline(deps: PipelineDeps, opts: PipelineOptions): Promise<void> {
  const t0 = Date.now();
  const banner = (label: string) => {
    console.log(`\n${"=".repeat(60)}\n  ${label}\n${"=".repeat(60)}\n`);
  };

  if (!opts.lang && !deps.workspace.exists(opts.course)) {
    throw new Error(
      `syllabus.json not found for course "${opts.course}". ` +
        `Pass --lang "<Language>" to generate one first.`
    );
  }

  if (opts.lang) {
    banner("Step 1: syllabus (needs human review)");
    await generateSyllabus(deps, {
      lang: opts.lang,
      learner: opts.learner,
      chapters: opts.chapters,
      level: opts.level,
      noProfile: opts.noProfile,
    });
  }

  banner(`Step ${opts.lang ? 2 : 1}: lessons`);
  await generateLessons(deps, {
    course: opts.course,
    maxAttempts: opts.maxAttempts,
    concurrency: opts.concurrency,
    noFewShot: false,
  });

  banner(`Step ${opts.lang ? 3 : 2}: vocabulary`);
  await regenerateVocabulary(deps, {
    course: opts.course,
    dryRun: false,
    maxAttempts: opts.maxAttempts,
  });

  banner(`Step ${opts.lang ? 4 : 3}: genders (global)`);
  await inferGenders(deps, opts.course);

  const mins = ((Date.now() - t0) / 60_000).toFixed(1);
  console.log(`\n${"=".repeat(60)}\n  Pipeline complete: ${opts.course} (${mins} min)\n${"=".repeat(60)}\n`);
}
