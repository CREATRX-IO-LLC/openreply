# Amanda-only Open Reply deploy

This is a **standalone** Open Reply instance for Amanda Banks. It is not a second workspace inside Grant's live `dm.incension.io` project.

Her instance needs its own Vercel project, its own Postgres, its own Redis, its own worker, and its own env. Studio talks to it at `/api/studio/v1/*` with `STUDIO_API_TOKEN`.

Do **not** point this project at the existing `openreply` Vercel project, its `DATABASE_URL`, or its `REDIS_URL`. Doing that would mix Amanda into Grant's live instance.

## Suggested names

| Piece | Suggestion |
| --- | --- |
| Vercel project (web app, webhooks, Studio API) | `openreply-amanda` |
| First URL | `https://openreply-amanda.vercel.app` (custom domain later: a host Amanda can keep, not `*.incension.io`) |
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
- `RESEND_API_KEY` and `EMAIL_FROM` (or `EMAIL_SERVER`) — optional magic-link login for Amanda, once a sending domain is verified
- `LOGIN_ALLOWED_EMAIL` — the only email that can use password sign-in (`amandabanks.pmu@gmail.com`)
- `LOGIN_PASSWORD_HASH` — bcrypt hash of her password, **not** the password itself. Generate the hash on your Mac (the password is only typed locally, then you paste the hash into this Vercel project):

  ```bash
  npx --yes -p bcryptjs node -e "const i=require('readline').createInterface({input:process.stdin,output:process.stdout});i.question('Password: ',p=>require('bcryptjs').hash(p,12).then(h=>{console.log(h);i.close()}))"
  ```

  Set `LOGIN_PASSWORD_HASH` on the `openreply-amanda` Vercel project (Production) and redeploy. Do not put the password or the hash in git or in chat.
- `META_GRAPH_API_VERSION` — optional, defaults already in code
- `INSTAGRAM_APP_ID` / `INSTAGRAM_APP_SECRET` — the **Meta app ID and App Secret** from App settings > Basic (new Unified Login apps have no separate Instagram App ID/Secret)
- `FACEBOOK_APP_SECRET` — the same App Secret (webhook signature verification)
- `META_LOGIN_CONFIG_ID` — Facebook Login for Business `config_id` from API setup with Unified login (not a secret)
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

### Use Amanda's own Meta app with Unified Login — never Grant's app

New Meta apps no longer offer "API setup with Instagram login". Amanda's app (`Open Reply Amanda`, owned by the Creatrx IO LLC business portfolio) uses **API setup with Unified login**, which is Facebook Login for Business.

Do **not** add Amanda to the existing Open Reply Meta app, and do not change that app's webhook, OAuth redirects, or roles.

In the App Dashboard for `Open Reply Amanda` only:

1. Use cases > Manage messaging & content on Instagram > Customize > **API setup with Unified login**.
2. Configure your app > Create new configuration. Edit permissions down to what Open Reply needs: `instagram_basic`, `instagram_manage_messages`, and `instagram_manage_comments`. `instagram_manage_insights` is optional (follower charts and post-insight widgets degrade without it) and is not offered on some new app configurations. Remove ad permissions (`ads_management`, `ads_read`) if they appear and you do not need ads. Select Use this configuration.
3. Redirect URL: `https://openreply-amanda.vercel.app/api/instagram/callback`. Save. Copy the Login URL's `config_id` into `META_LOGIN_CONFIG_ID`.
4. Configure webhooks: callback `https://openreply-amanda.vercel.app/api/webhook`, verify token = this project's `WEBHOOK_VERIFY_TOKEN`. Subscribe to `comments` and `messages`. Verify and save.
5. From App settings > Basic, copy **App ID** into `INSTAGRAM_APP_ID` and **App Secret** into both `INSTAGRAM_APP_SECRET` and `FACEBOOK_APP_SECRET`. There is no separate Instagram App ID/Secret on this flow.
6. Generate access tokens > Add account: invite Amanda's professional Instagram account as an **Instagram Tester**. Also add her as a Tester (or Developer) under App roles so Development-mode Standard Access applies. Facebook "test users" are not supported.
7. She accepts the Instagram tester invite in Instagram (on the web or in the in-app browser): Settings > Website permissions > Apps and websites > Tester Invites.
8. She must have (or create) a Meta business portfolio, and her Instagram account must already be a professional account. Unified Login requires a business portfolio and does not convert a personal account during login.

Set `META_LOGIN_CONFIG_ID` on the Amanda Vercel project (and worker). Open Reply then uses `https://www.facebook.com/dialog/oauth` with that `config_id`, exchanges the code at `graph.facebook.com/oauth/access_token`, and calls `graph.facebook.com` with a Business Integration System User Access Token. A Facebook Page is not required.

App Review is not required while the app stays in Development mode and only testers/role-holders connect. Advanced Access + Live mode are required before anyone without a role can connect.

## Grant's turn-on steps

Do these on a new project. Skip anything that would touch `dm.incension.io` or the existing `openreply` Vercel project.

1. Review this PR. Merge only when you are ready to deploy **a new** project from the branch. Do not deploy this branch onto the live `openreply` project.
2. Create Railway (or equivalent) Postgres `openreply-amanda-db`, Redis `openreply-amanda-redis`, and a worker service whose start command is `npm run worker`. New `DATABASE_URL` / `REDIS_URL` values — not Grant's.
3. Create Vercel project `openreply-amanda` from this repo/branch. Set `NEXTAUTH_URL` to that project's URL. Set every env name listed above **except** `STUDIO_API_WORKSPACE_ID` (you will add it in step 7). Use the **public** Railway URLs on Vercel.
4. First deploy of the new project will run `prisma migrate deploy` against **Amanda's empty database** via `vercel-build`. That is expected. Then apply the Studio API SQL by hand to **that same new database only**:

   `incension/studio-api/migrations/20261130_studio_api.sql`

5. Finish Unified Login setup on the **Open Reply Amanda** Meta app only (configuration, redirect, webhooks, testers). Set `META_LOGIN_CONFIG_ID`, `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET`, and `FACEBOOK_APP_SECRET` on the Amanda project. Do not touch Grant's Meta app.
6. Open Amanda's new Open Reply URL and sign in. Password sign-in is enabled when `LOGIN_ALLOWED_EMAIL` is set; it works after `LOGIN_PASSWORD_HASH` is set and the project is redeployed. Magic-link sign-in stays available if `RESEND_API_KEY` or `EMAIL_SERVER` is configured. The first sign-in creates **one** workspace (name it `Amanda Banks`). Do not connect @grxnteverett. Amanda connects her Instagram account in that workspace.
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

## Handoff to Amanda

Amanda must be able to keep this instance if she and Grant part ways. Do not make it depend on `dm.incension.io` or on Grant's other live services. Every credential below should be dedicated to this project so it can be revoked or transferred without affecting Grant's Open Reply.

Until handoff, the app may still live under Grant's Vercel team, Supabase org, and Resend account. It already uses a separate Vercel project, database, and Meta app. She can sign in with email and password (`LOGIN_ALLOWED_EMAIL` plus `LOGIN_PASSWORD_HASH`) so login does not depend on Grant's mail infrastructure. Magic-link mail is optional and should use a dedicated sending-only Resend API key named `openreply-amanda`, restricted to the sending domain (currently `creatrx.io`, not `incension.io`), so that key can be revoked without affecting Grant's other mail.

Values never belong in git or in chat. After each swap, redeploy this project only — never the `openreply` project.

1. **Meta app** — `Open Reply Amanda` is already a separate app. Transfer that app (and its business portfolio, or a new portfolio she owns) to her Meta Business account. Do not change Grant's original Open Reply app, its webhook, or its redirects. If she keeps the same app, `INSTAGRAM_APP_ID` can stay; if she creates a new one, rotate `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET`, `FACEBOOK_APP_SECRET`, `META_LOGIN_CONFIG_ID`, and `WEBHOOK_VERIFY_TOKEN`, then set the OAuth redirect and webhook callback to her host.

2. **Vercel** — Transfer project `openreply-amanda` to her Vercel team, or recreate it from this branch. Attach a domain she owns (not `dm.incension.io` and not `*.incension.io`). Update `NEXTAUTH_URL` and the Meta redirect/webhook URLs to that host.

3. **Supabase / Postgres** — Transfer the `openreply-amanda` Supabase project to her org, or dump/restore into a project she owns. Rotate `DATABASE_URL`. Do not reuse Grant's database.

4. **Login (password and optional email)** — She can keep password sign-in by setting her own `LOGIN_ALLOWED_EMAIL` and a new `LOGIN_PASSWORD_HASH` (generate a fresh bcrypt hash with the command in the env list above, then redeploy). To add or move magic-link email: create a Resend account she owns, verify a domain she can keep (not `incension.io`), create a new sending-only API key restricted to that domain, set `RESEND_API_KEY` and `EMAIL_FROM=Open Reply <login@her-domain>` on this Vercel project (production), and leave `EMAIL_SERVER` unset so the app uses `RESEND_API_KEY`. Revoke the Grant-account key named `openreply-amanda` if one exists. Password sign-in and magic-link sign-in can both stay enabled.

5. **Redis + worker** — Provision Redis and a long-lived worker (`npm run worker`) under her account. Set a new `REDIS_URL` on both Vercel and the worker. Copy the same `ENCRYPTION_KEY`, `DATABASE_URL` family, and Instagram/email env onto the worker. Do not point at Grant's Redis.

Also rotate `NEXTAUTH_SECRET`, `CRON_SECRET`, `ENCRYPTION_KEY`, and `STUDIO_API_TOKEN`, and set Studio's `OPEN_REPLY_URL` plus `STUDIO_API_TOKEN` to her new origin and new token.
