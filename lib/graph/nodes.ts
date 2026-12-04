import { z } from "zod";
import type {
  ChartConfig,
  CopilotAnalysis,
  ProgressStepEvent,
  QueryExecutionResult,
} from "@/types/copilot";
import { invokeStructuredDeepSeek } from "@/lib/ai/client";
import { evaluateAvailableMetrics } from "@/lib/ai/metrics";
import {
  buildAnalysisSystemPrompt,
  buildAnalysisUserPrompt,
  buildClassificationSystemPrompt,
  buildFeasibilityPrompt,
  buildSqlGenerationSystemPrompt,
  buildSqlGenerationUserPrompt,
} from "@/lib/ai/prompts";
import { getServerConfig } from "@/lib/db/config";
import { executeValidatedQuery } from "@/lib/db/execute";
import { sanitizeDatabaseError } from "@/lib/db/pool";
import { discoverApprovedSchema, selectRelevantSchema } from "@/lib/db/schema";
import { validateSqlQuery } from "@/lib/security/sqlValidator";
import type { CopilotStateType, CopilotStateUpdate } from "./state";

const classificationZodSchema = z.object({
  intent: z.enum([
    "attrition",
    "headcount",
    "hiring",
    "salary",
    "diversity",
    "tenure",
    "trends",
    "general",
    "unsupported",
  ]),
  requiredMetrics: z.array(z.string()).default([]),
  dimensions: z.array(z.string()).default([]),
  filters: z.array(z.string()).default([]),
  timePeriod: z.string().nullable().default(null),
  keywords: z.array(z.string()).default([]),
  needsClarification: z.boolean().default(false),
  clarificationQuestion: z.string().nullable().default(null),
});

const feasibilityZodSchema = z.object({
  supported: z.boolean(),
  selectedMetricIds: z.array(z.string()).default([]),
  missingData: z.array(z.string()).default([]),
  reason: z.string(),
});

const sqlGenZodSchema = z.object({
  sql: z.string().min(1),
  parameters: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  reasoning: z.string().default(""),
});

const analysisZodSchema = z.object({
  headline: z.string(),
  summary: z.string(),
  keyFindings: z.array(z.string()).default([]),
  metricDefinitionUsed: z.string(),
  dateRangeAndFilters: z.string(),
  correlationVsCausationNote: z.string(),
  dataLimitations: z.array(z.string()).default([]),
  recommendations: z
    .array(
      z.object({
        title: z.string(),
        rationale: z.string(),
        priority: z.enum(["high", "medium", "low"]),
      })
    )
    .default([]),
  chart: z.object({
    shouldRender: z.boolean(),
    type: z.enum(["bar", "line", "area", "pie"]).default("bar"),
    title: z.string().default(""),
    subtitle: z.string().optional().default(""),
    xKey: z.string().default(""),
    yKeys: z
      .array(
        z.object({
          key: z.string(),
          label: z.string(),
          unit: z
            .enum(["count", "percent", "currency", "years", "number"])
            .optional()
            .default("number"),
        })
      )
      .default([]),
  }),
});

export type ProgressCallback = (event: ProgressStepEvent) => void;

function makeProgress(
  step: ProgressStepEvent["step"],
  label: string,
  detail: string,
  status: ProgressStepEvent["status"],
  attempt?: number
): ProgressStepEvent {
  return {
    step,
    label,
    detail,
    status,
    attempt,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Ensures chart xKey and yKeys match actual SQL result columns and numeric rows.
 */
function sanitizeChartConfig(
  rawChart: CopilotAnalysis["chart"],
  result: QueryExecutionResult
): ChartConfig {
  if (!rawChart.shouldRender || result.rows.length < 2 || result.columns.length < 2) {
    return {
      ...rawChart,
      shouldRender: false,
    };
  }

  const colLookup = new Map(result.columns.map((c) => [c.toLowerCase(), c]));
  const resolvedX = colLookup.get(rawChart.xKey.toLowerCase());
  if (!resolvedX) {
    return { ...rawChart, shouldRender: false };
  }

  const validYKeys = rawChart.yKeys
    .map((yk) => {
      const exactKey = colLookup.get(yk.key.toLowerCase());
      if (!exactKey || exactKey === resolvedX) return null;
      const hasNumeric = result.rows.some((r) => typeof r[exactKey] === "number");
      if (!hasNumeric) return null;
      return { ...yk, key: exactKey };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  if (validYKeys.length === 0) {
    return { ...rawChart, shouldRender: false };
  }

  return {
    ...rawChart,
    shouldRender: true,
    xKey: resolvedX,
    yKeys: validYKeys,
  };
}

export function createWorkflowNodes(onProgress?: ProgressCallback) {
  const emit = (event: ProgressStepEvent): ProgressStepEvent[] => {
    onProgress?.(event);
    return [event];
  };

  return {
    async classifyIntent(state: CopilotStateType): Promise<CopilotStateUpdate> {
      emit(
        makeProgress(
          "classify",
          "Understanding Question",
          "Classifying analytical intent, required metrics, and filters...",
          "running"
        )
      );

      try {
        const parsed = await invokeStructuredDeepSeek(
          classificationZodSchema,
          buildClassificationSystemPrompt(),
          `User question: ${state.question}`,
          0
        );

        if (parsed.intent === "unsupported") {
          const event = makeProgress(
            "classify",
            "Out of Scope",
            "Question is outside workforce and HR analytics.",
            "warning"
          );
          onProgress?.(event);
          return {
            intent: "unsupported",
            requirements: parsed,
            status: "unsupported",
            limitationExplanation:
              "This copilot only answers workforce and HR analytics questions grounded in the connected HR SQL Server database.",
            progressLog: [event],
          };
        }

        if (parsed.needsClarification && parsed.clarificationQuestion) {
          const event = makeProgress(
            "clarify",
            "Clarification Needed",
            parsed.clarificationQuestion,
            "warning"
          );
          onProgress?.(event);
          return {
            intent: parsed.intent,
            requirements: parsed,
            status: "clarification_needed",
            progressLog: [event],
          };
        }

        const event = makeProgress(
          "classify",
          "Intent Classified",
          `Intent: ${parsed.intent}${
            parsed.dimensions.length > 0
              ? ` | Dimensions: ${parsed.dimensions.join(", ")}`
              : ""
          }`,
          "done"
        );
        onProgress?.(event);

        return {
          intent: parsed.intent,
          requirements: parsed,
          progressLog: [event],
        };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Failed to classify the question.";
        const event = makeProgress("error", "Classification Failed", message, "error");
        onProgress?.(event);
        return {
          status: "error",
          errorMessage: message,
          progressLog: [event],
        };
      }
    },

    async inspectSchema(state: CopilotStateType): Promise<CopilotStateUpdate> {
      emit(
        makeProgress(
          "schema",
          "Inspecting Schema",
          "Reading approved SQL Server HR reporting tables and columns...",
          "running"
        )
      );

      try {
        const cfg = getServerConfig();
        const approvedSchema = await discoverApprovedSchema();

        if (approvedSchema.tables.length === 0) {
          const msg =
            cfg.security.allowedTables.length === 0
              ? "No approved HR tables or views are configured in ALLOWED_TABLES."
              : "None of the configured ALLOWED_TABLES were found in the HR database.";
          const event = makeProgress("schema", "Schema Unavailable", msg, "error");
          onProgress?.(event);
          return {
            approvedSchema,
            status: "unsupported",
            limitationExplanation: msg,
            progressLog: [event],
          };
        }

        const relevantSchema = selectRelevantSchema(
          approvedSchema,
          state.question,
          state.requirements?.keywords ?? []
        );
        const metricDefinitions = evaluateAvailableMetrics(
          relevantSchema,
          cfg.security.allowSalaryMetrics
        );

        const tableSummary = relevantSchema.tables
          .map((t) => `${t.fullName} (${t.columns.length} cols)`)
          .join(", ");

        const event = makeProgress(
          "schema",
          "Schema Inspected",
          `Approved schema loaded: ${tableSummary}`,
          "done"
        );
        onProgress?.(event);

        return {
          approvedSchema,
          relevantSchema,
          metricDefinitions,
          progressLog: [event],
        };
      } catch (error) {
        const message = sanitizeDatabaseError(error);
        const event = makeProgress("error", "Database Connection Error", message, "error");
        onProgress?.(event);
        return {
          status: "error",
          errorMessage: message,
          progressLog: [event],
        };
      }
    },

    async checkFeasibility(state: CopilotStateType): Promise<CopilotStateUpdate> {
      emit(
        makeProgress(
          "feasibility",
          "Checking Metric Availability",
          "Verifying metric definitions and required columns against approved schema...",
          "running"
        )
      );

      if (!state.relevantSchema || state.relevantSchema.tables.length === 0) {
        const event = makeProgress(
          "feasibility",
          "Data Unavailable",
          "No approved HR tables are available to evaluate this request.",
          "warning"
        );
        onProgress?.(event);
        return {
          status: "unsupported",
          limitationExplanation:
            "No approved HR reporting tables or views are currently accessible.",
          progressLog: [event],
        };
      }

      try {
        const prompt = buildFeasibilityPrompt(
          state.question,
          state.intent,
          state.requirements?.requiredMetrics ?? [],
          state.requirements?.dimensions ?? [],
          state.requirements?.timePeriod ?? null,
          state.relevantSchema,
          state.metricDefinitions
        );

        const feasibility = await invokeStructuredDeepSeek(
          feasibilityZodSchema,
          "You evaluate whether an HR SQL Server schema can support an analytical question without guessing or inventing missing fields.",
          prompt,
          0
        );

        if (!feasibility.supported) {
          const event = makeProgress(
            "feasibility",
            "Limitation Identified",
            feasibility.reason,
            "warning"
          );
          onProgress?.(event);
          return {
            feasibility,
            status: "unsupported",
            limitationExplanation: feasibility.reason,
            progressLog: [event],
          };
        }

        const event = makeProgress(
          "feasibility",
          "Metrics Verified",
          "Required columns and metric definitions are supported by the schema.",
          "done"
        );
        onProgress?.(event);

        return {
          feasibility,
          progressLog: [event],
        };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Failed to verify metric availability.";
        const event = makeProgress("error", "Feasibility Check Failed", message, "error");
        onProgress?.(event);
        return {
          status: "error",
          errorMessage: message,
          progressLog: [event],
        };
      }
    },

    async generateSql(state: CopilotStateType): Promise<CopilotStateUpdate> {
      const nextAttempt = state.attemptCount + 1;
      const isRepair = state.attemptCount > 0;
      const nextRepairCount = isRepair ? state.repairCount + 1 : state.repairCount;

      emit(
        makeProgress(
          "sql_gen",
          isRepair ? `Repairing SQL (Attempt ${nextRepairCount}/${state.maxRepairs})` : "Generating SQL",
          isRepair
            ? `Refining T-SQL query using feedback: ${state.repairError ?? "validation error"}`
            : "Translating question into a read-only SQL Server query...",
          "running",
          nextAttempt
        )
      );

      if (!state.relevantSchema) {
        const event = makeProgress("error", "SQL Generation Failed", "Missing schema context.", "error");
        onProgress?.(event);
        return {
          status: "error",
          errorMessage: "Schema metadata was unavailable during SQL generation.",
          progressLog: [event],
        };
      }

      try {
        const cfg = getServerConfig();
        const sqlOutput = await invokeStructuredDeepSeek(
          sqlGenZodSchema,
          buildSqlGenerationSystemPrompt(cfg.security.maxRows),
          buildSqlGenerationUserPrompt({
            question: state.question,
            intent: state.intent,
            requiredMetrics: state.requirements?.requiredMetrics ?? [],
            dimensions: state.requirements?.dimensions ?? [],
            filters: state.requirements?.filters ?? [],
            timePeriod: state.requirements?.timePeriod ?? null,
            schema: state.relevantSchema,
            metricDefinitions: state.metricDefinitions,
            previousSql: state.generatedSql || undefined,
            repairError: state.repairError ?? undefined,
          }),
          0
        );

        const event = makeProgress(
          "sql_gen",
          isRepair ? `SQL Repaired (Attempt ${nextRepairCount})` : "SQL Generated",
          "Read-only T-SQL candidate generated.",
          "done",
          nextAttempt
        );
        onProgress?.(event);

        return {
          generatedSql: sqlOutput.sql,
          sqlParameters: sqlOutput.parameters,
          sqlReasoning: sqlOutput.reasoning,
          attemptCount: nextAttempt,
          repairCount: nextRepairCount,
          repairError: null,
          progressLog: [event],
        };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Failed to generate SQL query.";
        const event = makeProgress("error", "SQL Generation Error", message, "error", nextAttempt);
        onProgress?.(event);
        return {
          status: "error",
          errorMessage: message,
          attemptCount: nextAttempt,
          repairCount: nextRepairCount,
          progressLog: [event],
        };
      }
    },

    async validateSql(state: CopilotStateType): Promise<CopilotStateUpdate> {
      emit(
        makeProgress(
          "sql_validate",
          "Validating SQL Security",
          "Checking AST, read-only policy, table allowlist, and PII restrictions...",
          "running",
          state.attemptCount
        )
      );

      const cfg = getServerConfig();
      if (!state.relevantSchema) {
        const event = makeProgress(
          "sql_validate",
          "Validation Failed",
          "Approved schema context is missing.",
          "error",
          state.attemptCount
        );
        onProgress?.(event);
        return {
          validation: {
            valid: false,
            errors: ["Approved schema context is missing."],
            referencedTables: [],
            referencedColumns: [],
          },
          repairError: "Approved schema context is missing.",
          progressLog: [event],
        };
      }

      const result = validateSqlQuery(state.generatedSql, {
        approvedSchema: state.relevantSchema,
        maxRows: cfg.security.maxRows,
        blockedColumns: cfg.security.blockedColumns,
        allowedParameterNames: Object.keys(state.sqlParameters ?? {}),
      });

      if (!result.valid) {
        const joinedErrors = result.errors.join(" ");
        const event = makeProgress(
          "sql_validate",
          "Security Policy Rejected Query",
          joinedErrors,
          "warning",
          state.attemptCount
        );
        onProgress?.(event);
        return {
          validation: result,
          repairError: joinedErrors,
          progressLog: [event],
        };
      }

      const event = makeProgress(
        "sql_validate",
        "SQL Validated",
        `Verified against ${result.referencedTables.join(", ")} (${result.referencedColumns.length} approved columns).`,
        "done",
        state.attemptCount
      );
      onProgress?.(event);

      return {
        validation: result,
        repairError: null,
        progressLog: [event],
      };
    },

    async executeSql(state: CopilotStateType): Promise<CopilotStateUpdate> {
      emit(
        makeProgress(
          "sql_execute",
          "Executing Query",
          "Running validated query against SQL Server...",
          "running",
          state.attemptCount
        )
      );

      const sqlToRun = state.validation?.sanitizedSql ?? state.generatedSql;
      try {
        const result = await executeValidatedQuery(sqlToRun, state.sqlParameters ?? {});
        const event = makeProgress(
          "sql_execute",
          "Query Executed",
          `Returned ${result.rowCount} row${result.rowCount === 1 ? "" : "s"} in ${result.executionTimeMs} ms.`,
          "done",
          state.attemptCount
        );
        onProgress?.(event);

        return {
          queryResult: result,
          repairError: null,
          progressLog: [event],
        };
      } catch (error) {
        const sanitized = error instanceof Error ? error.message : sanitizeDatabaseError(error);
        const event = makeProgress(
          "sql_execute",
          "Execution Error",
          sanitized,
          "warning",
          state.attemptCount
        );
        onProgress?.(event);

        return {
          queryResult: null,
          repairError: sanitized,
          progressLog: [event],
        };
      }
    },

    async analyzeResults(state: CopilotStateType): Promise<CopilotStateUpdate> {
      emit(
        makeProgress(
          "analyze",
          "Analysing Results",
          "Synthesizing findings, metric definitions, and evidence-based HR recommendations...",
          "running"
        )
      );

      if (!state.queryResult) {
        const event = makeProgress(
          "error",
          "Analysis Skipped",
          "No query result was available to analyse.",
          "error"
        );
        onProgress?.(event);
        return {
          status: "error",
          errorMessage: "Query completed without a result set.",
          progressLog: [event],
        };
      }

      if (state.queryResult.rowCount === 0) {
        const emptyAnalysis: CopilotAnalysis = {
          headline: "No matching workforce records found",
          summary:
            "The query executed successfully against SQL Server, but zero rows matched the requested criteria or filters.",
          keyFindings: [
            "0 rows returned from the approved HR table(s) for this query.",
          ],
          metricDefinitionUsed:
            state.metricDefinitions
              .filter((m) => m.available)
              .map((m) => `${m.name}: ${m.numerator}`)
              .slice(0, 2)
              .join(" | ") || "Standard aggregate query on approved HR schema",
          dateRangeAndFilters: "As specified in the generated SQL query.",
          correlationVsCausationNote:
            "No patterns could be evaluated because zero matching records were returned.",
          dataLimitations: [
            "No records matched the specified filter values or criteria.",
          ],
          recommendations: [
            {
              title: "Verify filter values and category names",
              rationale:
                "Broaden the question or remove restrictive filters to inspect available department, role, or period values.",
              priority: "medium",
            },
          ],
          chart: {
            shouldRender: false,
            type: "bar",
            title: "",
            xKey: "",
            yKeys: [],
          },
        };

        const event = makeProgress(
          "complete",
          "Analysis Complete",
          "Query returned 0 rows; empty-result guidance generated.",
          "done"
        );
        onProgress?.(event);

        return {
          analysis: emptyAnalysis,
          status: "completed",
          progressLog: [event],
        };
      }

      try {
        const executedSql = state.validation?.sanitizedSql ?? state.generatedSql;
        const rawAnalysis = await invokeStructuredDeepSeek(
          analysisZodSchema,
          buildAnalysisSystemPrompt(),
          buildAnalysisUserPrompt({
            question: state.question,
            intent: state.intent,
            sql: executedSql,
            result: state.queryResult,
            metricDefinitions: state.metricDefinitions,
          }),
          0.2
        );

        const sanitizedChart = sanitizeChartConfig(rawAnalysis.chart, state.queryResult);
        const finalAnalysis: CopilotAnalysis = {
          ...rawAnalysis,
          chart: sanitizedChart,
        };

        const event = makeProgress(
          "complete",
          "Analysis Complete",
          "Insights, metric explanation, and HR recommendations ready.",
          "done"
        );
        onProgress?.(event);

        return {
          analysis: finalAnalysis,
          status: "completed",
          progressLog: [event],
        };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Failed to analyse query results.";
        const event = makeProgress("error", "Analysis Error", message, "error");
        onProgress?.(event);
        return {
          status: "error",
          errorMessage: message,
          progressLog: [event],
        };
      }
    },

    async handleFailure(state: CopilotStateType): Promise<CopilotStateUpdate> {
      const reason =
        state.repairError ||
        state.errorMessage ||
        "The generated SQL query could not pass validation or execute within the allowed repair budget.";

      const event = makeProgress(
        "error",
        "Query Could Not Be Completed",
        `${reason} (Stopped after ${state.repairCount} repair attempt${
          state.repairCount === 1 ? "" : "s"
        }.)`,
        "error"
      );
      onProgress?.(event);

      return {
        status: "error",
        errorMessage: `${reason} Please try rephrasing your question or specifying exact department/metric terms.`,
        progressLog: [event],
      };
    },
  };
}
