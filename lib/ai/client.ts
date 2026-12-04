import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import type { z } from "zod";
import { getServerConfig } from "@/lib/db/config";

export class AiConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiConfigError";
  }
}

function getDeepSeekModel(temperature = 0): ChatOpenAI {
  const cfg = getServerConfig();
  if (!cfg.ai.isConfigured) {
    throw new AiConfigError(
      "DeepSeek API key is not configured. Set DEEPSEEK_API_KEY in .env.local."
    );
  }

  return new ChatOpenAI({
    model: cfg.ai.model,
    temperature,
    apiKey: cfg.ai.apiKey,
    configuration: {
      baseURL: cfg.ai.baseURL,
    },
    maxRetries: 1,
    timeout: 30000,
  });
}

function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fencedMatch?.[1]) {
    return fencedMatch[1].trim();
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

/**
 * Invokes DeepSeek with JSON mode and strict Zod schema validation,
 * retrying once with validation feedback if the JSON shape does not conform.
 */
export async function invokeStructuredDeepSeek<T>(
  zodSchema: z.ZodType<T>,
  systemPrompt: string,
  userPrompt: string,
  temperature = 0
): Promise<T> {
  const llm = getDeepSeekModel(temperature);

  const response = await llm.invoke(
    [
      new SystemMessage(
        `${systemPrompt}\n\nCRITICAL: Respond with a valid JSON object only. Do not wrap in prose.`
      ),
      new HumanMessage(userPrompt),
    ],
    {
      response_format: { type: "json_object" },
    }
  );

  const rawText =
    typeof response.content === "string"
      ? response.content
      : JSON.stringify(response.content);

  const parseAttempt = (text: string) => {
    const jsonText = extractJsonText(text);
    const parsedJson = JSON.parse(jsonText);
    return zodSchema.safeParse(parsedJson);
  };

  try {
    const firstResult = parseAttempt(rawText);
    if (firstResult.success) {
      return firstResult.data;
    }

    // One repair attempt for structured JSON formatting
    const retryResponse = await llm.invoke(
      [
        new SystemMessage(
          `${systemPrompt}\n\nCRITICAL: Respond with a valid JSON object matching the required schema.`
        ),
        new HumanMessage(
          `${userPrompt}\n\nYour previous JSON failed schema validation with errors:\n${JSON.stringify(
            firstResult.error.issues
          )}\nReturn corrected JSON only.`
        ),
      ],
      {
        response_format: { type: "json_object" },
      }
    );

    const retryText =
      typeof retryResponse.content === "string"
        ? retryResponse.content
        : JSON.stringify(retryResponse.content);
    const secondResult = parseAttempt(retryText);
    if (secondResult.success) {
      return secondResult.data;
    }

    throw new Error("AI response did not match the expected structured format.");
  } catch (error) {
    if (error instanceof AiConfigError) throw error;
    const message = error instanceof Error ? error.message : "Unknown AI error";
    if (message.toLowerCase().includes("401") || message.toLowerCase().includes("auth")) {
      throw new AiConfigError(
        "DeepSeek API authentication failed. Verify DEEPSEEK_API_KEY in .env.local."
      );
    }
    throw new Error(`AI processing error: ${message}`);
  }
}
