import { resolve } from "node:path";

// The support knowledge base AI auto-resolution answers from: a Markdown file,
// `server/knowledge-base.md` by default, or KNOWLEDGE_BASE_PATH (relative to
// the server folder). Read once and cached; restart the server after editing it.
const SERVER_DIR = resolve(import.meta.dir, "../..");
const knowledgeBasePath = () => resolve(SERVER_DIR, process.env.KNOWLEDGE_BASE_PATH?.trim() || "knowledge-base.md");

let cached: { path: string; text: string | null } | undefined;

// The knowledge base text, or null when the file is missing or empty (AI
// auto-resolution is then off).
export async function loadKnowledgeBase(): Promise<string | null> {
  const path = knowledgeBasePath();
  if (cached?.path === path) return cached.text;

  const file = Bun.file(path);
  const text = (await file.exists()) ? (await file.text()).trim() || null : null;
  if (!text) console.warn(`Knowledge base not found or empty at ${path}: AI auto-resolution is off.`);
  cached = { path, text };
  return text;
}

// Tests: replace the knowledge base (a string, or null for "no file"), or pass
// undefined to read the file again.
export function setKnowledgeBase(text: string | null | undefined) {
  cached = text === undefined ? undefined : { path: knowledgeBasePath(), text };
}
