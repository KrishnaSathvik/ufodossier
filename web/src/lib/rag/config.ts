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

/**
 * The hosting settings may still name a model from before December 2026.
 * Those move to the current one, so an upgrade ships with the code.
 */
function currentModel(name: string | undefined, fallback: string): string {
  const model = name?.trim() || fallback;
  if (/^gpt-(?:5[.-]|6-|6\.[01]-)/.test(model)) return SELECTED_OPENAI_MODEL;
  if (/^claude-sonnet-4/.test(model)) return DEFAULT_ANTHROPIC_MODEL;
  return model;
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
