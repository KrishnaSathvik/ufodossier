import Anthropic from "@anthropic-ai/sdk";
import type { RagAttempt } from "./config";
import type { RagGenerationResult } from "./types";

const client = new Anthropic({ maxRetries: 1 });

/** Past this, the next attempt starts. A normal answer takes about 10 to 20 seconds. */
const ATTEMPT_TIMEOUT_MS = 45_000;

export async function generateAnthropic(
  attempt: RagAttempt,
  system: string,
  user: string,
): Promise<RagGenerationResult> {
  const started = Date.now();
  const message = await client.messages
    .stream(
      {
        model: attempt.model,
        // Thinking counts toward this cap.
        max_tokens: 8000,
        output_config: { effort: attempt.effort },
        system,
        messages: [{ role: "user", content: user }],
      },
      { signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS) },
    )
    .finalMessage();

  const text = message.content
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("")
    .trim();
  // A refused, cut-off or empty reply is not an answer, so the next attempt runs.
  if (message.stop_reason !== "end_turn" || !text) {
    throw new Error(`${attempt.model} stopped without an answer (${message.stop_reason})`);
  }

  return {
    model: message.model,
    effort: attempt.effort,
    attemptRole: attempt.role,
    text,
    usage: { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens },
    latencyMs: Date.now() - started,
  };
}
