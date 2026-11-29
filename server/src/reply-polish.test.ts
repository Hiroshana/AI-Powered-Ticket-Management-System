import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import type { Server } from "node:http";
import { MockLanguageModelV4 } from "ai/test";
import { createApp } from "./app.ts";
import { prisma } from "./lib/prisma.ts";
import { setReplyPolishModel } from "./lib/reply-polish.ts";
import { createCredentialUser } from "./lib/users.ts";

const id = crypto.randomUUID();
const password = "correct-horse-battery";
const agentEmail = `polish-agent-${id}@example.com`;
const sender = `polish-sender-${id}@example.com`;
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

  await createCredentialUser({ email: agentEmail, password, name: "Polish Agent", role: "AGENT" });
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

afterEach(() => setReplyPolishModel(undefined));

afterAll(async () => {
  server.close();
  await prisma.ticket.deleteMany({ where: { fromEmail: sender } });
  await prisma.user.deleteMany({ where: { email: agentEmail } });
});

const polish = (ticket: string | number, body: unknown, withCookie = true) =>
  fetch(`${baseUrl}/api/tickets/${ticket}/replies/polish`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(withCookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });

test("polish requires a session", async () => {
  const model = new MockLanguageModelV4({ doGenerate: generated("x") });
  setReplyPolishModel(model);
  expect((await polish(ticketId, { body: "hi" }, false)).status).toBe(401);
  expect(model.doGenerateCalls).toHaveLength(0);
});

test("polish returns the model's rewrite and sends the ticket and draft as context", async () => {
  const model = new MockLanguageModelV4({ doGenerate: generated("  Hi Sam, we have refunded you.\n") });
  setReplyPolishModel(model);

  const res = await polish(ticketId, { body: "  hi sam we refundd u  " });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ body: "Hi Sam, we have refunded you." });

  const prompt = JSON.stringify(model.doGenerateCalls[0]?.prompt);
  expect(prompt).toContain("hi sam we refundd u");
  expect(prompt).toContain("I was charged twice.");
  expect(prompt).toContain("Refund please");
  // Nothing is stored.
  expect(await prisma.ticketReply.count({ where: { ticketId } })).toBe(0);
});

test.each([
  [{}, "Reply must be text"],
  [{ body: "   " }, "Reply is required"],
  [{ body: "a".repeat(10_001) }, "Reply must be at most 10,000 characters"],
])("polish with an invalid draft %j returns 400", async (payload, error) => {
  setReplyPolishModel(new MockLanguageModelV4({ doGenerate: generated("x") }));
  const res = await polish(ticketId, payload);
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error });
});

test("polish on a missing ticket returns 404, and a bad id 400", async () => {
  setReplyPolishModel(new MockLanguageModelV4({ doGenerate: generated("x") }));
  expect((await polish(2_147_483_647, { body: "hi" })).status).toBe(404);
  expect((await polish("abc", { body: "hi" })).status).toBe(400);
});

test("polish returns 502 when the model fails or returns nothing", async () => {
  const originalError = console.error;
  console.error = () => {};
  try {
    for (const doGenerate of [
      async () => {
        throw new Error("boom");
      },
      generated("   "),
    ]) {
      setReplyPolishModel(new MockLanguageModelV4({ doGenerate }));
      const res = await polish(ticketId, { body: "hi" });
      expect(res.status).toBe(502);
      expect(await res.json()).toEqual({ error: "Could not polish the reply. Please try again." });
    }
  } finally {
    console.error = originalError;
  }
});

test("polish returns 503 when no API key is configured", async () => {
  const key = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    const res = await polish(ticketId, { body: "hi" });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "AI polishing is not configured" });
  } finally {
    if (key !== undefined) process.env.OPENAI_API_KEY = key;
  }
});
