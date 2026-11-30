# Studio API

Additive Open Reply API so Amanda can run Open Reply from her Studio app.

This API is meant for a **standalone Amanda-only Open Reply deployment** (own Postgres, Redis, env, single-tenant lock). It is not a second workspace inside `dm.incension.io`. Full turn-on steps: [AMANDA-DEPLOY.md](./AMANDA-DEPLOY.md).

This folder and `app/api/studio/v1/` are **new files**. Upstream files are untouched. The SQL lives here, not in `prisma/migrations/`, so a future deploy of this branch cannot auto-run `prisma migrate deploy` against production until Grant runs the migration himself.

## What it does

Amanda (or Studio acting as her) can, in **her workspace only**:

- List, create, edit, duplicate, archive, activate, and pause flows
- See DM/comment events, stats, audit history, and version snapshots
- Pause every flow in one click, or flip a workspace kill switch

There is **no** separate approval step in the Open Reply UI. Agent-drafted CTA flows (`origin: "agent-draft"`) are saved **inactive** and stay drafts until Amanda clicks Activate.

Safeguards (non-blocking):

1. The bearer token is bound to `STUDIO_API_WORKSPACE_ID`. It cannot read or write any other workspace, including @grxnteverett's.
2. Provision and the API refuse a workspace whose connected Instagram username is `grxnteverett`.
3. Every create, edit, activate, pause, archive, duplicate, pause-all, and kill-switch change is written to `StudioAuditEvent`. Edits also write `StudioAutomationVersion`.
4. Create always sets `isActive: false`, even if the body sends `isActive: true`.
5. One-click pause (`POST /flows/:id/pause` or `POST /workspace/pause-all`).
6. Kill switch (`POST /workspace/kill-switch`) pauses every active flow and blocks new activations. Turning it off does **not** auto-resume flows.

## Auth

```
Authorization: Bearer <STUDIO_API_TOKEN>
X-Studio-Actor: amanda   # optional, audit only, not auth
```

Env var **names** (set values in the host; never commit them):

- `STUDIO_API_TOKEN` — shared secret
- `STUDIO_API_WORKSPACE_ID` — Amanda's `Workspace.id`
- `STUDIO_API_TENANT` — optional, default `amanda-banks`

## Routes

All under `/api/studio/v1`.

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/health` | Token + binding check |
| GET | `/workspace` | Workspace metadata, kill switch, IG accounts |
| POST | `/workspace/kill-switch` | Body `{ enabled: true \| false }` |
| POST | `/workspace/pause-all` | Pauses every active flow |
| GET | `/flows` | `?includeArchived=true` |
| POST | `/flows` | Always created inactive |
| GET | `/flows/:id` | 404 if the id is in another workspace |
| PATCH | `/flows/:id` | Triggers, DM text, CTA link. `isActive` is rejected |
| POST | `/flows/:id/duplicate` | Copy is inactive |
| POST | `/flows/:id/archive` | Soft archive + deactivate |
| POST | `/flows/:id/activate` | Blocked when the kill switch is on |
| POST | `/flows/:id/pause` | One-click pause |
| GET | `/flows/:id/versions` | Version history |
| GET | `/events` | Recent DM/comment events |
| GET | `/stats` | 7-day DM/comment/click totals |
| GET | `/audit` | `?flowId=` optional |

Create/update body (core fields): `name`, `keywords`, `dmMessage`, `linkButtonLabel`, `trackedDestinationUrl`, plus optional post triggers (`matchAnyPost`, `pendingNextReel`, `postId`, `postUrl`), `matchAnyWord`, `dmTriggerEnabled`, `origin` (`studio` or `agent-draft` on create only). If no post trigger is sent, the API defaults to `matchAnyPost: true`.

## Grant's turn-on steps

Follow **[AMANDA-DEPLOY.md](./AMANDA-DEPLOY.md)** — new Vercel project `openreply-amanda`, own Postgres/Redis/worker, single-tenant lock (`OPEN_REPLY_TENANT=amanda-banks`). Do not deploy this branch onto the live `openreply` project or run the SQL against Grant's production database.

Short version:

1. Review this PR. Merge only when you are ready to stand up a **new** project.
2. Create own Postgres, Redis, and worker, then Vercel project `openreply-amanda` with a new `NEXTAUTH_URL`.
3. Preferred Meta path: a second Development-mode app with Amanda as Instagram Tester, webhook `https://<host>/api/webhook`, OAuth `https://<host>/api/instagram/callback`. Do not change the webhook URL on Grant's existing app.
4. Apply `incension/studio-api/migrations/20261130_studio_api.sql` to **Amanda's** database only, create her workspace, set `STUDIO_API_WORKSPACE_ID`, `OPEN_REPLY_TENANT=amanda-banks`, and `OPEN_REPLY_ALLOWED_IG_USERNAME`.
5. Point Studio at Amanda's origin with `OPEN_REPLY_URL` + `STUDIO_API_TOKEN`. Never embed the token in static HTML. Activate nothing until Amanda does.

## Overlay

New files only. `prisma/schema.prisma` is not edited. Studio tables are queried with parameterized `$queryRawUnsafe` / `$executeRawUnsafe`.
