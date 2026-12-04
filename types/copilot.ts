export type AnalyticalIntent =
  | "attrition"
  | "headcount"
  | "hiring"
  | "salary"
  | "diversity"
  | "tenure"
  | "trends"
  | "general"
  | "unsupported";

export interface SchemaColumn {
  name: string;
  dataType: string;
  isNullable: boolean;
  maxLength: number | null;
}

export interface SchemaTable {
  schema: string;
  name: string;
  fullName: string;
  tableType: "BASE TABLE" | "VIEW";
  columns: SchemaColumn[];
  blockedColumnCount: number;
}

export interface ApprovedSchema {
  database: string;
  tables: SchemaTable[];
  discoveredAt: string;
}

export interface MetricDefinition {
  id: string;
  name: string;
  category: AnalyticalIntent;
  description: string;
  numerator: string;
  denominator: string;
  population: string;
  dateRangeNote: string;
  sqlHint: string;
  requiresSalaryAuth?: boolean;
  available: boolean;
  missingRequirements: string[];
}

export interface ChartSeries {
  key: string;
  label: string;
  unit?: "count" | "percent" | "currency" | "years" | "number";
}

export interface ChartConfig {
  shouldRender: boolean;
  type: "bar" | "line" | "area" | "pie";
  title: string;
  subtitle?: string;
  xKey: string;
  yKeys: ChartSeries[];
}

export type QueryCellValue = string | number | boolean | null;

export interface QueryExecutionResult {
  columns: string[];
  rows: Record<string, QueryCellValue>[];
  rowCount: number;
  truncated: boolean;
  executionTimeMs: number;
}

export type ProgressStepId =
  | "classify"
  | "schema"
  | "feasibility"
  | "sql_gen"
  | "sql_validate"
  | "sql_execute"
  | "analyze"
  | "clarify"
  | "complete"
  | "error";

export interface ProgressStepEvent {
  step: ProgressStepId;
  label: string;
  detail: string;
  status: "running" | "done" | "warning" | "error";
  attempt?: number;
  timestamp: string;
}

export interface HRRecommendation {
  title: string;
  rationale: string;
  priority: "high" | "medium" | "low";
}

export interface CopilotAnalysis {
  headline: string;
  summary: string;
  keyFindings: string[];
  metricDefinitionUsed: string;
  dateRangeAndFilters: string;
  correlationVsCausationNote: string;
  dataLimitations: string[];
  recommendations: HRRecommendation[];
  chart: ChartConfig;
}

export interface SqlMetadata {
  query: string;
  validated: boolean;
  referencedTables: string[];
  referencedColumns: string[];
  attemptCount: number;
  repairCount: number;
  executionTimeMs?: number;
  rowCount?: number;
  truncated?: boolean;
}

export interface CopilotResponse {
  status: "completed" | "clarification_needed" | "unsupported" | "error";
  question: string;
  intent?: AnalyticalIntent;
  clarificationQuestion?: string;
  limitationExplanation?: string;
  missingData?: string[];
  errorMessage?: string;
  sql?: SqlMetadata;
  result?: QueryExecutionResult;
  analysis?: CopilotAnalysis;
  progressLog: ProgressStepEvent[];
}

export interface ExampleQuestion {
  question: string;
  category: string;
  supported: boolean;
  reason?: string;
}

export interface HealthStatusResponse {
  connected: boolean;
  databaseConfigured: boolean;
  aiConfigured: boolean;
  message: string;
  approvedTables: {
    fullName: string;
    tableType: string;
    columns: SchemaColumn[];
    blockedColumnCount: number;
  }[];
  availableMetrics: MetricDefinition[];
  supportedExamples: ExampleQuestion[];
}
