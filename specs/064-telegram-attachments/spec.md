# Optional Telegram attachments (#297)

1. A linked chat can save a reviewed fuel or service draft with its photos, or save just the fields.
   Show the count and require a current explicit choice. One-time imports stay transient.
2. A photo can be attached even if OCR finds no values. Limit a draft to six distinct photos. Reject
   oversized or invalid JPEGs and remove EXIF. No R2 writes before confirmation.
3. Keep normal tenant isolation, duplicate classification and deletion behavior. A failed upload
   leaves the draft available. Stale or repeated confirmation cannot attach to another record.
