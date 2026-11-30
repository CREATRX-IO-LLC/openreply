# Amanda-only Open Reply deploy

This is a **standalone** Open Reply instance for Amanda Banks. It is not a second workspace inside Grant's live `dm.incension.io` project.

Her instance needs its own Vercel project, its own Postgres, its own Redis, its own worker, and its own env. Studio talks to it at `/api/studio/v1/*` with `STUDIO_API_TOKEN`.

Do **not** point this project at the existing `openreply` Vercel project, its `DATABASE_URL`, or its `REDIS_URL`. Doing that would mix Amanda into Grant's live instance.

## Suggested names

| Piece | Suggestion |
| --- | --- |
| Vercel project (web app, webhooks, Studio API) | `openreply-amanda` |
| First URL | `https://openreply-amanda.vercel.app` (custom domain later, e.g. `https://amanda-dm.incension.io`) |
| Railway (or Render/Fly/Dokploy) Postgres | `openreply-amanda-db` |
| Railway Redis | `openreply-amanda-redis` |
| Railway worker | `openreply-amanda-worker` |
| Open Reply workspace name, once the app is up | `Amanda Banks` |

The worker **cannot** run on Vercel (`npm run worker` is a long-lived BullMQ process). Use the same split as Grant's instance: Vercel for the web app, Railway (or equivalent) for Postgres, Redis, and the worker. The web app and the worker must share the same `DATABASE_URL` family, the same `REDIS_URL` family, and the same `ENCRYPTION_KEY`.

## Env var names (values never belong in git or in chat)

Set these on **both** the Vercel project and the worker, except as noted.

From Open Reply's `.env.example` (new secrets — do not copy values from `dm.incension.io`):

- `NEXTAUTH_URL` — Amanda's public origin, e.g. `https://openreply-amanda.vercel.app`
- `NEXTAUTH_SECRET`
- `CRON_SECRET`
- `ENCRYPTION_KEY` — 32-byte hex; identical on web and worker
- `DATABASE_URL` — Vercel uses the **public** URL; the Railway worker uses the **internal** URL
- `REDIS_URL` — same public/internal split; must support blocking commands (BullMQ)
- `RESEND_API_KEY` and `EMAIL_FROM` (or `EMAIL_SERVER`) — magic-link login for Amanda
- `META_GRAPH_API_VERSION` — optional, defaults already in code
- `INSTAGRAM_APP_ID` / `INSTAGRAM_APP_SECRET` — see Meta section below
- `FACEBOOK_APP_SECRET`
- `WEBHOOK_VERIFY_TOKEN` — new token for Amanda's webhook URL, not Grant's

Studio API + single-tenant lock (this PR):

- `STUDIO_API_TOKEN` — bearer token Studio will send
- `STUDIO_API_WORKSPACE_ID` — set this *after* Amanda's workspace exists
- `STUDIO_API_TENANT` — `amanda-banks`
- `OPEN_REPLY_TENANT` — `amanda-banks` (turns on single-tenant mode)
- `OPEN_REPLY_ALLOWED_IG_USERNAME` — her professional Instagram username, no `@`

On Studio (`studio-v1`), not on Open Reply:

- `OPEN_REPLY_URL` — Amanda's Open Reply origin, no trailing path (not `https://dm.incension.io`)
- `STUDIO_API_TOKEN` — the same token as above

## Webhook and OAuth URL pattern

Once `NEXTAUTH_URL` is known, the Meta URLs are exact:

- OAuth redirect: `https://<host>/api/instagram/callback`
- Webhook callback: `https://<host>/api/webhook`

Examples for the suggested first URL:

- `https://openreply-amanda.vercel.app/api/instagram/callback`
- `https://openreply-amanda.vercel.app/api/webhook`

Health check after deploy: `https://<host>/api/health` and, with the bearer token, `https://<host>/api/studio/v1/health`.

## Meta app settings

**A Meta app has a single Instagram webhook callback URL.** Do not change the webhook URL on the existing app that already points at `https://dm.incension.io/api/webhook`. That would stop Grant's live automations.

### Recommended: a second Meta app, Development mode (does not require App Review)

This is the path that keeps Amanda's instance isolated and leaves Grant's app untouched.

1. In Meta Developers, create a new app (suggestion: `Open Reply Amanda`). Development mode is enough.
2. Add Instagram Login with the same four scopes Grant already uses on his app.
3. Add Amanda as an Instagram Tester. She must accept the tester invite.
4. Instagram OAuth redirect URI: `https://<host>/api/instagram/callback`.
5. Instagram webhook callback URL: `https://<host>/api/webhook`, verify token = this project's `WEBHOOK_VERIFY_TOKEN`.
6. Put this new app's `INSTAGRAM_APP_ID` / `INSTAGRAM_APP_SECRET` (and `FACEBOOK_APP_SECRET` if required) only on the Amanda Vercel/Railway project.

### Reusing Grant's existing Meta app (only for OAuth, not for webhooks)

You *can* add a second Valid OAuth Redirect URI (`https://<host>/api/instagram/callback`) to the existing app. That does not require a new app for login.

You **cannot** add a second webhook callback URL on that same app. If you change the existing webhook URL to Amanda's host, Grant's instance stops receiving comments. If you leave it on `dm.incension.io`, Amanda's instance never receives webhook events, so comment-to-DM will not fire there (the worker's poller is only a backup, and it still needs *her* tokens on *her* database).

A webhook forwarder in front of Grant's current URL is possible later; it is not part of this PR and should not be rushed onto the live app before the 11am call.

**Recommendation for today:** second Meta app in Development mode, Amanda as tester.

## Grant's turn-on steps

Do these on a new project. Skip anything that would touch `dm.incension.io` or the existing `openreply` Vercel project.

1. Review this PR. Merge only when you are ready to deploy **a new** project from the branch. Do not deploy this branch onto the live `openreply` project.
2. Create Railway (or equivalent) Postgres `openreply-amanda-db`, Redis `openreply-amanda-redis`, and a worker service whose start command is `npm run worker`. New `DATABASE_URL` / `REDIS_URL` values — not Grant's.
3. Create Vercel project `openreply-amanda` from this repo/branch. Set `NEXTAUTH_URL` to that project's URL. Set every env name listed above **except** `STUDIO_API_WORKSPACE_ID` (you will add it in step 7). Use the **public** Railway URLs on Vercel.
4. First deploy of the new project will run `prisma migrate deploy` against **Amanda's empty database** via `vercel-build`. That is expected. Then apply the Studio API SQL by hand to **that same new database only**:

   `incension/studio-api/migrations/20261130_studio_api.sql`

5. Create the second Meta app (recommended) or add only the OAuth redirect URI to the existing app and accept that webhooks will not arrive until a second app or a forwarder exists. Add Amanda as an Instagram Tester and have her accept.
6. Open Amanda's new Open Reply URL, magic-link sign in, create **one** workspace (name it `Amanda Banks`). Do not connect @grxnteverett. Amanda connects her Instagram account in that workspace.
7. Copy that workspace id into `STUDIO_API_WORKSPACE_ID`. Set `OPEN_REPLY_TENANT=amanda-banks` and `OPEN_REPLY_ALLOWED_IG_USERNAME` to her username. Redeploy the new project (and the worker, so it sees the same env).
8. Bind the workspace (dry-run first), against Amanda's database URL only:

   ```bash
   npx tsx incension/studio-api/provision.ts --workspace-id <Amanda workspace id>
   npx tsx incension/studio-api/provision.ts --workspace-id <Amanda workspace id> --apply --confirm-amanda-workspace
   ```

9. Confirm `GET /api/health` and `GET /api/studio/v1/health` (bearer token) on the **new** host. Confirm nothing was changed on `https://dm.incension.io/api/health`.
10. On Studio, set `OPEN_REPLY_URL` to Amanda's origin and `STUDIO_API_TOKEN` to the same token. The Automations tab goes live only when both are set. Do not embed the token in the static HTML export. Activate nothing until Amanda clicks Activate in Studio.

## What this instance will not do

- Share Grant's database, Redis, env, or Vercel project.
- Accept @grxnteverett, or any Instagram username other than `OPEN_REPLY_ALLOWED_IG_USERNAME`.
- Auto-activate agent-drafted flows. Those stay drafts until Amanda activates them.
