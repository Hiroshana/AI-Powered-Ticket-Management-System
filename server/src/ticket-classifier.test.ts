import { afterAll, afterEach, beforeAll, expect, spyOn, test } from "bun:test";
import type { Server } from "node:http";
import { MockLanguageModelV4 } from "ai/test";
import { createApp } from "./app.ts";
import { startJobs, stopJobs } from "./jobs.ts";
import { setAiModel } from "./lib/ai.ts";
import { setKnowledgeBase } from "./lib/knowledge-base.ts";
import { prisma } from "./lib/prisma.ts";
import { boss } from "./lib/queue.ts";
import {
  CLASSIFY_TICKET_QUEUE,
  classifyTicket,
  enqueueTicketClassification,
  runClassifyTicketJob,
  type ClassifyTicketJob,
} from "./lib/ticket-classifier.ts";

const id = crypto.randomUUID();
const secret = `test-inbound-secret-${id}`;
const sender = `classify-${id}@example.com`;
const originalSecret = process.env.INBOUND_EMAIL_SECRET;

let server: Server;
let baseUrl: string;

const generated = (text: string) => ({
  content: [{ type: "text" as const, text }],
  finishReason: { unified: "stop" as const, raw: undefined },
  usage: {
    inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 5, text: 5, reasoning: undefined },
  },
  warnings: [],
});
// Output.choice() asks the model for {"result": "<option>"}.
const chose = (category: string) => generated(JSON.stringify({ result: category }));

// The classification job for a ticket, as the pg-boss spy sees it.
const spy = () => boss.getSpy<ClassifyTicketJob>(CLASSIFY_TICKET_QUEUE);
const jobFinished = (ticketId: number) => spy().waitForJob((data) => data.ticketId === ticketId, "completed");

beforeAll(async () => {
  process.env.INBOUND_EMAIL_SECRET = secret;
  // No knowledge base, so auto-resolution stays off and only classification
  // calls the mock model (see ticket-auto-resolve.test.ts).
  setKnowledgeBase(null);
  // A real pg-boss worker against the test database.
  await startJobs();
  server = createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  const addr = server.address();
  baseUrl = `http://localhost:${typeof addr === "object" && addr ? addr.port : 0}`;
});

afterEach(() => {
  setAiModel(undefined);
  boss.clearSpies();
});

afterAll(async () => {
  setKnowledgeBase(undefined);
  server.close();
  await stopJobs();
  process.env.INBOUND_EMAIL_SECRET = originalSecret;
  await prisma.ticket.deleteMany({ where: { fromEmail: sender } });
});

const postEmail = (email: { subject?: string; text?: string; messageId?: string } = {}) =>
  fetch(`${baseUrl}/api/inbound/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Inbound-Email-Secret": secret },
    body: JSON.stringify({
      from: sender,
      fromName: "Sam Student",
      subject: "I was charged twice",
      text: "Please refund the second payment.",
      ...email,
    }),
  });

const ticketIdOf = async (res: Response) => ((await res.json()) as { ticket: { id: number } }).ticket.id;
const categoryOf = async (ticketId: number) =>
  (await prisma.ticket.findUniqueOrThrow({ where: { id: ticketId }, select: { category: true } })).category;
const createTicket = async () =>
  (
    await prisma.ticket.create({
      data: { subject: "Video won't play", body: "Module 3 is stuck at 0:00.", fromEmail: sender, fromName: "Sam" },
      select: { id: true },
    })
  ).id;

// Runs `fn` with console.error silenced, for tests where a failure is expected.
async function quietly<T>(fn: () => Promise<T>) {
  const originalError = console.error;
  const logged: unknown[][] = [];
  console.error = (...args: unknown[]) => void logged.push(args);
  try {
    return { result: await fn(), logged };
  } finally {
    console.error = originalError;
  }
}

test("the webhook responds at once and a pg-boss job classifies the ticket", async () => {
  // The model doesn't answer until the test lets it.
  let answer!: () => void;
  const answered = new Promise<void>((r) => (answer = r));
  const model = new MockLanguageModelV4({
    doGenerate: async () => {
      await answered;
      return chose("REFUND_REQUEST");
    },
  });
  setAiModel(model);

  const res = await postEmail();
  // The webhook got its response while the job is still waiting on the model.
  expect(res.status).toBe(201);
  const ticketId = await ticketIdOf(res);
  await spy().waitForJob((data) => data.ticketId === ticketId, "active");
  expect(await categoryOf(ticketId)).toBeNull();

  answer();
  await jobFinished(ticketId);
  expect(await categoryOf(ticketId)).toBe("REFUND_REQUEST");

  const prompt = JSON.stringify(model.doGenerateCalls[0]?.prompt);
  expect(prompt).toContain("I was charged twice");
  expect(prompt).toContain("Please refund the second payment.");
});

test("a repeated email (same Message-ID) isn't queued again", async () => {
  const model = new MockLanguageModelV4({ doGenerate: async () => chose("TECHNICAL_QUESTION") });
  setAiModel(model);
  const messageId = `<classify-${id}@example.com>`;

  const first = await postEmail({ messageId });
  expect(first.status).toBe(201);
  const ticketId = await ticketIdOf(first);
  await jobFinished(ticketId);
  expect((await postEmail({ messageId })).status).toBe(200);

  // Queue a marker job and wait for it: the queue has no other job left behind.
  const marker = await createTicket();
  await enqueueTicketClassification(marker);
  await jobFinished(marker);
  expect(model.doGenerateCalls).toHaveLength(2);
  expect(await categoryOf(ticketId)).toBe("TECHNICAL_QUESTION");
});

test("nothing is queued when AI isn't configured", async () => {
  // .env.test sets OPENAI_API_KEY="" and no mock model is set.
  const send = spyOn(boss, "send");
  try {
    const res = await postEmail();
    expect(res.status).toBe(201);
    expect(await categoryOf(await ticketIdOf(res))).toBeNull();
    expect(send).not.toHaveBeenCalled();
  } finally {
    send.mockRestore();
  }
});

test("the job doesn't overwrite a category an agent already picked", async () => {
  const model = new MockLanguageModelV4({ doGenerate: async () => chose("REFUND_REQUEST") });
  setAiModel(model);
  const ticketId = await createTicket();
  await prisma.ticket.update({ where: { id: ticketId }, data: { category: "GENERAL_QUESTION" } });

  await runClassifyTicketJob({ ticketId });
  expect(await categoryOf(ticketId)).toBe("GENERAL_QUESTION");
  expect(model.doGenerateCalls).toHaveLength(0);
});

test("the job doesn't overwrite a category picked while the model was working", async () => {
  setAiModel(
    new MockLanguageModelV4({
      doGenerate: async () => {
        await prisma.ticket.update({ where: { id: ticketId }, data: { category: "GENERAL_QUESTION" } });
        return chose("REFUND_REQUEST");
      },
    }),
  );
  const ticketId = await createTicket();

  await runClassifyTicketJob({ ticketId });
  expect(await categoryOf(ticketId)).toBe("GENERAL_QUESTION");
});

test("the job throws (so pg-boss retries it) when the model fails or answers with no category", async () => {
  for (const doGenerate of [
    async () => {
      throw new Error("boom");
    },
    async () => chose("SPAM"),
    async () => generated("not json"),
  ]) {
    setAiModel(new MockLanguageModelV4({ doGenerate }));
    const ticketId = await createTicket();
    const { result, logged } = await quietly(() =>
      runClassifyTicketJob({ ticketId }).then(
        () => "resolved",
        () => "rejected",
      ),
    );
    expect(result).toBe("rejected");
    expect(String(logged[0]?.[0])).toBe(`Classifying ticket #${ticketId} failed:`);
    expect(await categoryOf(ticketId)).toBeNull();
  }
});

test("the job does nothing for a missing ticket", async () => {
  const model = new MockLanguageModelV4({ doGenerate: async () => chose("REFUND_REQUEST") });
  setAiModel(model);
  await runClassifyTicketJob({ ticketId: 2_147_483_647 });
  expect(model.doGenerateCalls).toHaveLength(0);
});

test("classifyTicket returns the model's category", async () => {
  for (const category of ["GENERAL_QUESTION", "TECHNICAL_QUESTION", "REFUND_REQUEST"] as const) {
    setAiModel(new MockLanguageModelV4({ doGenerate: async () => chose(category) }));
    expect(await classifyTicket({ subject: "Hi", body: "Hello" })).toBe(category);
  }
});
