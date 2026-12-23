# Plan

Reuse a shared form in Service and Reminders. Extend mark-done with a validated optional payload and
an atomic revision-checked D1 batch. Keep legacy empty requests working. Attach compressed files to
the parent IndexedDB action and replace it with ordered idempotent uploads only after success. Route
uploads through the existing validated private attachment endpoint.
