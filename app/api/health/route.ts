import { NextResponse } from "next/server";
import { buildSupportedExamples, evaluateAvailableMetrics } from "@/lib/ai/metrics";
import { getServerConfig } from "@/lib/db/config";
import { testDatabaseConnection } from "@/lib/db/pool";
import { discoverApprovedSchema } from "@/lib/db/schema";
import type { HealthStatusResponse } from "@/types/copilot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET() {
  const cfg = getServerConfig();
  const dbTest = await testDatabaseConnection();

  if (!dbTest.ok) {
    const payload: HealthStatusResponse = {
      connected: false,
      databaseConfigured: cfg.mssql.isConfigured,
      aiConfigured: cfg.ai.isConfigured,
      message: dbTest.message,
      approvedTables: [],
      availableMetrics: [],
      supportedExamples: [],
    };
    return NextResponse.json(payload);
  }

  try {
    const schema = await discoverApprovedSchema();
    const metrics = evaluateAvailableMetrics(schema, cfg.security.allowSalaryMetrics);
    const examples = buildSupportedExamples(schema, metrics);

    const payload: HealthStatusResponse = {
      connected: true,
      databaseConfigured: cfg.mssql.isConfigured,
      aiConfigured: cfg.ai.isConfigured,
      message:
        schema.tables.length > 0
          ? `Connected to SQL Server. ${schema.tables.length} approved HR reporting object${
              schema.tables.length === 1 ? "" : "s"
            } available.`
          : "Connected to SQL Server, but no approved tables matched ALLOWED_TABLES.",
      approvedTables: schema.tables.map((t) => ({
        fullName: t.fullName,
        tableType: t.tableType,
        columns: t.columns,
        blockedColumnCount: t.blockedColumnCount,
      })),
      availableMetrics: metrics,
      supportedExamples: examples,
    };
    return NextResponse.json(payload);
  } catch {
    const payload: HealthStatusResponse = {
      connected: false,
      databaseConfigured: cfg.mssql.isConfigured,
      aiConfigured: cfg.ai.isConfigured,
      message: "Connected to SQL Server, but schema discovery failed.",
      approvedTables: [],
      availableMetrics: [],
      supportedExamples: [],
    };
    return NextResponse.json(payload);
  }
}
