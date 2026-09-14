/**
 * 用例:推断并回填所有课时的说话人/文章旁白性别(全局,跨工作区课程)。
 *
 * 阶段 1 扫描课时 → 阶段 2 批量推断说话人性别 → 阶段 3 批量推断文章
 * 旁白性别 → 阶段 4 应用回写。性别决定 TTS 朗读音色,缺失时默认 female。
 */
import {
  applyGenders,
  articleBatches,
  buildArticleGenderPrompt,
  buildSpeakerGenderPrompt,
  parseArticleGenders,
  parseSpeakerGenders,
  speakersWithoutGender,
  type ArticleCandidate,
} from "../core/gender";
import type { Gender, LessonFile } from "../core/content-schema";
import type { LlmPort } from "../infra/ports";
import type { CourseWorkspace } from "../infra/workspace";

export interface InferGendersDeps {
  llm: LlmPort;
  workspace: CourseWorkspace;
}

export interface InferGendersSummary {
  courses: number;
  lessons: number;
  dialogueUpdated: number;
  articlesUpdated: number;
}

export async function inferGenders(
  deps: InferGendersDeps,
  courseFilter?: string
): Promise<InferGendersSummary> {
  const { llm, workspace } = deps;
  const slugs = courseFilter
    ? [courseFilter]
    : workspace.listCourses().filter((s) => workspace.exists(s));

  interface Loaded {
    slug: string;
    id: string;
    lesson: LessonFile;
  }
  const loaded: Loaded[] = [];
  for (const slug of slugs) {
    for (const ref of workspace.listLessonsOrdered(slug)) {
      const lesson = workspace.readLesson(slug, ref.id);
      if (lesson) loaded.push({ slug, id: ref.id, lesson });
    }
  }
  console.log(`Found ${loaded.length} lessons across ${slugs.length} course(s)`);

  const speakers = speakersWithoutGender(loaded.map((e) => e.lesson));
  console.log(`Unique speakers without gender: ${speakers.length}`);

  console.log("\nInferring speaker genders...");
  const speakerMap = await inferSpeakerGenders(llm, speakers);
  console.log(`  ${speakerMap.size} speakers classified`);

  console.log("\nInferring article narrator genders...");
  const articleMap = await inferArticleGenders(llm, loaded);
  console.log(`  ${articleMap.size} articles classified`);

  let dialogueUpdated = 0;
  let articlesUpdated = 0;
  for (const { slug, id, lesson } of loaded) {
    const { lesson: next, changed } = applyGenders(lesson, speakerMap, articleMap, id);
    if (changed) {
      const before = countFilled(lesson);
      const after = countFilled(next);
      dialogueUpdated += after.dialogue - before.dialogue;
      articlesUpdated += after.article - before.article;
      workspace.writeLesson(slug, id, next);
    }
  }

  console.log(`\nDone: ${dialogueUpdated} dialogue lines + ${articlesUpdated} articles updated`);
  return {
    courses: slugs.length,
    lessons: loaded.length,
    dialogueUpdated,
    articlesUpdated,
  };
}

function countFilled(lesson: LessonFile): { dialogue: number; article: number } {
  return {
    dialogue: (lesson.dialogue?.lines ?? []).filter((l) => l.gender).length,
    article: lesson.article?.gender ? 1 : 0,
  };
}

async function inferSpeakerGenders(llm: LlmPort, speakers: string[]): Promise<Map<string, Gender>> {
  if (speakers.length === 0) return new Map();
  const { content } = await llm.call([{ role: "user", content: buildSpeakerGenderPrompt(speakers) }], {
    jsonMode: true,
    temperature: 0.1,
  });
  return parseSpeakerGenders(content, speakers);
}

async function inferArticleGenders(
  llm: LlmPort,
  loaded: Array<{ id: string; lesson: LessonFile }>
): Promise<Map<string, Gender>> {
  const result = new Map<string, Gender>();
  const batches = articleBatches(loaded);
  let done = 0;
  for (const batch of batches) {
    const { content } = await llm.call([{ role: "user", content: buildArticleGenderPrompt(batch) }], {
      jsonMode: true,
      temperature: 0.1,
    });
    for (const [id, gender] of parseArticleGenders(batch as ArticleCandidate[], content)) {
      result.set(id, gender);
    }
    done += batch.length;
    console.log(`  articles: ${done}/${totalArticles(batches)}`);
  }
  return result;
}

function totalArticles(batches: ArticleCandidate[][]): number {
  return batches.reduce((sum, b) => sum + b.length, 0);
}
