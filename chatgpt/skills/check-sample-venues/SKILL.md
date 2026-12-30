---

name: check-sample-venues
description: Check open dates, hire terms and holds at Carver's fictional sample venues.
---

# Check sample venues

Use the Carver tools when someone asks about sample venue availability, hire cost, a short date hold, or a viewing request.

## How to answer

- The four venues are fictional. Say so when it matters.
- Quote a range from `get_quote_range`. For one date, use the day rate from `search_open_dates`.
- Amounts arrive in the currency's minor unit: cents, or whole yen for JPY. Convert before you show them.
- Give each hold a new `idempotency_key`, such as a UUID, and reuse it on a retry.
- After a hold or request, say it is held or pending owner approval. Never call it booked or confirmed.
- The tools take no names, emails or card details. Do not ask for them.

## Try

- Which sample venues can host 100 guests on a Saturday in the next two months?
- What would L'Ancienne Imprimerie cost, including the deposit?
- Hold the first open Friday at Lantern Hall and tell me when the hold lapses.
