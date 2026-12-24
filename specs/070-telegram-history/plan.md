# Plan

Store a nullable rotating history grant per linked vehicle. Fetch only visible fields using
tenant and vehicle scope, excluding flagged duplicates. Use revision-bound buttons and the
existing draft editor. Update the selected record and consume the reviewed draft in one D1 batch.
Keep the existing expense summary and photo creation flows separate.
