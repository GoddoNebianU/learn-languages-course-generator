/**
 * 课程工作区 —— 生成中课程内容的文件系统存取通道(唯一真源)。
 *
 * 工作区布局(与课程包 zip 的载荷布局一致,manifest 是 pack 期产物,
 * 不落盘到工作区):
 *
 *   {root}/courses/{slug}/
 *   ├── syllabus.json
 *   ├── lessons/{lessonId}.json
 *   ├── roster.json                  (可选)
 *   └── illustrations/{lessonId}-{target}.png
 *
 * 课时文件名由 lessonId 确定性推导(lessons/{id}.json),因此课时清单
 * 的真源是 syllabus,不需要 meta.json——课程包 manifest 在 pack 时从
 * syllabus + 磁盘内容生成。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  lessonFileSchema,
  type LessonContent,
  type LessonFile,
} from "../core/content-schema";
import { isValidRoster, type CharacterRoster } from "../core/roster";
import { syllabusSchema, type Syllabus } from "../core/syllabus-schema";

export interface LessonRef {
  id: string;
  path: string;
}

export function lessonFileName(lessonId: string): string {
  return `lessons/${lessonId}.json`;
}

export class CourseWorkspace {
  private readonly root: string;

  constructor(root: string) {
    this.root = root;
  }

  get coursesDir(): string {
    return join(this.root, "courses");
  }

  courseDir(slug: string): string {
    return join(this.coursesDir, slug);
  }

  listCourses(): string[] {
    if (!existsSync(this.coursesDir)) return [];
    return readdirSync(this.coursesDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  }

  exists(slug: string): boolean {
    return existsSync(this.syllabusPath(slug));
  }

  // ---------- syllabus ----------

  syllabusPath(slug: string): string {
    return join(this.courseDir(slug), "syllabus.json");
  }

  /**
   * 读取并校验大纲。兼容拆分模式(chapterFiles)——把按章文件合并为
   * 单一 chapters 数组,并把课时 id 重新编为全局连续 l01..lNN(大纲
   * LLM 输出历史上有每章重新编号的问题,统一在此规范化)。
   */
  readSyllabus(slug: string): Syllabus {
    const path = this.syllabusPath(slug);
    if (!existsSync(path)) {
      throw new Error(`syllabus.json not found for course "${slug}" (${path})`);
    }
    const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    if (Array.isArray(raw.chapterFiles) && !Array.isArray(raw.chapters)) {
      raw.chapters = (raw.chapterFiles as unknown[]).map((rel) => {
        if (typeof rel !== "string") {
          throw new Error(`chapterFiles entries must be strings, got: ${typeof rel}`);
        }
        const chPath = join(this.courseDir(slug), rel);
        if (!existsSync(chPath)) {
          throw new Error(`chapter file referenced by chapterFiles not found: ${chPath}`);
        }
        return JSON.parse(readFileSync(chPath, "utf8"));
      });
      delete raw.chapterFiles;
    }
    const syllabus = syllabusSchema.parse(raw);
    let counter = 0;
    for (const ch of syllabus.chapters) {
      for (const l of ch.lessons) {
        counter++;
        l.id = `l${String(counter).padStart(2, "0")}`;
      }
    }
    return syllabus;
  }

  writeSyllabus(slug: string, syllabus: Syllabus): string {
    const dir = this.courseDir(slug);
    mkdirSync(join(dir, "lessons"), { recursive: true });
    const path = this.syllabusPath(slug);
    writeFileSync(path, JSON.stringify(syllabus, null, 2) + "\n", "utf8");
    return path;
  }

  // ---------- lessons ----------

  lessonPath(slug: string, lessonId: string): string {
    return join(this.courseDir(slug), lessonFileName(lessonId));
  }

  readLesson(slug: string, lessonId: string): LessonFile | null {
    const path = this.lessonPath(slug, lessonId);
    if (!existsSync(path)) return null;
    try {
      const parsed = lessonFileSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  isLessonValid(slug: string, lessonId: string): boolean {
    return this.readLesson(slug, lessonId) !== null;
  }

  writeLesson(slug: string, lessonId: string, lesson: LessonFile): void {
    this.writeLessonRaw(slug, lessonId, JSON.stringify(lesson, null, 2) + "\n");
  }

  /**
   * 原样写入课时文本(字节保留)。import 路径用它避免键序重排——zip 产物
   * 要与消费端仓库中已提交的文件保持零 diff。
   */
  writeLessonRaw(slug: string, lessonId: string, lessonJson: string): void {
    const path = this.lessonPath(slug, lessonId);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, lessonJson, "utf8");
  }

  /** 按 syllabus 教学顺序列出已存在的课时。 */
  listLessonsOrdered(slug: string): LessonRef[] {
    const syllabus = this.readSyllabus(slug);
    return syllabus.chapters
      .flatMap((ch) => ch.lessons.map((l) => l.id))
      .map((id) => ({ id, path: this.lessonPath(slug, id) }))
      .filter((ref) => existsSync(ref.path));
  }

  /** 分 section 合并写入:单个 section 可独立再生成,其余部分保持不动。 */
  updateLessonSection<K extends keyof LessonContent>(
    slug: string,
    lessonId: string,
    section: K,
    data: LessonContent[K]
  ): void {
    const current = this.readLesson(slug, lessonId) ?? ({ title: lessonId } as LessonFile);
    this.writeLesson(slug, lessonId, { ...current, [section]: data });
  }

  // ---------- roster ----------

  rosterPath(slug: string): string {
    return join(this.courseDir(slug), "roster.json");
  }

  readRoster(slug: string): CharacterRoster | null {
    const path = this.rosterPath(slug);
    if (!existsSync(path)) return null;
    try {
      const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
      return isValidRoster(raw) ? raw : null;
    } catch {
      return null;
    }
  }

  writeRoster(slug: string, roster: CharacterRoster): void {
    writeFileSync(this.rosterPath(slug), JSON.stringify(roster, null, 2) + "\n", "utf8");
  }

  // ---------- illustrations ----------

  illustrationsDir(slug: string): string {
    return join(this.courseDir(slug), "illustrations");
  }

  illustrationPath(slug: string, name: string): string {
    return join(this.illustrationsDir(slug), name);
  }

  writeIllustration(slug: string, name: string, png: Buffer): void {
    const path = this.illustrationPath(slug, name);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, png);
  }

  listIllustrations(slug: string): string[] {
    const dir = this.illustrationsDir(slug);
    if (!existsSync(dir)) return [];
    return readdirSync(dir).filter((f) => f.endsWith(".png"));
  }
}

export function createWorkspace(rootDir: string): CourseWorkspace {
  return new CourseWorkspace(rootDir);
}
