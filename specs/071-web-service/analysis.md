# Review

Each requirement has a task. The existing account-scoped queue and R2 upload endpoint cover ordered
retries and private storage. Existing reminder intervals determine which fields are required. Use
the server for targets, guard stale submissions and keep binary data out of JSON. Web-only changes
require no database migration or Telegram settings.
