<h1 align="center">
  <img src="docs/icons/odograph.svg" alt="" width="54" height="54"><br>
  Odograph
</h1>

<p align="center">
  An open-source logbook for fuel, maintenance and vehicle expenses.<br>
  <a href="https://odograph.iuma.dev"><strong>Open Odograph</strong></a> ·
  <a href="docs/self-hosting.md">Self-host</a> ·
  <a href="docs/telegram-fuel.md">Connect Telegram</a> ·
  <a href="#local-development">Run locally</a>
</p>

<p align="center">
  <a href="https://github.com/iumalabs/odograph/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/iumalabs/odograph/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/iumalabs/odograph/actions/workflows/e2e.yml"><img alt="Scheduled browser tests" src="https://github.com/iumalabs/odograph/actions/workflows/e2e.yml/badge.svg"></a>
  <a href="https://github.com/iumalabs/odograph/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/iumalabs/odograph?color=14806a"></a>
  <a href="LICENSE"><img alt="GNU AGPL v3" src="https://img.shields.io/badge/license-AGPL--3.0-14806a"></a>
</p>

![Odograph dashboard with odometer, six months of expenses, reminders and recent activity](docs/screenshots/dashboard.png)

Keep a separate history for each vehicle. Check the cost per kilometre or mile, see which jobs are
coming up and download a PDF service history. Odograph runs in the browser and can be installed as a
PWA. The interface is available in English and Russian.

## In the garage

|                                                       | What you can do                                                                         |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------- |
| <img src="docs/icons/fuel.svg" width="22" alt="">     | **Fuel** — Log a fill-up, track consumption and attach a receipt.                       |
| <img src="docs/icons/bell.svg" width="22" alt="">     | **Reminders** — Schedule maintenance by date or odometer reading.                       |
| <img src="docs/icons/planner.svg" width="22" alt="">  | **Planner** — Estimate costs, flag urgent work and move jobs from idea to completion.   |
| <img src="docs/icons/document.svg" width="22" alt=""> | **Documents** — Store insurance, registration and inspection records with expiry dates. |

Open **Service** to log the date, mileage, cost and who did the work. Attach photos or PDF receipts
before saving. Select a reminder or start from **Reminders** with **Mark done** to recalculate the
next date and mileage from the actual service. Offline entries sync first, followed by their
receipts.

![Light theme maintenance planner with jobs grouped by stage](docs/screenshots/planner.png)

## On your phone

Record a fill-up at the pump. If you lose connectivity, queued edits sync when you reconnect. With
the optional [Telegram bot](docs/telegram-fuel.md), link your vehicle once in Fuel. Add other
vehicles individually and send `/vehicles` to switch in chat. Send photos of the odometer and pump
or receipt, correct readings and confirm the fill-up directly in chat. You can also import photos
into the web form once without linking. To log repairs and maintenance in chat, enable **Allow
service entries** in Fuel and send `/service`. For either kind of record, choose **Save with
photos** to keep the pictures alongside the entry.

To save insurance, inspection and other papers from chat, enable **Allow documents** and send
[`/document`](docs/telegram-fuel.md#save-a-document) before the photos or PDF.

To correct a saved fill-up or service entry, enable **Allow history and edits** and send
[`/history`](docs/telegram-fuel.md#correct-a-saved-record).

For an all-time spending and fuel economy summary, choose **Allow expense access** in Fuel for the
linked vehicle and send [`/stats`](docs/telegram-fuel.md#check-vehicle-statistics) in Telegram.

To get maintenance alerts in Telegram, allow them for a linked vehicle in Fuel, select that vehicle
with `/vehicles` and send `/reminders`. Open
[`/due`](docs/telegram-fuel.md#complete-maintenance-in-chat) to review upcoming work and record
completion with a receipt. See
[notification settings](docs/telegram-fuel.md#receive-maintenance-alerts).

<p align="center">
  <img src="docs/screenshots/mobile.png" width="40%" alt="Mobile dashboard in light mode with running costs and reminders">
  &nbsp;&nbsp;
  <img src="docs/screenshots/fuel.png" width="40%" alt="Mobile fill-up form in dark mode with fuel history">
</p>

All screenshots use sample records from a local instance.

## Local development

Install [Deno 2.x](https://deno.com/). From the repository root, run the following commands.

```sh
deno install
deno task cf-typegen
deno task migrate:local
deno task dev
```

Open the local URL printed by Vite. Use `deno task check` for formatting, lint, type checking and
the Vitest suite. Run `deno task build` to build the client and Worker.

The [React](https://react.dev/) client and [Hono](https://hono.dev/) API under `/api/v1` share a
[Cloudflare Worker](https://developers.cloudflare.com/workers/). D1 stores records, R2 holds files
and KV caches sessions. Cron Triggers evaluate reminders. Telegram photo recognition uses Workers
AI.

## Contributing and releases

Read [CONTRIBUTING.md](CONTRIBUTING.md) for the [Spec Kit](https://github.com/github/spec-kit)
workflow and the exceptions for bug fixes and documentation. See the
[project principles](.specify/memory/constitution.md) and [feature specifications](specs/).

- CI and CodeQL run on pull requests. Same-repository PRs also get a preview URL in a comment.
- [Playwright tests](https://github.com/iumalabs/odograph/actions/workflows/e2e.yml) run daily at
  15:00 UTC or on manual dispatch. The E2E badge reflects the most recent run.
- Merging a release PR creates a version tag and triggers the
  [production deployment](docs/deployment.md).

For a private instance, follow the [self-hosting guide](docs/self-hosting.md) and
[backup and restore instructions](docs/backup-restore.md).

## License

[GNU Affero General Public License v3.0](LICENSE)
