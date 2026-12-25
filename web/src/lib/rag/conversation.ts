/** The last few questions and answers, sent back by the Ask page. */
export type ConversationTurn = {
  question: string;
  answer: string;
  caseIds: string[];
};

export const MAX_TURNS = 3;
const MAX_QUESTION = 500;
const MAX_ANSWER = 1500;
const MAX_CASES = 6;
const CASE_ID = /^[A-Z0-9][A-Z0-9-]{3,40}$/i;

/** Browser input. Anything malformed is dropped, never an error. */
export function parseHistory(value: unknown): ConversationTurn[] {
  if (!Array.isArray(value)) return [];
  const turns: ConversationTurn[] = [];
  for (const item of value.slice(-MAX_TURNS)) {
    if (!item || typeof item.question !== "string" || typeof item.answer !== "string") continue;
    const caseIds = Array.isArray(item.caseIds) ? item.caseIds : [];
    turns.push({
      question: item.question.slice(0, MAX_QUESTION),
      answer: item.answer.slice(0, MAX_ANSWER),
      caseIds: caseIds
        .filter((id: unknown): id is string => typeof id === "string" && CASE_ID.test(id))
        .slice(0, MAX_CASES),
    });
  }
  return turns;
}

const REFERS_BACK =
  /\b(it|its|he|him|his|she|her|they|them|their|theirs|this|that|these|those|there|then|the same|the (?:case|sighting|report|object|film|footage|video|witness(?:es)?|pilots?|crew|first|second|last|other)(?: one)?|which one|any others?|more like|else)\b/i;
const CONTINUES = /^(?:and|but|so|also|or|what about|how about|why|really|are you sure|tell me more|more|go on|explain)\b/i;

/** True when a question only makes sense together with the one before it. */
export function isFollowUp(question: string, history: ConversationTurn[]): boolean {
  if (history.length === 0) return false;
  const text = question.trim();
  return REFERS_BACK.test(text) || CONTINUES.test(text) || text.split(/\s+/).length <= 3;
}

/**
 * What a follow-up is about: the questions back to the one that opened the
 * subject, and the cases and files their answers used, newest first.
 */
export function subjectOf(history: ConversationTurn[]): { questions: string[]; caseIds: string[] } {
  let start = history.length - 1;
  while (start > 0 && isFollowUp(history[start].question, history.slice(0, start))) start -= 1;
  const turns = history.slice(Math.max(start, 0));
  const caseIds = [...turns].reverse().flatMap((turn) => turn.caseIds);
  return { questions: turns.map((turn) => turn.question), caseIds: [...new Set(caseIds)].slice(0, 8) };
}
