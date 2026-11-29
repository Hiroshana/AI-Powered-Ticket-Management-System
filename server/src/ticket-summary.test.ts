import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import type { Server } from "node:http";
import { MockLanguageModelV4 } from "ai/test";
import { createApp } from "./app.ts";
import { prisma } from "./lib/prisma.ts";
import { setAiModel } from "./lib/ai.ts";
import { createCredentialUser } from "./lib/users.ts";

const id = crypto.randomUUID();
const password = "correct-horse-battery";
const agentEmail = `summary-agent-${id}@example.com`;
const sender = `summary-sender-${id}@example.com`;
const origin = process.env.CLIENT_ORIGIN ?? "http://localhost:5173";

let server: Server;
let baseUrl: string;
let cookie: string;
let ticketId: number;

const generated = (text: string) => ({
  content: [{ type: "text" as const, text }],
  finishReason: { unified: "stop" as const, raw: undefined },
  usage: {
    inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 20, text: 20, reasoning: undefined },
  },
  warnings: [],
});

beforeAll(async () => {
  server = createApp().listen(0);
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  baseUrl = `http://localhost:${address.port}`;

  await createCredentialUser({ email: agentEmail, password, name: "Summary Agent", role: "AGENT" });
  const res = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({ email: agentEmail, password }),
  });
  expect(res.status).toBe(200);
  cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

  const ticket = await prisma.ticket.create({
    data: { subject: "Refund please", body: "I was charged twice.", fromEmail: sender, fromName: "Sam" },
  });
  ticketId = ticket.id;
});

afterEach(() => setAiModel(undefined));

afterAll(async () => {
  server.close();
  await prisma.ticketReply.deleteMany({ where: { ticket: { fromEmail: sender } } });
  await prisma.ticket.deleteMany({ where: { fromEmail: sender } });
  await prisma.user.deleteMany({ where: { email: agentEmail } });
});

const summarize = (ticket: string | number, withCookie = true) =>
  fetch(`${baseUrl}/api/tickets/${ticket}/summary`, {
    method: "POST",
    headers: withCookie ? { Cookie: cookie } : {},
  });

test("summary requires a session", async () => {
  const model = new MockLanguageModelV4({ doGenerate: generated("x") });
  setAiModel(model);
  expect((await summarize(ticketId, false)).status).toBe(401);
  expect(model.doGenerateCalls).toHaveLength(0);
});

test("summary returns the model's text and sends the ticket and its replies, oldest first", async () => {
  const agent = await prisma.user.findUniqueOrThrow({ where: { email: agentEmail } });
  await prisma.ticketReply.create({
    data: { ticketId, body: "Sorry, checking your payments.", authorId: agent.id, createdAt: new Date("2026-11-20T10:00:00Z") },
  });
  await prisma.ticketReply.create({
    data: { ticketId, body: "Refund issued for the second charge.", authorId: null, createdAt: new Date("2026-11-21T10:00:00Z") },
  });
  const model = new MockLanguageModelV4({ doGenerate: generated("  Sam was charged twice.\n- Refund issued.\n") });
  setAiModel(model);

  try {
    const res = await summarize(ticketId);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ summary: "Sam was charged twice.\n- Refund issued." });

    const prompt = JSON.stringify(model.doGenerateCalls[0]?.prompt);
    expect(prompt).toContain("Refund please");
    expect(prompt).toContain("I was charged twice.");
    expect(prompt).toContain("Summary Agent");
    expect(prompt).toContain("Deleted user");
    expect(prompt.indexOf("checking your payments")).toBeLessThan(prompt.indexOf("Refund issued for the second charge"));
  } finally {
    await prisma.ticketReply.deleteMany({ where: { ticketId } });
  }
});

test("summary is generated again on every call", async () => {
  let call = 0;
  const model = new MockLanguageModelV4({ doGenerate: async () => generated(`Summary ${++call}`) });
  setAiModel(model);

  expect(await (await summarize(ticketId)).json()).toEqual({ summary: "Summary 1" });
  expect(await (await summarize(ticketId)).json()).toEqual({ summary: "Summary 2" });
  expect(model.doGenerateCalls).toHaveLength(2);
});

test("summary works for a ticket without replies", async () => {
  const model = new MockLanguageModelV4({ doGenerate: generated("Sam was charged twice.") });
  setAiModel(model);

  const res = await summarize(ticketId);
  expect(res.status).toBe(200);
  expect(JSON.stringify(model.doGenerateCalls[0]?.prompt)).toContain("(no replies yet)");
});

test("summary on a missing ticket returns 404, and a bad id 400", async () => {
  setAiModel(new MockLanguageModelV4({ doGenerate: generated("x") }));
  expect((await summarize(2_147_483_647)).status).toBe(404);
  expect((await summarize("abc")).status).toBe(400);
});

test("summary returns 502 when the model fails or returns nothing", async () => {
  const originalError = console.error;
  console.error = () => {};
  try {
    for (const doGenerate of [
      async () => {
        throw new Error("boom");
      },
      generated("   "),
    ]) {
      setAiModel(new MockLanguageModelV4({ doGenerate }));
      const res = await summarize(ticketId);
      expect(res.status).toBe(502);
      expect(await res.json()).toEqual({ error: "Could not summarize the ticket. Please try again." });
    }
  } finally {
    console.error = originalError;
  }
});

test("summary returns 503 when no API key is configured", async () => {
  const key = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    const res = await summarize(ticketId);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "AI summaries are not configured" });
  } finally {
    if (key !== undefined) process.env.OPENAI_API_KEY = key;
  }
});
