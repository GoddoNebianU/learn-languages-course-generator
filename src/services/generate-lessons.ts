/**
 * 用例:按大纲批量生成课时(article/dialogue/grammar/exercises)。
 * LangGraph 图扇出,单课 generate→critique,逐课落盘(可断点续跑)。
 */
import { buildCourseGraph } from "../graph/course-graph";
import type { CourseConfig, LessonResult } from "../graph/state";
import type { LlmPort, RunLogger } from "../infra/ports";
import { CourseWorkspace } from "../infra/workspace";
import type { Syllabus, WorkItem } from "../core/syllabus-schema";

export interface GenerateLessonsOptions {
  course: string;
  maxAttempts: number;
  concurrency: number;
  noFewShot: boolean;
}

export interface LessonGenDeps {
  llm: LlmPort;
  workspace: CourseWorkspace;
  logger?: RunLogger;
}

export async function generateLessons(
  deps: LessonGenDeps,
  opts: GenerateLessonsOptions
): Promise<LessonResult[]> {
  const { llm, workspace, logger } = deps;
  const syllabus = workspace.readSyllabus(opts.course);
  console.log(`Course: ${syllabus.course.title} (${opts.course})`);

  const fewShot = opts.noFewShot ? null : findFewShotExample(workspace, opts.course);
  if (fewShot) console.log("Few-shot loaded");
  if (opts.noFewShot) console.log("Few-shot disabled");

  const { work, skipped } = collectWork(workspace, syllabus);
  console.log(`\n=== Generating (LangGraph, concurrency=${opts.concurrency}) ===`);
  console.log(
    `Lessons: ${work.length + skipped} total, ${skipped} valid (skip), ${work.length} to generate`
  );
  if (work.length === 0) {
    console.log("Nothing to do.");
    return [];
  }
  logger?.log("run-start", {
    total: work.length + skipped,
    skipped,
    toGenerate: work.length,
    concurrency: opts.concurrency,
  });

  const config: CourseConfig = {
    syllabus,
    fewShot,
    maxAttempts: opts.maxAttempts,
    llm,
    writeLesson: (lessonId, lesson) => workspace.writeLesson(opts.course, lessonId, lesson),
  };
  const graph = buildCourseGraph();
  const t0 = Date.now();
  const { results } = await graph.invoke(
    { workItems: work, results: [] },
    { configurable: { ...config, max_concurrency: opts.concurrency } }
  );

  const summary = results as LessonResult[];
  console.log(`\nGeneration done in ${Math.round((Date.now() - t0) / 1000)}s — ${summarize(summary)}`);
  for (const r of summary.sort((a, b) => a.lessonId.localeCompare(b.lessonId))) {
    const flag = r.status === "ok" ? " ok " : "FAIL";
    console.log(
      `  ${flag}  ${r.lessonId}  ${r.attempts}att  ${r.critiqued ? (r.critiqueAccepted ? "critiqued" : "critique-kept") : "no-critique"}`
    );
  }
  logger?.log("run-summary", { results: summary });
  return summary;
}

function collectWork(workspace: CourseWorkspace, syllabus: Syllabus): {
  work: WorkItem[];
  skipped: number;
} {
  const work: WorkItem[] = [];
  let skipped = 0;
  syllabus.chapters.forEach((ch, ci) => {
    ch.lessons.forEach((lesson, li) => {
      if (workspace.isLessonValid(syllabus.id, lesson.id)) skipped++;
      else work.push({ chapterIdx: ci, lessonIdx: li, lessonId: lesson.id, lesson });
    });
  });
  return { work, skipped };
}

function summarize(results: LessonResult[]): string {
  const ok = results.filter((r) => r.status === "ok").length;
  const failed = results.length - ok;
  const critiqued = results.filter((r) => r.critiqueAccepted).length;
  return `${ok} ok, ${failed} failed | ${critiqued} critique-accepted`;
}

/**
 * 启发式检索 few-shot 样本:从工作区其他课程取第一课,拼出质量参考。
 * 解析/读取失败时返回 null,调用方降级到无示例 prompt。
 */
export function findFewShotExample(
  workspace: CourseWorkspace,
  courseSlug: string
): string | null {
  try {
    for (const slug of workspace.listCourses()) {
      if (slug === courseSlug || slug.startsWith("_")) continue;
      const first = workspace.listLessonsOrdered(slug)[0];
      if (!first) continue;
      const lesson = workspace.readLesson(slug, first.id);
      if (!lesson) continue;

      const parts: string[] = ["## 质量参考（来自现有课程，请达到或超过此质量水平）"];
      if (lesson.article?.paragraphs) {
        const flat = lesson.article.paragraphs.map((p) => p.join(" ")).join("\n\n");
        parts.push(`文章示例: ${flat.slice(0, 200)}`);
      }
      if (lesson.dialogue?.lines)
        parts.push(`对话示例: ${JSON.stringify(lesson.dialogue.lines.slice(0, 3))}`);
      if (lesson.vocabulary?.items)
        parts.push(`词汇示例: ${JSON.stringify(lesson.vocabulary.items.slice(0, 3))}`);
      if (lesson.grammar?.body) parts.push(`语法示例: ${lesson.grammar.body.slice(0, 300)}`);
      return parts.join("\n");
    }
  } catch {
    return null;
  }
  return null;
}
