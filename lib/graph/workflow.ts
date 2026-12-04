import { END, START, StateGraph } from "@langchain/langgraph";
import type { CopilotResponse, ProgressStepEvent } from "@/types/copilot";
import { getServerConfig } from "@/lib/db/config";
import { createWorkflowNodes, type ProgressCallback } from "./nodes";
import { CopilotGraphState, type CopilotStateType } from "./state";

export function buildHrCopilotGraph(onProgress?: ProgressCallback) {
  const nodes = createWorkflowNodes(onProgress);

  const workflow = new StateGraph(CopilotGraphState)
    .addNode("classifyIntent", nodes.classifyIntent)
    .addNode("inspectSchema", nodes.inspectSchema)
    .addNode("checkFeasibility", nodes.checkFeasibility)
    .addNode("generateSql", nodes.generateSql)
    .addNode("validateSql", nodes.validateSql)
    .addNode("executeSql", nodes.executeSql)
    .addNode("analyzeResults", nodes.analyzeResults)
    .addNode("handleFailure", nodes.handleFailure)
    .addEdge(START, "classifyIntent")
    .addConditionalEdges("classifyIntent", (state: CopilotStateType) => {
      if (
        state.status === "clarification_needed" ||
        state.status === "unsupported" ||
        state.status === "error"
      ) {
        return END;
      }
      return "inspectSchema";
    })
    .addConditionalEdges("inspectSchema", (state: CopilotStateType) => {
      if (state.status === "unsupported" || state.status === "error") {
        return END;
      }
      return "checkFeasibility";
    })
    .addConditionalEdges("checkFeasibility", (state: CopilotStateType) => {
      if (state.status === "unsupported" || state.status === "error") {
        return END;
      }
      return "generateSql";
    })
    .addConditionalEdges("generateSql", (state: CopilotStateType) => {
      if (state.status === "error") {
        return "handleFailure";
      }
      return "validateSql";
    })
    .addConditionalEdges("validateSql", (state: CopilotStateType) => {
      if (state.validation?.valid) {
        return "executeSql";
      }
      if (state.repairCount < state.maxRepairs) {
        return "generateSql";
      }
      return "handleFailure";
    })
    .addConditionalEdges("executeSql", (state: CopilotStateType) => {
      if (state.queryResult && !state.repairError) {
        return "analyzeResults";
      }
      if (state.repairCount < state.maxRepairs) {
        return "generateSql";
      }
      return "handleFailure";
    })
    .addEdge("analyzeResults", END)
    .addEdge("handleFailure", END);

  return workflow.compile();
}

export async function runHrCopilotWorkflow(
  question: string,
  onProgress?: ProgressCallback
): Promise<CopilotResponse> {
  const cfg = getServerConfig();
  const app = buildHrCopilotGraph(onProgress);
  const collectedEvents: ProgressStepEvent[] = [];

  const finalState = await app.invoke({
    question: question.trim(),
    maxRepairs: cfg.security.maxSqlRepairs,
  });

  const progressLog =
    finalState.progressLog && finalState.progressLog.length > 0
      ? finalState.progressLog
      : collectedEvents;

  if (finalState.status === "clarification_needed") {
    return {
      status: "clarification_needed",
      question,
      intent: finalState.intent,
      clarificationQuestion:
        finalState.requirements?.clarificationQuestion ??
        "Could you clarify the metric, breakdown, or time period you would like to analyse?",
      progressLog,
    };
  }

  if (finalState.status === "unsupported") {
    return {
      status: "unsupported",
      question,
      intent: finalState.intent,
      limitationExplanation:
        finalState.limitationExplanation ??
        "The connected HR schema does not contain enough information to answer this question.",
      missingData: finalState.feasibility?.missingData ?? [],
      progressLog,
    };
  }

  if (finalState.status === "error") {
    return {
      status: "error",
      question,
      intent: finalState.intent,
      errorMessage:
        finalState.errorMessage ?? "An error occurred while processing your HR query.",
      sql: finalState.generatedSql
        ? {
            query: finalState.validation?.sanitizedSql ?? finalState.generatedSql,
            validated: Boolean(finalState.validation?.valid),
            referencedTables: finalState.validation?.referencedTables ?? [],
            referencedColumns: finalState.validation?.referencedColumns ?? [],
            attemptCount: finalState.attemptCount,
            repairCount: finalState.repairCount,
          }
        : undefined,
      progressLog,
    };
  }

  return {
    status: "completed",
    question,
    intent: finalState.intent,
    sql: {
      query: finalState.validation?.sanitizedSql ?? finalState.generatedSql,
      validated: Boolean(finalState.validation?.valid),
      referencedTables: finalState.validation?.referencedTables ?? [],
      referencedColumns: finalState.validation?.referencedColumns ?? [],
      attemptCount: finalState.attemptCount,
      repairCount: finalState.repairCount,
      executionTimeMs: finalState.queryResult?.executionTimeMs,
      rowCount: finalState.queryResult?.rowCount,
      truncated: finalState.queryResult?.truncated,
    },
    result: finalState.queryResult ?? undefined,
    analysis: finalState.analysis ?? undefined,
    progressLog,
  };
}
