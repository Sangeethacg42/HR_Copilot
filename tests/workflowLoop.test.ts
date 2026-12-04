import { describe, expect, it, vi, beforeEach } from "vitest";
import type { ApprovedSchema } from "@/types/copilot";

const mockSchema: ApprovedSchema = {
  database: "HR Analytics",
  discoveredAt: "2026-12-01T00:00:00.000Z",
  tables: [
    {
      schema: "dbo",
      name: "Attrition_HR",
      fullName: "dbo.Attrition_HR",
      tableType: "BASE TABLE",
      blockedColumnCount: 0,
      columns: [
        { name: "Department", dataType: "nvarchar", isNullable: false, maxLength: 50 },
        { name: "Attrition", dataType: "bit", isNullable: false, maxLength: null },
      ],
    },
  ],
};

const invokeMock = vi.fn();
const executeMock = vi.fn();

vi.mock("@/lib/ai/client", () => ({
  invokeStructuredDeepSeek: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock("@/lib/db/schema", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db/schema")>();
  return {
    ...actual,
    discoverApprovedSchema: vi.fn(async () => mockSchema),
  };
});

vi.mock("@/lib/db/execute", () => ({
  executeValidatedQuery: (...args: unknown[]) => executeMock(...args),
}));

describe("LangGraph bounded retry and workflow orchestration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.ALLOWED_TABLES = "dbo.Attrition_HR";
    process.env.MAX_SQL_REPAIRS = "2";
  });

  it("retries failed SQL validation and succeeds on repair attempt 1", async () => {
    const { runHrCopilotWorkflow } = await import("@/lib/graph/workflow");

    invokeMock
      // 1. classifyIntent
      .mockResolvedValueOnce({
        intent: "attrition",
        requiredMetrics: ["attrition rate"],
        dimensions: ["Department"],
        filters: [],
        timePeriod: null,
        keywords: ["department", "attrition"],
        needsClarification: false,
        clarificationQuestion: null,
      })
      // 2. checkFeasibility
      .mockResolvedValueOnce({
        supported: true,
        selectedMetricIds: ["attrition_count_and_rate"],
        missingData: [],
        reason: "Supported",
      })
      // 3. generateSql attempt 1 (invalid: uses SELECT *)
      .mockResolvedValueOnce({
        sql: "SELECT * FROM [dbo].[Attrition_HR]",
        parameters: {},
        reasoning: "Initial attempt",
      })
      // 4. generateSql repair 1 (valid)
      .mockResolvedValueOnce({
        sql: "SELECT [Department], COUNT(*) AS headcount FROM [dbo].[Attrition_HR] GROUP BY [Department]",
        parameters: {},
        reasoning: "Repaired query",
      })
      // 5. analyzeResults
      .mockResolvedValueOnce({
        headline: "Sales has the highest headcount",
        summary: "Observed 2 departments.",
        keyFindings: ["Sales: 100", "R&D: 80"],
        metricDefinitionUsed: "Count of records",
        dateRangeAndFilters: "Full dataset",
        correlationVsCausationNote: "Descriptive counts only.",
        dataLimitations: [],
        recommendations: [
          { title: "Review staffing", rationale: "Monitor department balance", priority: "medium" },
        ],
        chart: {
          shouldRender: true,
          type: "bar",
          title: "Headcount by Department",
          subtitle: "",
          xKey: "Department",
          yKeys: [{ key: "headcount", label: "Headcount", unit: "count" }],
        },
      });

    executeMock.mockResolvedValueOnce({
      columns: ["Department", "headcount"],
      rows: [
        { Department: "Sales", headcount: 100 },
        { Department: "R&D", headcount: 80 },
      ],
      rowCount: 2,
      truncated: false,
      executionTimeMs: 12,
    });

    const result = await runHrCopilotWorkflow("Which department has highest headcount?");
    expect(result.status).toBe("completed");
    expect(result.sql?.attemptCount).toBe(2);
    expect(result.sql?.repairCount).toBe(1);
    expect(result.analysis?.chart.shouldRender).toBe(true);
    expect(executeMock).toHaveBeenCalledTimes(1);
  });

  it("stops after maximum 2 repair attempts (3 total attempts) on persistent failures", async () => {
    const { runHrCopilotWorkflow } = await import("@/lib/graph/workflow");

    invokeMock
      .mockResolvedValueOnce({
        intent: "attrition",
        requiredMetrics: ["attrition"],
        dimensions: ["Department"],
        filters: [],
        timePeriod: null,
        keywords: ["department", "attrition"],
        needsClarification: false,
        clarificationQuestion: null,
      })
      .mockResolvedValueOnce({
        supported: true,
        selectedMetricIds: ["attrition_count_and_rate"],
        missingData: [],
        reason: "Supported",
      })
      // 3 invalid SQL queries (initial + 2 repairs)
      .mockResolvedValue({
        sql: "SELECT * FROM [dbo].[Attrition_HR]",
        parameters: {},
        reasoning: "Bad SQL",
      });

    const result = await runHrCopilotWorkflow("Which department has highest attrition?");
    expect(result.status).toBe("error");
    expect(result.sql?.attemptCount).toBe(3);
    expect(result.sql?.repairCount).toBe(2);
    expect(executeMock).not.toHaveBeenCalled();
  });
});
