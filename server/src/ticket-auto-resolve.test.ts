import { afterAll, afterEach, beforeAll, beforeEach, expect, spyOn, test } from "bun:test";
import type { Server } from "node:http";
import { MockLanguageModelV4 } from "ai/test";
import { createApp } from "./app.ts";
import { startJobs, stopJobs } from "./jobs.ts";
import { setAiModel } from "./lib/ai.ts";
import { setKnowledgeBase } from "./lib/knowledge-base.ts";
import { prisma } from "./lib/prisma.ts";
import { boss } from "./lib/queue.ts";
import {
  AUTO_RESOLVE_FAILED_QUEUE,
  AUTO_RESOLVE_QUEUE,
  decideResolution,
  runAutoResolveJob,
  type AutoResolveJob,
} from "./lib/ticket-auto-resolve.ts";

const id = crypto.randomUUID();
const secret = `test-inbound-secret-${id}`;
const sender = `auto-resolve-${id}@example.com`;
const originalSecret = process.env.INBOUND_EMAIL_SECRET;
const knowledgeBase = "## Passwords\nClick **Forgot Password** on the login page to reset it.";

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

type Decision = { action: "resolve" | "escalate"; confidence: number; reason: string; reply: string };
const resolveWith = (reply: string, confidence = 0.95): Decision => ({ action: "resolve", confidence, reason: "In the KB.", reply });
const escalate: Decision = { action: "escalate", confidence: 0.9, reason: "Needs an agent.", reply: "" };

// Model calls that aren't the auto-resolve prompt (the classification job also
// runs for every new ticket) get a category, so they don't get in the way.
function modelAnswering(decision: Decision | (() => Promise<Decision>)) {
  return new MockLanguageModelV4({
    doGenerate: async (options: { prompt: unknown }) => {
      if (!JSON.stringify(options.prompt).includes("<knowledge_base>")) {
        return generated(JSON.stringify({ result: "GENERAL_QUESTION" }));
      }
      const answer = typeof decision === "function" ? await decision() : decision;
      return generated(JSON.stringify(answer));
    },
  });
}
const autoResolveCalls = (model: MockLanguageModelV4) =>
  model.doGenerateCalls.filter((call) => JSON.stringify(call.prompt).includes("<knowledge_base>"));

const spy = () => boss.getSpy<AutoResolveJob>(AUTO_RESOLVE_QUEUE);
const jobDone = (ticketId: number) => spy().waitForJob((data) => data.ticketId === ticketId, "completed");

beforeAll(async () => {
  process.env.INBOUND_EMAIL_SECRET = secret;
  await startJobs();
  server = createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  const addr = server.address();
  baseUrl = `http://localhost:${typeof addr === "object" && addr ? addr.port : 0}`;
});

beforeEach(() => setKnowledgeBase(knowledgeBase));

afterEach(() => {
  setAiModel(undefined);
  setKnowledgeBase(undefined);
  boss.clearSpies();
});

afterAll(async () => {
  server.close();
  await stopJobs();
  process.env.INBOUND_EMAIL_SECRET = originalSecret;
  await prisma.ticket.deleteMany({ where: { fromEmail: sender } });
});

const postEmail = (email: { subject?: string; text?: string } = {}) =>
  fetch(`${baseUrl}/api/inbound/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Inbound-Email-Secret": secret },
    body: JSON.stringify({
      from: sender,
      fromName: "Sam Student",
      subject: "Forgot my password",
      text: "How do I reset my password?",
      ...email,
    }),
  });

const ticketIdOf = async (res: Response) => ((await res.json()) as { ticket: { id: number } }).ticket.id;
const ticketState = (ticketId: number) =>
  prisma.ticket.findUniqueOrThrow({
    where: { id: ticketId },
    select: { status: true, resolvedByAi: true, replies: { select: { body: true, fromAi: true, authorId: true } } },
  });
const createTicket = async (status: "NEW" | "PROCESSING" = "NEW") =>
  (
    await prisma.ticket.create({
      data: { subject: "Forgot my password", body: "How do I reset it?", fromEmail: sender, fromName: "Sam", status },
      select: { id: true },
    })
  ).id;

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

test("a new ticket starts NEW, is PROCESSING while the AI works, then RESOLVED with the AI's reply", async () => {
  let answer!: () => void;
  const answered = new Promise<void>((r) => (answer = r));
  const model = modelAnswering(async () => {
    await answered;
    return resolveWith("Hi Sam,\n\nClick Forgot Password on the login page.\n\nBest regards,\nThe Support Team");
  });
  setAiModel(model);

  const res = await postEmail();
  expect(res.status).toBe(201);
  const body = (await res.clone().json()) as { ticket: { status: string } };
  expect(body.ticket.status).toBe("NEW");
  const ticketId = await ticketIdOf(res);

  await spy().waitForJob((data) => data.ticketId === ticketId, "active");
  // The claim happens just before the model call; wait for it.
  while (autoResolveCalls(model).length === 0) await Bun.sleep(10);
  expect((await ticketState(ticketId)).status).toBe("PROCESSING");

  answer();
  await jobDone(ticketId);
  expect(await ticketState(ticketId)).toEqual({
    status: "RESOLVED",
    resolvedByAi: true,
    replies: [
      {
        body: "Hi Sam,\n\nClick Forgot Password on the login page.\n\nBest regards,\nThe Support Team",
        fromAi: true,
        authorId: null,
      },
    ],
  });

  const { createdAt, resolvedAt } = await prisma.ticket.findUniqueOrThrow({
    where: { id: ticketId },
    select: { createdAt: true, resolvedAt: true },
  });
  expect(resolvedAt).toBeInstanceOf(Date);
  expect(resolvedAt!.getTime()).toBeGreaterThanOrEqual(createdAt.getTime());

  const prompt = JSON.stringify(autoResolveCalls(model)[0]?.prompt);
  expect(prompt).toContain("Click **Forgot Password** on the login page");
  expect(prompt).toContain("How do I reset my password?");
  expect(prompt).toContain("Sam Student");
});

test("an escalated ticket becomes OPEN without a reply", async () => {
  setAiModel(modelAnswering(escalate));
  const ticketId = await ticketIdOf(await postEmail({ text: "I will sue you." }));
  await jobDone(ticketId);
  expect(await ticketState(ticketId)).toEqual({ status: "OPEN", resolvedByAi: false, replies: [] });
});

test.each([
  ["low confidence", resolveWith("Hi Sam, reset it.", 0.5)],
  ["an empty reply", resolveWith("   ")],
])("a resolve answer with %s is escalated", async (_name, decision) => {
  setAiModel(modelAnswering(decision));
  const ticketId = await createTicket();
  await runAutoResolveJob({ ticketId });
  expect(await ticketState(ticketId)).toEqual({ status: "OPEN", resolvedByAi: false, replies: [] });
});

test("an agent taking the ticket while the AI works wins", async () => {
  setAiModel(
    modelAnswering(async () => {
      await prisma.ticket.update({ where: { id: ticketId }, data: { status: "OPEN" } });
      return resolveWith("Hi Sam, reset it.");
    }),
  );
  const ticketId = await createTicket();

  await runAutoResolveJob({ ticketId });
  expect(await ticketState(ticketId)).toEqual({ status: "OPEN", resolvedByAi: false, replies: [] });
});

test("a ticket an agent already took (not NEW) is skipped", async () => {
  const model = modelAnswering(resolveWith("Hi Sam, reset it."));
  setAiModel(model);
  const ticketId = await createTicket();
  await prisma.ticket.update({ where: { id: ticketId }, data: { status: "CLOSED" } });

  await runAutoResolveJob({ ticketId });
  expect((await ticketState(ticketId)).status).toBe("CLOSED");
  expect(autoResolveCalls(model)).toHaveLength(0);
});

test("a retried job continues a PROCESSING ticket", async () => {
  setAiModel(modelAnswering(resolveWith("Hi Sam, reset it.")));
  const ticketId = await createTicket("PROCESSING");
  await runAutoResolveJob({ ticketId });
  expect((await ticketState(ticketId)).status).toBe("RESOLVED");
});

test("the job throws (so pg-boss retries) when the model fails or answers off-schema, leaving the ticket PROCESSING", async () => {
  for (const doGenerate of [
    async () => {
      throw new Error("boom");
    },
    async () => generated(JSON.stringify({ action: "maybe" })),
    async () => generated("not json"),
  ]) {
    setAiModel(new MockLanguageModelV4({ doGenerate }));
    const ticketId = await createTicket();
    const { result, logged } = await quietly(() =>
      runAutoResolveJob({ ticketId }).then(
        () => "resolved",
        () => "rejected",
      ),
    );
    expect(result).toBe("rejected");
    expect(String(logged[0]?.[0])).toBe(`Auto-resolving ticket #${ticketId} failed:`);
    expect((await ticketState(ticketId)).status).toBe("PROCESSING");
  }
});

test("a job that failed for good hands the ticket to agents via the dead-letter queue", async () => {
  const ticketId = await createTicket("PROCESSING");
  const deadLetters = boss.getSpy<AutoResolveJob>(AUTO_RESOLVE_FAILED_QUEUE);
  await boss.send(AUTO_RESOLVE_FAILED_QUEUE, { ticketId });
  await deadLetters.waitForJob((data) => data.ticketId === ticketId, "completed");
  expect((await ticketState(ticketId)).status).toBe("OPEN");
});

test("without a knowledge base new tickets start OPEN and nothing is queued", async () => {
  setAiModel(modelAnswering(resolveWith("x")));
  setKnowledgeBase(null);
  const send = spyOn(boss, "send");
  try {
    const res = await postEmail();
    expect(res.status).toBe(201);
    const ticketId = await ticketIdOf(res);
    expect((await ticketState(ticketId)).status).toBe("OPEN");
    expect(send.mock.calls.filter(([queue]) => queue === AUTO_RESOLVE_QUEUE)).toHaveLength(0);
  } finally {
    send.mockRestore();
  }
});

test("without an API key new tickets start OPEN and nothing is queued", async () => {
  // .env.test sets OPENAI_API_KEY="" and no mock model is set.
  const send = spyOn(boss, "send");
  try {
    const res = await postEmail();
    expect((await ticketState(await ticketIdOf(res))).status).toBe("OPEN");
    expect(send).not.toHaveBeenCalled();
  } finally {
    send.mockRestore();
  }
});

test("decideResolution trims the reply and reports escalations", async () => {
  setAiModel(modelAnswering(resolveWith("  Hi Sam, reset it.  \n")));
  expect(await decideResolution({ subject: "s", body: "b", fromName: "Sam" }, knowledgeBase)).toEqual({
    action: "resolve",
    reply: "Hi Sam, reset it.",
    reason: "In the KB.",
  });
  setAiModel(modelAnswering(escalate));
  expect(await decideResolution({ subject: "s", body: "b", fromName: "Sam" }, knowledgeBase)).toEqual({
    action: "escalate",
    reason: "Needs an agent.",
  });
});
