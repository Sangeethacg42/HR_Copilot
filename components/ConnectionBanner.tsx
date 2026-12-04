"use client";

import { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import type { HealthStatusResponse } from "@/types/copilot";

interface ConnectionBannerProps {
  health: HealthStatusResponse | null;
  loading: boolean;
  onRefresh: () => void;
}

export function ConnectionBanner({
  health,
  loading,
  onRefresh,
}: ConnectionBannerProps) {
  const [expanded, setExpanded] = useState(false);

  const isHealthy = Boolean(health?.connected && health.approvedTables.length > 0);
  const statusBadge = loading
    ? "Checking connection..."
    : health?.connected
      ? health.approvedTables.length > 0
        ? "SQL Server Connected"
        : "Connected (No Approved Tables)"
      : "Database Unavailable";

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <div
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
              loading
                ? "bg-slate-100 text-slate-600"
                : isHealthy
                  ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                  : "bg-amber-50 text-amber-800 ring-1 ring-amber-200"
            }`}
          >
            {loading ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : isHealthy ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : (
              <XCircle className="h-3.5 w-3.5" />
            )}
            <span>{statusBadge}</span>
          </div>

          <span className="text-xs text-slate-600">
            {loading
              ? "Discovering approved HR reporting schema..."
              : health?.message ?? "Unable to reach health endpoint."}
          </span>

          {health && !health.aiConfigured && (
            <span className="rounded-md bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700 ring-1 ring-rose-200">
              DEEPSEEK_API_KEY not configured
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Test Connection</span>
          </button>

          {health && health.approvedTables.length > 0 && (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100"
            >
              <Database className="h-3.5 w-3.5 text-indigo-600" />
              <span>
                Approved Schema ({health.approvedTables.length})
              </span>
              {expanded ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          )}
        </div>
      </div>

      {expanded && health && (
        <div className="border-t border-slate-200 bg-slate-50/70 px-4 py-3 text-xs">
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <div className="mb-2 flex items-center gap-1.5 font-semibold text-slate-800">
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                <span>Approved Reporting Objects</span>
              </div>
              <div className="space-y-2">
                {health.approvedTables.map((tbl) => (
                  <div
                    key={tbl.fullName}
                    className="rounded-lg border border-slate-200 bg-white p-2.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-slate-800">
                        {tbl.fullName}
                      </span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">
                        {tbl.tableType} · {tbl.columns.length} cols
                        {tbl.blockedColumnCount > 0
                          ? ` (${tbl.blockedColumnCount} restricted)`
                          : ""}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {tbl.columns.slice(0, 18).map((col) => (
                        <span
                          key={col.name}
                          className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700"
                          title={col.dataType}
                        >
                          {col.name}
                        </span>
                      ))}
                      {tbl.columns.length > 18 && (
                        <span className="px-1 text-[11px] text-slate-500">
                          +{tbl.columns.length - 18} more
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-2 font-semibold text-slate-800">
                Configured HR Metrics Availability
              </div>
              <div className="space-y-1.5">
                {health.availableMetrics.map((metric) => (
                  <div
                    key={metric.id}
                    className="flex items-start justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
                  >
                    <div>
                      <div className="font-medium text-slate-800">{metric.name}</div>
                      {!metric.available && metric.missingRequirements.length > 0 && (
                        <div className="text-[11px] text-amber-700">
                          {metric.missingRequirements[0]}
                        </div>
                      )}
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        metric.available
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {metric.available ? "Supported" : "Unavailable"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
