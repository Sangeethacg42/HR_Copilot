"use client";

import {
  AlertCircle,
  CheckCircle2,
  Compass,
  HelpCircle,
  Info,
  Lightbulb,
  Scale,
} from "lucide-react";
import type { CopilotResponse } from "@/types/copilot";

interface InsightCardProps {
  response: CopilotResponse;
}

const PRIORITY_STYLES: Record<"high" | "medium" | "low", string> = {
  high: "bg-rose-50 text-rose-700 ring-rose-200",
  medium: "bg-amber-50 text-amber-800 ring-amber-200",
  low: "bg-slate-100 text-slate-700 ring-slate-200",
};

export function InsightCard({ response }: InsightCardProps) {
  if (response.status === "clarification_needed") {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-5">
        <div className="flex items-start gap-3">
          <HelpCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <div>
            <h3 className="text-sm font-semibold text-amber-900">
              Clarification Needed Before Querying
            </h3>
            <p className="mt-1 text-sm text-amber-800">
              {response.clarificationQuestion}
            </p>
            <p className="mt-2 text-xs text-amber-700">
              Refine your question above with the specific metric breakdown or time period so the SQL query reflects your exact intent.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (response.status === "unsupported") {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-start gap-3">
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-indigo-600" />
          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-slate-900">
              Data or Metric Definition Unavailable
            </h3>
            <p className="text-sm text-slate-700">
              {response.limitationExplanation}
            </p>
            {response.missingData && response.missingData.length > 0 && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="text-xs font-semibold text-slate-700">
                  Missing Requirements
                </div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-slate-600">
                  {response.missingData.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (response.status === "error" || !response.analysis) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-5">
        <div className="flex items-start gap-3">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
          <div>
            <h3 className="text-sm font-semibold text-rose-900">
              Unable to Complete Analysis
            </h3>
            <p className="mt-1 text-sm text-rose-800">
              {response.errorMessage ?? "An unexpected error occurred."}
            </p>
          </div>
        </div>
      </div>
    );
  }

  const { analysis, sql } = response;

  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
        <div className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
          <CheckCircle2 className="h-3.5 w-3.5" />
          <span>SQL Server Query Completed Successfully</span>
          {sql?.executionTimeMs !== undefined && (
            <span className="text-emerald-600/80">
              · {sql.executionTimeMs} ms · {sql.rowCount ?? 0} row
              {sql.rowCount === 1 ? "" : "s"}
            </span>
          )}
        </div>

        {response.intent && (
          <span className="rounded-md bg-indigo-50 px-2.5 py-1 text-xs font-medium uppercase tracking-wide text-indigo-700">
            {response.intent}
          </span>
        )}
      </div>

      <div>
        <h2 className="text-lg font-bold text-slate-900">{analysis.headline}</h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-700">
          {analysis.summary}
        </p>
      </div>

      {analysis.keyFindings.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
            Key Evidence from SQL Results
          </h3>
          <ul className="mt-2.5 space-y-1.5 text-sm text-slate-800">
            {analysis.keyFindings.map((finding, idx) => (
              <li key={idx} className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-500" />
                <span>{finding}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-xl border border-slate-200 p-3.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <Compass className="h-4 w-4 text-indigo-600" />
            <span>Metric Definition & Population</span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
            {analysis.metricDefinitionUsed}
          </p>
          <p className="mt-2 text-xs text-slate-500">
            <span className="font-semibold text-slate-700">Scope & Filters: </span>
            {analysis.dateRangeAndFilters}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 p-3.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <Scale className="h-4 w-4 text-amber-600" />
            <span>Analytical Caveats & Limitations</span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
            {analysis.correlationVsCausationNote}
          </p>
          {analysis.dataLimitations.length > 0 && (
            <ul className="mt-2 list-disc space-y-0.5 pl-4 text-xs text-slate-500">
              {analysis.dataLimitations.map((lim, i) => (
                <li key={i}>{lim}</li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {analysis.recommendations.length > 0 && (
        <div className="pt-1">
          <div className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-600">
            <Lightbulb className="h-4 w-4 text-amber-500" />
            <span>Evidence-Based HR Recommendations</span>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {analysis.recommendations.map((rec, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm"
              >
                <div className="flex items-start justify-between gap-2">
                  <h4 className="text-sm font-semibold text-slate-900">
                    {rec.title}
                  </h4>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ring-1 ${
                      PRIORITY_STYLES[rec.priority]
                    }`}
                  >
                    {rec.priority}
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                  {rec.rationale}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      <p className="border-t border-slate-100 pt-3 text-[11px] text-slate-500">
        Disclaimer: AI-generated workforce analysis and recommendations should be verified by HR analytics and leadership before making consequential organizational or personnel decisions.
      </p>
    </section>
  );
}
