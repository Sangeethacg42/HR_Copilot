import { describe, expect, it } from "vitest";
import type { ApprovedSchema } from "@/types/copilot";
import { buildSupportedExamples, evaluateAvailableMetrics } from "@/lib/ai/metrics";
import { getServerConfig } from "@/lib/db/config";
import { isSensitivePiiColumn } from "@/lib/db/schema";

const sampleSchema: ApprovedSchema = {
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
        { name: "Job_Role", dataType: "nvarchar", isNullable: false, maxLength: 50 },
        { name: "Attrition", dataType: "bit", isNullable: false, maxLength: null },
        { name: "Employee_Count", dataType: "tinyint", isNullable: false, maxLength: null },
        { name: "YearsAtCompany", dataType: "tinyint", isNullable: false, maxLength: null },
        { name: "Monthly_Income", dataType: "smallint", isNullable: false, maxLength: null },
        { name: "Month", dataType: "nvarchar", isNullable: false, maxLength: 20 },
      ],
    },
  ],
};

describe("Config, PII filtering, and HR metric availability", () => {
  it("preserves spaces in MSSQL_DATABASE", () => {
    const prevDb = process.env.MSSQL_DATABASE;
    const prevServer = process.env.MSSQL_SERVER;
    process.env.MSSQL_DATABASE = "HR Analytics";
    process.env.MSSQL_SERVER = "localhost\\SQLEXPRESS01";
    process.env.MSSQL_PORT = "";

    const cfg = getServerConfig();
    expect(cfg.mssql.database).toBe("HR Analytics");
    expect(cfg.mssql.server).toBe("localhost");
    expect(cfg.mssql.instanceName).toBe("SQLEXPRESS01");
    expect(cfg.mssql.port).toBeUndefined();

    process.env.MSSQL_DATABASE = prevDb;
    process.env.MSSQL_SERVER = prevServer;
  });

  it("blocks direct employee PII column names", () => {
    expect(isSensitivePiiColumn("Employee_Name")).toBe(true);
    expect(isSensitivePiiColumn("Work_Email")).toBe(true);
    expect(isSensitivePiiColumn("Phone_Number")).toBe(true);
    expect(isSensitivePiiColumn("SSN")).toBe(true);
    expect(isSensitivePiiColumn("Department")).toBe(false);
    expect(isSensitivePiiColumn("YearsAtCompany")).toBe(false);
  });

  it("evaluates available vs missing HR metrics accurately", () => {
    const metrics = evaluateAvailableMetrics(sampleSchema, true);
    const byId = new Map(metrics.map((m) => [m.id, m]));

    expect(byId.get("attrition_count_and_rate")?.available).toBe(true);
    expect(byId.get("department_role_headcount")?.available).toBe(true);
    expect(byId.get("average_tenure")?.available).toBe(true);
    expect(byId.get("average_salary")?.available).toBe(true);
    expect(byId.get("voluntary_involuntary_attrition")?.available).toBe(false);
    expect(byId.get("hiring_and_separations")?.available).toBe(false);

    const restrictedSalary = evaluateAvailableMetrics(sampleSchema, false);
    expect(
      restrictedSalary.find((m) => m.id === "average_salary")?.available
    ).toBe(false);
  });

  it("builds only schema-supported example questions", () => {
    const metrics = evaluateAvailableMetrics(sampleSchema, true);
    const examples = buildSupportedExamples(sampleSchema, metrics);
    expect(examples.length).toBeGreaterThan(0);
    expect(examples.every((e) => e.supported)).toBe(true);
    expect(examples.some((e) => e.question.includes("last four quarters"))).toBe(false);
  });
});
