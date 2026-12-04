import type {
  ApprovedSchema,
  ExampleQuestion,
  MetricDefinition,
  SchemaColumn,
} from "@/types/copilot";

interface FlatColumn {
  table: string;
  column: SchemaColumn;
  lower: string;
}

function flattenSchema(schema: ApprovedSchema): FlatColumn[] {
  const result: FlatColumn[] = [];
  for (const table of schema.tables) {
    for (const column of table.columns) {
      result.push({
        table: table.fullName,
        column,
        lower: column.name.toLowerCase(),
      });
    }
  }
  return result;
}

function findColumn(cols: FlatColumn[], patterns: RegExp[]): FlatColumn | undefined {
  for (const pattern of patterns) {
    const match = cols.find((c) => pattern.test(c.lower));
    if (match) return match;
  }
  return undefined;
}

/**
 * Evaluates which HR metrics are supported by the currently discovered approved schema
 * and security policy (e.g., ALLOW_SALARY_METRICS).
 */
export function evaluateAvailableMetrics(
  schema: ApprovedSchema,
  allowSalaryMetrics: boolean
): MetricDefinition[] {
  const cols = flattenSchema(schema);

  const deptCol = findColumn(cols, [/^department$/, /dept/, /division/, /business_?unit/]);
  const roleCol = findColumn(cols, [/^job_?role$/, /^role$/, /job_?title/, /^title$/, /position/]);
  const attritionCol = findColumn(cols, [
    /^attrition_?flag$/,
    /^attrition$/,
    /is_?attrited/,
    /terminated/,
    /left_?company/,
  ]);
  const empCountCol = findColumn(cols, [/^employee_?count$/, /^headcount$/]);
  const empIdCol = findColumn(cols, [/^employee_?(number|id|no|code)$/, /^emp_?(id|number)$/]);
  const statusCol = findColumn(cols, [/^employment_?status$/, /^status$/, /^active_?flag$/]);
  const attritionTypeCol = findColumn(cols, [
    /voluntary/,
    /attrition_?type/,
    /separation_?(type|reason)/,
    /termination_?(type|reason)/,
    /exit_?(type|reason)/,
  ]);
  const hireDateCol = findColumn(cols, [/hire_?date/, /start_?date/, /join_?date/, /date_?of_?hire/]);
  const termDateCol = findColumn(cols, [
    /term(ination)?_?date/,
    /exit_?date/,
    /separation_?date/,
    /leave_?date/,
  ]);
  const tenureCol = findColumn(cols, [
    /^years_?at_?company$/,
    /^yearsatcompany$/,
    /tenure/,
    /years_?of_?service/,
  ]);
  const salaryCol = findColumn(cols, [
    /monthly_?income/,
    /annual_?salary/,
    /^salary$/,
    /base_?pay/,
    /compensation/,
    /monthly_?rate/,
  ]);
  const dateCol = findColumn(cols, [
    /snapshot_?date/,
    /report_?date/,
    /effective_?date/,
    /period_?date/,
    /^date$/,
  ]);
  const quarterCol = findColumn(cols, [/quarter/, /^qtr$/]);
  const yearCol = findColumn(cols, [/^year$/, /fiscal_?year/, /calendar_?year/]);
  const monthCol = findColumn(cols, [/^month$/, /month_?name/, /report_?month/]);
  const genderCol = findColumn(cols, [/^gender$/, /^sex$/]);

  const headcountExpr = empCountCol
    ? `SUM(CAST([${empCountCol.column.name}] AS INT))`
    : empIdCol
      ? `COUNT(DISTINCT [${empIdCol.column.name}])`
      : "COUNT(*)";

  const hasAnyTable = schema.tables.length > 0;

  const activeConditionNote = statusCol
    ? `Filtered to active status via [${statusCol.column.name}]`
    : attritionCol
      ? `Active employees where [${attritionCol.column.name}] = 0 (or non-attrited records in snapshot)`
      : `All records in approved reporting table(s)`;

  const attritionConditionHint = attritionCol
    ? attritionCol.column.dataType === "bit" ||
      attritionCol.column.dataType.includes("int")
      ? `CAST([${attritionCol.column.name}] AS INT) = 1`
      : `[${attritionCol.column.name}] IN ('Yes', '1', 'True', 'Terminated')`
    : termDateCol
      ? `[${termDateCol.column.name}] IS NOT NULL`
      : "";

  const timeRangeNote = dateCol
    ? `Time dimension available via [${dateCol.column.name}]`
    : yearCol && (quarterCol || monthCol)
      ? `Period columns available: [${yearCol.column.name}] and [${(quarterCol ?? monthCol)!.column.name}]`
      : monthCol
        ? `Only [${monthCol.column.name}] column found (no explicit Year/Quarter date column; verify whether records span a single year or multiple periods).`
        : "No explicit date or snapshot period column in schema; metrics reflect the full dataset snapshot.";

  const metrics: MetricDefinition[] = [
    {
      id: "total_headcount",
      name: "Total Headcount",
      category: "headcount",
      description:
        "Workforce headcount measured from approved HR records. Distinguishes active headcount from separated records when an attrition/status indicator exists.",
      numerator: empCountCol
        ? `Sum of [${empCountCol.column.name}]`
        : empIdCol
          ? `Distinct count of [${empIdCol.column.name}]`
          : "Row count of employee records",
      denominator: "N/A (absolute count)",
      population: activeConditionNote,
      dateRangeNote: timeRangeNote,
      sqlHint: attritionCol
        ? `Active headcount = SUM(CASE WHEN ${attritionConditionHint.replace("= 1", "= 0")} THEN 1 ELSE 0 END) or ${headcountExpr} WHERE active`
        : headcountExpr,
      available: hasAnyTable,
      missingRequirements: hasAnyTable ? [] : ["No approved HR reporting tables configured."],
    },
    {
      id: "attrition_count_and_rate",
      name: "Attrition Count & Attrition Rate",
      category: "attrition",
      description:
        "Number and percentage of employees who separated/attrited out of the total workforce population in the dataset/period.",
      numerator: attritionCol
        ? `Count of records where [${attritionCol.column.name}] indicates attrition (1 / Yes)`
        : termDateCol
          ? `Count of records with non-null [${termDateCol.column.name}]`
          : "Unavailable",
      denominator: empCountCol
        ? `Total workforce records (${headcountExpr}) in the same slice/period (note: snapshot-based denominator, not average start+end headcount unless period snapshots exist)`
        : "Total workforce records in the same group/period",
      population: "All employee records in the selected slice (active + separated)",
      dateRangeNote: timeRangeNote,
      sqlHint: attritionCol
        ? `CAST(SUM(CASE WHEN ${attritionConditionHint} THEN 1 ELSE 0 END) AS FLOAT) * 100.0 / NULLIF(COUNT(*), 0)`
        : "",
      available: Boolean(attritionCol || termDateCol),
      missingRequirements:
        attritionCol || termDateCol
          ? []
          : ["Missing attrition flag or termination date column."],
    },
    {
      id: "voluntary_involuntary_attrition",
      name: "Voluntary vs. Involuntary Attrition",
      category: "attrition",
      description:
        "Breakdown of employee separations by voluntary vs. involuntary exit classification.",
      numerator: attritionTypeCol
        ? `Separated employees grouped by [${attritionTypeCol.column.name}]`
        : "Unavailable",
      denominator: "Total separations or total workforce in population",
      population: "Separated employees",
      dateRangeNote: timeRangeNote,
      sqlHint: attritionTypeCol
        ? `GROUP BY [${attritionTypeCol.column.name}]`
        : "",
      available: Boolean((attritionCol || termDateCol) && attritionTypeCol),
      missingRequirements: [
        ...(!(attritionCol || termDateCol) ? ["Missing attrition/separation indicator."] : []),
        ...(!attritionTypeCol
          ? ["Missing voluntary/involuntary separation reason or attrition type column."]
          : []),
      ],
    },
    {
      id: "hiring_and_separations",
      name: "Hiring & Separations",
      category: "hiring",
      description:
        "Tracks new hires compared against employee separations over a time period.",
      numerator: "Count of hires and count of separations",
      denominator: "N/A (counts) or net headcount change",
      population: "Employees hired or separated during period",
      dateRangeNote: timeRangeNote,
      sqlHint:
        hireDateCol && (termDateCol || attritionCol)
          ? `Use [${hireDateCol.column.name}] for hires and [${(termDateCol ?? attritionCol)!.column.name}] for separations`
          : "",
      available: Boolean(hireDateCol && (termDateCol || attritionCol)),
      missingRequirements: [
        ...(!hireDateCol ? ["Missing hire/start date column."] : []),
        ...(!(termDateCol || attritionCol)
          ? ["Missing termination date or attrition flag column."]
          : []),
      ],
    },
    {
      id: "department_role_headcount",
      name: "Department & Job-Role Headcount",
      category: "headcount",
      description: "Workforce distribution segmented by department and/or job role.",
      numerator: headcountExpr,
      denominator: "Total workforce for share-of-workforce %",
      population: activeConditionNote,
      dateRangeNote: timeRangeNote,
      sqlHint: `GROUP BY ${[deptCol ? `[${deptCol.column.name}]` : null, roleCol ? `[${roleCol.column.name}]` : null].filter(Boolean).join(", ")}`,
      available: Boolean(deptCol || roleCol),
      missingRequirements:
        deptCol || roleCol ? [] : ["Missing Department or Job Role column."],
    },
    {
      id: "average_tenure",
      name: "Average Tenure",
      category: "tenure",
      description: "Mean years of service with the organization.",
      numerator: tenureCol
        ? `AVG(CAST([${tenureCol.column.name}] AS FLOAT))`
        : hireDateCol
          ? `AVG(DATEDIFF(DAY, [${hireDateCol.column.name}], COALESCE([${termDateCol?.column.name ?? ""}], GETDATE())) / 365.25)`
          : "Unavailable",
      denominator: "Employees with valid tenure/hire data",
      population: "Employees in the selected segment",
      dateRangeNote: timeRangeNote,
      sqlHint: tenureCol
        ? `AVG(CAST([${tenureCol.column.name}] AS FLOAT))`
        : "",
      available: Boolean(tenureCol || hireDateCol),
      missingRequirements:
        tenureCol || hireDateCol
          ? []
          : ["Missing tenure (e.g., YearsAtCompany) or hire date column."],
    },
    {
      id: "average_salary",
      name: "Average Salary / Compensation",
      category: "salary",
      description:
        "Aggregated average compensation (never individual employee salaries).",
      numerator: salaryCol ? `SUM(CAST([${salaryCol.column.name}] AS FLOAT))` : "Unavailable",
      denominator: "Count of employees in aggregated group",
      population: "Aggregated workforce segment (minimum group aggregation)",
      dateRangeNote: timeRangeNote,
      sqlHint: salaryCol
        ? `AVG(CAST([${salaryCol.column.name}] AS FLOAT))`
        : "",
      requiresSalaryAuth: true,
      available: Boolean(allowSalaryMetrics && salaryCol),
      missingRequirements: [
        ...(!allowSalaryMetrics
          ? ["Salary metrics are disabled by configuration (ALLOW_SALARY_METRICS=false)."]
          : []),
        ...(!salaryCol ? ["No authorized salary/income column found in approved schema."] : []),
      ],
    },
    {
      id: "workforce_trends",
      name: "Monthly / Quarterly Workforce Trends",
      category: "trends",
      description:
        "Time-series tracking of headcount or attrition across months or quarters.",
      numerator: "Period headcount or attrition count/rate",
      denominator: "Period total workforce",
      population: "Workforce per time bucket",
      dateRangeNote: timeRangeNote,
      sqlHint: dateCol
        ? `Group by DATEFROMPARTS(YEAR([${dateCol.column.name}]), MONTH([${dateCol.column.name}]), 1) or DATEPART(QUARTER, ...)`
        : quarterCol
          ? `GROUP BY ${yearCol ? `[${yearCol.column.name}], ` : ""}[${quarterCol.column.name}]`
          : monthCol
            ? `GROUP BY ${yearCol ? `[${yearCol.column.name}], ` : ""}[${monthCol.column.name}]`
            : "",
      available: Boolean(dateCol || quarterCol || monthCol || hireDateCol || termDateCol),
      missingRequirements:
        dateCol || quarterCol || monthCol || hireDateCol || termDateCol
          ? []
          : ["Missing date, month, or quarter column for trend analysis."],
    },
  ];

  // Add diversity visibility note if gender column exists (used by prompt & examples)
  void genderCol;

  return metrics;
}

/**
 * Generates example questions that reflect the actual capabilities of the discovered schema.
 */
export function buildSupportedExamples(
  schema: ApprovedSchema,
  metrics: MetricDefinition[]
): ExampleQuestion[] {
  const cols = flattenSchema(schema);
  const byId = new Map(metrics.map((m) => [m.id, m]));

  const hasDept = Boolean(findColumn(cols, [/^department$/, /dept/]));
  const hasRole = Boolean(findColumn(cols, [/^job_?role$/, /^role$/, /job_?title/]));
  const hasQuarterOrDate = Boolean(
    findColumn(cols, [/quarter/, /^qtr$/, /snapshot_?date/, /term(ination)?_?date/, /report_?date/, /^date$/])
  );
  const hasMonth = Boolean(findColumn(cols, [/^month$/, /month_?name/]));

  const attritionAvail = byId.get("attrition_count_and_rate")?.available ?? false;
  const headcountAvail = byId.get("department_role_headcount")?.available ?? false;
  const tenureAvail = byId.get("average_tenure")?.available ?? false;
  const salaryAvail = byId.get("average_salary")?.available ?? false;
  const hiringAvail = byId.get("hiring_and_separations")?.available ?? false;

  const candidates: ExampleQuestion[] = [
    {
      question: "Which department has the highest attrition rate?",
      category: "Attrition",
      supported: attritionAvail && hasDept,
      reason:
        !attritionAvail || !hasDept
          ? "Requires Department and attrition indicator columns."
          : undefined,
    },
    {
      question: "What is our current headcount by department?",
      category: "Headcount",
      supported: headcountAvail && hasDept,
      reason: !hasDept ? "Requires Department column." : undefined,
    },
    {
      question: "Which job roles have the highest employee turnover?",
      category: "Turnover",
      supported: attritionAvail && hasRole,
      reason:
        !attritionAvail || !hasRole
          ? "Requires Job Role and attrition indicator columns."
          : undefined,
    },
    {
      question: "What is the average tenure by department?",
      category: "Tenure",
      supported: tenureAvail && hasDept,
      reason:
        !tenureAvail || !hasDept
          ? "Requires Tenure/YearsAtCompany and Department columns."
          : undefined,
    },
    {
      question: "How has attrition changed over the last four quarters?",
      category: "Trends",
      supported: attritionAvail && hasQuarterOrDate,
      reason: !hasQuarterOrDate
        ? hasMonth
          ? "Schema has Month column without explicit Quarter/Year date fields."
          : "Requires Quarter or Date column."
        : undefined,
    },
    {
      question: "How does attrition vary by month and overtime status?",
      category: "Trends",
      supported:
        attritionAvail &&
        hasMonth &&
        Boolean(findColumn(cols, [/over_?time/])),
      reason: "Requires Attrition, Month, and Over_Time columns.",
    },
    {
      question: "Which departments experienced the largest headcount reduction?",
      category: "Workforce Change",
      supported: attritionAvail && hasDept && (hasQuarterOrDate || hiringAvail),
      reason:
        !hasQuarterOrDate && !hiringAvail
          ? "Requires multi-period snapshot dates or hire/termination dates to compare headcount across periods."
          : undefined,
    },
    {
      question: "What is the average monthly income by job role?",
      category: "Compensation",
      supported: salaryAvail && hasRole,
      reason: !salaryAvail
        ? "Salary metrics are unavailable or disabled."
        : !hasRole
          ? "Requires Job Role column."
          : undefined,
    },
  ];

  // Return supported questions first (so the UI shows actionable chips grounded in the real schema)
  const supported = candidates.filter((c) => c.supported);
  if (supported.length > 0) {
    return supported.slice(0, 6);
  }
  return candidates.slice(0, 4);
}
