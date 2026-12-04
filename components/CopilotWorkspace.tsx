"use client";

import { useCallback, useEffect, useState } from "react";
import { BarChart3, ShieldAlert } from "lucide-react";
import type {
  CopilotResponse,
  HealthStatusResponse,
  ProgressStepEvent,
} from "@/types/copilot";
import { ConnectionBanner } from "./ConnectionBanner";
import { InsightCard } from "./InsightCard";
import { ProgressPipeline } from "./ProgressPipeline";
import { QuestionInput } from "./QuestionInput";
import { ResultsChart } from "./ResultsChart";
import { ResultsTable } from "./ResultsTable";
import { SqlInspector } from "./SqlInspector";

export function CopilotWorkspace() {
  const [health, setHealth] = useState<HealthStatusResponse | null>(null);
  const [healthLoading, setHealthLoading] = useState(true);

  const [question, setQuestion] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isAnalysing, setIsAnalysing] = useState(false);
  const [progressEvents, setProgressEvents] = useState<ProgressStepEvent[]>([]);
  const [response, setResponse] = useState<CopilotResponse | null>(null);

  const fetchHealth = useCallback(async () => {
    setHealthLoading(true);
    try {
      const res = await fetch("/api/health", { cache: "no-store" });
      const data = (await res.json()) as HealthStatusResponse;
      setHealth(data);
    } catch {
      setHealth({
        connected: false,
        databaseConfigured: false,
        aiConfigured: false,
        message: "Unable to reach the backend health service.",
        approvedTables: [],
        availableMetrics: [],
        supportedExamples: [],
      });
    } finally {
      setHealthLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchHealth();
  }, [fetchHealth]);

  const handleSubmit = async (overrideQuestion?: string) => {
    const activeQuestion = (overrideQuestion ?? question).trim();
    if (activeQuestion.length < 3) {
      setValidationError("Please enter a workforce question (at least 3 characters).");
      return;
    }

    setValidationError(null);
    setIsAnalysing(true);
    setProgressEvents([]);
    setResponse(null);

    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/x-ndjson",
        },
        body: JSON.stringify({ question: activeQuestion, stream: true }),
      });

      if (!res.body) {
        const fallback = (await res.json()) as CopilotResponse;
        setResponse(fallback);
        setProgressEvents(fallback.progressLog ?? []);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          const packet = JSON.parse(trimmed) as
            | { type: "progress"; event: ProgressStepEvent }
            | { type: "result"; response: CopilotResponse };

          if (packet.type === "progress") {
            setProgressEvents((prev) => [...prev, packet.event]);
          } else if (packet.type === "result") {
            setResponse(packet.response);
            if (packet.response.progressLog?.length) {
              setProgressEvents(packet.response.progressLog);
            }
          }
        }
      }
    } catch {
      setResponse({
        status: "error",
        question: activeQuestion,
        errorMessage: "Network or server error while communicating with AI HR Data Copilot.",
        progressLog: progressEvents,
      });
    } finally {
      setIsAnalysing(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-screen max-w-6xl flex-col px-4 py-6 sm:px-6 lg:px-8">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
            <BarChart3 className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
              AI HR Data Copilot
            </h1>
            <p className="text-xs text-slate-600 sm:text-sm">
              Natural-language SQL Server workforce analytics with validated read-only queries
            </p>
          </div>
        </div>

        <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 shadow-sm">
          <ShieldAlert className="h-3.5 w-3.5 text-indigo-600" />
          <span>Read-only SQL · Aggregate & PII-Safe</span>
        </div>
      </header>

      <main className="flex-1 space-y-5">
        <ConnectionBanner
          health={health}
          loading={healthLoading}
          onRefresh={() => void fetchHealth()}
        />

        <QuestionInput
          question={question}
          onChange={(val) => {
            setQuestion(val);
            if (validationError) setValidationError(null);
          }}
          onSubmit={handleSubmit}
          isLoading={isAnalysing}
          examples={health?.supportedExamples ?? []}
          validationError={validationError}
        />

        {(isAnalysing || progressEvents.length > 0) && (
          <ProgressPipeline events={progressEvents} isRunning={isAnalysing} />
        )}

        {!isAnalysing && !response && (
          <section className="rounded-2xl border border-dashed border-slate-300 bg-white/70 p-8 text-center">
            <h2 className="text-sm font-semibold text-slate-800">
              Ready to analyse live HR data
            </h2>
            <p className="mx-auto mt-1.5 max-w-xl text-xs leading-relaxed text-slate-500">
              Ask a question above or select a verified example chip. The copilot inspects your approved SQL Server schema, validates a read-only query, executes it against SQL Server, and explains the real results with evidence-based HR recommendations.
            </p>
          </section>
        )}

        {response && (
          <div className="space-y-5">
            <InsightCard response={response} />

            {response.status === "completed" &&
              response.analysis?.chart.shouldRender &&
              response.result && (
                <ResultsChart
                  chart={response.analysis.chart}
                  result={response.result}
                />
              )}

            {response.status === "completed" && response.result && (
              <ResultsTable result={response.result} />
            )}

            {response.sql && <SqlInspector sql={response.sql} />}
          </div>
        )}
      </main>

      <footer className="mt-10 border-t border-slate-200 pt-4 text-center text-xs text-slate-500">
        AI HR Data Copilot · Powered by Microsoft SQL Server, LangGraph.js & DeepSeek · Verify AI-generated insights prior to critical workforce decisions.
      </footer>
    </div>
  );
}
