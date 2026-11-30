import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Server } from "node:http";
import { createApp } from "./app.ts";
import { prisma } from "./lib/prisma.ts";
import { createCredentialUser, softDeleteUser } from "./lib/users.ts";

const id = crypto.randomUUID();
const password = "correct-horse-battery";
const admin = { email: `tickets-admin-${id}@example.com`, name: "Tickets Admin", role: "ADMIN" as const };
const agent = { email: `tickets-agent-${id}@example.com`, name: "Tickets Agent", role: "AGENT" as const };
const sender = `tickets-sender-${id}@example.com`;
const origin = process.env.CLIENT_ORIGIN ?? "http://localhost:5173";

// Far-future timestamps, so this file's tickets always sort to the top of the
// shared test database, newest first.
const at = (minute: number) => new Date(Date.UTC(2999, 0, 1, 0, minute));

type Seed = {
  subject: string;
  status: "OPEN" | "RESOLVED" | "CLOSED";
  category: "GENERAL_QUESTION" | "TECHNICAL_QUESTION" | "REFUND_REQUEST" | null;
  createdAt: Date;
  fromName: string;
  assignee?: "admin" | "agent";
};

// In expected newest-first order. "tie-b" and "tie-a" share a timestamp; tie-b
// is created later, so it gets the higher id and comes first.
const seeds: Seed[] = [
  { subject: "newest", status: "OPEN", category: "REFUND_REQUEST", createdAt: at(50), fromName: "Eve", assignee: "agent" },
  { subject: "tie-b", status: "RESOLVED", category: null, createdAt: at(40), fromName: "Dan" },
  { subject: "tie-a", status: "OPEN", category: "TECHNICAL_QUESTION", createdAt: at(40), fromName: "Cat" },
  { subject: "middle", status: "CLOSED", category: "REFUND_REQUEST", createdAt: at(30), fromName: "Bob", assignee: "admin" },
  { subject: "oldest", status: "OPEN", category: "GENERAL_QUESTION", createdAt: at(20), fromName: "Amy" },
];
const creationOrder = ["oldest", "middle", "tie-a", "tie-b", "newest"];

let server: Server;
let baseUrl: string;
let agentCookie: string;
let adminCookie: string;
let agentId: string;
let adminId: string;

type ListResponse = {
  tickets: {
    id: number;
    subject: string;
    status: string;
    category: string | null;
    assignee: { id: string; name: string } | null;
  }[];
  total: number;
  page: number;
  pageSize: number;
  sort: string;
  order: string;
};

beforeAll(async () => {
  adminId = (await createCredentialUser({ ...admin, password })).id;
  agentId = (await createCredentialUser({ ...agent, password })).id;

  for (const subject of creationOrder) {
    const seed = seeds.find((s) => s.subject === subject)!;
    await prisma.ticket.create({
      data: {
        subject: `${seed.subject} ${id}`,
        body: "Body",
        fromEmail: sender,
        fromName: seed.fromName,
        status: seed.status,
        category: seed.category,
        createdAt: seed.createdAt,
        assigneeId: seed.assignee === "agent" ? agentId : seed.assignee === "admin" ? adminId : null,
      },
    });
  }

  server = createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  const addr = server.address();
  baseUrl = `http://localhost:${typeof addr === "object" && addr ? addr.port : 0}`;
  agentCookie = await signIn(agent.email);
  adminCookie = await signIn(admin.email);
});

afterAll(async () => {
  server.close();
  await prisma.ticket.deleteMany({ where: { fromEmail: sender } });
  await prisma.user.deleteMany({ where: { email: { in: [admin.email, agent.email] } } });
});

async function signIn(email: string) {
  const res = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({ email, password }),
  });
  expect(res.status).toBe(200);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

// Pass `null` for no session.
const list = (query = "", cookie: string | null = agentCookie) =>
  fetch(`${baseUrl}/api/tickets${query}`, { headers: cookie ? { Cookie: cookie } : {} });

async function listOk(query = "", cookie: string = agentCookie) {
  const res = await list(query, cookie);
  expect(res.status).toBe(200);
  return (await res.json()) as ListResponse;
}

// Every page of a listing, so non-date sorts can be checked even when the shared
// test DB holds more tickets than fit on one page.
async function listAll(query: string) {
  const all: ListResponse["tickets"] = [];
  for (let page = 1; ; page++) {
    const body = await listOk(`?pageSize=100&page=${page}&${query}`);
    all.push(...body.tickets);
    if (page * 100 >= body.total) return { ...body, tickets: all };
  }
}

// This file's tickets, by seed name, in response order.
const mine = (body: ListResponse) =>
  body.tickets.filter((t) => t.subject.endsWith(id)).map((t) => t.subject.replace(` ${id}`, ""));

test("GET /api/tickets without a session returns 401", async () => {
  const res = await list("", null);
  expect(res.status).toBe(401);
  expect(await res.json()).toEqual({ error: "Unauthorized" });
});

test("agents and admins can both list tickets", async () => {
  await listOk("", agentCookie);
  await listOk("", adminCookie);
});

test("lists newest first, breaking timestamp ties by id", async () => {
  const body = await listOk();
  // Far-future tickets lead the list.
  expect(mine(body)).toEqual(seeds.map((s) => s.subject));
  expect(body.tickets.slice(0, seeds.length).every((t) => t.subject.endsWith(id))).toBe(true);
});

test("returns only list fields, with the assignee as { id, name } or null", async () => {
  const body = await listOk();
  expect(Object.keys(body).sort()).toEqual(["order", "page", "pageSize", "sort", "tickets", "total"]);
  expect(body).toMatchObject({ sort: "createdAt", order: "desc" });
  const [newest, tieB] = body.tickets;
  expect(Object.keys(newest!).sort()).toEqual(
    ["assignee", "category", "createdAt", "fromEmail", "fromName", "id", "resolvedByAi", "status", "subject"].sort(),
  );
  expect(newest!.assignee).toEqual({ id: agentId, name: agent.name });
  expect(tieB!.assignee).toBeNull();
  expect(tieB!.category).toBeNull();
});

test("filters by status", async () => {
  const body = await listOk("?status=OPEN");
  expect(body.tickets.every((t) => t.status === "OPEN")).toBe(true);
  expect(mine(body)).toEqual(["newest", "tie-a", "oldest"]);
});

test("filters by category", async () => {
  const body = await listOk("?category=REFUND_REQUEST");
  expect(body.tickets.every((t) => t.category === "REFUND_REQUEST")).toBe(true);
  expect(mine(body)).toEqual(["newest", "middle"]);
});

test("assignee=me lists the signed-in user's tickets; assignee=none the unassigned ones", async () => {
  expect(mine(await listOk("?assignee=me&pageSize=100"))).toEqual(["newest"]);
  expect(mine(await listOk("?assignee=me&pageSize=100", adminCookie))).toEqual(["middle"]);
  expect(mine(await listOk("?assignee=none&pageSize=100"))).toEqual(["tie-b", "tie-a", "oldest"]);
  expect(mine(await listOk("?assignee=none&status=OPEN&pageSize=100"))).toEqual(["tie-a", "oldest"]);
});

test("rejects an unknown assignee filter", async () => {
  const res = await list("?assignee=someone");
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: "Assignee must be me or none" });
});

test("GET /api/tickets/counts requires a session", async () => {
  expect((await fetch(`${baseUrl}/api/tickets/counts`)).status).toBe(401);
});

test("GET /api/tickets/counts matches the open, assigned-to-me and unassigned lists", async () => {
  for (const cookie of [agentCookie, adminCookie]) {
    const res = await fetch(`${baseUrl}/api/tickets/counts`, { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
    const counts = (await res.json()) as { open: number; mine: number; unassigned: number };
    expect(counts).toEqual({
      open: (await listOk("?status=OPEN&pageSize=1", cookie)).total,
      mine: (await listOk("?status=OPEN&assignee=me&pageSize=1", cookie)).total,
      unassigned: (await listOk("?status=OPEN&assignee=none&pageSize=1", cookie)).total,
    });
  }
});

test("combines status and category filters", async () => {
  const body = await listOk("?status=OPEN&category=REFUND_REQUEST");
  expect(body.tickets.every((t) => t.status === "OPEN" && t.category === "REFUND_REQUEST")).toBe(true);
  expect(mine(body)).toEqual(["newest"]);
  expect(body.total).toBe(await prisma.ticket.count({ where: { status: "OPEN", category: "REFUND_REQUEST" } }));
});

test("paginates with page and pageSize, defaulting to page 1 of 10", async () => {
  const defaults = await listOk();
  expect(defaults.page).toBe(1);
  expect(defaults.pageSize).toBe(10);
  expect(defaults.total).toBe(await prisma.ticket.count());

  const first = await listOk("?pageSize=2");
  const second = await listOk("?pageSize=2&page=2");
  const third = await listOk("?pageSize=2&page=3");
  expect([first, second, third].map(mine)).toEqual([["newest", "tie-b"], ["tie-a", "middle"], ["oldest"]]);
  expect(second).toMatchObject({ page: 2, pageSize: 2, total: defaults.total });
});

test("a page past the end is empty but still reports the total", async () => {
  const { total } = await listOk();
  const body = await listOk(`?pageSize=100&page=${Math.ceil(total / 100) + 1}`);
  expect(body.tickets).toEqual([]);
  expect(body.total).toBe(total);
});

// Expected order of this file's tickets. Seed ids ascend in creation order:
// oldest < middle < tie-a < tie-b < newest. Ties fall back to id in the same direction.
test.each([
  ["id", "asc", ["oldest", "middle", "tie-a", "tie-b", "newest"]],
  ["id", "desc", ["newest", "tie-b", "tie-a", "middle", "oldest"]],
  ["createdAt", "asc", ["oldest", "middle", "tie-a", "tie-b", "newest"]],
  ["createdAt", "desc", ["newest", "tie-b", "tie-a", "middle", "oldest"]],
  ["subject", "asc", ["middle", "newest", "oldest", "tie-a", "tie-b"]],
  ["subject", "desc", ["tie-b", "tie-a", "oldest", "newest", "middle"]],
  ["fromName", "asc", ["oldest", "middle", "tie-a", "tie-b", "newest"]],
  ["fromName", "desc", ["newest", "tie-b", "tie-a", "middle", "oldest"]],
  // Enum order: OPEN, RESOLVED, CLOSED.
  ["status", "asc", ["oldest", "tie-a", "newest", "tie-b", "middle"]],
  ["status", "desc", ["middle", "tie-b", "newest", "tie-a", "oldest"]],
  // Enum order: GENERAL, TECHNICAL, REFUND; uncategorized last both ways.
  ["category", "asc", ["oldest", "tie-a", "middle", "newest", "tie-b"]],
  ["category", "desc", ["newest", "middle", "tie-a", "oldest", "tie-b"]],
  // By assignee name ("Tickets Admin" < "Tickets Agent"); unassigned last asc, first desc.
  ["assignee", "asc", ["middle", "newest", "oldest", "tie-a", "tie-b"]],
  ["assignee", "desc", ["tie-b", "tie-a", "oldest", "newest", "middle"]],
])("sorts by %s %s", async (sort, order, expected) => {
  const body = await listAll(`sort=${sort}&order=${order}`);
  expect(body).toMatchObject({ sort, order });
  expect(mine(body)).toEqual(expected);
});

test("sorting combines with filters and pagination", async () => {
  const body = await listAll("status=OPEN&sort=subject&order=asc");
  expect(body.tickets.every((t) => t.status === "OPEN")).toBe(true);
  expect(mine(body)).toEqual(["newest", "oldest", "tie-a"]);

  // Far-future seeds lead createdAt desc, so the first pages are exactly ours.
  const pages = await Promise.all([1, 2, 3].map((p) => listOk(`?sort=createdAt&order=desc&pageSize=2&page=${p}`)));
  expect(pages.map(mine)).toEqual([["newest", "tie-b"], ["tie-a", "middle"], ["oldest"]]);
});

test.each([
  ["?sort=body", "Sort must be one of id, subject, fromName, status, category, assignee, createdAt"],
  ["?sort=", "Sort must be one of id, subject, fromName, status, category, assignee, createdAt"],
  ["?order=up", "Order must be asc or desc"],
  ["?status=PENDING", "Status must be NEW, PROCESSING, OPEN, RESOLVED or CLOSED"],
  ["?status=", "Status must be NEW, PROCESSING, OPEN, RESOLVED or CLOSED"],
  ["?ai=hide", "ai must be show"],
  ["?category=BILLING", "Category must be GENERAL_QUESTION, TECHNICAL_QUESTION or REFUND_REQUEST"],
  ["?page=0", "Page must be a positive integer"],
  ["?page=1.5", "Page must be a positive integer"],
  ["?page=abc", "Page must be a positive integer"],
  ["?pageSize=0", "Page size must be between 1 and 100"],
  ["?pageSize=101", "Page size must be between 1 and 100"],
])("rejects %s with 400", async (query, error) => {
  const res = await list(query);
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error });
});

test("q searches subject, sender name and sender email, case-insensitively", async () => {
  // Every seed's subject and email contain this run's id.
  const byId = await listAll(`q=${id}`);
  expect(mine(byId)).toEqual(seeds.map((s) => s.subject));
  expect(byId.total).toBe(seeds.length);

  expect(mine(await listAll(`q=${encodeURIComponent(`TIE-A ${id}`)}`))).toEqual(["tie-a"]);
  expect(mine(await listAll(`q=${encodeURIComponent(sender.toUpperCase())}`))).toEqual(seeds.map((s) => s.subject));
  // fromName only: "amy" isn't in any of this file's subjects or emails.
  expect(mine(await listAll("q=amy"))).toEqual(["oldest"]);
});

test("q matches a ticket number, with or without #", async () => {
  const oldest = await prisma.ticket.findFirstOrThrow({ where: { subject: `oldest ${id}` } });
  for (const q of [String(oldest.id), `%23${oldest.id}`]) {
    const body = await listOk(`?q=${q}`);
    expect(body.tickets.map((t) => t.id)).toContain(oldest.id);
  }
});

test("q combines with filters, sorting and pagination", async () => {
  const body = await listAll(`q=${id}&status=OPEN&sort=subject&order=asc`);
  expect(mine(body)).toEqual(["newest", "oldest", "tie-a"]);
  expect(body.total).toBe(3);

  const second = await listOk(`?q=${id}&pageSize=2&page=2`);
  expect(mine(second)).toEqual(["tie-a", "middle"]);
  expect(second.total).toBe(seeds.length);
});

test("q treats LIKE wildcards and backslashes literally", async () => {
  const subjects = ["50% off", "a_b", "back\\slash"].map((s) => `${s} ${id}`);
  await prisma.ticket.createMany({
    data: subjects.map((subject) => ({ subject, body: "Body", fromEmail: sender, fromName: "Wildcard" })),
  });
  const found = async (q: string) =>
    (await listAll(`q=${encodeURIComponent(q)}`)).tickets
      .filter((t) => t.subject.endsWith(id))
      .map((t) => t.subject.replace(` ${id}`, ""));
  try {
    expect(await found("%")).toEqual(["50% off"]);
    expect(await found("_")).toEqual(["a_b"]);
    expect(await found("\\")).toEqual(["back\\slash"]);
    expect(await found("a_")).toEqual(["a_b"]);
  } finally {
    await prisma.ticket.deleteMany({ where: { subject: { in: subjects } } });
  }
});

test("a blank q is ignored", async () => {
  const [all, blank] = await Promise.all([listOk(), listOk("?q=%20%20")]);
  expect(blank.total).toBe(all.total);
});

test("rejects a q longer than 200 characters", async () => {
  const res = await list(`?q=${"a".repeat(201)}`);
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: "Search must be at most 200 characters" });
});

// GET /api/tickets/:id

const getTicket = (ticketId: string | number, cookie: string | null = agentCookie) =>
  fetch(`${baseUrl}/api/tickets/${ticketId}`, { headers: cookie ? { Cookie: cookie } : {} });

const ticketBySubject = (subject: string) =>
  prisma.ticket.findFirstOrThrow({ where: { subject: `${subject} ${id}` } });

test("GET /api/tickets/:id without a session returns 401", async () => {
  const ticket = await ticketBySubject("newest");
  const res = await getTicket(ticket.id, null);
  expect(res.status).toBe(401);
});

test("GET /api/tickets/:id returns the full ticket for agents and admins", async () => {
  const ticket = await ticketBySubject("newest");
  for (const cookie of [agentCookie, adminCookie]) {
    const res = await getTicket(ticket.id, cookie);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      id: ticket.id,
      subject: `newest ${id}`,
      body: "Body",
      fromName: "Eve",
      fromEmail: sender,
      status: "OPEN",
      resolvedByAi: false,
      category: "REFUND_REQUEST",
      createdAt: ticket.createdAt.toISOString(),
      updatedAt: ticket.updatedAt.toISOString(),
      assignee: { id: agentId, name: agent.name },
    });
  }
});

test("GET /api/tickets/:id returns a null assignee and category when unset", async () => {
  const ticket = await ticketBySubject("tie-b");
  const body = (await (await getTicket(ticket.id)).json()) as { assignee: unknown; category: unknown };
  expect(body.assignee).toBeNull();
  expect(body.category).toBeNull();
});

test("GET /api/tickets/:id returns 404 for a missing ticket", async () => {
  const res = await getTicket(2_147_483_647);
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: "Ticket not found" });
});

test.each(["abc", "0", "-1", "1.5", "1e2", "2147483648"])(
  "GET /api/tickets/%s returns 400",
  async (bad) => {
    const res = await getTicket(bad);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Ticket id must be a positive integer" });
  },
);

// GET /api/tickets/assignees

test("GET /api/tickets/assignees requires a session", async () => {
  const res = await fetch(`${baseUrl}/api/tickets/assignees`);
  expect(res.status).toBe(401);
});

test("GET /api/tickets/assignees lists active users as { id, name } for agents", async () => {
  const res = await fetch(`${baseUrl}/api/tickets/assignees`, { headers: { Cookie: agentCookie } });
  expect(res.status).toBe(200);
  const { users } = (await res.json()) as { users: { id: string; name: string }[] };
  expect(users).toContainEqual({ id: agentId, name: agent.name });
  expect(users).toContainEqual({ id: adminId, name: admin.name });
  for (const user of users) expect(Object.keys(user).sort()).toEqual(["id", "name"]);
  const names = users.map((u) => u.name);
  expect(names).toEqual([...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
});

// PATCH /api/tickets/:id

const patchTicket = (ticketId: string | number, body: unknown, cookie: string | null = agentCookie) =>
  fetch(`${baseUrl}/api/tickets/${ticketId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });

// A throwaway ticket per test, so assignment changes don't leak into the list tests.
async function scratchTicket() {
  return prisma.ticket.create({
    data: { subject: `scratch ${id}`, body: "Body", fromEmail: sender, fromName: "Scratch", createdAt: at(0) },
  });
}

test("PATCH /api/tickets/:id requires a session", async () => {
  const ticket = await scratchTicket();
  const res = await patchTicket(ticket.id, { assigneeId: agentId }, null);
  expect(res.status).toBe(401);
});

test("agents can assign a ticket, and the response is the full updated ticket", async () => {
  const ticket = await scratchTicket();
  const res = await patchTicket(ticket.id, { assigneeId: agentId });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { id: number; body: string; assignee: unknown };
  expect(body.id).toBe(ticket.id);
  expect(body.body).toBe("Body");
  expect(body.assignee).toEqual({ id: agentId, name: agent.name });
  const row = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
  expect(row.assigneeId).toBe(agentId);
});

test("admins can reassign a ticket, including to an admin", async () => {
  const ticket = await scratchTicket();
  await patchTicket(ticket.id, { assigneeId: agentId }, adminCookie);
  const res = await patchTicket(ticket.id, { assigneeId: adminId }, adminCookie);
  expect(res.status).toBe(200);
  expect(((await res.json()) as { assignee: unknown }).assignee).toEqual({ id: adminId, name: admin.name });
});

test("assigneeId: null unassigns a ticket", async () => {
  const ticket = await scratchTicket();
  await patchTicket(ticket.id, { assigneeId: agentId });
  const res = await patchTicket(ticket.id, { assigneeId: null });
  expect(res.status).toBe(200);
  expect(((await res.json()) as { assignee: unknown }).assignee).toBeNull();
});

test("rejects an unknown assignee", async () => {
  const ticket = await scratchTicket();
  const res = await patchTicket(ticket.id, { assigneeId: "no-such-user" });
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: "Assignee must be an active user" });
});

test("rejects a deleted user as assignee", async () => {
  const ticket = await scratchTicket();
  const gone = await createCredentialUser({
    email: `tickets-gone-${id}@example.com`,
    name: "Gone Agent",
    role: "AGENT",
    password,
  });
  try {
    await softDeleteUser(gone.id);
    const res = await patchTicket(ticket.id, { assigneeId: gone.id });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Assignee must be an active user" });
  } finally {
    await prisma.user.delete({ where: { id: gone.id } });
  }
});

test.each([
  [{}, "Nothing to update"],
  [{ assigneeId: 5 }, "Assignee must be a user id or null"],
  [{ assigneeId: "" }, "Assignee must be a user id or null"],
  [{ status: "PENDING" }, "Status must be OPEN, RESOLVED or CLOSED"],
  [{ status: null }, "Status must be OPEN, RESOLVED or CLOSED"],
  [{ status: "NEW" }, "Status must be OPEN, RESOLVED or CLOSED"],
  [{ status: "PROCESSING" }, "Status must be OPEN, RESOLVED or CLOSED"],
  [{ category: "BILLING" }, "Category must be GENERAL_QUESTION, TECHNICAL_QUESTION, REFUND_REQUEST or null"],
])("rejects the body %j", async (body, error) => {
  const ticket = await scratchTicket();
  const res = await patchTicket(ticket.id, body);
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error });
});

test("updates the status", async () => {
  const ticket = await scratchTicket();
  const res = await patchTicket(ticket.id, { status: "RESOLVED" });
  expect(res.status).toBe(200);
  expect(((await res.json()) as { status: string }).status).toBe("RESOLVED");
  const row = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
  expect(row.status).toBe("RESOLVED");
});

describe("resolvedAt", () => {
  const resolvedAtOf = async (ticketId: number) =>
    (await prisma.ticket.findUniqueOrThrow({ where: { id: ticketId }, select: { resolvedAt: true } })).resolvedAt;

  test.each(["RESOLVED", "CLOSED"])("is set when the status becomes %s", async (status) => {
    const ticket = await scratchTicket();
    expect(await resolvedAtOf(ticket.id)).toBeNull();
    const before = Date.now();
    expect((await patchTicket(ticket.id, { status })).status).toBe(200);
    const resolvedAt = await resolvedAtOf(ticket.id);
    expect(resolvedAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);
  });

  test("is kept from RESOLVED to CLOSED, and by changes that don't touch the status", async () => {
    const ticket = await scratchTicket();
    await patchTicket(ticket.id, { status: "RESOLVED" });
    const first = await resolvedAtOf(ticket.id);
    await Bun.sleep(5);
    await patchTicket(ticket.id, { status: "CLOSED" });
    await patchTicket(ticket.id, { category: "GENERAL_QUESTION" });
    expect(await resolvedAtOf(ticket.id)).toEqual(first);
  });

  test("is cleared when the ticket is reopened, and set again when it's resolved again", async () => {
    const ticket = await scratchTicket();
    await patchTicket(ticket.id, { status: "RESOLVED" });
    const first = await resolvedAtOf(ticket.id);
    await patchTicket(ticket.id, { status: "OPEN" });
    expect(await resolvedAtOf(ticket.id)).toBeNull();
    await Bun.sleep(5);
    await patchTicket(ticket.id, { status: "RESOLVED" });
    expect((await resolvedAtOf(ticket.id))!.getTime()).toBeGreaterThan(first!.getTime());
  });
});

test("sets and clears the category", async () => {
  const ticket = await scratchTicket();
  const set = await patchTicket(ticket.id, { category: "TECHNICAL_QUESTION" });
  expect(set.status).toBe(200);
  expect(((await set.json()) as { category: unknown }).category).toBe("TECHNICAL_QUESTION");

  const cleared = await patchTicket(ticket.id, { category: null });
  expect(cleared.status).toBe(200);
  expect(((await cleared.json()) as { category: unknown }).category).toBeNull();
});

test("only the fields sent are changed", async () => {
  const ticket = await scratchTicket();
  await patchTicket(ticket.id, { assigneeId: agentId, category: "REFUND_REQUEST" });
  await patchTicket(ticket.id, { status: "CLOSED" });
  const row = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
  expect(row).toMatchObject({ status: "CLOSED", category: "REFUND_REQUEST", assigneeId: agentId });
});

test("updates several fields at once", async () => {
  const ticket = await scratchTicket();
  const res = await patchTicket(ticket.id, { status: "RESOLVED", category: "GENERAL_QUESTION", assigneeId: adminId });
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({
    status: "RESOLVED",
    category: "GENERAL_QUESTION",
    assignee: { id: adminId, name: admin.name },
  });
});

test("an invalid assignee leaves the other fields unchanged", async () => {
  const ticket = await scratchTicket();
  const res = await patchTicket(ticket.id, { status: "CLOSED", assigneeId: "no-such-user" });
  expect(res.status).toBe(400);
  const row = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
  expect(row.status).toBe("OPEN");
});

test("PATCH a missing ticket returns 404", async () => {
  const res = await patchTicket(2_147_483_647, { assigneeId: agentId });
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: "Ticket not found" });
});

test("PATCH with a bad id returns 400", async () => {
  const res = await patchTicket("abc", { assigneeId: agentId });
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: "Ticket id must be a positive integer" });
});

// GET / POST /api/tickets/:id/replies

type Reply = { id: number; body: string; createdAt: string; fromAi: boolean; author: { id: string; name: string } | null };

const getReplies = (ticketId: string | number, cookie: string | null = agentCookie) =>
  fetch(`${baseUrl}/api/tickets/${ticketId}/replies`, { headers: cookie ? { Cookie: cookie } : {} });

const postReply = (ticketId: string | number, body: unknown, cookie: string | null = agentCookie) =>
  fetch(`${baseUrl}/api/tickets/${ticketId}/replies`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });

test("replies require a session", async () => {
  const ticket = await scratchTicket();
  expect((await getReplies(ticket.id, null)).status).toBe(401);
  expect((await postReply(ticket.id, { body: "Hi" }, null)).status).toBe(401);
  expect(await prisma.ticketReply.count({ where: { ticketId: ticket.id } })).toBe(0);
});

test("a new ticket has no replies", async () => {
  const ticket = await scratchTicket();
  const res = await getReplies(ticket.id);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ replies: [] });
});

test("POST a reply stores it with the signed-in user as author and returns it", async () => {
  const ticket = await scratchTicket();
  const res = await postReply(ticket.id, { body: "  Thanks, we're on it.\n  " });
  expect(res.status).toBe(201);
  const reply = (await res.json()) as Reply;
  expect(reply).toMatchObject({ body: "Thanks, we're on it.", author: { id: agentId, name: agent.name } });
  expect(Object.keys(reply).sort()).toEqual(["author", "body", "createdAt", "fromAi", "id"]);
  expect(reply.fromAi).toBe(false);

  const row = await prisma.ticketReply.findUniqueOrThrow({ where: { id: reply.id } });
  expect(row).toMatchObject({ ticketId: ticket.id, authorId: agentId });
  // Replying counts as activity on the ticket.
  const updated = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
  expect(updated.updatedAt.getTime()).toBeGreaterThan(ticket.updatedAt.getTime());
});

test("GET replies lists the thread oldest first, from agents and admins", async () => {
  const ticket = await scratchTicket();
  await postReply(ticket.id, { body: "first" }, agentCookie);
  await postReply(ticket.id, { body: "second" }, adminCookie);
  await postReply(ticket.id, { body: "third" }, agentCookie);

  const res = await getReplies(ticket.id, adminCookie);
  expect(res.status).toBe(200);
  const { replies } = (await res.json()) as { replies: Reply[] };
  expect(replies.map((r) => [r.body, r.author?.name])).toEqual([
    ["first", agent.name],
    ["second", admin.name],
    ["third", agent.name],
  ]);
});

test("replies on other tickets are not included", async () => {
  const [a, b] = [await scratchTicket(), await scratchTicket()];
  await postReply(a.id, { body: "for a" });
  const { replies } = (await (await getReplies(b.id)).json()) as { replies: Reply[] };
  expect(replies).toEqual([]);
});

test.each([
  [{}, "Reply must be text"],
  [{ body: 5 }, "Reply must be text"],
  [{ body: "   \n " }, "Reply is required"],
  [{ body: "a".repeat(10_001) }, "Reply must be at most 10,000 characters"],
])("POST an invalid reply %j returns 400", async (payload, error) => {
  const ticket = await scratchTicket();
  const res = await postReply(ticket.id, payload);
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error });
  expect(await prisma.ticketReply.count({ where: { ticketId: ticket.id } })).toBe(0);
});

test("replies on a missing ticket return 404", async () => {
  for (const res of [await getReplies(2_147_483_647), await postReply(2_147_483_647, { body: "Hi" })]) {
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Ticket not found" });
  }
});

test("replies with a bad ticket id return 400", async () => {
  for (const res of [await getReplies("abc"), await postReply("1e2", { body: "Hi" })]) {
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Ticket id must be a positive integer" });
  }
});

describe("tickets in the AI's hands", () => {
  // Own marker (not ending in `id`), so the seed-based tests above ignore them.
  const marker = `ai-${id}-x`;
  let ids: Record<"new" | "processing" | "aiResolved" | "agentResolved", number>;

  beforeAll(async () => {
    const make = async (name: string, status: "NEW" | "PROCESSING" | "RESOLVED", resolvedByAi = false) =>
      (
        await prisma.ticket.create({
          data: { subject: `${name} ${marker}`, body: "Body", fromEmail: sender, fromName: "Ai", status, resolvedByAi },
          select: { id: true },
        })
      ).id;
    ids = {
      new: await make("new", "NEW"),
      processing: await make("processing", "PROCESSING"),
      aiResolved: await make("ai-resolved", "RESOLVED", true),
      agentResolved: await make("agent-resolved", "RESOLVED"),
    };
  });

  afterAll(async () => {
    await prisma.ticket.deleteMany({ where: { subject: { endsWith: marker } } });
  });

  const listed = async (query: string) =>
    (await listOk(`?q=${encodeURIComponent(marker)}${query}`)).tickets.map((t) => t.id).sort((a, b) => a - b);

  test("the list hides NEW, PROCESSING and AI-resolved tickets by default", async () => {
    expect(await listed("")).toEqual([ids.agentResolved]);
    const body = await listOk(`?q=${encodeURIComponent(marker)}`);
    expect(body.total).toBe(1);
  });

  test("ai=show adds AI-resolved tickets, still without NEW or PROCESSING", async () => {
    expect(await listed("&ai=show")).toEqual([ids.aiResolved, ids.agentResolved].sort((a, b) => a - b));
    const body = await listOk(`?q=${encodeURIComponent(marker)}&ai=show`);
    expect(body.tickets.find((t) => t.id === ids.aiResolved)).toMatchObject({ resolvedByAi: true });
  });

  test("a status filter lists NEW and PROCESSING tickets", async () => {
    expect(await listed("&status=NEW")).toEqual([ids.new]);
    expect(await listed("&status=PROCESSING")).toEqual([ids.processing]);
    // RESOLVED without ai=show means resolved by an agent.
    expect(await listed("&status=RESOLVED")).toEqual([ids.agentResolved]);
  });

  test("the detail endpoint still returns hidden tickets, with resolvedByAi", async () => {
    const res = await getTicket(ids.aiResolved);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "RESOLVED", resolvedByAi: true });
  });

  test("an agent can take a PROCESSING ticket by setting it OPEN", async () => {
    const res = await patchTicket(ids.processing, { status: "OPEN" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "OPEN", resolvedByAi: false });
  });
});
