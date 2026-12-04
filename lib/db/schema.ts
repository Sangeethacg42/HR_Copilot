import sql from "mssql";
import type { ApprovedSchema, SchemaColumn, SchemaTable } from "@/types/copilot";
import { getServerConfig } from "./config";
import { getDbPool } from "./pool";

const DIRECT_PII_EXACT = new Set([
  "employee_name",
  "employeename",
  "emp_name",
  "empname",
  "full_name",
  "fullname",
  "first_name",
  "firstname",
  "last_name",
  "lastname",
  "middle_name",
  "middlename",
  "preferred_name",
  "name",
  "email",
  "email_address",
  "work_email",
  "personal_email",
  "phone",
  "phone_number",
  "mobile",
  "mobile_number",
  "cell_phone",
  "telephone",
  "ssn",
  "social_security_number",
  "national_id",
  "tax_id",
  "passport_number",
  "driver_license",
  "home_address",
  "street_address",
  "address",
  "address_line_1",
  "address_line_2",
  "postal_code",
  "zip_code",
  "birth_date",
  "birthdate",
  "date_of_birth",
  "dob",
  "bank_account",
  "iban",
  "routing_number",
  "emergency_contact",
  "manager_name",
  "supervisor_name",
  "password",
  "password_hash",
]);

const DIRECT_PII_PATTERNS = [
  /email/i,
  /phone/i,
  /mobile/i,
  /ssn/i,
  /social.?security/i,
  /passport/i,
  /national.?id/i,
  /bank.?account/i,
  /\biban\b/i,
  /home.?address/i,
  /street.?address/i,
  /birth.?date/i,
  /date.?of.?birth/i,
  /(first|last|full|employee|manager|supervisor)_?name/i,
];

/**
 * Employee-level identifier columns that may be counted via COUNT(DISTINCT ...)
 * for headcount accuracy, but must never be returned unaggregated in query results.
 */
export const IDENTIFIER_COLUMN_PATTERNS = [
  /^employee_?(id|number|no|code)$/i,
  /^emp_?(id|number|no|code)$/i,
  /^person_?id$/i,
  /^worker_?id$/i,
];

export function isIdentifierColumn(columnName: string): boolean {
  return IDENTIFIER_COLUMN_PATTERNS.some((pattern) => pattern.test(columnName.trim()));
}

export function isSensitivePiiColumn(
  columnName: string,
  extraBlockedColumns: string[] = []
): boolean {
  const normalized = columnName.trim().toLowerCase();
  if (DIRECT_PII_EXACT.has(normalized)) return true;
  if (extraBlockedColumns.some((b) => b.trim().toLowerCase() === normalized)) return true;
  return DIRECT_PII_PATTERNS.some((pattern) => pattern.test(columnName));
}

function normalizeTableRef(raw: string): { schema?: string; table: string } {
  const cleaned = raw.replace(/[\[\]]/g, "").trim();
  const parts = cleaned.split(".");
  if (parts.length >= 2) {
    return {
      schema: parts[parts.length - 2].toLowerCase(),
      table: parts[parts.length - 1].toLowerCase(),
    };
  }
  return { table: cleaned.toLowerCase() };
}

function isTableAllowed(
  schemaName: string,
  tableName: string,
  allowedList: string[]
): boolean {
  if (allowedList.length === 0) return false;
  const s = schemaName.trim().toLowerCase();
  const t = tableName.trim().toLowerCase();

  return allowedList.some((entry) => {
    const parsed = normalizeTableRef(entry);
    if (parsed.schema) {
      return parsed.schema === s && parsed.table === t;
    }
    return parsed.table === t;
  });
}

interface SchemaCacheEntry {
  schema: ApprovedSchema;
  expiresAt: number;
  cacheKey: string;
}

declare global {
  // eslint-disable-next-line no-var
  var __hrCopilotSchemaCache: SchemaCacheEntry | undefined;
}

interface RawSchemaRow {
  TABLE_SCHEMA: string;
  TABLE_NAME: string;
  TABLE_TYPE: "BASE TABLE" | "VIEW";
  COLUMN_NAME: string;
  DATA_TYPE: string;
  IS_NULLABLE: "YES" | "NO";
  CHARACTER_MAXIMUM_LENGTH: number | null;
}

/**
 * Discovers tables, views, columns, and data types from SQL Server metadata,
 * strictly filtered to ALLOWED_TABLES and stripped of direct PII columns.
 */
export async function discoverApprovedSchema(
  forceRefresh = false
): Promise<ApprovedSchema> {
  const cfg = getServerConfig();
  const cacheKey = `${cfg.mssql.database}|${cfg.security.allowedTables.join(",")}|${cfg.security.blockedColumns.join(",")}`;

  if (
    !forceRefresh &&
    globalThis.__hrCopilotSchemaCache &&
    globalThis.__hrCopilotSchemaCache.cacheKey === cacheKey &&
    globalThis.__hrCopilotSchemaCache.expiresAt > Date.now()
  ) {
    return globalThis.__hrCopilotSchemaCache.schema;
  }

  if (cfg.security.allowedTables.length === 0) {
    return {
      database: cfg.mssql.database,
      tables: [],
      discoveredAt: new Date().toISOString(),
    };
  }

  const pool = await getDbPool();
  const request = pool.request();

  // Read metadata from INFORMATION_SCHEMA. Only approved tables are retained below.
  const metadataQuery = `
    SELECT
      t.TABLE_SCHEMA,
      t.TABLE_NAME,
      t.TABLE_TYPE,
      c.COLUMN_NAME,
      c.DATA_TYPE,
      c.IS_NULLABLE,
      c.CHARACTER_MAXIMUM_LENGTH
    FROM INFORMATION_SCHEMA.TABLES t
    INNER JOIN INFORMATION_SCHEMA.COLUMNS c
      ON t.TABLE_SCHEMA = c.TABLE_SCHEMA
      AND t.TABLE_NAME = c.TABLE_NAME
    WHERE t.TABLE_TYPE IN ('BASE TABLE', 'VIEW')
    ORDER BY t.TABLE_SCHEMA, t.TABLE_NAME, c.ORDINAL_POSITION
  `;

  const result = await request.query<RawSchemaRow>(metadataQuery);
  const tableMap = new Map<string, SchemaTable>();

  for (const row of result.recordset) {
    const cleanSchema = row.TABLE_SCHEMA.trim();
    const cleanTable = row.TABLE_NAME.trim();
    if (!isTableAllowed(cleanSchema, cleanTable, cfg.security.allowedTables)) {
      continue;
    }

    const fullName = `${cleanSchema}.${cleanTable}`;
    let tableEntry = tableMap.get(fullName);
    if (!tableEntry) {
      tableEntry = {
        schema: cleanSchema,
        name: cleanTable,
        fullName,
        tableType: row.TABLE_TYPE,
        columns: [],
        blockedColumnCount: 0,
      };
      tableMap.set(fullName, tableEntry);
    }

    if (isSensitivePiiColumn(row.COLUMN_NAME, cfg.security.blockedColumns)) {
      tableEntry.blockedColumnCount += 1;
      continue;
    }

    // If salary metrics are disabled, hide compensation columns from AI schema context
    if (
      !cfg.security.allowSalaryMetrics &&
      /(salary|income|rate|wage|compensation|pay|bonus)/i.test(row.COLUMN_NAME)
    ) {
      tableEntry.blockedColumnCount += 1;
      continue;
    }

    const col: SchemaColumn = {
      name: row.COLUMN_NAME,
      dataType: row.DATA_TYPE,
      isNullable: row.IS_NULLABLE === "YES",
      maxLength: row.CHARACTER_MAXIMUM_LENGTH,
    };
    tableEntry.columns.push(col);
  }

  const approvedSchema: ApprovedSchema = {
    database: cfg.mssql.database,
    tables: Array.from(tableMap.values()),
    discoveredAt: new Date().toISOString(),
  };

  globalThis.__hrCopilotSchemaCache = {
    schema: approvedSchema,
    expiresAt: Date.now() + 60_000,
    cacheKey,
  };

  return approvedSchema;
}

/**
 * Selects only the subset of approved tables relevant to the user's question
 * before passing schema metadata to the LLM.
 */
export function selectRelevantSchema(
  approvedSchema: ApprovedSchema,
  question: string,
  keywords: string[] = []
): ApprovedSchema {
  if (approvedSchema.tables.length <= 1) {
    return approvedSchema;
  }

  const tokens = `${question} ${keywords.join(" ")}`
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length >= 3);

  const scored = approvedSchema.tables.map((table) => {
    let score = 0;
    const tableText = `${table.schema} ${table.name}`.toLowerCase();
    for (const token of tokens) {
      if (tableText.includes(token)) score += 3;
      for (const col of table.columns) {
        if (col.name.toLowerCase().includes(token)) {
          score += 1;
        }
      }
    }
    return { table, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const matching = scored.filter((item) => item.score > 0).map((item) => item.table);

  return {
    ...approvedSchema,
    tables: matching.length > 0 ? matching.slice(0, 5) : approvedSchema.tables.slice(0, 3),
  };
}

export function formatSchemaForPrompt(schema: ApprovedSchema): string {
  if (schema.tables.length === 0) {
    return "No approved HR tables or views are currently available.";
  }

  return schema.tables
    .map((table) => {
      const cols = table.columns
        .map(
          (col) =>
            `  - [${col.name}] (${col.dataType}${col.isNullable ? ", nullable" : ", not null"})`
        )
        .join("\n");
      return `Table/View: [${table.schema}].[${table.name}] (${table.tableType})\nColumns:\n${cols}`;
    })
    .join("\n\n");
}

export { sql };
