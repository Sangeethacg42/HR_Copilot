"use client";

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { ChartConfig, QueryExecutionResult } from "@/types/copilot";

interface ResultsChartProps {
  chart: ChartConfig;
  result: QueryExecutionResult;
}

const CHART_COLORS = [
  "#4f46e5",
  "#0ea5e9",
  "#10b981",
  "#f59e0b",
  "#ec4899",
  "#8b5cf6",
];

function formatTickValue(value: unknown, unit?: string): string {
  if (typeof value !== "number") return String(value ?? "");
  if (unit === "percent") return `${value.toFixed(1)}%`;
  if (unit === "currency") return `$${value.toLocaleString()}`;
  return value.toLocaleString();
}

export function ResultsChart({ chart, result }: ResultsChartProps) {
  if (!chart.shouldRender || result.rows.length < 2 || chart.yKeys.length === 0) {
    return null;
  }

  const data = result.rows.slice(0, 30);
  const primaryUnit = chart.yKeys[0]?.unit;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-4">
        <h3 className="text-sm font-semibold text-slate-900">{chart.title}</h3>
        {chart.subtitle && (
          <p className="mt-0.5 text-xs text-slate-500">{chart.subtitle}</p>
        )}
      </div>

      <div className="h-80 w-full">
        <ResponsiveContainer width="100%" height="100%">
          {chart.type === "line" ? (
            <LineChart data={data} margin={{ top: 10, right: 20, left: 0, bottom: 20 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis
                dataKey={chart.xKey}
                tick={{ fontSize: 12, fill: "#475569" }}
                interval="preserveStartEnd"
              />
              <YAxis
                tick={{ fontSize: 12, fill: "#475569" }}
                tickFormatter={(v) => formatTickValue(v, primaryUnit)}
              />
              <Tooltip
                formatter={(value, name) => [
                  formatTickValue(
                    typeof value === "number" ? value : Number(value),
                    chart.yKeys.find((y) => y.label === name || y.key === name)?.unit
                  ),
                  String(name ?? ""),
                ]}
              />
              <Legend />
              {chart.yKeys.map((series, idx) => (
                <Line
                  key={series.key}
                  type="monotone"
                  dataKey={series.key}
                  name={series.label}
                  stroke={CHART_COLORS[idx % CHART_COLORS.length]}
                  strokeWidth={2.5}
                  dot={{ r: 3 }}
                />
              ))}
            </LineChart>
          ) : chart.type === "area" ? (
            <AreaChart data={data} margin={{ top: 10, right: 20, left: 0, bottom: 20 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis
                dataKey={chart.xKey}
                tick={{ fontSize: 12, fill: "#475569" }}
              />
              <YAxis
                tick={{ fontSize: 12, fill: "#475569" }}
                tickFormatter={(v) => formatTickValue(v, primaryUnit)}
              />
              <Tooltip />
              <Legend />
              {chart.yKeys.map((series, idx) => (
                <Area
                  key={series.key}
                  type="monotone"
                  dataKey={series.key}
                  name={series.label}
                  stroke={CHART_COLORS[idx % CHART_COLORS.length]}
                  fill={CHART_COLORS[idx % CHART_COLORS.length]}
                  fillOpacity={0.18}
                />
              ))}
            </AreaChart>
          ) : chart.type === "pie" ? (
            <PieChart>
              <Tooltip />
              <Legend />
              <Pie
                data={data}
                dataKey={chart.yKeys[0].key}
                nameKey={chart.xKey}
                cx="50%"
                cy="50%"
                outerRadius={105}
                label
              >
                {data.map((_, idx) => (
                  <Cell
                    key={`cell-${idx}`}
                    fill={CHART_COLORS[idx % CHART_COLORS.length]}
                  />
                ))}
              </Pie>
            </PieChart>
          ) : (
            <BarChart data={data} margin={{ top: 10, right: 20, left: 0, bottom: 24 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey={chart.xKey}
                tick={{ fontSize: 12, fill: "#475569" }}
                interval={0}
                angle={data.length > 6 ? -20 : 0}
                textAnchor={data.length > 6 ? "end" : "middle"}
                height={data.length > 6 ? 60 : 35}
              />
              <YAxis
                tick={{ fontSize: 12, fill: "#475569" }}
                tickFormatter={(v) => formatTickValue(v, primaryUnit)}
              />
              <Tooltip
                formatter={(value, name) => [
                  formatTickValue(
                    typeof value === "number" ? value : Number(value),
                    chart.yKeys.find((y) => y.label === name || y.key === name)?.unit
                  ),
                  String(name ?? ""),
                ]}
              />
              <Legend />
              {chart.yKeys.map((series, idx) => (
                <Bar
                  key={series.key}
                  dataKey={series.key}
                  name={series.label}
                  fill={CHART_COLORS[idx % CHART_COLORS.length]}
                  radius={[6, 6, 0, 0]}
                />
              ))}
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
    </section>
  );
}
