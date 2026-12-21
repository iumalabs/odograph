# Telegram fuel entry (#297, first slice)

1. A signed-in owner can pair one private chat to one synced vehicle using a short-lived link and a
   code returned by the bot. Both sides can revoke access. Preserve one-off web imports.
2. Send photos or start a manual fill-up. Review and edit the date, odometer, volume and total in
   the chat. Use native units and show the currency and local date chosen at pairing.
3. Only explicit confirmation of a complete current draft creates one normal fuel record. Reject
   stale confirmations, duplicate deliveries and late photo results. Cancel discards the draft.
4. Keep images transient and chat identifiers hashed. Deletion of the user or vehicle revokes
   access.

Service entries, retained attachments and in-chat vehicle selection are outside this slice.
