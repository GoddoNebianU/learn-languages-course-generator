/**
 * 课程包 manifest(course.json)构建与校验。
 *
 * manifest 是 pack 期产物:从工作区的 syllabus + 磁盘载荷派生,携带
 * 版本、文件清单与 sha256 校验和。它不落盘到工作区,只进入 zip。
 */
import { createHash } from "node:crypto";
import type { Syllabus } from "../core/syllabus-schema";
import { assertValid, CONTRACT_VERSION, type ContractValidators } from "./contract";

export type IllustrationTarget = "dialogue" | "article";

export interface Manifest {
  schemaVersion: string;
  packageVersion: string;
  generator: string;
  generatedAt: string;
  course: {
    id: string;
    title: string;
    description: string;
    language: string;
    learnerLanguage: string;
  };
  chapters: Array<{
    id: string;
    title: string;
    goal?: string;
    lessons: Array<{ id: string; title: string; file: string }>;
  }>;
  assets: {
    syllabus: "syllabus.json";
    roster?: string;
    illustrations: Array<{ file: string; lessonId: string; target: IllustrationTarget }>;
  };
  checksums: Record<string, string>;
}

export interface ManifestInput {
  syllabus: Syllabus;
  /** zip 根相对路径 → 文件字节。含 syllabus/lessons/roster/illustrations。 */
  payload: Map<string, Buffer>;
  packageVersion: string;
  generatorVersion: string;
}

export function sha256(data: Buffer): string {
  return `sha256:${createHash("sha256").update(data).digest("hex")}`;
}

export function buildManifest(input: ManifestInput): Manifest {
  const { syllabus, payload } = input;

  const lessonsOnDisk = new Set(
    [...payload.keys()].filter((k) => k.startsWith("lessons/") && k.endsWith(".json"))
  );

  const manifest: Manifest = {
    schemaVersion: CONTRACT_VERSION,
    packageVersion: input.packageVersion,
    generator: `course-generator/${input.generatorVersion}`,
    generatedAt: new Date().toISOString(),
    course: { ...syllabus.course, id: syllabus.id },
    chapters: syllabus.chapters.map((ch) => ({
      id: ch.id,
      title: ch.title,
      goal: ch.goal,
      lessons: ch.lessons
        .filter((l) => lessonsOnDisk.has(`lessons/${l.id}.json`))
        .map((l) => ({ id: l.id, title: l.title, file: `lessons/${l.id}.json` })),
    })),
    assets: {
      syllabus: "syllabus.json",
      ...(payload.has("roster.json") ? { roster: "roster.json" } : {}),
      illustrations: [...payload.keys()]
        .filter((k) => k.startsWith("illustrations/") && k.endsWith(".png"))
        .sort()
        .map((file) => {
          const name = file.slice("illustrations/".length).replace(/\.png$/, "");
          // 命名约定:{lessonId}-{target}.png
          const match = name.match(/^(.+)-(dialogue|article)$/);
          return match
            ? { file, lessonId: match[1], target: match[2] as IllustrationTarget }
            : null;
        })
        .filter((e): e is Manifest["assets"]["illustrations"][number] => e !== null),
    },
    checksums: Object.fromEntries(
      [...payload.entries()].map(([file, bytes]) => [file, sha256(bytes)])
    ),
  };

  return manifest;
}

export function validateManifest(
  validators: ContractValidators,
  manifest: Manifest
): void {
  assertValid(validators.manifest, "course.json (manifest)", manifest);
}

/**
 * 校验 manifest 的完整性:声明的每个文件都在 payload 中、校验和匹配、
 * payload 中没有 manifest 未声明的孤儿文件(course.json 自身除外)。
 */
export function verifyPayload(manifest: Manifest, payload: Map<string, Buffer>): void {
  const declared = new Set([...Object.keys(manifest.checksums), "course.json"]);
  for (const file of payload.keys()) {
    if (!declared.has(file)) {
      throw new Error(`package integrity: undeclared file in payload: ${file}`);
    }
  }
  for (const [file, expected] of Object.entries(manifest.checksums)) {
    const bytes = payload.get(file);
    if (!bytes) throw new Error(`package integrity: missing declared file: ${file}`);
    if (sha256(bytes) !== expected) {
      throw new Error(`package integrity: checksum mismatch for ${file}`);
    }
  }
}
