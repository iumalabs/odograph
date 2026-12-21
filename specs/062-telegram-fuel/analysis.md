# Consistency review

T1 and T3 cover both halves of pairing. Keep the old scan token separate so it cannot become a
durable credential. T2 must check both the reviewed version and current authorization at write time.
T4 covers that boundary and verifies the legacy path. No new webhook event type, media storage or
deployment secret is required.
