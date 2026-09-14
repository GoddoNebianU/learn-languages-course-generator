/**
 * 性别推断(纯逻辑):说话人性别 + 文章旁白性别,用于 TTS 音色选择。
 * prompt 构建、响应解析、应用回填;课程扫描与写入由服务层完成。
 */
import type { Gender, LessonFile } from "./content-schema";

const ARTICLE_BATCH_SIZE = 10;

export interface LessonGenderPatch {
  dialogueGenders: Record<string, Gender>;
  articleGender?: Gender;
}

export interface GenderApplyResult {
  dialogueUpdated: number;
  articlesUpdated: number;
}

/** 收集尚无性别的唯一说话人名字。 */
export function speakersWithoutGender(lessons: LessonFile[]): string[] {
  const speakers = new Set<string>();
  for (const lesson of lessons) {
    for (const line of lesson.dialogue?.lines ?? []) {
      if (!line.gender) speakers.add(line.speaker);
    }
  }
  return [...speakers];
}

export function buildSpeakerGenderPrompt(speakers: string[]): string {
  const list = speakers.map((s, i) => `${i}: ${s}`).join("\n");
  return `You are a linguistics expert. Assign a gender ("male" or "female") to each speaker label from language-learning dialogues.

Rules:
- Personal names: use cultural naming conventions (Uyghur, Italian, Chinese).
- Role labels (Barista, Venditore, etc.): pick whichever feels natural.
- Pronouns or generic words (مەن = I, كىشى = person): assign "female".
Return ONLY a JSON object mapping the index number to gender: {"0": "male", "1": "female", ...}

Speakers:
${list}`;
}

export function parseSpeakerGenders(content: string, speakers: string[]): Map<string, Gender> {
  const raw = JSON.parse(content) as Record<string, string>;
  const map = new Map<string, Gender>();
  speakers.forEach((s, i) => {
    const g = raw[String(i)];
    map.set(s, g === "male" ? "male" : "female");
  });
  return map;
}

export interface ArticleCandidate {
  lessonId: string;
  /** 段落原文前 150 字符,供推断。 */
  excerpt: string;
  /** 学习者母语译文前 200 字符。 */
  translationExcerpt: string;
}

/** 把尚无旁白性别的文章切为推断批次。 */
export function articleBatches(lessons: Array<{ id: string; lesson: LessonFile }>): ArticleCandidate[][] {
  const pending = lessons.flatMap(({ id, lesson }) => {
    const art = lesson.article;
    if (!art?.paragraphs?.length || art.gender) return [];
    return [
      {
        lessonId: id,
        excerpt: art.paragraphs.flat().join(" ").slice(0, 150),
        translationExcerpt: (art.translation ?? "").slice(0, 200),
      },
    ];
  });
  const batches: ArticleCandidate[][] = [];
  for (let i = 0; i < pending.length; i += ARTICLE_BATCH_SIZE) {
    batches.push(pending.slice(i, i + ARTICLE_BATCH_SIZE));
  }
  return batches;
}

export function buildArticleGenderPrompt(batch: ArticleCandidate[]): string {
  const batchText = batch
    .map((e, j) => `[${j}] ${e.excerpt}\n    translation: ${e.translationExcerpt}`)
    .join("\n\n");
  return `For each article, determine the narrator's gender for TTS voice selection.
- First-person: infer from names, gendered grammar, or context.
- Third-person or unclear: return "female" (default voice).
Return ONLY JSON: [{"i": 0, "g": "male"}, ...]

Articles:
${batchText}`;
}

export function parseArticleGenders(batch: ArticleCandidate[], content: string): Map<string, Gender> {
  const result = new Map<string, Gender>();
  try {
    const parsed = JSON.parse(content) as Array<{ i: number; g: string }>;
    for (const item of parsed) {
      const entry = batch[item.i];
      if (entry) result.set(entry.lessonId, item.g === "male" ? "male" : "female");
    }
  } catch {
    for (const entry of batch) result.set(entry.lessonId, "female");
  }
  return result;
}

/**
 * 就地应用推断结果:说话人按名字查表,文章按 lessonId 查表;缺省 female。
 * 返回是否发生修改。
 */
export function applyGenders(
  lesson: LessonFile,
  speakerMap: ReadonlyMap<string, Gender>,
  articleMap: ReadonlyMap<string, Gender>,
  lessonId: string
): { lesson: LessonFile; changed: boolean } {
  let changed = false;
  let next: LessonFile = lesson;

  for (const line of next.dialogue?.lines ?? []) {
    if (!line.gender) {
      line.gender = speakerMap.get(line.speaker) ?? "female";
      changed = true;
    }
  }

  if (next.article?.paragraphs?.length && !next.article.gender) {
    next.article.gender = articleMap.get(lessonId) ?? "female";
    changed = true;
  }

  return { lesson: next, changed };
}
