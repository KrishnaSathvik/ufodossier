import type { RagAttemptRole, RagProvider } from "./types";

export type RagConfig = {
  provider: RagProvider;
  model: string;
  reasoningEffort?: string;
  evidenceSource: "vector" | "local";
};

export type RagAttempt = {
  role: RagAttemptRole;
  provider: RagProvider;
  model: string;
  reasoningEffort?: string;
};

const DEFAULT_ANTHROPIC_MODEL = "claude-opus-5-6";
const PROVIDER_FAILOVER_MODEL = "claude-sonnet-5-5";
const SELECTED_OPENAI_MODEL = "gpt-6.2-sol";

/** Older names that may still be set in the hosting settings, and what replaced them. */
const REPLACED_MODELS: Record<string, string> = {
  "gpt-6-sol": SELECTED_OPENAI_MODEL,
  "claude-sonnet-4-5-20250929": DEFAULT_ANTHROPIC_MODEL,
};

function currentModel(name: string | undefined, fallback: string): string {
  const model = name?.trim() || fallback;
  return REPLACED_MODELS[model] ?? model;
}

/**
 * Runtime selection is entirely environment-driven.
 * The unset default is Anthropic. With RAG_PROVIDER=openai the chain is
 * gpt-6.2-sol at medium, then the same model at low, then Claude Sonnet 5.5
 * if OpenAI itself fails. Low is a cost and latency retry, not a second vendor.
 */
export function getRagConfig(): RagConfig {
  const primary = getRagAttempts()[0];
  return {
    provider: primary.provider,
    model: primary.model,
    reasoningEffort: primary.reasoningEffort,
    evidenceSource: evidenceSource(),
  };
}

export function getRagAttempts(): RagAttempt[] {
  const providerRaw = (process.env.RAG_PROVIDER ?? "anthropic").toLowerCase();
  if (providerRaw !== "openai") {
    return [
      {
        role: "primary",
        provider: "anthropic",
        model: currentModel(process.env.ANTHROPIC_RAG_MODEL ?? process.env.RAG_MODEL, DEFAULT_ANTHROPIC_MODEL),
      },
    ];
  }

  const primary: RagAttempt = {
    role: "primary",
    provider: "openai",
    model: currentModel(process.env.RAG_MODEL, SELECTED_OPENAI_MODEL),
    reasoningEffort: process.env.RAG_REASONING_EFFORT ?? "medium",
  };
  const attempts: RagAttempt[] = [primary];

  const degradedModel = currentModel(process.env.RAG_FALLBACK_MODEL, primary.model);
  const degradedEffort = process.env.RAG_FALLBACK_REASONING_EFFORT ?? "low";
  if (degradedModel !== primary.model || degradedEffort !== primary.reasoningEffort) {
    attempts.push({
      role: "degraded",
      provider: "openai",
      model: degradedModel,
      reasoningEffort: degradedEffort,
    });
  }

  const secondary = (process.env.RAG_SECONDARY_PROVIDER ?? "anthropic").toLowerCase();
  if (secondary === "anthropic") {
    attempts.push({
      role: "provider_failover",
      provider: "anthropic",
      model: currentModel(process.env.ANTHROPIC_RAG_MODEL, PROVIDER_FAILOVER_MODEL),
    });
  }

  return attempts;
}

function evidenceSource(): "vector" | "local" {
  return (process.env.RAG_EVIDENCE_SOURCE ?? "vector").toLowerCase() === "local" ? "local" : "vector";
}
