# Telegram fuel, service and document logging

## Save fill-ups in chat

1. In **Fuel** for a synced vehicle, choose **Link Telegram**. Open the bot in a private chat and
   press Start. Enter the six-digit code in Odograph within ten minutes. Only use a code from your
   own chat. After five incorrect attempts, cancel and start again.
2. Send dashboard and pump or receipt photos, together or separately. You can also type `/fuel` to
   start without photos or see the current draft. Use the Telegram reply keyboard to edit fields.
   Enter a positive whole odometer reading, a positive volume and total (decimal commas work), and a
   date in YYYY-MM-DD format. Manual corrections take precedence over subsequent scans.
3. Check the vehicle, date, units and total. Tap **Save** with the current review number. Editing or
   adding a photo invalidates older save buttons. A draft expires after 30 minutes of inactivity.
   Use `/cancel` to discard it. The bot accepts six photos per ten-minute window.
4. Use `/unlink` or **Disconnect all vehicles** in Fuel for the active vehicle to remove the chat
   and discard any draft. Saved records remain. Currency and time zone are shared by all vehicles in
   a chat and come from Odograph and the browser at pairing. Disconnect and pair again to change
   them. No currency conversion is performed.

## Choose a vehicle

Only the originally linked vehicle is visible by default. For another synced vehicle, open **Fuel**
and choose **Add to Telegram**. This shares its name, year and odometer unit with the linked chat
and allows fill-ups. Enable service entries separately for each vehicle.

Send `/vehicles` or tap **Vehicles** in the chat. A check mark identifies the active vehicle. Match
the first four characters after # to the code in Fuel if names coincide. Choose a vehicle before
sending photos. The selection persists until you change it. Finish or cancel an open draft before
switching. Old buttons expire after a switch.

Use **Remove from Telegram** in Fuel to revoke an inactive vehicle. To remove the active vehicle
alone, switch to another one first. Deleting the active vehicle disconnects the chat. Deleting
another vehicle removes its permission only.

## Save a repair or maintenance visit

After pairing, select **Allow service entries** in Fuel. This is off by default for each vehicle.
Send `/service` or `/repair`, then describe the work. The date defaults to today in your linked time
zone. Tap **Date** to change it. Mileage, total, notes and who performed the work are optional.
Select an optional field and tap **Clear** to remove it. You can send a service invoice photo after
starting the service draft to read the total and odometer.

Review and save to the service journal. Finish or cancel the current draft before switching between
fuel and service. **Disable service entries** discards a pending service draft and leaves fuel
logging available. The same photo limits and draft expiry apply to both operations.

## Save a document

Save insurance, registration, inspection, warranty and other papers with their expiry dates. In
**Fuel**, choose **Allow documents** for the linked vehicle. This is off by default for each
vehicle.

1. Send `/document` or tap **📄 Document**. Finish or cancel any other draft first.
2. Choose the type, then enter the expiry date as YYYY-MM-DD or tap **No expiry date**.
3. Send photos or PDF files, up to six in total. The title starts as the type name. Tap **Title** or
   **Notes** to edit them.
4. Check the details and save with or without the files, or send `/cancel`.

The document appears in Odograph under the active vehicle. With an expiry date it gets the usual
email and push reminders. View, edit or delete documents in the web app.

Send `/document` before the files. Without a document draft, a photo starts a fill-up and goes to
Workers AI. If a document draft times out, the bot asks what to do before processing another file.

**Revoke document access** discards an open document draft. Saved documents stay.

## Correct a saved record

In **Fuel**, choose **Allow history and edits** for the linked vehicle. This lets the private chat
view and change past fill-ups, including entries made on the web. **Allow service entries** also
needs to be on to include service records. History starts off independently of statistics.

Select the vehicle with `/vehicles` and tap **📒 History** or send `/history`. Pages show five
entries, newest first, skipping flagged duplicates. Tap the numbered pencil button, select a field
and enter its corrected value. Review and tap **Save changes**, or use `/cancel` to discard. Changes
affect the original record. Photos, station, notes, performer and reminder schedules stay unchanged.
Use the web app for those fields. If someone edited the record meanwhile, cancel and reopen the
history to review the new values.

**Revoke history and edits** clears an open correction for this vehicle. Messages already in
Telegram remain in chat.

## Check vehicle statistics

In **Fuel**, choose **Allow expense access** for each linked vehicle you want to check. Select one
with `/vehicles` and send `/stats` or tap **📊 Stats** in the private chat. This also works during
entry without changing your draft.

The report covers all recorded fuel and service costs, odometer, average fuel economy and cost per
unit of distance. It skips flagged duplicates and shows a dash when readings are insufficient. It
uses the vehicle units and the currency selected at pairing, without exchange-rate conversion.

Access starts off, independently of service entry and reminder permissions. **Revoke expense
access** stops future reports. Removing the vehicle or unlinking also clears access. Previous
reports remain in your Telegram history.

## Receive maintenance alerts

Use **Engine oil** and **Transmission oil** in Reminders to save two separate schedules. For each,
enter the odometer at the last change and the distance interval from the service manual, the last
change date and the interval in days, or both. Log current mileage via Fuel or Service. The first
trigger to come due determines the status. After a change, use **Mark done** on that rule only, with
the latest odometer already recorded. One Telegram subscription covers both.

1. Create a maintenance rule in Reminders. In **Fuel** for a vehicle shared with Telegram, choose
   **Allow maintenance alerts**. Existing links start with alerts off.
2. Select that vehicle with `/vehicles` in the linked private chat and send `/reminders`. Confirm
   the vehicle name in the reply. Repeat for other vehicles as needed. The bot uses the language of
   the confirming command (Russian or English).
3. Each day at 08:00 UTC, Odograph evaluates the existing rules by date and mileage. An alert is due
   in the last 10% of an interval and again when due or overdue. The message includes the vehicle,
   task and known targets. Changing the active vehicle keeps subscriptions intact. Email and push
   delivery are independent of Telegram.
4. Select the vehicle and send `/reminders_off` or turn off alerts in Fuel. Removing vehicle access
   or unlinking also deletes the corresponding subscriptions.

The Worker stores the delivery address encrypted with a key derived from the bot token after chat
confirmation. After token rotation send `/reminders` again for each vehicle. No additional secret or
webhook configuration is needed. Failed deliveries retry on the next daily check. A blocked bot
response removes the affected subscription. Telegram does not provide an atomic receipt with the
database update, so a lost acknowledgement can result in a repeated alert.

## Complete maintenance in chat

With alerts confirmed, send `/due` for the active vehicle. The list covers the same work as the
alerts (the last 10% of an interval and overdue tasks). Switch vehicles with `/vehicles`. To record
work, also enable **Allow service entries** in Fuel for that vehicle.

1. Tap **Done** beside the work in the reply keyboard. Alerts for the active vehicle also show this
   shortcut when service entries are allowed and there is no open draft.
2. Check the service date. Enter mileage and cost or send a receipt and review the readings. Mileage
   is required for distance intervals. Cost is optional. Send `/cancel` to discard.
3. Save with or without the photos. The bot records one service entry and shows the next targets
   based on the confirmed date and odometer. Only the selected rule advances. If it changed during
   review, cancel the draft and reopen `/due`.

Ordinary `/service` entries do not change reminders. No webhook update is needed.

## Keep photos with a record

Once all required fields are present, the reply keyboard offers **Save without photos** and **Save
with photos (N)**. Check the count before saving. The second option attaches all photos from this
draft, including photos without recognized readings. Up to six distinct Telegram photo IDs are
accepted per draft. A newer scan or edit replaces the previous confirmation buttons.

Open the saved record in Odograph to view the attachments. If a download fails, retry or save
without photos. Deleting the record deletes its attachments. This feature requires a linked chat.

## One-time web import

For an unlinked account choose **One-time import** in Fuel. Open Telegram, press Start and send
photos within ten minutes (up to six). Return to Fuel to review and apply readings, enter missing
fields and save. Keep the single-use link private. This mode grants no permission to save from chat.

## Operator setup

1. Create a dedicated bot using BotFather. Use separate bots in preview and production. Set the
   Worker secrets `TELEGRAM_BOT_NAME` (username without @), `TELEGRAM_BOT_TOKEN` and
   `TELEGRAM_WEBHOOK_SECRET` (an independent random value, for example 32 random bytes in hex).
2. Apply migrations through 0031 and release via the [deployment workflow](deployment.md). The
   preview and production configurations include the AI binding. The local development configuration
   leaves AI disconnected. Without the binding or bot settings, the import controls stay hidden.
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
   cannot create a record until the user confirms. Existing message-only webhooks need no changes.
   For local checks run
   `deno task test tests/server/fuel-scans.test.ts tests/server/telegram-service.test.ts tests/server/telegram-vehicles.test.ts tests/server/telegram-reminders.test.ts tests/server/telegram-documents.test.ts`
   and, from e2e, `deno task test telegram-scan.spec.ts`. These checks use simulated external
   responses.

## Data handling

Telegram receives the originals. The Worker sends fuel and service photos (JPEG up to 4 MiB) to
[Workers AI Llama 4 Scout](https://developers.cloudflare.com/workers-ai/models/llama-4-scout-17b-16e-instruct/).
Inference can incur charges. A linked draft holds temporary Telegram file IDs in D1. Only **Save
with photos** downloads the JPEGs again for private R2 storage. The Worker checks the file signature
and size and strips EXIF before upload. D1 tracks pending object keys so the daily job can clean up
interrupted uploads after one hour. One-time web imports never retain photos.

Files in a document draft are never sent to Workers AI. PDF files can be up to 10 MB. The Worker
checks their signature and stores them unchanged. The other storage and cleanup rules above apply to
them too.

D1 stores the pairing challenge and code temporarily, a hash of the chat ID, user and vehicle
references, display preferences, rate counters and temporary draft values. Confirmed links persist
until disconnected or the user or vehicle is deleted. Update IDs for replay protection expire after
two days. The daily job removes expired data. Telegram chat history is independent.
