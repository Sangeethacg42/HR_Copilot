import { Parser, type AST, type Select } from "node-sql-parser";
import type { ApprovedSchema, SchemaTable } from "@/types/copilot";
import { isIdentifierColumn, isSensitivePiiColumn } from "@/lib/db/schema";

export interface SqlValidationResult {
  valid: boolean;
  sanitizedSql?: string;
  errors: string[];
  referencedTables: string[];
  referencedColumns: string[];
}

export interface SqlValidatorOptions {
  approvedSchema: ApprovedSchema;
  maxRows: number;
  blockedColumns?: string[];
  allowedParameterNames?: string[];
}

const DISALLOWED_KEYWORD_PATTERNS: { pattern: RegExp; label: string }[] = [
  { pattern: /\bINSERT\b/i, label: "INSERT" },
  { pattern: /\bUPDATE\b/i, label: "UPDATE" },
  { pattern: /\bDELETE\b/i, label: "DELETE" },
  { pattern: /\bMERGE\b/i, label: "MERGE" },
  { pattern: /\bDROP\b/i, label: "DROP" },
  { pattern: /\bALTER\b/i, label: "ALTER" },
  { pattern: /\bCREATE\b/i, label: "CREATE" },
  { pattern: /\bTRUNCATE\b/i, label: "TRUNCATE" },
  { pattern: /\bEXEC(?:UTE)?\b/i, label: "EXEC/EXECUTE" },
  { pattern: /\bOPENROWSET\b/i, label: "OPENROWSET" },
  { pattern: /\bOPENDATASOURCE\b/i, label: "OPENDATASOURCE" },
  { pattern: /\bOPENQUERY\b/i, label: "OPENQUERY" },
  { pattern: /\bBULK\b/i, label: "BULK" },
  { pattern: /\bWAITFOR\b/i, label: "WAITFOR" },
  { pattern: /\bSHUTDOWN\b/i, label: "SHUTDOWN" },
  { pattern: /\bGRANT\b/i, label: "GRANT" },
  { pattern: /\bREVOKE\b/i, label: "REVOKE" },
  { pattern: /\bDENY\b/i, label: "DENY" },
  { pattern: /\bBACKUP\b/i, label: "BACKUP" },
  { pattern: /\bRESTORE\b/i, label: "RESTORE" },
  { pattern: /\bDBCC\b/i, label: "DBCC" },
  { pattern: /\bUSE\b/i, label: "USE" },
  { pattern: /\bDECLARE\b/i, label: "DECLARE" },
  { pattern: /\bPRINT\b/i, label: "PRINT" },
  { pattern: /\bCURSOR\b/i, label: "CURSOR" },
  { pattern: /\bCOMMIT\b/i, label: "COMMIT" },
  { pattern: /\bROLLBACK\b/i, label: "ROLLBACK" },
  { pattern: /\bWHILE\b/i, label: "WHILE" },
  { pattern: /\bRECONFIGURE\b/i, label: "RECONFIGURE" },
  { pattern: /\bKILL\b/i, label: "KILL" },
  { pattern: /\bXP_[A-Z0-9_]+\b/i, label: "xp_* extended stored procedure" },
  { pattern: /\bSP_[A-Z0-9_]+\b/i, label: "sp_* system stored procedure" },
];

const SYSTEM_OBJECT_PATTERNS: { pattern: RegExp; label: string }[] = [
  { pattern: /\bsys\s*\./i, label: "sys schema" },
  { pattern: /\binformation_schema\s*\./i, label: "INFORMATION_SCHEMA" },
  { pattern: /\bsysobjects\b/i, label: "sysobjects" },
  { pattern: /\bsyscolumns\b/i, label: "syscolumns" },
  { pattern: /\bsysprocesses\b/i, label: "sysprocesses" },
  { pattern: /\bsysusers\b/i, label: "sysusers" },
  { pattern: /\bmaster\s*\./i, label: "master database" },
  { pattern: /\bmsdb\s*\./i, label: "msdb database" },
  { pattern: /\btempdb\s*\./i, label: "tempdb database" },
  { pattern: /\bmodel\s*\./i, label: "model database" },
  { pattern: /@@[a-zA-Z_][a-zA-Z0-9_]*/i, label: "SQL Server global variable (@@...)" },
  { pattern: /\b(suser_name|suser_sname|user_name|system_user|host_name|db_name)\s*\(/i, label: "system metadata function" },
];

/**
 * Replaces single-quoted string literals with placeholders so lexical keyword
 * and comment scans do not false-positive on literal values like 'IT / R&D'.
 */
function stripStringLiterals(sqlText: string): string {
  let out = "";
  let inSingleQuote = false;
  for (let i = 0; i < sqlText.length; i += 1) {
    const ch = sqlText[i];
    if (ch === "'") {
      if (inSingleQuote && sqlText[i + 1] === "'") {
        i += 1; // Escaped single quote ''
        continue;
      }
      inSingleQuote = !inSingleQuote;
      out += " ";
      continue;
    }
    out += inSingleQuote ? " " : ch;
  }
  return out;
}

function normalizeIdentifier(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/^\[|\]$/g, "").trim();
}

function getColumnName(colRef: Record<string, unknown>): string {
  const col = colRef.column;
  if (typeof col === "string") return normalizeIdentifier(col);
  if (col && typeof col === "object") {
    const expr = (col as Record<string, unknown>).expr as Record<string, unknown> | undefined;
    if (expr && typeof expr.value === "string") return normalizeIdentifier(expr.value);
    if (typeof (col as Record<string, unknown>).value === "string") {
      return normalizeIdentifier((col as Record<string, unknown>).value);
    }
  }
  return "";
}

function injectTopIfMissing(sqlText: string, maxRows: number): string {
  // For CTE queries, inject TOP onto the final outer SELECT rather than the CTE body
  const cteMatch = sqlText.match(/^\s*WITH\b/i);
  if (cteMatch) {
    // Only inject if outer SELECT lacks TOP; walk parentheses to find top-level SELECT
    let depth = 0;
    let inQuote = false;
    let outerSelectIdx = -1;
    for (let i = 0; i < sqlText.length; i += 1) {
      const ch = sqlText[i];
      if (ch === "'") {
        if (inQuote && sqlText[i + 1] === "'") {
          i += 1;
          continue;
        }
        inQuote = !inQuote;
        continue;
      }
      if (inQuote) continue;
      if (ch === "(") depth += 1;
      else if (ch === ")") depth = Math.max(0, depth - 1);
      else if (depth === 0 && /^SELECT\b/i.test(sqlText.slice(i))) {
        outerSelectIdx = i;
        break;
      }
    }
    if (outerSelectIdx !== -1) {
      const afterSelect = sqlText.slice(outerSelectIdx).replace(
        /^SELECT(\s+DISTINCT|\s+ALL)?\s+(?!TOP\b)/i,
        (_m, mod) => `SELECT${mod ?? ""} TOP (${maxRows}) `
      );
      return sqlText.slice(0, outerSelectIdx) + afterSelect;
    }
    return sqlText;
  }

  return sqlText.replace(
    /^\s*SELECT(\s+DISTINCT|\s+ALL)?\s+(?!TOP\b)/i,
    (_m, mod) => `SELECT${mod ?? ""} TOP (${maxRows}) `
  );
}

/**
 * Validates model-generated T-SQL with lexical policy checks, AST parsing,
 * table/column allowlisting, PII blocking, and row-limit checks.
 */
export function validateSqlQuery(
  rawSql: string,
  options: SqlValidatorOptions
): SqlValidationResult {
  const errors: string[] = [];
  const referencedTables = new Set<string>();
  const referencedColumns = new Set<string>();

  if (typeof rawSql !== "string" || rawSql.trim().length === 0) {
    return { valid: false, errors: ["Generated SQL query is empty."], referencedTables: [], referencedColumns: [] };
  }

  if (rawSql.length > 8000) {
    return { valid: false, errors: ["Generated SQL query exceeds maximum permitted length."], referencedTables: [], referencedColumns: [] };
  }

  if (options.approvedSchema.tables.length === 0) {
    return {
      valid: false,
      errors: ["No approved HR tables or views are available in the schema."],
      referencedTables: [],
      referencedColumns: [],
    };
  }

  let candidate = rawSql.trim();
  // Strip one optional trailing semicolon only if there are no other semicolons
  const strippedForScan = stripStringLiterals(candidate);

  if (strippedForScan.includes("--") || strippedForScan.includes("/*") || strippedForScan.includes("*/")) {
    errors.push("SQL comments (-- or /* */) are not permitted.");
  }

  const semiCount = (strippedForScan.match(/;/g) ?? []).length;
  if (semiCount > 1 || (semiCount === 1 && !strippedForScan.trimEnd().endsWith(";"))) {
    errors.push("Multiple SQL statements or embedded semicolons are not permitted.");
  } else if (semiCount === 1) {
    candidate = candidate.replace(/;\s*$/, "").trim();
  }

  const scanAfterTrim = stripStringLiterals(candidate);

  for (const rule of DISALLOWED_KEYWORD_PATTERNS) {
    if (rule.pattern.test(scanAfterTrim)) {
      errors.push(`Disallowed SQL keyword or operation detected: ${rule.label}.`);
    }
  }

  for (const sysRule of SYSTEM_OBJECT_PATTERNS) {
    if (sysRule.pattern.test(scanAfterTrim)) {
      errors.push(`Access to ${sysRule.label} is prohibited.`);
    }
  }

  if (/(?:^|[\s,(])#{1,2}[a-zA-Z0-9_]+/.test(scanAfterTrim)) {
    errors.push("Temporary tables (# or ##) are not permitted.");
  }

  // Validate any @parameter names referenced in SQL
  const paramMatches = scanAfterTrim.match(/@[a-zA-Z_][a-zA-Z0-9_]*/g) ?? [];
  if (options.allowedParameterNames) {
    const allowedParams = new Set(
      options.allowedParameterNames.map((p) => p.replace(/^@/, "").toLowerCase())
    );
    for (const param of paramMatches) {
      const clean = param.slice(1).toLowerCase();
      if (!allowedParams.has(clean)) {
        errors.push(`Undeclared SQL parameter ${param}.`);
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, referencedTables: [], referencedColumns: [] };
  }

  // Parse T-SQL AST
  const parser = new Parser();
  let parsedAst: AST | AST[];
  try {
    parsedAst = parser.astify(candidate, { database: "TransactSQL" });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Syntax error";
    return {
      valid: false,
      errors: [`T-SQL parser rejected the query: ${msg}`],
      referencedTables: [],
      referencedColumns: [],
    };
  }

  const statements = Array.isArray(parsedAst) ? parsedAst : [parsedAst];
  if (statements.length !== 1) {
    return {
      valid: false,
      errors: ["Only a single SELECT statement is permitted."],
      referencedTables: [],
      referencedColumns: [],
    };
  }

  const rootStmt = statements[0];
  if (!rootStmt || rootStmt.type !== "select") {
    return {
      valid: false,
      errors: [`Only SELECT statements are allowed (received ${rootStmt?.type ?? "unknown"}).`],
      referencedTables: [],
      referencedColumns: [],
    };
  }

  // Build lookup of approved tables
  const approvedByFull = new Map<string, SchemaTable>();
  const approvedByName = new Map<string, SchemaTable[]>();
  for (const tbl of options.approvedSchema.tables) {
    const cleanFull = `${tbl.schema.trim()}.${tbl.name.trim()}`.toLowerCase();
    const cleanShort = tbl.name.trim().toLowerCase();
    approvedByFull.set(cleanFull, tbl);
    const list = approvedByName.get(cleanShort) ?? [];
    list.push(tbl);
    approvedByName.set(cleanShort, list);
  }

  const blockedExtra = options.blockedColumns ?? [];
  const cteColumnsMap = new Map<string, Set<string>>();

  const validateSelectNode = (
    selectNode: Select,
    inheritedCtes: Map<string, Set<string>>,
    isOuterStatement: boolean
  ) => {
    const localCtes = new Map(inheritedCtes);

    // 1. Reject SELECT ... INTO
    if ((selectNode as unknown as { into?: { expr?: unknown } }).into?.expr) {
      errors.push("SELECT ... INTO is not permitted.");
    }

    // 2. Check TOP limit on outer statement if specified
    if (isOuterStatement) {
      const topObj = (
        selectNode as unknown as {
          top?: { value?: number; percent?: string | boolean | null } | null;
        }
      ).top;
      if (topObj?.percent) {
        errors.push("TOP PERCENT is not permitted; use an explicit integer row limit.");
      }
      if (topObj && typeof topObj.value === "number" && topObj.value > options.maxRows) {
        errors.push(`TOP (${topObj.value}) exceeds the maximum allowed limit of ${options.maxRows} rows.`);
      }
    }

    // 3. Validate CTEs if present
    const withList = (selectNode as unknown as { with?: unknown[] | null }).with;
    if (Array.isArray(withList)) {
      for (const cte of withList) {
        const cteObj = cte as {
          name?: { value?: string } | string;
          stmt?: { ast?: Select } | Select;
        };
        const cteName =
          typeof cteObj.name === "string"
            ? normalizeIdentifier(cteObj.name).toLowerCase()
            : normalizeIdentifier(cteObj.name?.value).toLowerCase();

        const cteSelect =
          (cteObj.stmt as { ast?: Select } | undefined)?.ast ??
          (cteObj.stmt as Select | undefined);

        if (cteSelect && cteSelect.type === "select") {
          const outCols = validateSelectNode(cteSelect, localCtes, false);
          if (cteName) {
            localCtes.set(cteName, outCols);
            cteColumnsMap.set(cteName, outCols);
          }
        } else {
          errors.push("CTE definition must be a valid SELECT statement.");
        }
      }
    }

    // 4. Resolve FROM / JOIN targets in this SELECT scope
    const scopeAliases = new Map<
      string,
      { kind: "physical"; table: SchemaTable } | { kind: "cte"; columns: Set<string> } | { kind: "subquery"; columns: Set<string> }
    >();
    const physicalTablesInScope: SchemaTable[] = [];

    const fromList = Array.isArray(selectNode.from) ? selectNode.from : [];
    for (const fromItem of fromList) {
      const item = fromItem as unknown as Record<string, unknown>;

      // Subquery in FROM
      const subAst = (item.expr as { ast?: Select } | undefined)?.ast;
      if (subAst && subAst.type === "select") {
        const subCols = validateSelectNode(subAst, localCtes, false);
        const alias = normalizeIdentifier(item.as).toLowerCase();
        if (alias) {
          scopeAliases.set(alias, { kind: "subquery", columns: subCols });
        }
      } else if (typeof item.table === "string") {
        const dbOrSchema = normalizeIdentifier(item.db ?? item.schema);
        const tableName = normalizeIdentifier(item.table);
        const alias = normalizeIdentifier(item.as) || tableName;

        // Check if referencing a declared CTE
        if (!dbOrSchema && localCtes.has(tableName.toLowerCase())) {
          const cteCols = localCtes.get(tableName.toLowerCase())!;
          scopeAliases.set(alias.toLowerCase(), { kind: "cte", columns: cteCols });
          scopeAliases.set(tableName.toLowerCase(), { kind: "cte", columns: cteCols });
        } else {
          // Physical table check
          if (
            dbOrSchema.toLowerCase() === "sys" ||
            dbOrSchema.toLowerCase() === "information_schema"
          ) {
            errors.push(`Access to system table [${dbOrSchema}].[${tableName}] is prohibited.`);
            continue;
          }

          let matchedTable: SchemaTable | undefined;
          if (dbOrSchema) {
            matchedTable = approvedByFull.get(`${dbOrSchema}.${tableName}`.toLowerCase());
          } else {
            const matches = approvedByName.get(tableName.toLowerCase()) ?? [];
            if (matches.length === 1) {
              matchedTable = matches[0];
            } else if (matches.length > 1) {
              errors.push(`Ambiguous table reference '${tableName}'; specify schema prefix.`);
              continue;
            }
          }

          if (!matchedTable) {
            const display = dbOrSchema ? `${dbOrSchema}.${tableName}` : tableName;
            errors.push(`Table or view '${display}' is not in ALLOWED_TABLES.`);
            continue;
          }

          referencedTables.add(matchedTable.fullName);
          physicalTablesInScope.push(matchedTable);
          scopeAliases.set(alias.toLowerCase(), { kind: "physical", table: matchedTable });
          scopeAliases.set(matchedTable.name.toLowerCase(), { kind: "physical", table: matchedTable });
          scopeAliases.set(matchedTable.fullName.toLowerCase(), { kind: "physical", table: matchedTable });
        }
      }

      // Validate JOIN ON expression if present
      if (item.on) {
        validateExpression(item.on, {
          scopeAliases,
          physicalTablesInScope,
          outputAliases: new Set(),
          insideAggregate: false,
          inSelectList: false,
          inJoinOn: true,
        });
      }
    }

    // 5. Collect output aliases from SELECT list first (for ORDER BY / HAVING)
    const outputAliases = new Set<string>();
    const selectColumns = Array.isArray(selectNode.columns) ? selectNode.columns : [];
    for (const colItem of selectColumns) {
      const c = colItem as unknown as { as?: string | null; expr?: Record<string, unknown> };
      if (typeof c.as === "string" && c.as.trim()) {
        outputAliases.add(normalizeIdentifier(c.as).toLowerCase());
      } else if (c.expr?.type === "column_ref") {
        const colName = getColumnName(c.expr);
        if (colName) outputAliases.add(colName.toLowerCase());
      }
    }

    // 6. Validate SELECT columns
    for (const colItem of selectColumns) {
      const c = colItem as unknown as {
        expr?: Record<string, unknown>;
        as?: string | null;
      };
      if (!c.expr) continue;

      if (c.expr.type === "star") {
        errors.push("SELECT * is not permitted. Explicitly specify approved columns or aggregate expressions.");
        continue;
      }

      if (c.expr.type === "column_ref" && getColumnName(c.expr) === "*") {
        errors.push("Wildcard column selection (table.*) is not permitted.");
        continue;
      }

      validateExpression(c.expr, {
        scopeAliases,
        physicalTablesInScope,
        outputAliases,
        insideAggregate: false,
        inSelectList: true,
        inJoinOn: false,
      });
    }

    // 7. Validate WHERE, GROUP BY, HAVING, ORDER BY
    if (selectNode.where) {
      validateExpression(selectNode.where, {
        scopeAliases,
        physicalTablesInScope,
        outputAliases,
        insideAggregate: false,
        inSelectList: false,
        inJoinOn: false,
      });
    }

    const groupBy = (selectNode as unknown as { groupby?: { columns?: unknown[] } | unknown[] | null }).groupby;
    const groupCols = Array.isArray(groupBy)
      ? groupBy
      : Array.isArray(groupBy?.columns)
        ? groupBy.columns
        : [];
    for (const g of groupCols) {
      validateExpression(g, {
        scopeAliases,
        physicalTablesInScope,
        outputAliases,
        insideAggregate: false,
        inSelectList: false,
        inJoinOn: false,
        inGroupBy: true,
      });
    }

    if (selectNode.having) {
      validateExpression(selectNode.having, {
        scopeAliases,
        physicalTablesInScope,
        outputAliases,
        insideAggregate: false,
        inSelectList: false,
        inJoinOn: false,
        allowOutputAliases: true,
      });
    }

    if (Array.isArray(selectNode.orderby)) {
      for (const ord of selectNode.orderby) {
        const ordObj = ord as unknown as { expr?: unknown };
        if (ordObj.expr) {
          validateExpression(ordObj.expr, {
            scopeAliases,
            physicalTablesInScope,
            outputAliases,
            insideAggregate: false,
            inSelectList: false,
            inJoinOn: false,
            allowOutputAliases: true,
          });
        }
      }
    }

    // 8. Validate UNION / _next if present
    const nextStmt = (selectNode as unknown as { _next?: Select | null })._next;
    if (nextStmt && nextStmt.type === "select") {
      validateSelectNode(nextStmt, inheritedCtes, false);
    }

    return outputAliases;
  };

  interface ExprContext {
    scopeAliases: Map<
      string,
      | { kind: "physical"; table: SchemaTable }
      | { kind: "cte"; columns: Set<string> }
      | { kind: "subquery"; columns: Set<string> }
    >;
    physicalTablesInScope: SchemaTable[];
    outputAliases: Set<string>;
    insideAggregate: boolean;
    inSelectList: boolean;
    inJoinOn: boolean;
    inGroupBy?: boolean;
    allowOutputAliases?: boolean;
  }

  const validateExpression = (node: unknown, ctx: ExprContext): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) validateExpression(item, ctx);
      return;
    }

    const expr = node as Record<string, unknown>;

    // Nested subquery
    if (expr.ast && typeof expr.ast === "object") {
      const subAst = expr.ast as Select;
      if (subAst.type === "select") {
        validateSelectNode(subAst, cteColumnsMap, false);
      }
      return;
    }

    if (expr.type === "aggr_func") {
      // Inside aggregate functions like COUNT(*), COUNT(DISTINCT Employee_Number), AVG(...)
      const args = expr.args as Record<string, unknown> | undefined;
      if (args) {
        // Allow COUNT(*)
        if ((args.expr as Record<string, unknown> | undefined)?.type === "star") {
          return;
        }
        validateExpression(args, { ...ctx, insideAggregate: true });
      }
      return;
    }

    if (expr.type === "column_ref") {
      const rawTable = normalizeIdentifier(expr.table).toLowerCase();
      const colName = getColumnName(expr);

      if (!colName || colName === "*") {
        if (!ctx.insideAggregate) {
          errors.push("Wildcard column selection is not permitted.");
        }
        return;
      }

      // Check sensitive PII blocklist
      if (isSensitivePiiColumn(colName, blockedExtra)) {
        errors.push(`Access to sensitive employee-level field '${colName}' is blocked.`);
        return;
      }

      // Block unaggregated employee identifiers in SELECT or GROUP BY
      if (
        isIdentifierColumn(colName) &&
        !ctx.insideAggregate &&
        !ctx.inJoinOn &&
        (ctx.inSelectList || ctx.inGroupBy)
      ) {
        errors.push(
          `Employee identifier '${colName}' cannot be returned or grouped as raw rows; use COUNT(DISTINCT [${colName}]) for aggregate counts.`
        );
        return;
      }

      // Allow output aliases in ORDER BY / HAVING when unqualified
      if (!rawTable && ctx.allowOutputAliases && ctx.outputAliases.has(colName.toLowerCase())) {
        return;
      }

      // Verify column exists in resolved table/CTE/subquery
      if (rawTable) {
        const target = ctx.scopeAliases.get(rawTable);
        if (!target) {
          errors.push(`Unknown table or alias '${rawTable}' in column reference '${colName}'.`);
          return;
        }
        if (target.kind === "physical") {
          const found = target.table.columns.find(
            (c) => c.name.toLowerCase() === colName.toLowerCase()
          );
          if (!found) {
            errors.push(
              `Column '${colName}' does not exist in approved table '${target.table.fullName}' or is restricted.`
            );
            return;
          }
          referencedColumns.add(`${target.table.fullName}.${found.name}`);
        } else if (target.columns.size > 0 && !target.columns.has(colName.toLowerCase())) {
          errors.push(`Column '${colName}' is not present in subquery/CTE '${rawTable}'.`);
        }
      } else {
        // Unqualified column: must exist in at least one table/CTE/subquery in scope
        let foundInAny = false;
        for (const tbl of ctx.physicalTablesInScope) {
          const found = tbl.columns.find((c) => c.name.toLowerCase() === colName.toLowerCase());
          if (found) {
            foundInAny = true;
            referencedColumns.add(`${tbl.fullName}.${found.name}`);
          }
        }
        if (!foundInAny) {
          for (const target of ctx.scopeAliases.values()) {
            if (target.kind !== "physical" && target.columns.has(colName.toLowerCase())) {
              foundInAny = true;
            }
          }
        }
        if (!foundInAny) {
          errors.push(
            `Column '${colName}' was not found in the approved schema for this query.`
          );
        }
      }
      return;
    }

    // Recursively walk remaining AST keys
    for (const [key, value] of Object.entries(expr)) {
      if (key === "type" || key === "table" || key === "column") continue;
      if (value && typeof value === "object") {
        validateExpression(value, ctx);
      }
    }
  };

  validateSelectNode(rootStmt, new Map(), true);

  if (errors.length > 0) {
    return {
      valid: false,
      errors: Array.from(new Set(errors)),
      referencedTables: Array.from(referencedTables),
      referencedColumns: Array.from(referencedColumns),
    };
  }

  const sanitizedSql = injectTopIfMissing(candidate, options.maxRows);

  return {
    valid: true,
    sanitizedSql,
    errors: [],
    referencedTables: Array.from(referencedTables),
    referencedColumns: Array.from(referencedColumns),
  };
}
