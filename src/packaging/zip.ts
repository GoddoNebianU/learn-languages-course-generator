/**
 * 课程包 zip 读写(fflate)。
 * zip 布局 = 工作区载荷布局 + course.json manifest。
 */
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

export function createZip(files: Record<string, Uint8Array>): Buffer {
  return Buffer.from(zipSync(files, { level: 6 }));
}

export function extractZip(zip: Buffer): Map<string, Buffer> {
  const unzipped = unzipSync(new Uint8Array(zip));
  const out = new Map<string, Buffer>();
  for (const [name, data] of Object.entries(unzipped)) {
    out.set(name, Buffer.from(data));
  }
  return out;
}

export function readTextFile(payload: Map<string, Buffer>, file: string): string {
  const bytes = payload.get(file);
  if (!bytes) throw new Error(`zip: missing file ${file}`);
  return strFromU8(new Uint8Array(bytes));
}

export function textFile(name: string, content: string): [string, Uint8Array] {
  return [name, strToU8(content)];
}

/** zip 条目路径安全检查:拒绝绝对路径、.. 逃逸、反斜杠。 */
export function assertSafeEntryPath(file: string): void {
  if (file.startsWith("/") || file.includes("\\") || file.split("/").includes("..")) {
    throw new Error(`zip: unsafe entry path: ${file}`);
  }
}
