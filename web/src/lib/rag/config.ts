import type { RagAttemptRole } from "./types";

export type RagAttempt = {
  role: RagAttemptRole;
  model: string;
  effort: "low" | "medium" | "high";
};

/**
 * Ask runs on Claude only: the main model, then the backup if the main one fails.
 * The models are set here and not in the hosting settings, so an old setting
 * there cannot change which model answers.
 */
export const RAG_ATTEMPTS: RagAttempt[] = [
  { role: "primary", model: "claude-opus-unavailable-test", effort: "medium" },
  { role: "backup", model: "claude-sonnet-5-6", effort: "medium" },
];

export function evidenceSource(): "vector" | "local" {
  return (process.env.RAG_EVIDENCE_SOURCE ?? "vector").toLowerCase() === "local" ? "local" : "vector";
}
