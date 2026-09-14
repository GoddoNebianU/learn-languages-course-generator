/**
 * 课程生成图:把待生成课时扇出到单课子图,逐课落盘并汇总局结果。
 */
import { StateGraph, START, END, Send, type LangGraphRunnableConfig } from "@langchain/langgraph";
import { OverallState, type CourseConfig, type LessonResult } from "./state";
import { buildLessonGraph } from "./lesson-graph";
import type { Syllabus, WorkItem } from "../core/syllabus-schema";

const lessonGraph = buildLessonGraph();

function lessonOf(syllabus: Syllabus, chapterIdx: number, lessonIdx: number) {
  return syllabus.chapters[chapterIdx].lessons[lessonIdx];
}

async function processLesson(
  state: typeof OverallState.State,
  config: LangGraphRunnableConfig
): Promise<Partial<typeof OverallState.State>> {
  const { syllabus, maxAttempts, writeLesson } = config.configurable as unknown as CourseConfig;
  const lesson = lessonOf(syllabus, state.chapterIdx, state.lessonIdx);

  const initial = {
    chapterIdx: state.chapterIdx,
    lessonIdx: state.lessonIdx,
    maxAttempts,
    attempts: 0,
    feedback: undefined as string | undefined,
    draft: null,
    issues: [],
    finalLesson: null,
    status: "failed" as const,
    critiqued: false,
    critiqueAccepted: false,
  };
  const out = await lessonGraph.invoke(initial, config);

  const final = out.finalLesson ?? out.draft;
  if (final) writeLesson(lesson.id, final);

  const result: LessonResult = {
    lessonId: lesson.id,
    status: out.status ?? "failed",
    attempts: out.attempts ?? 0,
    critiqued: out.critiqued ?? false,
    critiqueAccepted: out.critiqueAccepted ?? false,
  };
  return { results: [result] };
}

function fanOutLessons(state: typeof OverallState.State): Send[] {
  return state.workItems.map(
    (wi: WorkItem) =>
      new Send("processLesson", { chapterIdx: wi.chapterIdx, lessonIdx: wi.lessonIdx })
  );
}

export function buildCourseGraph() {
  return new StateGraph(OverallState)
    .addNode("processLesson", processLesson)
    .addConditionalEdges(START, fanOutLessons)
    .addEdge("processLesson", END)
    .compile();
}
