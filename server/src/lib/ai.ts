import { openai } from "@ai-sdk/openai";
import type { LanguageModel } from "ai";

// The language model behind the AI features (reply polish, ticket summary).
// Tests swap it for a mock with setAiModel(); the default reads OPENAI_API_KEY
// from the env.
const DEFAULT_MODEL_ID = "gpt-6-luna";
let override: LanguageModel | undefined;

export function setAiModel(next: LanguageModel | undefined) {
  override = next;
}

export function isAiConfigured() {
  return override !== undefined || Boolean(process.env.OPENAI_API_KEY);
}

export function aiModel(): LanguageModel {
  return override ?? openai(DEFAULT_MODEL_ID);
}
