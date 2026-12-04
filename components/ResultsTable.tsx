"use client";

import { Table2 } from "lucide-react";
import type { QueryCellValue, QueryExecutionResult } from "@/types/copilot";

interface ResultsTableProps {
  result: QueryExecutionResult;
}

function formatCell(value: QueryCellValue, columnName: string): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") {
    const lower = columnName.toLowerCase();
    if (lower.includes("pct") || lower.includes("rate") || lower.includes("percent")) {
      return `${value.toFixed(2)}%`;
    }
    if (!Number.isInteger(value)) {
      return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
    }
    return value.toLocaleString();
  }
  return String(value);
}

export function ResultsTable({ result }: ResultsTableProps) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5">
        <div className="flex items-center gap-2">
          <Table2 className="h-4 w-4 text-indigo-600" />
          <h3 className="text-sm font-semibold text-slate-900">
            SQL Server Query Results
          </h3>
        </div>
        <div className="text-xs text-slate-500">
          {result.rowCount} row{result.rowCount === 1 ? "" : "s"}
          {result.truncated ? " (capped at configured row limit)" : ""} ·{" "}
          {result.executionTimeMs} ms
        </div>
      </div>

      {result.rows.length === 0 ? (
        <div className="px-5 py-8 text-center text-sm text-slate-500">
          The query executed successfully and returned 0 rows.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50">
              <tr>
                {result.columns.map((col) => (
                  <th
                    key={col}
                    scope="col"
                    className="whitespace-nowrap px-4 py-3 font-semibold text-slate-700"
                  >
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {result.rows.map((row, idx) => (
                <tr key={idx} className="hover:bg-slate-50/70">
                  {result.columns.map((col) => (
                    <td
                      key={col}
                      className={`whitespace-nowrap px-4 py-2.5 ${
                        typeof row[col] === "number"
                          ? "font-mono text-slate-800"
                          : "text-slate-700"
                      }`}
                    >
                      {formatCell(row[col], col)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
