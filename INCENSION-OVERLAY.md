# The Incension overlay contract

This fork tracks a fast-moving upstream. In a single afternoon of setup, upstream
shipped SMTP support, PWA icons, a non-Latin keyword fix, and a docs correction —
and one of those rewrote `lib/auth.ts` out from under a patch that was an hour old.

That is the whole reason this file exists.

## The rule

**Upstream owns its files. We add new ones.**

Every file that exists in `diwenne/openreply` is upstream's. Changing one means
resolving a conflict by hand every time upstream touches it again — forever, and
at the worst possible moment, which is when you are mid-launch and want a bug fix.

Everything Incension-specific goes in **new files** — ideally under `incension/`,
or as new routes, new components, new scripts. New files never conflict. Upstream
can rewrite half the app and a new file just keeps working.

## The frozen overlay

Exactly seven upstream files carry Incension changes. This list does not grow.

| File | Why it had to be upstream's file |
|---|---|
| `app/globals.css` | The theme token block. Branding has to live where the tokens are. |
| `app/layout.tsx` | Page title. |
| `components/sidebar.tsx` | Wordmark. |
| `components/legal-shell.tsx` | Wordmark. |
| `components/public-site-header.tsx` | Wordmark. |
| `lib/auth.ts` | Branded magic-link email + the per-recipient token secret. |
| `CLAUDE.md` | Points agents at this file. |
| `lib/queue/dm-worker.ts` | Attribution hook — mints the token when a DM is sent. |
| `lib/tracking/message.ts` | Attribution hook — appends `?t=` to tracked links. |
| `app/r/[slug]/route.ts` | Attribution hook — records the token on the click. |
| `prisma/schema.prisma` | `LinkClick.recipientToken` column + opening-DM default. |
| `__tests__/dm-worker.test.ts` | Two assertions updated to the new URL contract. |
| `__tests__/redirect.test.ts` | Tests for the attribution behaviour. |

The attribution logic itself is **one new file** — `lib/tracking/recipient-token.ts`.
The six entries above are only the call sites it hooks into: a worker cannot be
extended from outside itself, and a Prisma column cannot live in another schema.

### Unified Login hooks (added 2026-11-30)

New Meta apps no longer offer "API setup with Instagram login". Amanda's app uses
the Instagram API with Unified Login. The implementation is a **new file**,
`incension/meta/unified-login.ts`. These upstream files only branch when
`META_LOGIN_CONFIG_ID` is set, so the existing Instagram Login flow on a deploy
without that env (e.g. Grant's) is unchanged.

| File | Why it had to be upstream's file |
|---|---|
| `lib/meta/oauth.ts` | Authorization URL and code exchange are created here. |
| `lib/meta/client.ts` | Graph host, `/me` vs assigned accounts, token refresh, webhook subscribe. |
| `app/api/instagram/connect/route.ts` | Missing-env check must also require `META_LOGIN_CONFIG_ID` in tenant mode. |
| `app/api/instagram/callback/route.ts` | Enforce the single-tenant Instagram username lock on connect. |
| `app/api/health/route.ts` | Return 503 immediately when `REDIS_URL` is missing instead of hanging on localhost:6379. |



### Password sign-in hook (added 2026-11-30)

Amanda's standalone deploy needs a password sign-in until a sending domain for
magic-link email is verified. The Credentials provider, rate limiter, and
verification logic live in a **new file**, `incension/auth/password-login.ts`.
`lib/auth.ts` (already overlaid) registers the provider when
`LOGIN_ALLOWED_EMAIL` is set, and switches that deploy to JWT sessions so
Credentials works without breaking the email provider. The login page is the
only additional upstream file: it shows the email+password form when that env
is set, and keeps the magic-link form when Resend or SMTP is configured.

| File | Why it had to be upstream's file |
|---|---|
| `app/login/page.tsx` | The sign-in page is this route; the password form has to be offered here. |
| `package.json` / `package-lock.json` | Password verification needs the `bcryptjs` dependency. |


### Redis fail-fast hook (added 2026-11-30)

Amanda's web deploy can come up before Redis and the automations worker exist.
Without a URL, ioredis connects to localhost:6379 and the request hangs. The
banner and status route live in new files under `incension/ops/`. These upstream
files only fail fast or skip Redis when `REDIS_URL` is unset.

| File | Why it had to be upstream's file |
|---|---|
| `lib/queue/client.ts` | Shared Redis connection is created here; it must throw immediately if `REDIS_URL` is missing. |
| `lib/ops/worker-health.ts` | Worker heartbeat/alert reads must not hang when Redis is unset. |
| `app/api/admin/diagnostics/route.ts` | Queue depth reads go through this route and have to skip Redis when it is unset. |

**A note on how this list was written.** The first draft of this file claimed the
overlay was seven files. Then `scripts/check-overlay.sh` ran and found thirteen.
The prose was optimistic; the script was correct. That is the argument for
mechanical enforcement over good intentions, and it is why this rule is a CI job
rather than a paragraph.

**Adding to this table is a decision, not a convenience.** Each new entry is a
merge conflict you have agreed to resolve for the life of the fork.

## What to do instead

| You want to… | Do this |
|---|---|
| Change how something looks | Edit tokens in `app/globals.css` — already overlaid |
| Add a page or dashboard view | New route under `app/` |
| Add CRM / attribution / sync logic | New module under `incension/` |
| Change worker behaviour | New module, called from the smallest possible hook |
| Add an integration | New API route + new lib file |

## Enforcement

`scripts/check-overlay.sh` compares this branch against `upstream/main` and fails
if any upstream file outside the frozen list was modified. It runs in CI on every
push and pull request via `.github/workflows/overlay-guard.yml`.

Run it locally before pushing:

```bash
bash scripts/check-overlay.sh
```

## Pulling upstream updates

```bash
git remote add upstream https://github.com/diwenne/openreply.git   # once
git fetch upstream
git merge upstream/main
```

If the overlay stays this small, that merge is uneventful — which is the entire
point. The moment it stops being uneventful, someone edited a file they should
have left alone.
