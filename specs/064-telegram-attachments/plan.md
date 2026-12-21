# Plan

Store Telegram file references in the expiring draft. Re-fetch only on explicit confirmation. Stage
unique R2 keys in D1, then publish metadata alongside the existing guarded record creation and draft
consumption. Remove failed uploads and sweep abandoned keys on the daily schedule.
