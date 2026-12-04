import sql from "mssql";
import type { QueryCellValue, QueryExecutionResult } from "@/types/copilot";
import { getServerConfig } from "./config";
import { getDbPool, sanitizeDatabaseError } from "./pool";

export type SqlParamValue = string | number | boolean;

function normalizeCellValue(val: unknown): QueryCellValue {
  if (val === null || val === undefined) return null;
  if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") {
    return val;
  }
  if (val instanceof Date) {
    return val.toISOString();
  }
  return String(val);
}

/**
 * Executes an already-validated read-only SELECT query with timeout and row cap.
 */
export async function executeValidatedQuery(
  sanitizedSql: string,
  params: Record<string, SqlParamValue> = {}
): Promise<QueryExecutionResult> {
  const cfg = getServerConfig();
  const maxRows = cfg.security.maxRows;
  const startedAt = Date.now();

  try {
    const pool = await getDbPool();
    const request = pool.request();

    // Enforce request timeout at driver level
    (request as unknown as { timeout?: number }).timeout = cfg.security.queryTimeoutMs;

    for (const [paramName, paramValue] of Object.entries(params)) {
      const cleanName = paramName.replace(/^@/, "");
      if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(cleanName)) {
        throw new Error(`Invalid parameter name: ${paramName}`);
      }
      if (typeof paramValue === "number") {
        if (Number.isInteger(paramValue)) {
          request.input(cleanName, sql.Int, paramValue);
        } else {
          request.input(cleanName, sql.Float, paramValue);
        }
      } else if (typeof paramValue === "boolean") {
        request.input(cleanName, sql.Bit, paramValue);
      } else {
        request.input(cleanName, sql.NVarChar(4000), paramValue);
      }
    }

    const result = await request.query<Record<string, unknown>>(sanitizedSql);
    const executionTimeMs = Date.now() - startedAt;

    const rawRows = result.recordset ?? [];
    const truncated = rawRows.length > maxRows;
    const boundedRows = rawRows.slice(0, maxRows);

    const columns =
      boundedRows.length > 0
        ? Object.keys(boundedRows[0])
        : result.recordset?.columns
          ? Object.keys(result.recordset.columns)
          : [];

    const normalizedRows: Record<string, QueryCellValue>[] = boundedRows.map((row) => {
      const cleanRow: Record<string, QueryCellValue> = {};
      for (const col of columns) {
        cleanRow[col] = normalizeCellValue(row[col]);
      }
      return cleanRow;
    });

    return {
      columns,
      rows: normalizedRows,
      rowCount: normalizedRows.length,
      truncated,
      executionTimeMs,
    };
  } catch (error) {
    throw new Error(sanitizeDatabaseError(error));
  }
}
