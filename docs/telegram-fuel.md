# Telegram fuel photos

Open Fuel for a synced vehicle, choose Connect, then open the Telegram link and press Start. Send
dashboard and pump photos together or separately as Telegram photos. The bot can also read a fuel
receipt. Return to Fuel, check the numbers, apply the readings, correct any errors and save. Enter
missing fields manually. Check the total against your selected currency. No currency conversion is
performed. The form uses the vehicle's own km/litre or mile/US gallon units.

The link grants access to submit photos for one draft. Keep it private. The first private chat to
use the link claims it. Each user and each chat can have one active draft. A new connection replaces
the previous one. A draft accepts six photos in ten minutes. The bot cannot fetch vehicle history or
save records. Each new recognized value replaces the corresponding draft value. Applying the draft
copies its populated fields into the form. Review again if you apply a second time.

## Operator setup

1. Create a dedicated bot using BotFather. Use separate bots in preview and production. Set the
   Worker secrets `TELEGRAM_BOT_NAME` (username without @), `TELEGRAM_BOT_TOKEN` and
   `TELEGRAM_WEBHOOK_SECRET` (an independent random value, for example 32 random bytes in hex).
2. Apply migration 0023 and release via the [deployment workflow](deployment.md). The preview and
   production configurations include the AI binding. The local development configuration leaves AI
   disconnected. Without the binding or bot settings, the import controls stay hidden.
3. Register the public HTTPS endpoint with
   [Telegram setWebhook](https://core.telegram.org/bots/api#setwebhook). Set ODOGRAPH_ORIGIN to the
   deployed origin without a trailing slash. Keep credentials out of logs. Run the following with
   the bot token and webhook secret available in the environment.

```sh
deno eval --quiet '
const token = Deno.env.get("TELEGRAM_BOT_TOKEN")
const secret_token = Deno.env.get("TELEGRAM_WEBHOOK_SECRET")
const origin = Deno.env.get("ODOGRAPH_ORIGIN")
if (!token || !secret_token || !origin?.startsWith("https://")) throw Error("Missing configuration")
const response = await fetch("https://api.telegram.org/bot" + token + "/setWebhook", {
  method: "POST",
  headers: {"Content-Type": "application/json"},
  body: JSON.stringify({url: origin + "/api/v1/fuel-scans/telegram", secret_token, allowed_updates: ["message"]})
})
if (!(await response.json()).ok) throw Error("Webhook registration failed")
'
```

4. Verify the complete flow with a test vehicle and two known readings. Confirm that the draft
   cannot create a record until the user saves. For local checks run
   `deno task test tests/server/fuel-scans.test.ts` and, from e2e,
   `deno task test telegram-scan.spec.ts`. These checks use simulated external responses.

## Data handling

Telegram receives the originals. The Worker sends Telegram JPEGs up to 4 MiB to
[Workers AI Llama 4 Scout](https://developers.cloudflare.com/workers-ai/models/llama-4-scout-17b-16e-instruct/).
Inference can incur charges. Odograph stores no scan images. D1 holds a temporary link identifier,
user and vehicle references, a hash of the chat ID, expiry, attempt count and extracted numbers.
Disconnect deletes the draft. Saving requests deletion after local enqueue. Expired drafts stop
accepting updates and are removed by the daily scheduled job. Telegram chat history is independent.
