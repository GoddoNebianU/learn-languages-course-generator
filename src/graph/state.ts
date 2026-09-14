/**
 * LangGraph 工作流状态定义。
 */
import { Annotation } from "@langchain/langgraph";
import type { LessonFile } from "../core/content-schema";
import type { Syllabus, WorkItem } from "../core/syllabus-schema";
import type { LlmPort } from "../infra/ports";

export type LessonStatus = "ok" | "failed";

export interface LessonResult {
  lessonId: string;
  status: LessonStatus;
  attempts: number;
  critiqued: boolean;
  critiqueAccepted: boolean;
}

/** 课时子图的运行配置(经 LangGraph configurable 通道注入,含 port 实例)。 */
export interface CourseConfig {
  syllabus: Syllabus;
  fewShot: string | null;
  maxAttempts: number;
  llm: LlmPort;
  /** 课时落盘回调(由服务层提供 workspace 写入)。 */
  writeLesson: (lessonId: string, lesson: LessonFile) => void;
}

export const LessonState = Annotation.Root({
  chapterIdx: Annotation<number>,
  lessonIdx: Annotation<number>,
  maxAttempts: Annotation<number>,
  attempts: Annotation<number>,
  feedback: Annotation<string | undefined>,
  draft: Annotation<LessonFile | null>,
  finalLesson: Annotation<LessonFile | null>,
  status: Annotation<LessonStatus>,
  critiqued: Annotation<boolean>,
  critiqueAccepted: Annotation<boolean>,
});

export type LessonGraphState = typeof LessonState.State;

export const OverallState = Annotation.Root({
  chapterIdx: Annotation<number>,
  lessonIdx: Annotation<number>,
  workItems: Annotation<WorkItem[]>,
  results: Annotation<LessonResult[]>({
    reducer: (a, b) => a.concat(b),
    default: () => [],
  }),
});
