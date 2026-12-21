# Vehicle selection in Telegram (#297)

1. The owner can allow additional synced vehicles individually in Fuel. Only the originally paired
   vehicle is visible by default. Service access is separate per vehicle.
2. A linked private chat can list permitted vehicles and select one by button via /vehicles. Show
   the active choice, distinguish duplicate names and use the selected vehicle's units.
3. Never move an unfinished draft. Reject stale choices. Unlinking removes every grant. Removing an
   inactive vehicle must leave the current draft intact.
