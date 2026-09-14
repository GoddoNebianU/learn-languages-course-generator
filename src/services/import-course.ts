/**
 * 用例:把外部课程导入工作区。
 *
 * 两种来源:
 *   - 课程包 zip(与本仓库 pack 产物同构)—— 校验 schemaVersion 与
 *     校验和后按原布局落盘。这是从 learn-languages 消费端仓库取回课程
 *     做增量再生成的正道。
 *   - legacy 目录(learn-languages 历史布局:根目录 meta.json + 平铺课时
 *     JSON + character-roster.json)—— 读取、规范化为工作区布局。
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { lessonFileSchema } from "../core/content-schema";
import { isValidRoster } from "../core/roster";
import { syllabusSchema } from "../core/syllabus-schema";
import type { CourseWorkspace } from "../infra/workspace";
import { assertValid, CONTRACT_VERSION, loadContract } from "../packaging/contract";
import { assertSafeEntryPath, extractZip, readTextFile } from "../packaging/zip";
import { verifyPayload, type Manifest } from "../packaging/manifest";

export interface ImportOptions {
  from: string;
  /** 覆盖课程 slug(默认取 manifest/syllabus 的 id)。 */
  course?: string;
  /** legacy 目录导入时的插图目录(learn-languages 的 public/courses/{slug}/illustrations)。 */
  illustrationsDir?: string;
}

export interface ImportSummary {
  slug: string;
  lessons: number;
  illustrations: number;
  roster: boolean;
}

export async function importCourse(
  workspace: CourseWorkspace,
  opts: ImportOptions
): Promise<ImportSummary> {
  if (!existsSync(opts.from)) throw new Error(`import source not found: ${opts.from}`);
  const summary = opts.from.endsWith(".zip")
    ? await importFromZip(workspace, opts.from, opts.course)
    : await importFromLegacyDir(workspace, opts);
  console.log(
    `\nImported course "${summary.slug}": ${summary.lessons} lessons, ${summary.illustrations} illustrations${summary.roster ? ", roster" : ""}`
  );
  return summary;
}

async function importFromZip(
  workspace: CourseWorkspace,
  zipPath: string,
  slugOverride?: string
): Promise<ImportSummary> {
  const payload = extractZip(readFileSync(zipPath));
  for (const file of payload.keys()) assertSafeEntryPath(file);

  const manifest = JSON.parse(readTextFile(payload, "course.json")) as Manifest;
  const { validators } = loadContract();
  assertValid(validators.manifest, `${zipPath} course.json`, manifest);

  if (manifest.schemaVersion !== CONTRACT_VERSION) {
    throw new Error(
      `contract version mismatch: package ${manifest.schemaVersion}, this tool ${CONTRACT_VERSION}. ` +
        `Sync contracts/course-package.schema.json between repos first.`
    );
  }
  verifyPayload(manifest, payload);

  const slug = slugOverride ?? manifest.course.id;
  importSyllabusText(workspace, slug, readTextFile(payload, manifest.assets.syllabus));

  // 课时按原始字节导入(仅校验,不重序列化)——保持与消费端仓库零 diff。
  let lessons = 0;
  for (const chapter of manifest.chapters) {
    for (const lesson of chapter.lessons) {
      const lessonText = readTextFile(payload, lesson.file);
      lessonFileSchema.parse(JSON.parse(lessonText));
      workspace.writeLessonRaw(slug, lesson.id, lessonText);
      lessons++;
    }
  }

  if (manifest.assets.roster && payload.has(manifest.assets.roster)) {
    workspace.writeRoster(slug, JSON.parse(readTextFile(payload, manifest.assets.roster)));
  }

  let illustrations = 0;
  for (const entry of manifest.assets.illustrations) {
    const bytes = payload.get(entry.file);
    if (!bytes) throw new Error(`zip: missing declared illustration ${entry.file}`);
    workspace.writeIllustration(slug, basename(entry.file), bytes);
    illustrations++;
  }

  return { slug, lessons, illustrations, roster: Boolean(manifest.assets.roster) };
}

async function importFromLegacyDir(
  workspace: CourseWorkspace,
  opts: ImportOptions
): Promise<ImportSummary> {
  const dir = opts.from;
  const syllabusPath = join(dir, "syllabus.json");
  const metaPath = join(dir, "meta.json");
  if (!existsSync(syllabusPath) || !existsSync(metaPath)) {
    throw new Error(`legacy import: syllabus.json and meta.json are required in ${dir}`);
  }
  const { validators } = loadContract();

  // 拆分模式大纲:合并按章文件。
  let raw = JSON.parse(readFileSync(syllabusPath, "utf8")) as Record<string, unknown>;
  if (Array.isArray(raw.chapterFiles) && !Array.isArray(raw.chapters)) {
    raw = {
      ...raw,
      chapters: (raw.chapterFiles as string[]).map((rel) =>
        JSON.parse(readFileSync(join(dir, rel), "utf8"))
      ),
    };
    delete raw.chapterFiles;
  }
  const syllabus = syllabusSchema.parse(raw);
  const slug = opts.course ?? syllabus.id;
  importSyllabusText(workspace, slug, JSON.stringify(syllabus, null, 2));

  // meta.json 是课时 id → 文件名的唯一真相来源(legacy 目录中文件名
  // 可能带中文描述后缀,不能从文件名反推 id)。
  const meta = JSON.parse(readFileSync(metaPath, "utf8")) as {
    chapters?: Array<{ lessons?: Array<{ id: string; file: string }> }>;
  };
  const declared = new Map<string, string>();
  for (const chapter of meta.chapters ?? []) {
    for (const lesson of chapter.lessons ?? []) {
      if (lesson?.id && lesson.file) declared.set(lesson.id, lesson.file);
    }
  }
  if (declared.size === 0) {
    throw new Error(`legacy import: no lessons declared in ${metaPath}`);
  }

  let lessons = 0;
  for (const [lessonId, file] of declared) {
    const lessonPath = join(dir, file);
    if (!existsSync(lessonPath)) {
      throw new Error(`legacy import: lesson file declared but missing: ${lessonPath}`);
    }
    const lessonText = readFileSync(lessonPath, "utf8");
    const lesson = lessonFileSchema.parse(JSON.parse(lessonText));
    assertValid(validators.lesson, `${slug}/${file}`, lesson);
    workspace.writeLessonRaw(slug, lessonId, lessonText);
    lessons++;
  }

  // 角色名册(legacy 名 character-roster.json)。
  const legacyRoster = join(dir, "character-roster.json");
  let roster = false;
  if (existsSync(legacyRoster)) {
    const parsed = JSON.parse(readFileSync(legacyRoster, "utf8")) as unknown;
    if (isValidRoster(parsed)) {
      workspace.writeRoster(slug, parsed);
      roster = true;
    }
  }

  // 插图(可选,来自 learn-languages public 目录)。
  let illustrations = 0;
  if (opts.illustrationsDir && existsSync(opts.illustrationsDir)) {
    for (const file of readdirSync(opts.illustrationsDir)) {
      if (!file.endsWith(".png")) continue;
      workspace.writeIllustration(slug, file, readFileSync(join(opts.illustrationsDir, file)));
      illustrations++;
    }
  }

  return { slug, lessons, illustrations, roster };
}

function importSyllabusText(
  workspace: CourseWorkspace,
  slug: string,
  syllabusText: string
): void {
  const { validators } = loadContract();
  const parsed = syllabusSchema.parse(JSON.parse(syllabusText));
  assertValid(validators.syllabus, `${slug}/syllabus.json`, parsed);
  workspace.writeSyllabus(slug, parsed);
}
