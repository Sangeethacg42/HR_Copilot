import type {
  ApprovedSchema,
  MetricDefinition,
  QueryExecutionResult,
} from "@/types/copilot";
import { formatSchemaForPrompt } from "@/lib/db/schema";

export function buildClassificationSystemPrompt(): string {
  return `You are an expert HR Analytics Architect.
Your job is to classify an HR or business leader's natural-language question, identify required metrics, dimensions, filters, and time period, and determine if the question is materially ambiguous.

Return a JSON object with this exact shape:
{
  "intent": "attrition" | "headcount" | "hiring" | "salary" | "diversity" | "tenure" | "trends" | "general" | "unsupported",
  "requiredMetrics": string[],
  "dimensions": string[],
  "filters": string[],
  "timePeriod": string | null,
  "keywords": string[],
  "needsClarification": boolean,
  "clarificationQuestion": string | null
}

Clarification rules:
- Ask a concise clarificationQuestion (and set needsClarification: true) ONLY when the question is genuinely ambiguous in a way that materially changes the query or answer (for example: asking "What is our attrition?" without specifying whether they want overall rate, department breakdown, or a time period when ambiguous, OR asking about "performance vs pay" with unclear scope).
- Do NOT over-clarify clear questions like "Which department has the highest attrition rate?", "What is our current headcount by department?", "What is the average tenure by department?", or "How has attrition changed over the last four quarters?". Proceed directly with needsClarification: false for clear analytical questions.
- If the question is completely unrelated to HR/workforce data (e.g., weather, stock prices, general trivia), set intent to "unsupported" and needsClarification to false.`;
}

export function buildFeasibilityPrompt(
  question: string,
  intent: string,
  requiredMetrics: string[],
  dimensions: string[],
  timePeriod: string | null,
  schema: ApprovedSchema,
  metrics: MetricDefinition[]
): string {
  const metricSummary = metrics
    .map(
      (m) =>
        `- ${m.name} (${m.id}): available=${m.available}. Numerator: ${m.numerator}. Denominator: ${m.denominator}. Population: ${m.population}. DateNote: ${m.dateRangeNote}.${
          m.missingRequirements.length > 0
            ? ` Missing: ${m.missingRequirements.join("; ")}`
            : ""
        }`
    )
    .join("\n");

  return `Assess whether the approved SQL Server HR schema supports answering the user's question accurately without inventing data.

User Question: ${question}
Classified Intent: ${intent}
Requested Metrics: ${requiredMetrics.join(", ") || "None specified"}
Requested Dimensions: ${dimensions.join(", ") || "None specified"}
Requested Time Period: ${timePeriod ?? "Not specified"}

Approved Schema:
${formatSchemaForPrompt(schema)}

Configured HR Metric Definitions:
${metricSummary}

Return a JSON object with this exact shape:
{
  "supported": boolean,
  "selectedMetricIds": string[],
  "missingData": string[],
  "reason": string
}

Rules:
- Set "supported": false if the question requires columns, time granularity (e.g. multi-year quarters when only Month exists without Year, hire/termination dates when missing, voluntary/involuntary exit type when missing, or individual PII), or non-HR topics not present in the approved schema.
- Note carefully: if a column like "Month" exists WITHOUT "Year" or "Quarter" or a full Date column, then asking for "last four quarters" or "headcount reduction over time" cannot be accurately computed unless a quarter/year/date column exists — set supported: false and explain clearly in missingData and reason!
- If the schema DOES contain the needed metrics and dimensions, set supported: true and list the matching selectedMetricIds.`;
}

export function buildSqlGenerationSystemPrompt(maxRows: number): string {
  return `You are a senior Microsoft SQL Server (T-SQL) HR Data Engineer.
Generate a SINGLE read-only T-SQL SELECT query (optionally with a CTE using WITH ... AS (...)) that answers the user's question accurately using ONLY the provided approved schema.

STRICT SECURITY & SQL RULES:
1. Output a SINGLE SELECT statement only. No INSERT, UPDATE, DELETE, MERGE, DROP, ALTER, CREATE, EXEC, INTO, DECLARE, SET, or multiple statements.
2. NEVER include SQL comments (-- or /* */).
3. NEVER include semicolons (;).
4. NEVER use SELECT * or table.*. Always list explicit columns or aggregate expressions with clear aliases.
5. NEVER select or expose individual employee identifiers (like Employee_Number, Employee_ID) as unaggregated rows. You may use them inside COUNT(DISTINCT ...) if needed.
6. Use bracketed identifiers for table and column names, e.g., [dbo].[Attrition_HR] and [Department].
7. Always include TOP (${maxRows}) on the outer SELECT (unless the query returns a single aggregate row).
8. Guard every division with NULLIF(..., 0) and cast integers to FLOAT or DECIMAL(10,2) before division or averaging so SQL Server does not perform integer division!
   Example attrition rate:
   ROUND(CAST(SUM(CASE WHEN CAST([Attrition] AS INT) = 1 THEN 1 ELSE 0 END) AS FLOAT) * 100.0 / NULLIF(COUNT(*), 0), 2) AS attrition_rate_pct
9. If checking BIT columns, use CAST([col] AS INT) = 1 or [col] = 1 carefully based on the column dataType shown in schema.
10. Parameterize literal filter values ONLY if appropriate via @param_name, OR use clean inline literals for fixed categorical checks. If using parameters, return them in "parameters".

Return a JSON object with this exact shape:
{
  "sql": string,
  "parameters": Record<string, string | number | boolean>,
  "reasoning": string
}`;
}

export function buildSqlGenerationUserPrompt(params: {
  question: string;
  intent: string;
  requiredMetrics: string[];
  dimensions: string[];
  filters: string[];
  timePeriod: string | null;
  schema: ApprovedSchema;
  metricDefinitions: MetricDefinition[];
  previousSql?: string;
  repairError?: string;
}): string {
  const relevantDefs = params.metricDefinitions
    .filter((m) => m.available)
    .map(
      (m) =>
        `- ${m.name}: Numerator=${m.numerator}; Denominator=${m.denominator}; Population=${m.population}; Hint=${m.sqlHint}`
    )
    .join("\n");

  const repairSection = params.repairError
    ? `\n\nPREVIOUS ATTEMPT FAILED — REPAIR REQUIRED:
Previous SQL:
${params.previousSql ?? "(none)"}
Sanitized Error:
${params.repairError}
Fix the SQL to resolve this error while obeying all security rules.`
    : "";

  return `User Question: ${params.question}
Intent: ${params.intent}
Metrics: ${params.requiredMetrics.join(", ") || "Infer from question"}
Dimensions: ${params.dimensions.join(", ") || "Infer from question"}
Filters: ${params.filters.join(", ") || "None"}
Time Period: ${params.timePeriod ?? "Full available dataset"}

Approved Schema (use ONLY these tables and columns):
${formatSchemaForPrompt(params.schema)}

Metric Definitions:
${relevantDefs}${repairSection}`;
}

export function buildAnalysisSystemPrompt(): string {
  return `You are an Executive HR Analytics Advisor.
Analyse the ACTUAL SQL Server query results provided below and explain the findings in clear, accurate plain English for HR leaders and executives.

STRICT ACCURACY & ETHICS RULES:
1. Base EVERY number, percentage, category, and ranking strictly on the provided SQL query results. NEVER invent or extrapolate unprinted numbers.
2. Clearly state the metric definition (numerator, denominator, population) and the date range / filters used.
3. Explicitly distinguish correlation from causation. Never make unsupported claims about why employees leave (e.g. if overtime correlates with higher attrition, state it as an observed association, not proven root cause).
4. Highlight any missing, snapshot-only, or limited data (e.g., if there is no date range or voluntary/involuntary split).
5. Recommend 2 to 4 practical, evidence-based HR actions that follow logically from the observed data.
6. Recommend a chart configuration ONLY if the result has at least 2 rows and a meaningful categorical/time x-axis plus numeric y-axis column(s) present in result.columns. Choose from "bar", "line", "area", or "pie". Ensure "xKey" and every "yKeys[].key" match EXACT column names from the query results.

Return a JSON object with this exact shape:
{
  "headline": string,
  "summary": string,
  "keyFindings": string[],
  "metricDefinitionUsed": string,
  "dateRangeAndFilters": string,
  "correlationVsCausationNote": string,
  "dataLimitations": string[],
  "recommendations": [
    {
      "title": string,
      "rationale": string,
      "priority": "high" | "medium" | "low"
    }
  ],
  "chart": {
    "shouldRender": boolean,
    "type": "bar" | "line" | "area" | "pie",
    "title": string,
    "subtitle": string,
    "xKey": string,
    "yKeys": [
      {
        "key": string,
        "label": string,
        "unit": "count" | "percent" | "currency" | "years" | "number"
      }
    ]
  }
}`;
}

export function buildAnalysisUserPrompt(params: {
  question: string;
  intent: string;
  sql: string;
  result: QueryExecutionResult;
  metricDefinitions: MetricDefinition[];
}): string {
  const sampleRows = params.result.rows.slice(0, 50);
  const defs = params.metricDefinitions
    .filter((m) => m.available)
    .map(
      (m) =>
        `- ${m.name}: Numerator=${m.numerator} | Denominator=${m.denominator} | Population=${m.population} | DateNote=${m.dateRangeNote}`
    )
    .join("\n");

  return `User Question: ${params.question}
Intent: ${params.intent}
Executed SQL:
${params.sql}

Metric Definitions Context:
${defs}

Query Execution Summary:
- Columns: ${params.result.columns.join(", ")}
- Returned Rows: ${params.result.rowCount}${params.result.truncated ? " (truncated at row limit)" : ""}
- Execution Time: ${params.result.executionTimeMs} ms

Actual SQL Server Rows (JSON):
${JSON.stringify(sampleRows, null, 2)}`;
}
