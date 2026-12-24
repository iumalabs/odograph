# Plan

Store the permission as `telegram_vehicles.document_grant`, like the history grant, with a trigger
that discards an open document draft on revocation. Keep document drafts in the existing draft
column under their own kind, and handle their messages before the fuel and service code, so files
never reach photo recognition. Reuse photo staging for PDF files. Save the document, its file
metadata and the consumed draft in one D1 transaction that checks the permission and the reviewed
version again. No new webhook setup is needed.
