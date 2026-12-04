import { describe, expect, it } from "vitest";
import type { ApprovedSchema } from "@/types/copilot";
import { validateSqlQuery } from "@/lib/security/sqlValidator";

const mockSchema: ApprovedSchema = {
  database: "HR Analytics",
  discoveredAt: "2026-12-01T00:00:00.000Z",
  tables: [
    {
      schema: "dbo",
      name: "Attrition_HR",
      fullName: "dbo.Attrition_HR",
      tableType: "BASE TABLE",
      blockedColumnCount: 1,
      columns: [
        { name: "Department", dataType: "nvarchar", isNullable: false, maxLength: 50 },
        { name: "Job_Role", dataType: "nvarchar", isNullable: false, maxLength: 50 },
        { name: "Attrition", dataType: "bit", isNullable: false, maxLength: null },
        { name: "Employee_Number", dataType: "smallint", isNullable: false, maxLength: null },
        { name: "Employee_Count", dataType: "tinyint", isNullable: false, maxLength: null },
        { name: "YearsAtCompany", dataType: "tinyint", isNullable: false, maxLength: null },
        { name: "Monthly_Income", dataType: "smallint", isNullable: false, maxLength: null },
      ],
    },
  ],
};

describe("validateSqlQuery defense-in-depth", () => {
  it("allows valid aggregate SELECT query and injects TOP when missing", () => {
    const res = validateSqlQuery(
      `SELECT [Department],
              COUNT(*) AS total_headcount,
              ROUND(CAST(SUM(CASE WHEN CAST([Attrition] AS INT) = 1 THEN 1 ELSE 0 END) AS FLOAT) * 100.0 / NULLIF(COUNT(*), 0), 2) AS attrition_rate_pct
       FROM [dbo].[Attrition_HR]
       GROUP BY [Department]
       ORDER BY attrition_rate_pct DESC`,
      { approvedSchema: mockSchema, maxRows: 200 }
    );

    expect(res.valid).toBe(true);
    expect(res.sanitizedSql).toMatch(/^SELECT\s+TOP\s*\(200\)/i);
    expect(res.referencedTables).toEqual(["dbo.Attrition_HR"]);
  });

  it("allows CTE queries on approved tables and injects TOP on outer SELECT", () => {
    const res = validateSqlQuery(
      `WITH dept_stats AS (
         SELECT [Department], COUNT(*) AS headcount
         FROM [dbo].[Attrition_HR]
         GROUP BY [Department]
       )
       SELECT [Department], headcount
       FROM dept_stats
       ORDER BY headcount DESC`,
      { approvedSchema: mockSchema, maxRows: 100 }
    );

    expect(res.valid).toBe(true);
    expect(res.sanitizedSql).toContain("SELECT TOP (100) [Department], headcount");
  });

  it("allows COUNT(DISTINCT Employee_Number) while blocking raw Employee_Number projection", () => {
    const okRes = validateSqlQuery(
      `SELECT [Department], COUNT(DISTINCT [Employee_Number]) AS headcount
       FROM [dbo].[Attrition_HR]
       GROUP BY [Department]`,
      { approvedSchema: mockSchema, maxRows: 200 }
    );
    expect(okRes.valid).toBe(true);

    const badRes = validateSqlQuery(
      `SELECT [Employee_Number], [Department] FROM [dbo].[Attrition_HR]`,
      { approvedSchema: mockSchema, maxRows: 200 }
    );
    expect(badRes.valid).toBe(false);
    expect(badRes.errors.join(" ")).toMatch(/Employee identifier/i);
  });

  it("rejects DML, DDL, EXEC, multiple statements, and SQL comments", () => {
    const cases = [
      "DELETE FROM [dbo].[Attrition_HR]",
      "UPDATE [dbo].[Attrition_HR] SET [Department] = 'Sales'",
      "DROP TABLE [dbo].[Attrition_HR]",
      "EXEC sp_who2",
      "SELECT [Department] FROM [dbo].[Attrition_HR]; SELECT 1",
      "SELECT [Department] FROM [dbo].[Attrition_HR] -- comment",
      "SELECT [Department] /* comment */ FROM [dbo].[Attrition_HR]",
      "SELECT [Department] INTO [dbo].[Leak] FROM [dbo].[Attrition_HR]",
    ];

    for (const sql of cases) {
      const res = validateSqlQuery(sql, { approvedSchema: mockSchema, maxRows: 200 });
      expect(res.valid, `Expected rejection for: ${sql}`).toBe(false);
    }
  });

  it("rejects system tables, unapproved tables, SELECT *, and unknown/PII columns", () => {
    const cases = [
      "SELECT name FROM sys.tables",
      "SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES",
      "SELECT [Department] FROM [dbo].[Secret_Salaries]",
      "SELECT * FROM [dbo].[Attrition_HR]",
      "SELECT [Email] FROM [dbo].[Attrition_HR]",
      "SELECT [NonExistentCol] FROM [dbo].[Attrition_HR]",
    ];

    for (const sql of cases) {
      const res = validateSqlQuery(sql, { approvedSchema: mockSchema, maxRows: 200 });
      expect(res.valid, `Expected rejection for: ${sql}`).toBe(false);
    }
  });

  it("rejects TOP exceeding maxRows", () => {
    const res = validateSqlQuery(
      "SELECT TOP (500) [Department] FROM [dbo].[Attrition_HR]",
      { approvedSchema: mockSchema, maxRows: 200 }
    );
    expect(res.valid).toBe(false);
    expect(res.errors.join(" ")).toMatch(/exceeds the maximum allowed limit/i);
  });
});
