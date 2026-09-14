/**
 * CLI 上下文组装 —— env/flags → adapters/services 的唯一装配点。
 * 生成类命令按需创建 LLM/图片 adapter(缺 key 时给出可行动的错误),
 * 纯本地命令(pack/import)完全不触碰 API key。
 */
import { resolve } from "node:path";
import { createDeepSeekLlmFromEnv, DeepSeekLlm } from "./infra/deepseek";
import { createFluxImagesFromEnv, FluxImages } from "./infra/flux";
import { JsonlRunLogger } from "./infra/run-logger";
import { createWorkspace, CourseWorkspace } from "./infra/workspace";
import type { RunLogger } from "./infra/ports";

export const APP_VERSION = "0.1.0";

export function resolveWorkspaceDir(flag?: string): string {
  if (flag) return resolve(flag);
  if (process.env.COURSEGEN_WORKSPACE) return resolve(process.env.COURSEGEN_WORKSPACE);
  return resolve(process.cwd(), "data");
}

export function requireLlm(): DeepSeekLlm {
  return createDeepSeekLlmFromEnv();
}

export function requireImages(): FluxImages {
  return createFluxImagesFromEnv();
}

export function workspaceFrom(flag?: string): CourseWorkspace {
  return createWorkspace(resolveWorkspaceDir(flag));
}

export function createRunLogger(workspaceDir: string, namespace: string, slug: string): RunLogger {
  return new JsonlRunLogger(resolve(workspaceDir, "..", "logs"), namespace, slug);
}

export function printLlmCost(label: string, llm: DeepSeekLlm): void {
  const r = llm.costReport();
  console.log(`\n${label}:`);
  console.log(
    `  Tokens: ${r.promptTokens.toLocaleString()} prompt + ${r.completionTokens.toLocaleString()} completion`
  );
  console.log(`  Cost: ¥${r.costCNY.toFixed(4)}`);
}

export function printImageCost(label: string, images: FluxImages): void {
  const r = images.costReport();
  console.log(`\n${label}:`);
  console.log(`  Images generated: ${r.images}`);
  console.log(`  Cost: $${r.costUSD.toFixed(4)}`);
}
