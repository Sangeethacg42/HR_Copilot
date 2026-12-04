"use client";

import { useState } from "react";
import { Check, ChevronDown, ChevronUp, Code2, Copy, ShieldCheck } from "lucide-react";
import type { SqlMetadata } from "@/types/copilot";

interface SqlInspectorProps {
  sql: SqlMetadata;
}

export function SqlInspector({ sql }: SqlInspectorProps) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(sql.query);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left transition hover:bg-slate-50"
      >
        <div className="flex items-center gap-2">
          <Code2 className="h-4 w-4 text-slate-600" />
          <span className="text-xs font-semibold text-slate-800">
            Inspect Generated SQL Server Query
          </span>
          {sql.validated && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-200">
              <ShieldCheck className="h-3 w-3" />
              Policy Validated
            </span>
          )}
          {sql.repairCount > 0 && (
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 ring-1 ring-amber-200">
              Repaired ({sql.repairCount})
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-500">
          {sql.referencedTables.length > 0 && (
            <span className="hidden font-mono text-[11px] sm:inline">
              {sql.referencedTables.join(", ")}
            </span>
          )}
          {open ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </div>
      </button>

      {open && (
        <div className="border-t border-slate-200 bg-slate-950 p-4 text-slate-100">
          <div className="mb-2 flex items-center justify-between text-[11px] text-slate-400">
            <span>
              Referenced columns:{" "}
              {sql.referencedColumns.length > 0
                ? sql.referencedColumns.join(", ")
                : "Aggregated / computed"}
            </span>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-1 text-slate-200 hover:bg-slate-800"
            >
              {copied ? (
                <>
                  <Check className="h-3 w-3 text-emerald-400" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  <span>Copy SQL</span>
                </>
              )}
            </button>
          </div>
          <pre className="overflow-x-auto font-mono text-xs leading-relaxed text-emerald-300">
            <code>{sql.query}</code>
          </pre>
        </div>
      )}
    </section>
  );
}
