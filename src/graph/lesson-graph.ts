/**
 * 单课生成子图:generate(带重试)→ critique(语言准确性审校)。
 * LLM 端口与落盘回调经 CourseConfig 注入,图本身零全局依赖。
 */
import { StateGraph, START, END, type LangGraphRunnableConfig } from "@langchain/langgraph";
import { parseLessonContent } from "../core/content-schema";
import { linguisticCritiqueAndRevise } from "../core/critique";
import { buildLessonPromptParts } from "../core/prompts/lesson-prompt";
import { LessonState, type CourseConfig, type LessonGraphState } from "./state";

function cfg(config: LangGraphRunnableConfig): CourseConfig {
  return config.configurable as unknown as CourseConfig;
}

async function generateNode(
  state: LessonGraphState,
  config: LangGraphRunnableConfig
): Promise<Partial<LessonGraphState>> {
  const { syllabus, fewShot, llm } = cfg(config);
  const parts = buildLessonPromptParts(
    syllabus,
    state.chapterIdx,
    state.lessonIdx,
    fewShot,
    state.feedback
  );

  let draft = null;
  let feedback: string | undefined;
  try {
    const { content } = await llm.call(
      [
        { role: "system", content: parts.system },
        { role: "user", content: parts.user },
      ],
      { model: "deepseek-v4-pro", jsonMode: true, thinking: false, temperature: 0.4 }
    );
    draft = parseLessonContent(content);
    if (!draft) {
      feedback = "上次输出 JSON 解析失败，请严格返回合法 JSON。";
    }
  } catch (err) {
    feedback = err instanceof Error ? err.message : String(err);
  }

  return { draft, feedback, attempts: state.attempts + 1 };
}

function routeAfterGenerate(state: LessonGraphState): "critique" | "generate" | typeof END {
  if (state.draft !== null) return "critique";
  if (state.attempts < state.maxAttempts) return "generate";
  return END;
}

async function critiqueNode(
  state: LessonGraphState,
  config: LangGraphRunnableConfig
): Promise<Partial<LessonGraphState>> {
  const { syllabus, llm } = cfg(config);
  const draft = state.draft;
  if (!draft) return { finalLesson: null, status: "failed" };
  const language = syllabus.course.language;

  try {
    const revised = await linguisticCritiqueAndRevise(llm, JSON.stringify(draft), language);
    const revisedLesson = parseLessonContent(revised);
    if (revisedLesson) {
      return { finalLesson: revisedLesson, status: "ok", critiqued: true, critiqueAccepted: true };
    }
    return { finalLesson: draft, status: "ok", critiqued: true, critiqueAccepted: false };
  } catch {
    return { finalLesson: draft, status: "ok", critiqued: true, critiqueAccepted: false };
  }
}

export function buildLessonGraph() {
  return new StateGraph(LessonState)
    .addNode("generate", generateNode)
    .addNode("critique", critiqueNode)
    .addEdge(START, "generate")
    .addConditionalEdges("generate", routeAfterGenerate)
    .addEdge("critique", END)
    .compile();
}
