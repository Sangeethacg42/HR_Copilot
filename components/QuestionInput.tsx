"use client";

import { FormEvent } from "react";
import { Loader2, Send, Sparkles } from "lucide-react";
import type { ExampleQuestion } from "@/types/copilot";

interface QuestionInputProps {
  question: string;
  onChange: (value: string) => void;
  onSubmit: (questionText?: string) => void;
  isLoading: boolean;
  examples: ExampleQuestion[];
  validationError: string | null;
}

const FALLBACK_EXAMPLES: ExampleQuestion[] = [
  {
    question: "Which department has the highest attrition rate?",
    category: "Attrition",
    supported: true,
  },
  {
    question: "What is our current headcount by department?",
    category: "Headcount",
    supported: true,
  },
  {
    question: "Which job roles have the highest employee turnover?",
    category: "Turnover",
    supported: true,
  },
  {
    question: "What is the average tenure by department?",
    category: "Tenure",
    supported: true,
  },
];

export function QuestionInput({
  question,
  onChange,
  onSubmit,
  isLoading,
  examples,
  validationError,
}: QuestionInputProps) {
  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };

  const displayExamples = examples.length > 0 ? examples : FALLBACK_EXAMPLES;
  const usingFallback = examples.length === 0;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <form onSubmit={handleFormSubmit} className="space-y-3">
        <label
          htmlFor="hr-question-input"
          className="block text-sm font-semibold text-slate-800"
        >
          Ask a workforce or HR analytics question
        </label>

        <div className="relative">
          <textarea
            id="hr-question-input"
            rows={2}
            value={question}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (!isLoading) onSubmit();
              }
            }}
            placeholder="e.g., Which department has the highest attrition rate, and how does it vary by overtime status?"
            disabled={isLoading}
            className="w-full resize-none rounded-xl border border-slate-300 bg-slate-50/50 px-4 py-3 pr-32 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
          />

          <button
            type="submit"
            disabled={isLoading || question.trim().length < 3}
            className="absolute right-2.5 bottom-2.5 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
          >
            {isLoading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Analysing...</span>
              </>
            ) : (
              <>
                <Send className="h-3.5 w-3.5" />
                <span>Ask Copilot</span>
              </>
            )}
          </button>
        </div>

        {validationError && (
          <p className="text-xs font-medium text-rose-600">{validationError}</p>
        )}
      </form>

      <div className="mt-4 border-t border-slate-100 pt-3">
        <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-slate-500">
          <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
          <span>
            {usingFallback
              ? "Example questions (connect SQL Server to verify schema support):"
              : "Schema-verified questions:"}
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          {displayExamples.map((ex) => (
            <button
              key={ex.question}
              type="button"
              disabled={isLoading}
              onClick={() => {
                onChange(ex.question);
                onSubmit(ex.question);
              }}
              title={ex.reason ?? `Category: ${ex.category}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/70 hover:text-indigo-700 disabled:opacity-50"
            >
              <span className="text-[10px] font-semibold uppercase tracking-wide text-indigo-600">
                {ex.category}
              </span>
              <span>{ex.question}</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
