import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { runHrCopilotWorkflow } from "@/lib/graph/workflow";
import type { ProgressStepEvent } from "@/types/copilot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const askRequestSchema = z.object({
  question: z
    .string()
    .trim()
    .min(3, "Please enter a workforce or HR question (at least 3 characters).")
    .max(600, "Question is too long. Please keep it under 600 characters."),
  stream: z.boolean().optional().default(false),
});

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      {
        status: "error",
        question: "",
        errorMessage: "Invalid JSON request body.",
        progressLog: [],
      },
      { status: 400 }
    );
  }

  const parsed = askRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        status: "error",
        question: "",
        errorMessage: parsed.error.issues[0]?.message ?? "Invalid request.",
        progressLog: [],
      },
      { status: 400 }
    );
  }

  const { question, stream } = parsed.data;
  const wantsStream =
    stream || req.headers.get("accept")?.includes("application/x-ndjson");

  if (!wantsStream) {
    try {
      const response = await runHrCopilotWorkflow(question);
      return NextResponse.json(response);
    } catch (error) {
      const safeMessage =
        error instanceof Error
          ? error.message
          : "Unexpected server error while processing the question.";
      return NextResponse.json(
        {
          status: "error",
          question,
          errorMessage: safeMessage,
          progressLog: [],
        },
        { status: 500 }
      );
    }
  }

  const encoder = new TextEncoder();
  const readable = new ReadableStream({
    async start(controller) {
      const sendLine = (payload: unknown) => {
        controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
      };

      const onProgress = (event: ProgressStepEvent) => {
        sendLine({ type: "progress", event });
      };

      try {
        const result = await runHrCopilotWorkflow(question, onProgress);
        sendLine({ type: "result", response: result });
      } catch (error) {
        const safeMessage =
          error instanceof Error
            ? error.message
            : "Unexpected server error while processing the question.";
        sendLine({
          type: "result",
          response: {
            status: "error",
            question,
            errorMessage: safeMessage,
            progressLog: [],
          },
        });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(readable, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
    },
  });
}
