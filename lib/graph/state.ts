import { Annotation } from "@langchain/langgraph";
import type {
  AnalyticalIntent,
  ApprovedSchema,
  CopilotAnalysis,
  MetricDefinition,
  ProgressStepEvent,
  QueryExecutionResult,
} from "@/types/copilot";
import type { SqlParamValue } from "@/lib/db/execute";

export interface ExtractedRequirements {
  requiredMetrics: string[];
  dimensions: string[];
  filters: string[];
  timePeriod: string | null;
  keywords: string[];
  needsClarification: boolean;
  clarificationQuestion: string | null;
}

export interface FeasibilityResult {
  supported: boolean;
  selectedMetricIds: string[];
  missingData: string[];
  reason: string;
}

export interface ValidationState {
  valid: boolean;
  sanitizedSql?: string;
  errors: string[];
  referencedTables: string[];
  referencedColumns: string[];
}

export const CopilotGraphState = Annotation.Root({
  question: Annotation<string>(),
  intent: Annotation<AnalyticalIntent>({
    reducer: (_prev, next) => next,
    default: () => "general",
  }),
  requirements: Annotation<ExtractedRequirements | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),
  approvedSchema: Annotation<ApprovedSchema | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),
  relevantSchema: Annotation<ApprovedSchema | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),
  metricDefinitions: Annotation<MetricDefinition[]>({
    reducer: (_prev, next) => next,
    default: () => [],
  }),
  feasibility: Annotation<FeasibilityResult | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),
  generatedSql: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => "",
  }),
  sqlParameters: Annotation<Record<string, SqlParamValue>>({
    reducer: (_prev, next) => next,
    default: () => ({}),
  }),
  sqlReasoning: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => "",
  }),
  validation: Annotation<ValidationState | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),
  queryResult: Annotation<QueryExecutionResult | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),
  repairError: Annotation<string | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),
  attemptCount: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 0,
  }),
  repairCount: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 0,
  }),
  maxRepairs: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 2,
  }),
  analysis: Annotation<CopilotAnalysis | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),
  status: Annotation<"completed" | "clarification_needed" | "unsupported" | "error">({
    reducer: (_prev, next) => next,
    default: () => "completed",
  }),
  limitationExplanation: Annotation<string | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),
  errorMessage: Annotation<string | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),
  progressLog: Annotation<ProgressStepEvent[]>({
    reducer: (prev, next) => [...prev, ...next],
    default: () => [],
  }),
});

export type CopilotStateType = typeof CopilotGraphState.State;
export type CopilotStateUpdate = typeof CopilotGraphState.Update;
