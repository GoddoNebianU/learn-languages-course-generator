/**
 * 契约装载与校验 —— 双仓 vendored JSON Schema 的 course-generator 侧。
 *
 * `contracts/course-package.schema.json` 与 learn-languages 仓库中的
 * 副本必须字节一致;修改契约必须双仓同步并升 schemaVersion。
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020, { type ValidateFunction } from "ajv/dist/2020";
import addFormats from "ajv-formats";

const __dirname = dirname(fileURLToPath(import.meta.url));

export const CONTRACT_SCHEMA_PATH = join(__dirname, "..", "..", "contracts", "course-package.schema.json");

/** 本仓库实现的契约版本(pack 写入 manifest,unpack/import 校验兼容)。 */
export const CONTRACT_VERSION = "1.0.0";

export type ContractDocument = Record<string, unknown>;

export interface ContractValidators {
  manifest: ValidateFunction;
  syllabus: ValidateFunction;
  lesson: ValidateFunction;
  roster: ValidateFunction;
}

export function loadContract(): { schema: ContractDocument; validators: ContractValidators } {
  const schema = JSON.parse(readFileSync(CONTRACT_SCHEMA_PATH, "utf8")) as ContractDocument;
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  const ref = ajv.compile(schema);
  return {
    schema,
    validators: {
      manifest: ref,
      // 以整个文档为根校验 $defs 中的子 schema:构造一个 $ref 根。
      syllabus: compileDef(ajv, schema, "#/$defs/syllabus"),
      lesson: compileDef(ajv, schema, "#/$defs/lesson"),
      roster: compileDef(ajv, schema, "#/$defs/roster"),
    },
  };
}

function compileDef(ajv: Ajv2020, schema: ContractDocument, ref: string): ValidateFunction {
  return ajv.compile({ $ref: ref, $defs: (schema as { $defs?: object }).$defs });
}

/** 校验失败时抛出带 Ajv 错误细节的 Error。 */
export function assertValid(
  validate: ValidateFunction,
  label: string,
  data: unknown
): void {
  if (!validate(data)) {
    const details = (validate.errors ?? [])
      .slice(0, 5)
      .map((e) => `${e.instancePath || "<root>"} ${e.message}`)
      .join("; ");
    throw new Error(`contract validation failed for ${label}: ${details}`);
  }
}
