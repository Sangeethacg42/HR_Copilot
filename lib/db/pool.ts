import sql, { type config as MssqlConfig, type ConnectionPool } from "mssql";
import { getServerConfig } from "./config";

declare global {
  // eslint-disable-next-line no-var
  var __hrCopilotPoolPromise: Promise<ConnectionPool> | undefined;
  // eslint-disable-next-line no-var
  var __hrCopilotPoolKey: string | undefined;
}

export class DatabaseConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DatabaseConfigError";
  }
}

/**
 * Maps raw SQL Server / driver errors to safe, non-sensitive error messages
 * so credentials, connection strings, and internal server details are never exposed.
 */
export function sanitizeDatabaseError(error: unknown): string {
  if (error instanceof DatabaseConfigError) {
    return error.message;
  }

  const errObj = error as { code?: string; number?: number; message?: string } | undefined;
  const code = errObj?.code ?? "";
  const sqlNumber = errObj?.number;
  const rawMessage = (errObj?.message ?? "").toLowerCase();

  if (code === "ELOGIN" || sqlNumber === 18456 || rawMessage.includes("login failed")) {
    return "Database authentication failed. Please check the configured SQL Server credentials and permissions.";
  }

  if (
    code === "ESOCKET" ||
    code === "ECONNREFUSED" ||
    code === "ENOTFOUND" ||
    rawMessage.includes("failed to connect") ||
    rawMessage.includes("getaddrinfo")
  ) {
    return "Unable to reach the SQL Server instance. Verify the server address, instance/port, and network access.";
  }

  if (code === "ETIMEOUT" || rawMessage.includes("timeout")) {
    return "The SQL Server request timed out. Try narrowing the scope or date range of the question.";
  }

  if (sqlNumber === 4060 || rawMessage.includes("cannot open database")) {
    return "The configured HR database could not be opened. Verify MSSQL_DATABASE and user access permissions.";
  }

  if (sqlNumber === 229 || rawMessage.includes("permission was denied")) {
    return "The SQL Server login lacks SELECT permission on the requested HR reporting object.";
  }

  if (sqlNumber === 207 || rawMessage.includes("invalid column name")) {
    // Column name mismatch is useful for bounded SQL self-repair without leaking secrets
    const match = (errObj?.message ?? "").match(/Invalid column name '([^']+)'/i);
    if (match?.[1]) {
      return `Invalid column name '${match[1]}' in generated query.`;
    }
    return "The generated query referenced an unknown column name.";
  }

  if (sqlNumber === 208 || rawMessage.includes("invalid object name")) {
    const match = (errObj?.message ?? "").match(/Invalid object name '([^']+)'/i);
    if (match?.[1]) {
      return `Invalid table or view '${match[1]}' in generated query.`;
    }
    return "The generated query referenced an unknown table or view.";
  }

  if (rawMessage.includes("divide by zero") || sqlNumber === 8134) {
    return "Division by zero occurred in the SQL calculation. Guard denominators with NULLIF(..., 0).";
  }

  if (sqlNumber === 8115 || rawMessage.includes("arithmetic overflow")) {
    return "Arithmetic overflow occurred during aggregation. Cast integer values to FLOAT or DECIMAL before averaging or dividing.";
  }

  if (sqlNumber === 156 || sqlNumber === 102 || rawMessage.includes("incorrect syntax")) {
    return "SQL Server reported a syntax error in the generated T-SQL query.";
  }

  if (sqlNumber === 8120 || rawMessage.includes("not contained in either an aggregate function")) {
    return "A selected column is missing from the GROUP BY clause or an aggregate function.";
  }

  return "SQL Server could not complete the query due to a database or query execution error.";
}

function buildMssqlConfig(): { config: MssqlConfig; cacheKey: string } {
  const cfg = getServerConfig();

  if (!cfg.mssql.isConfigured) {
    throw new DatabaseConfigError(
      "SQL Server connection is not fully configured. Set MSSQL_SERVER, MSSQL_DATABASE, MSSQL_USER, and MSSQL_PASSWORD in .env.local."
    );
  }

  const mssqlConfig: MssqlConfig = {
    server: cfg.mssql.server,
    database: cfg.mssql.database,
    user: cfg.mssql.user,
    password: cfg.mssql.password,
    pool: {
      max: 10,
      min: 0,
      idleTimeoutMillis: 30000,
    },
    options: {
      encrypt: cfg.mssql.encrypt,
      trustServerCertificate: cfg.mssql.trustServerCertificate,
      enableArithAbort: true,
      ...(cfg.mssql.instanceName ? { instanceName: cfg.mssql.instanceName } : {}),
    },
    requestTimeout: cfg.security.queryTimeoutMs,
    connectionTimeout: 8000,
  };

  if (cfg.mssql.port !== undefined) {
    mssqlConfig.port = cfg.mssql.port;
  }

  const cacheKey = `${cfg.mssql.server}|${cfg.mssql.instanceName ?? ""}|${cfg.mssql.port ?? ""}|${cfg.mssql.database}|${cfg.mssql.user}`;
  return { config: mssqlConfig, cacheKey };
}

/**
 * Returns a reusable mssql ConnectionPool singleton.
 */
export async function getDbPool(): Promise<ConnectionPool> {
  const { config, cacheKey } = buildMssqlConfig();

  if (
    globalThis.__hrCopilotPoolPromise &&
    globalThis.__hrCopilotPoolKey === cacheKey
  ) {
    try {
      const existing = await globalThis.__hrCopilotPoolPromise;
      if (existing.connected) {
        return existing;
      }
    } catch {
      globalThis.__hrCopilotPoolPromise = undefined;
    }
  }

  if (globalThis.__hrCopilotPoolPromise && globalThis.__hrCopilotPoolKey !== cacheKey) {
    try {
      const oldPool = await globalThis.__hrCopilotPoolPromise;
      await oldPool.close();
    } catch {
      // Ignore close errors on stale pool
    }
    globalThis.__hrCopilotPoolPromise = undefined;
  }

  const pool = new sql.ConnectionPool(config);
  globalThis.__hrCopilotPoolKey = cacheKey;
  globalThis.__hrCopilotPoolPromise = pool.connect().catch((err) => {
    globalThis.__hrCopilotPoolPromise = undefined;
    throw err;
  });

  return globalThis.__hrCopilotPoolPromise;
}

/**
 * Verifies live connectivity to the configured SQL Server database.
 */
export async function testDatabaseConnection(): Promise<{
  ok: boolean;
  message: string;
}> {
  try {
    const pool = await getDbPool();
    const request = pool.request();
    const result = await request.query<{ ok: number }>("SELECT 1 AS ok");
    const ok = result.recordset?.[0]?.ok === 1;
    return {
      ok,
      message: ok
        ? "Connected to SQL Server HR database."
        : "SQL Server responded unexpectedly to health check.",
    };
  } catch (error) {
    return {
      ok: false,
      message: sanitizeDatabaseError(error),
    };
  }
}
