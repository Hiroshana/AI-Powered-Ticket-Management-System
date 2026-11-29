# CLAUDE.md

AI-powered support ticket management system. See `project-scope.md` (features, statuses, categories, roles), `tech-stack.md`, and `implementation-plan.md` (phased checklist — tick items off as they are completed).

## Documentation lookup (Context7)

Always use the Context7 MCP server to fetch current docs before writing or changing code that depends on a library, framework, CLI or API — even well-known ones. Versions in this repo are newer than most training data (Express 5, React 19, React Router 8, Vite 8, Tailwind v4, TypeScript 7, Bun 1.3, Prisma 7).

1. `resolve-library-id` with the library name (skip if the `/org/project` ID is known).
2. `query-docs` with that ID, one concept per query; pass a version-specific ID when one matches the installed version in `package.json`.
3. Write code from the fetched docs, not from memory.

Known IDs: `/oven-sh/bun`, `/expressjs/express`, `/vitejs/vite`, `/remix-run/react-router`, `/tailwindlabs/tailwindcss.com`, `/expressjs/session`, `/websites/ui_shadcn`, `/prisma/web` (Prisma docs mix v7 and the v8 RC — use the v7 `PrismaClient` + adapter API).

## Commands

Run from the repo root (Bun workspaces: `client`, `server`). Use `bun`, never npm/yarn/pnpm.

- `bun install` — install all workspaces
- `bun run dev` — client (http://localhost:5173) + server (http://localhost:3000) in watch mode
- `bun run dev:client` / `bun run dev:server` — one side only
- `bun run typecheck` — type-check both packages
- `bun run build` — build both packages
- `cd server && bun test` — server tests (`bun:test`; needs the database running). Uses the **test** database (see below), so run `bun run db:test:prepare` once first
- `cd client && bun test` (or `bun run test:client`) — client component tests (React Testing Library on happy-dom, `bun:test`; no server or DB needed). Use `cd client && bun run test:watch` while writing tests (re-runs on save)
- `bun run test:e2e` — Playwright E2E tests (`cd e2e && bun run test:ui` for UI mode). First time: `cd e2e && bunx playwright install chromium`
- `cd server && bun run db:test:prepare` — create/migrate the test DB, empty all tables, seed the `E2E_*` users
- `cd server && bun run db:migrate -- --name <name>` — create + apply a migration after editing `prisma/schema.prisma`
- `cd server && bun run db:generate` — regenerate Prisma Client (also runs on `bun install`)
- `cd server && bun run db:seed:tickets` — add 100 demo tickets to the dev DB (varied status/category/assignee/dates; idempotent via fixed Message-IDs; refuses `*_test` DBs)
- `cd server && bun run db:studio` — browse data
- Add a dependency: `cd client && bun add <pkg>` (or `server`)

Before calling work done, run `bun run typecheck`, `cd server && bun test` and `cd client && bun test`.

## Architecture

- **server/** — Express 5 running directly on the Bun runtime (no compile step in dev).
  - `src/app.ts` exports `createApp()`; `src/index.ts` only calls `listen`. Tests import `createApp()` and listen on port 0.
  - Routers live in `src/routes/` and are mounted under `/api/...` in `app.ts`.
  - Throw `HttpError(status, message)` from `src/middleware/error.ts` for expected errors; the error handler returns `{ error }` JSON. Express 5 forwards rejected promises from async handlers automatically — no try/catch wrappers needed.
  - Config via env vars (`server/.env`, template in `.env.example`; Bun loads it automatically).
- **Database** — local PostgreSQL 18, database `ai_powered_ims`, via Prisma ORM 7 (pinned to 7.10.1; `prisma@latest` is an 8.0 RC with a different API — do not upgrade).
  - Schema: `server/prisma/schema.prisma`; CLI config (URL, migrations path): `server/prisma.config.ts`.
  - Client is generated to `server/src/generated/prisma/` (git-ignored). Import the shared instance from `src/lib/prisma.ts`; never construct another `PrismaClient`.
  - Prisma 7 requires a driver adapter (`@prisma/adapter-pg`) and does not load `.env` — always run the CLI via the `db:*` scripts (`bun --bun prisma ...`).
  - `GET /api/health` runs `SELECT 1` and returns 503 if the database is down.
- **Test database** — `ai_powered_ims_test`. Bun loads `server/.env.test` on top of `.env` whenever `NODE_ENV=test` (`bun test` sets it; the `db:test:prepare` and `start:test` scripts set it explicitly). `.env.test` is git-ignored; copy `server/.env.test.example` and use the same DB credentials as `.env`. `prisma/prepare-test-db.ts` refuses to run unless the DB name ends in `_test`. Don't use `prisma migrate reset` for it.
- **e2e/** — Playwright workspace (Chromium only). `playwright.config.ts` starts its own server on :3001 (after running `db:test:prepare`) and client on :5174 (Vite proxy pointed there via `API_PROXY_TARGET`), so it never reuses a dev server and can run alongside `bun run dev`. Data is reset on every run. Sign in with the seeded `E2E_ADMIN_*` / `E2E_AGENT_*` users from `.env.test`. Tests and `playwright.config.ts` read their settings (server/client URLs, users, `INBOUND_EMAIL_SECRET`) from `server/.env.test` via `e2e/tests/helpers/env.ts`; don't hardcode them. Tests go in `e2e/tests/`.
- **Creating users** — `createCredentialUser()` in `server/src/lib/users.ts` (used by the seed scripts).
- **client/** — React 19 + Vite + Tailwind CSS v4 + React Router (declarative mode).
  - Vite proxies `/api/*` to the server, so use the shared axios instance `api` from `@/lib/api` (`baseURL: '/api'`), e.g. `api.get('/users')`. Don't use `fetch` directly.
  - Server data is loaded with TanStack Query (`useQuery` / `useMutation`) using the shared `queryClient` from `src/lib/query-client.ts` (provided in `main.tsx`). Pass the query's `signal` to axios (`queryFn: async ({ signal }) => (await api.get('/users', { signal })).data`). Don't load server data with `useEffect` + `useState`. Sign-out calls `queryClient.clear()` so cached data never leaks to the next user.
  - Routes are declared in `src/App.tsx` inside `<Layout>`; pages in `src/pages/`, shared UI in `src/components/`.
  - Import router APIs from `react-router` (not `react-router-dom`).
  - Tailwind v4 is configured via `@import "tailwindcss"` in `src/index.css` and the `@tailwindcss/vite` plugin — there is no `tailwind.config.js`.
  - shadcn/ui (`components.json`: `base-nova` style = `nova` preset on Base UI (`@base-ui/react`, not Radix), neutral base color, CSS variables, lucide icons). Theme tokens live in `src/index.css`; style pages with semantic tokens (`bg-muted`, `text-muted-foreground`, `text-destructive`), not raw palette colors like `gray-500`.
  - Add components with `cd client && bunx --bun shadcn@latest add <name>` (they land in `src/components/ui/`; don't hand-edit them beyond small tweaks). Use `cn()` from `@/lib/utils` (backed by shadcn's `cn` package, which replaces clsx + tailwind-merge). The oxlint `only-export-components` warning in generated `ui/*.tsx` files is expected.
  - The `@/*` alias maps to `client/src/*` (set in `tsconfig.json`, `tsconfig.app.json` and `vite.config.ts`). TypeScript 7 removed `baseUrl`, so `paths` is used alone; don't add `baseUrl` even though the shadcn docs show it.
  - Component tests: `*.test.tsx` next to the component (`src/pages/UsersPage.test.tsx` is the reference). `client/bunfig.toml` preloads happy-dom and jest-dom matchers (`src/test/`); tests are type-checked via `tsconfig.test.json` and excluded from `tsconfig.app.json`. Wrap renders in a fresh `QueryClient` with `retry: false` and stub requests with `spyOn(api, 'get')`. Query by role/label, not class names.
  - Forms: react-hook-form + zod (`zodResolver`), rendered with shadcn `Field` / `FieldLabel` / `FieldError` via `Controller` (`data-invalid` on `Field`, `aria-invalid` on the input). Show server errors with `setError('root', …)` in a destructive `Alert`. `src/pages/LoginPage.tsx` is the reference example.

## Authentication

Better Auth (email/password only), configured in `server/src/lib/auth.ts`. Before changing it, load the `better-auth-best-practices` skill and fetch the Better Auth docs via Context7.

- **No public sign-up** (`disableSignUp: true`). Users are created server-side through Better Auth's internal adapter: `ctx.internalAdapter.createUser(...)` + `linkAccount({ providerId: "credential", password: await ctx.password.hash(...) })`, where `ctx = await auth.$context`. This is wrapped in `createCredentialUser()` (`src/lib/users.ts`); use it. Never write `user`/`account` rows or password hashes with Prisma directly.
- **First admin:** `cd server && bun run db:seed` (reads `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` from `.env`). Re-running it is safe: an existing user is just promoted to `ADMIN`.
- **Sessions** live in the Postgres `session` table (no cookie cache or secondary storage), so sign-out and revocation take effect immediately. The session is an HTTP-only cookie; the client never handles tokens.
- **Rate limiting** is on only when `NODE_ENV=production` (`rateLimit.enabled` in `auth.ts`; `bun run start` sets it). Dev, `bun test` and E2E runs are not limited. Production uses Better Auth's defaults (100 req / 10s, sign-in 3 / 10s) with in-memory storage, so the limit applies per server instance.
- **Roles:** `Role` enum (`ADMIN`, `AGENT`) in `schema.prisma`, mirrored as the `role` additional field in `auth.ts` (default `AGENT`, `input: false`, so clients can never set it). If you add a role, update both places. Change roles server-side only.
- **Tables:** `user`, `session`, `account`, `verification` are Better Auth's models (`@@map` to lowercase names). If you change the auth config in a way that needs new fields, update `schema.prisma` by hand and run `db:migrate`.
- **Env:** `BETTER_AUTH_SECRET` (32+ chars), `BETTER_AUTH_URL` (the server origin, `http://localhost:3000`), `CLIENT_ORIGIN` (used for CORS and `trustedOrigins`).

**Server**
- The Better Auth handler is mounted at `app.all("/api/auth/*splat", toNodeHandler(auth))` **before** `express.json()`, because it reads the raw body. Keep that order.
- Protect a route with `requireAuth` from `src/middleware/auth.ts`. It calls `auth.api.getSession({ headers: fromNodeHeaders(req.headers) })`, sets `req.user` / `req.session` (typed via a global `Express.Request` augmentation), or throws `HttpError(401)`. `GET /api/me` is the example.
- For server-side calls to Better Auth endpoints, use `auth.api.*` with `fromNodeHeaders(req.headers)`.
- Better Auth skips its origin/CSRF checks when `NODE_ENV=test` by default; `advanced.disableOriginCheck: false` in `auth.ts` keeps them on, so tests match production. POSTs to `/api/auth/*` from tests should send an `Origin` header that matches `CLIENT_ORIGIN` (see `src/auth.test.ts`); Better Auth rejects a wrong origin, or a missing one when cookies or Fetch Metadata headers are sent.

**Client**
- `src/lib/auth-client.ts` exports `authClient = createAuthClient()` from `better-auth/react` with no `baseURL`. It calls same-origin `/api/auth/*` through the Vite proxy, which keeps the cookie first-party. Don't add a `baseURL` pointing at `:3000`.
- Use `authClient.useSession()` for `{ data: session, isPending }`, `authClient.signIn.email({ email, password })` (returns `{ error }` for HTTP errors, but rejects on network failure, so wrap it in try/catch) and `authClient.signOut()`.
- Protected pages go inside the `<RequireAuth>` layout route in `src/App.tsx`. It shows a loader while `isPending` and redirects to `/login` when there's no session. `/login` sits outside it and redirects to `/` if a user is already signed in.
- Admin-only pages go inside the `<RequireAdmin>` layout route (nested in `<RequireAuth>`); non-admins are redirected to `/`. `/users` is the example. Show admin-only UI with `session?.user.role === 'ADMIN'` (see the "Users" link in `Layout.tsx`).
- `session.user.role` is typed on the client via `inferAdditionalFields` in `auth-client.ts`, declared by hand because the client can't import the server's `auth` type. Keep it in sync with `auth.ts` and the `Role` enum.
- Client-side checks are only UX. Every protected API route must still use `requireAuth` on the server, and admin routes need a server-side role check. Use `requireAdmin` from `src/middleware/auth.ts` after `requireAuth` (throws `HttpError(403)` for non-admins); `src/routes/users.ts` applies both to its whole router.

## Conventions

- TypeScript strict; relative imports include the `.ts`/`.tsx` extension.
- Use `import type` for type-only imports (`verbatimModuleSyntax` is on).
- Security review: ask for the `security-reviewer` subagent (`.claude/agents/security-reviewer.md`). It only reports; it doesn't fix.
- E2E tests: ask for the `e2e-tester` subagent (`.claude/agents/e2e-tester.md`). It writes, runs and fixes Playwright tests in `e2e/`; it reports app bugs but doesn't fix them.
- User management: `/users` lists users, creates agents (`POST /api/users`), edits them (`PATCH /api/users/:id`, via `updateCredentialUser()`) and deletes agents (`DELETE /api/users/:id`, via `softDeleteUser()`; admins can't be deleted). Deletion is **soft**: `deletedAt` is set, the email is replaced by a tombstone (original kept in `deletedEmail`, so it can be reused) and sessions are revoked; a `session.create.before` hook in `auth.ts` blocks sign-in. Queries for active users must filter `deletedAt: null`.
- **Tickets:** `Ticket` model in `schema.prisma` (`Int` autoincrement id, `TicketStatus` OPEN/RESOLVED/CLOSED, optional `TicketCategory` with no default, optional `assignee`). `GET /api/tickets` (`src/routes/tickets.ts`, any signed-in user) lists them, searched by `q` (case-insensitive substring of subject, sender name or email, or an exact ticket number with optional `#`; max 200 chars; Prisma doesn't escape `%`/`_` in `contains`, so `searchWhere()` does), filtered by `status` / `category`, sorted on the server by `sort` (`id`, `subject`, `fromName`, `status`, `category`, `assignee`, `createdAt`; default `createdAt`) and `order` (`asc`/`desc`, default `desc`, i.e. newest first; ties break by `id` in the same direction; status/category sort in enum order, uncategorized last), and paginated with `page` / `pageSize` (default 10, max 100). It returns `{ tickets, total, page, pageSize, sort, order }` with explicit list fields (no body). The client page is `/tickets` (`src/pages/TicketsPage.tsx`, "Tickets" nav link for everyone); search (debounced 300 ms, Enter searches at once), filters, sort, page and page size (rows-per-page select: 10/15/20/25/50/100, default 10) live in the URL (`useSearchParams`; defaults are omitted). The table uses TanStack Table **v9** (`@tanstack/react-table`: `useTable` + `tableFeatures({ rowSortingFeature })`, `manualSorting: true`, no client-side sorted row model): header clicks only update the URL and the server does the sorting. v9's API differs from v8 (features object, `createColumnHelper<typeof features, Row>()`, `<table.FlexRender>`), so fetch the docs via Context7 (`/tanstack/table`). `GET /api/tickets/:id` returns one ticket (list fields plus `body` and `updatedAt`; 400 for a non-integer id, 404 if missing). Clicking a subject in the list opens `/tickets/:id` (`src/pages/TicketDetailPage.tsx`); the link passes the list's URL search as location state (`listSearch`), so "Back to tickets" restores the same filters, sort and page. `PATCH /api/tickets/:id` takes any non-empty subset of `{ assigneeId: string | null, status, category: TicketCategory | null }` (any signed-in user; omitted fields are unchanged; `{}` is 400 "Nothing to update"; the assignee must be an active user, agent or admin, else 400) and returns the updated ticket. `GET /api/tickets/assignees` lists active users as `{ id, name }` for the picker (declared before `/:id`); agents can read it, unlike the admin-only `GET /api/users`. On the detail page, status, category and assignee are selects that save on change via `src/components/TicketFieldSelect.tsx` (one mutation per field; writes the response into the detail query and refreshes the cached list queries); `TicketAssigneeSelect.tsx` wraps it with the assignee options. **Replies:** `TicketReply` model (`ticket_reply`; cascades with its ticket, `authorId` is `SetNull`). `GET /api/tickets/:id/replies` returns `{ replies }` oldest first (`{ id, body, createdAt, author: { id, name } | null }`); `POST /api/tickets/:id/replies` takes `{ body }` (trimmed, 1–10,000 chars), sets the signed-in user as author, bumps the ticket's `updatedAt` and returns 201 with the reply. Both 404 for a missing ticket. Replies are only stored — no email is sent until an email provider is set up. On the detail page, `src/components/TicketReplies.tsx` shows the thread under the message (query key `['tickets', 'detail', id, 'replies']`) with a react-hook-form reply form (Ctrl/Cmd+Enter sends) that appends the new reply to the cache. Status/category labels and list types are shared in `client/src/lib/tickets.ts`; keep them in sync with the Prisma enums.
- **Inbound email:** `POST /api/inbound/email` (`src/routes/inbound-email.ts`) turns an email into a ticket via `createTicketFromEmail()` (`src/lib/tickets.ts`). It's authenticated by the `X-Inbound-Email-Secret` header matching `INBOUND_EMAIL_SECRET` (rejects everything if unset), not a session. It's mounted before the global `express.json()` because it has its own 1 MB limit. Body is normalized JSON `{ from, fromName, subject?, text, messageId? }`. A repeated `messageId` returns the existing ticket (200) instead of creating one (201). No provider is chosen yet: a SendGrid/Mailgun adapter should verify the provider's signature and map its payload into `createTicketFromEmail()`. Local test:
  `curl -X POST http://localhost:3000/api/inbound/email -H "Content-Type: application/json" -H "X-Inbound-Email-Secret: $INBOUND_EMAIL_SECRET" -d '{"from":"student@example.com","fromName":"Sam","subject":"Help","text":"Hi"}'`
- **AI reply polish:** Vercel AI SDK (`ai` v7 + `@ai-sdk/openai`, Context7 `/vercel/ai`), model `gpt-6-luna`, key `OPENAI_API_KEY` in `server/.env`. `POST /api/tickets/:id/replies/polish` takes `{ body }` (same rules as a reply) and returns `{ body }` rewritten using the ticket as context; nothing is stored. 503 if no key, 502 if the model fails. Logic in `src/lib/reply-polish.ts`. The model is shared by all AI features in `src/lib/ai.ts` (`aiModel()`, `isAiConfigured()`); tests swap it with `setAiModel(new MockLanguageModelV4(...))` from `ai/test`, so they never call OpenAI. `HttpError` messages are returned for 5xx too (unexpected errors still return "Internal Server Error"). On the client, the "Polish" button sits before "Send reply" in `TicketReplies.tsx` and puts the result in the textarea for the agent to review. **Ticket summary:** `POST /api/tickets/:id/summary` (no body) returns `{ summary }`: a plain-text summary of the ticket and its replies (oldest first; the latest 50 replies, each cut to 2,000 chars) from `src/lib/ticket-summary.ts`. It's generated fresh on every call and never stored; 404 for a missing ticket, 503 if no key, 502 if the model fails. On the client, `src/components/TicketSummary.tsx` (a `useMutation`, so nothing is cached) puts a "Summarize" button with a sparkles icon under the message on the detail page and shows the result in a "Summary" card; each click regenerates it.
- Planned but not yet set up: Claude API, email provider. Fetch their docs via Context7 when implementing them.
