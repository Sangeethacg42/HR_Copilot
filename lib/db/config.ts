import { z } from "zod";

function parseBooleanEnv(value: string | undefined, defaultValue: boolean): boolean {
  if (value === undefined || value.trim() === "") return defaultValue;
  const normalized = value.trim().toLowerCase();
  if (normalized === "true" || normalized === "1" || normalized === "yes") return true;
  if (normalized === "false" || normalized === "0" || normalized === "no") return false;
  return defaultValue;
}

function parseIntEnv(
  value: string | undefined,
  defaultValue: number,
  min: number,
  max: number
): number {
  if (value === undefined || value.trim() === "") return defaultValue;
  const parsed = Number.parseInt(value.trim(), 10);
  if (Number.isNaN(parsed)) return defaultValue;
  return Math.min(max, Math.max(min, parsed));
}

function parseCsvEnv(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

const serverSchema = z.object({
  MSSQL_SERVER: z.string().optional().default(""),
  MSSQL_PORT: z.string().optional().default(""),
  MSSQL_DATABASE: z.string().optional().default(""),
  MSSQL_USER: z.string().optional().default(""),
  MSSQL_PASSWORD: z.string().optional().default(""),
  MSSQL_ENCRYPT: z.string().optional(),
  MSSQL_TRUST_SERVER_CERTIFICATE: z.string().optional(),
  ALLOWED_TABLES: z.string().optional().default(""),
  DEEPSEEK_API_KEY: z.string().optional().default(""),
  DEEPSEEK_MODEL: z.string().optional().default("deepseek-chat"),
  DEEPSEEK_BASE_URL: z.string().optional().default("https://api.deepseek.com"),
  MAX_SQL_REPAIRS: z.string().optional(),
  SQL_QUERY_TIMEOUT_MS: z.string().optional(),
  SQL_MAX_ROWS: z.string().optional(),
  ALLOW_SALARY_METRICS: z.string().optional(),
  BLOCKED_COLUMNS: z.string().optional().default(""),
});

export interface ServerConfig {
  mssql: {
    server: string;
    instanceName?: string;
    port?: number;
    database: string;
    user: string;
    password: string;
    encrypt: boolean;
    trustServerCertificate: boolean;
    isConfigured: boolean;
  };
  ai: {
    apiKey: string;
    model: string;
    baseURL: string;
    isConfigured: boolean;
  };
  security: {
    allowedTables: string[];
    blockedColumns: string[];
    maxSqlRepairs: number;
    queryTimeoutMs: number;
    maxRows: number;
    allowSalaryMetrics: boolean;
  };
}

/**
 * Parses server-only configuration from environment variables.
 * Preserves spaces in database names such as "HR Analytics".
 */
export function getServerConfig(): ServerConfig {
  const raw = serverSchema.parse(process.env);

  const rawServer = raw.MSSQL_SERVER.trim();
  let host = rawServer;
  let instanceName: string | undefined;

  if (rawServer.includes("\\")) {
    const [h, inst] = rawServer.split("\\", 2);
    host = h.trim();
    instanceName = inst?.trim() || undefined;
  }

  const rawPort = raw.MSSQL_PORT.trim();
  const parsedPort = rawPort ? Number.parseInt(rawPort, 10) : undefined;
  const port =
    parsedPort && !Number.isNaN(parsedPort) && parsedPort > 0 && parsedPort <= 65535
      ? parsedPort
      : undefined;

  // Preserve internal spaces in database name (e.g. "HR Analytics")
  const database = raw.MSSQL_DATABASE.replace(/^["']|["']$/g, "").trim();
  const user = raw.MSSQL_USER.trim();
  const password = raw.MSSQL_PASSWORD;

  const isMssqlConfigured = Boolean(host && database && user && password);

  const apiKey = raw.DEEPSEEK_API_KEY.trim();
  const isAiConfigured = Boolean(apiKey && apiKey !== "your_deepseek_api_key_here");

  return {
    mssql: {
      server: host,
      instanceName,
      port: instanceName && !rawPort ? undefined : port ?? (instanceName ? undefined : 1433),
      database,
      user,
      password,
      encrypt: parseBooleanEnv(raw.MSSQL_ENCRYPT, true),
      trustServerCertificate: parseBooleanEnv(raw.MSSQL_TRUST_SERVER_CERTIFICATE, true),
      isConfigured: isMssqlConfigured,
    },
    ai: {
      apiKey,
      model: raw.DEEPSEEK_MODEL.trim() || "deepseek-chat",
      baseURL: raw.DEEPSEEK_BASE_URL.trim() || "https://api.deepseek.com",
      isConfigured: isAiConfigured,
    },
    security: {
      allowedTables: parseCsvEnv(raw.ALLOWED_TABLES),
      blockedColumns: parseCsvEnv(raw.BLOCKED_COLUMNS),
      maxSqlRepairs: parseIntEnv(raw.MAX_SQL_REPAIRS, 2, 0, 5),
      queryTimeoutMs: parseIntEnv(raw.SQL_QUERY_TIMEOUT_MS, 10000, 1000, 30000),
      maxRows: parseIntEnv(raw.SQL_MAX_ROWS, 200, 1, 1000),
      allowSalaryMetrics: parseBooleanEnv(raw.ALLOW_SALARY_METRICS, true),
    },
  };
}
