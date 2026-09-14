/**
 * 用例:把工作区课程打包为课程包 zip(交付物)。
 *
 * 产出 `{slug}@{version}.zip`,内含 course.json manifest(契约校验 +
 * sha256 校验和)+ syllabus + lessons + roster + illustrations。
 * --out 指定产出目录(默认 ./packages),通常直接指向消费端仓库的
 * course-packages/ 目录。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { APP_VERSION } from "../context";
import { lessonFileSchema } from "../core/content-schema";
import { isValidRoster } from "../core/roster";
import type { CourseWorkspace } from "../infra/workspace";
import { assertValid, loadContract } from "../packaging/contract";
import {
  buildManifest,
  validateManifest,
  type Manifest,
} from "../packaging/manifest";
import { createZip, textFile } from "../packaging/zip";

export interface PackOptions {
  course: string;
  outDir: string;
  /** 课程内容版本(semver),进入 manifest.packageVersion 与文件名。 */
  version: string;
}

export interface PackSummary {
  zipPath: string;
  manifest: Manifest;
  files: number;
  bytes: number;
}

export async function packCourse(
  workspace: CourseWorkspace,
  opts: PackOptions
): Promise<PackSummary> {
  const syllabus = workspace.readSyllabus(opts.course);
  const { validators } = loadContract();
  assertValid(validators.syllabus, `${opts.course}/syllabus.json`, syllabus);

  // ---------- 载荷收集 ----------
  // syllabus 走规范化序列化(拆分模式在此永久合并,运行时不读它);
  // lessons/roster 按磁盘原始字节入包(zod/契约校验后不重序列化),
  // 保证 zip 产物与消费端仓库已提交文件零 diff。
  const payload = new Map<string, Buffer>();
  payload.set(
    "syllabus.json",
    Buffer.from(JSON.stringify(syllabus, null, 2) + "\n", "utf8")
  );

  const lessonIds: string[] = [];
  for (const ref of workspace.listLessonsOrdered(opts.course)) {
    const rawPath = workspace.lessonPath(opts.course, ref.id);
    if (!existsSync(rawPath)) continue;
    const lessonText = readFileSync(rawPath, "utf8");
    const parsed = lessonFileSchema.parse(JSON.parse(lessonText));
    assertValid(validators.lesson, `${opts.course}/${ref.id}.json`, parsed);
    payload.set(`lessons/${ref.id}.json`, Buffer.from(lessonText, "utf8"));
    lessonIds.push(ref.id);
  }
  if (lessonIds.length === 0) {
    throw new Error(`pack: course "${opts.course}" has no valid lessons on disk`);
  }

  const roster = workspace.readRoster(opts.course);
  if (roster && isValidRoster(roster)) {
    payload.set("roster.json", readFileSync(workspace.rosterPath(opts.course)));
  }

  for (const name of workspace.listIllustrations(opts.course)) {
    payload.set(`illustrations/${name}`, readFileSync(workspace.illustrationPath(opts.course, name)));
  }

  // ---------- manifest + 校验 + zip ----------
  const manifest = buildManifest({
    syllabus,
    payload,
    packageVersion: opts.version,
    generatorVersion: APP_VERSION,
  });
  validateManifest(validators, manifest);
  verifyIntegrity(manifest, payload);

  const files: Record<string, Uint8Array> = {};
  for (const [name, bytes] of payload.entries()) files[name] = new Uint8Array(bytes);
  const [manifestName, manifestBytes] = textFile("course.json", JSON.stringify(manifest, null, 2) + "\n");
  files[manifestName] = manifestBytes;

  const zip = createZip(files);
  mkdirSync(opts.outDir, { recursive: true });
  const zipPath = join(opts.outDir, `${manifest.course.id}@${opts.version}.zip`);
  writeFileSync(zipPath, zip);

  console.log(`Packed ${zipPath}`);
  console.log(
    `  ${manifest.course.id} v${opts.version} — ${lessonIds.length} lessons, ` +
      `${manifest.assets.illustrations.length} illustrations, ${Object.keys(manifest.checksums).length} checksummed files, ` +
      `${(zip.length / 1024).toFixed(0)} KiB`
  );
  return { zipPath, manifest, files: payload.size + 1, bytes: zip.length };
}

function verifyIntegrity(manifest: Manifest, payload: Map<string, Buffer>): void {
  // manifest 自身声明的内容必须与载荷一一对应(防孤儿/遗漏)。
  const declared = new Set(Object.keys(manifest.checksums));
  for (const file of payload.keys()) {
    if (!declared.has(file)) throw new Error(`pack: undeclared payload file ${file}`);
  }
  for (const file of declared) {
    if (!payload.has(file)) throw new Error(`pack: manifest declares missing file ${file}`);
  }
}
