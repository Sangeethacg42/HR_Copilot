"use client";

import { AlertTriangle, CheckCircle2, Loader2, XCircle } from "lucide-react";
import type { ProgressStepEvent } from "@/types/copilot";

interface ProgressPipelineProps {
  events: ProgressStepEvent[];
  isRunning: boolean;
}

export function ProgressPipeline({ events, isRunning }: ProgressPipelineProps) {
  if (events.length === 0 && !isRunning) return null;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Workflow Execution Trace
        </h2>
        {isRunning && (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Running LangGraph pipeline...
          </span>
        )}
      </div>

      <ol className="space-y-2">
        {events.map((ev, index) => (
          <li
            key={`${ev.step}-${ev.timestamp}-${index}`}
            className="flex items-start gap-2.5 text-xs"
          >
            <div className="mt-0.5 shrink-0">
              {ev.status === "running" && (
                <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
              )}
              {ev.status === "done" && (
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              )}
              {ev.status === "warning" && (
                <AlertTriangle className="h-4 w-4 text-amber-500" />
              )}
              {ev.status === "error" && (
                <XCircle className="h-4 w-4 text-rose-600" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-800">{ev.label}</span>
                {ev.attempt && ev.attempt > 1 && (
                  <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 ring-1 ring-amber-200">
                    Attempt {ev.attempt}
                  </span>
                )}
              </div>
              <p className="text-slate-600">{ev.detail}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
