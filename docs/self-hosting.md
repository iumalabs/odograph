# Self-hosting

Odograph runs entirely on Cloudflare's free-tier-friendly stack (Workers, D1, R2, KV) — this guide
walks through deploying your own instance to your own Cloudflare account, distinct from
[docs/deployment.md](deployment.md), which documents this project's own GitHub-Actions-only pipeline
for `odograph.iuma.dev`. A self-hosted instance doesn't need GitHub Actions at all — plain `cf`
commands from your own machine are the supported path here.

## Prerequisites

- A [Cloudflare account](https://dash.cloudflare.com/sign-up) (the free plan is enough to run this;
  D1/R2/KV all have generous free tiers).
- [Deno](https://deno.com/) 2.x — the project's sole package manager and task runner (see the main
  [README](../README.md#getting-started)).
- `deno install` once to resolve dependencies. The `cf` commands below then run the version pinned
  in `deno.lock`.

## 1. Authenticate cf

```sh
deno run -A npm:cf auth login
```

Follow the browser prompt to authorize `cf` against your Cloudflare account.

## 2. Provision D1, KV, and R2

Odograph needs one D1 database, one KV namespace, and one R2 bucket. Create them (naming is up to
you — the values below are examples):

```sh
deno run -A npm:cf d1 create --name odograph
deno run -A npm:cf kv namespaces create --title odograph-sessions
deno run -A npm:cf r2 buckets create --name odograph-attachments
```

In `cloudflare.config.ts`, change the `production` entry: set the database `name` and `id` and the
`sessionCache` id to the values that the commands printed, `attachments` to your bucket name, and
`domains` to your own domain. Without a domain, use `domains: []` and set `workersDev` to `true`
further down to get a `*.workers.dev` URL.

## 3. Apply migrations

```sh
deno run -A npm:cf d1 migrations apply <your-database-id> --dir migrations
```

This runs every file under `migrations/` in order, tracked in a table of its own — safe to re-run
after pulling updates, since already-applied migrations are skipped automatically.

## 4. Configure secrets

Google sign-in is optional — the app works fully without it (passkey and magic-link sign-in have no
external dependency). If you want it,
[create an OAuth 2.0 Client ID](https://console.cloud.google.com/apis/credentials) (type: Web
application) with your deployed origin as an authorized redirect URI, then:

```sh
deno run -A npm:cf workers secrets update GOOGLE_CLIENT_ID --worker odograph --type secret_text --text "<value>"
deno run -A npm:cf workers secrets update GOOGLE_CLIENT_SECRET --worker odograph --type secret_text --text "<value>"
```

If you skip this, leave the "Continue with Google" button unused — clicking it will fail against
Google's own authorization endpoint rather than break the rest of the app.

Cloudflare sign-in is optional too, the same way. It uses Cloudflare Access (Zero Trust) as an OIDC
identity provider — not the app sitting behind Cloudflare Access, just consuming it as a standard
OIDC login the way "Continue with Google" consumes Google's. In your own Cloudflare account's Zero
Trust dashboard, add a "Generic OIDC" SaaS application, set its redirect URL to
`https://<your-domain>/api/v1/auth/oidc/cloudflare/callback`, and define an Access policy for who's
allowed to actually sign in through it (Cloudflare Access is deny-by-default, so this is what
controls the audience — it can be as open or as restricted as you want). Then:

```sh
deno run -A npm:cf workers secrets update CLOUDFLARE_ACCESS_TEAM_DOMAIN --worker odograph --type secret_text --text "<value>"
deno run -A npm:cf workers secrets update CLOUDFLARE_ACCESS_CLIENT_ID --worker odograph --type secret_text --text "<value>"
deno run -A npm:cf workers secrets update CLOUDFLARE_ACCESS_CLIENT_SECRET --worker odograph --type secret_text --text "<value>"
```

If you skip this, leave the "Continue with Cloudflare" button unused — same degrade-gracefully
behavior as an unconfigured Google button.

## 5. Email sending (magic-link sign-in and reminder notifications)

Both features send email through Cloudflare's
[Email Workers `send_email` binding](https://developers.cloudflare.com/email-routing/email-workers/send-email-workers/),
which requires [Email Routing](https://developers.cloudflare.com/email-routing/) to be enabled on a
zone you control, with a verified destination address. The `EMAIL` binding in `cloudflare.config.ts`
is already wired up; you only need to:

1. Enable Email Routing for your domain in the Cloudflare dashboard.
2. Change the hardcoded `FROM_ADDRESS` constant in `src/server/auth/magic-link.ts` and
   `src/server/email/reminder-notification.ts` (currently `auth@odograph.iuma.dev`) to an address on
   your own verified domain, and redeploy.

Without this, magic-link sign-in and reminder emails will fail to send — passkey sign-in and every
other feature are unaffected.

## 6. Deploy

```sh
deno task build:production
deno task deploy:production
```

This uploads the Worker and static assets together. Your instance is live at your own domain, or at
the `*.workers.dev` URL that `cf` prints. Deploy once before you set the secrets in step 4, as they
belong to an existing Worker.

## 7. Custom domain (optional)

Add your domain to Cloudflare (if it isn't already), then set it in the `production` entry of
`cloudflare.config.ts`:

```ts
domains: ["your-domain.example"],
```

Redeploy after adding it.

## Keeping your instance updated

Pull upstream changes, re-run step 3 (migrations are additive and idempotent — re-running is safe
even if nothing changed), then repeat step 6. There is no automatic update mechanism; this is a
self-hosted app you own and update on your own schedule.

**If you deployed with `wrangler.toml`:** the project now reads `cloudflare.config.ts` instead. Move
your name, ids and domain into its `production` entry (step 2) before you deploy again. Your data
and secrets stay as they are.

## What you don't need for self-hosting

- GitHub Actions, GitHub Environments, or any CI/CD secret — those exist for _this_ project's own
  `odograph.iuma.dev` deployment (see [docs/deployment.md](deployment.md)), not because Odograph
  itself requires them. Plain `cf deploy` from your machine is the fully-supported self-host path.
- A GitHub account at all, beyond cloning the source.
