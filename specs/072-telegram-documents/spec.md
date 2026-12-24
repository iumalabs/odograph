# Add vehicle documents from Telegram (#335)

**Status**: Draft, waiting for the owner's review

A linked private chat can save a document (insurance, registration, inspection, warranty or other)
with its photos to the active vehicle. It becomes an ordinary Odograph document: it appears in the
web app and uses the existing expiry reminders by email and push.

## Flow

1. The owner turns on **Allow documents** for the vehicle in Fuel. It is off by default.
2. In the chat, they send `/document` or tap **📄 Document**.
3. The bot asks for the type and shows five buttons, one per category.
4. The bot asks for the expiry date (YYYY-MM-DD). **No expiry date** skips it.
5. They send photos, if any, and review. Title and notes can be edited here.
6. They save with or without photos, or send `/cancel`.

The title starts as the category name in the chat language, for example "Insurance", so the shortest
path is a type, a date and a photo.

## Requirements

### Access

- **FR-001**: Saving documents needs its own permission per vehicle, independent of service entries,
  statistics and history. Existing links start with it off.
- **FR-002**: Revoking the permission, removing the vehicle or unlinking discards an open document
  draft. Saved documents stay.
- **FR-003**: The permission is checked again in the same transaction that saves the document.

### Draft

- **FR-004**: Category and title are required. Expiry date and notes are optional. The limits are
  those of service drafts: 300 characters for the title and 1000 for notes.
- **FR-005**: The bot never guesses an expiry date. Without one, the review says that no reminder
  will be sent.
- **FR-006**: A past expiry date is allowed, as in the web app. The review points it out.
- **FR-007**: Existing draft rules apply: one draft at a time, expiry after 30 minutes, `/cancel`,
  and buttons from an older version of the draft are rejected. Starting a document never replaces an
  open fuel, service or correction draft, and the reverse.

### Files

- **FR-008**: Document photos are never sent to Workers AI. They can show names, addresses and
  policy numbers, and nothing here needs recognition.
- **FR-009**: The current limits stay: up to six photos per draft, six per ten minutes, JPEG up to 4
  MiB. File signatures are checked and EXIF is removed before storage.
- **FR-010**: Nothing is written to R2 before the owner confirms. If a photo fails, the draft stays
  and no document is created.
- **FR-011**: The daily cleanup of interrupted uploads must never delete files of a saved document.
  The current code only recognizes saved fuel and service records, so it has to be extended.
- **FR-012**: Files go to the same tables and private storage as web document attachments, so
  deleting the document, vehicle or account removes them (constitution Principle VIII).

### Interface

- **FR-013**: All bot replies and web controls exist in Russian and English.
- **FR-014**: A photo sent without an open document draft keeps starting a fuel draft. The help text
  tells the owner to send `/document` first.

## Out of scope

- Listing, viewing, editing or deleting documents in chat. The bot does not send document photos
  back.
- Reading dates or numbers from photos.
- Document expiry alerts in Telegram. Email and push already cover them.
- Planner jobs, the other half of #335.

## Acceptance

1. With the permission on, `/document`, a type, a date, a photo and **Save with photos** create one
   document on the active vehicle, with the photo attached and visible in the web app.
2. With the permission off, `/document` explains how to turn it on and creates nothing.
3. If the permission is revoked during review, saving fails and creates no document or files.
4. Pressing save twice, or an older save button, creates at most one document.
5. No Workers AI call is made for any photo in a document draft.
6. After the daily cleanup runs, a saved document still has its photos, and files from an
   interrupted save are gone.
7. Fuel, service, correction and maintenance completion flows behave as before.

## Open questions

1. **PDF files.** Insurance often arrives as a PDF, and web documents accept PDF up to 10 MB. The
   bot ignores files today and reads only photos. Recommendation: accept PDF in the first version,
   with the same 10 MB limit and signature check.
2. **Planner jobs.** Recommendation: leave them to the web app, and close #335 and #297 once
   documents ship.
